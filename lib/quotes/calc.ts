import type { CatNode, CatOption, Commission, Line, LinePart, Plan, Pro, Quote, Settings } from "./types";

export const STATUS_LABEL: Record<Quote["status"], string> = {
  draft: "טיוטה",
  sent: "נשלחה",
  approved: "אושרה",
  rejected: "לא נסגרה",
};

export const UNIT_LABEL = { m: "מ'", u: "יח'" } as const;

export const uid = (n = 10) =>
  Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => "abcdefghijkmnpqrstuvwxyz23456789"[b % 32]).join("");

export const todayIL = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date());

export const addDays = (date: string, n: number) => {
  const t = new Date(date + "T12:00:00Z");
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};

export const fdate = (s?: string) => {
  if (!s) return "";
  const [y, m, d] = s.split("-");
  return `${d}/${m}/${y}`;
};

export const qnum = (q: Pick<Quote, "date" | "seq">) =>
  "NQ" + q.date.slice(2).replace(/-/g, "") + "-" + String(q.seq).padStart(2, "0");

// Whole shekels only — no agorot anywhere in the system.
export const money = (n: number) => "₪" + Math.round(n).toLocaleString("he-IL");

const priced = (l: Line) => l.type !== "text" && l.type !== "head";
export const lineTotal = (l: Line) =>
  !priced(l)
    ? 0
    : l.parts?.length
      ? l.parts.reduce((s, p) => s + (+p.qty || 0) * (+p.price || 0), 0)
      : l.type === "lump" ? +l.price || 0 : (+l.qty || 0) * (+l.price || 0);

/** Quantity shown to the client. Each component has its own "show" tick; several ticked ones read "4 / 3".
 *  Lines saved before per-component ticks fall back to the line's tick and the deepest component. */
export function shownQty(l: Line): string {
  if (!l.parts?.length) return l.showQty ? String(+l.qty) : "";
  const perPart = l.parts.some((p) => p.showQty !== undefined);
  if (!perPart) return l.showQty ? String(+l.parts[l.parts.length - 1].qty) : "";
  return l.parts.filter((p) => p.showQty).map((p) => String(+p.qty)).join(" / ");
}

/** The quote's hidden commissions. Older quotes kept them as professionals picked from a list. */
export const commissionsOf = (q: Quote, pros: Pro[]): Commission[] =>
  q.commissions ?? q.pros.map((p) => ({ name: pros.find((x) => x.id === p.proId)?.name || "", pct: p.pct }));

/** The fixed commission every new quote starts with (Settings → "עמלה קבועה"); none when it's 0. */
export const defaultCommissions = (settings: Settings): Commission[] => {
  const pct = settings.defaultCommissionPct ?? 5;
  return pct > 0 ? [{ name: "עמלה קבועה", pct }] : [];
};

/** Follow-up state for the list: waiting for an answer past the follow-up date, or past validity. */
export function followState(q: Quote, settings: Settings, today = todayIL()) {
  const open = q.status === "draft" || q.status === "sent";
  const expired = open && addDays(q.date, +settings.validity || 30) < today;
  const due = q.status === "sent" && !!q.followUp && q.followUp <= today;
  return { expired, due };
}

/** Marks a quote as sent and sets a follow-up date 5 days on, unless one is already set. */
export function markSentFields(q: Quote) {
  if (q.status !== "draft") return;
  q.status = "sent";
  q.sentAt = todayIL();
  q.followUp ||= addDays(q.sentAt, 5);
}

export function calc(q: Quote, settings: Settings, pros: Pro[]) {
  const base = q.lines.reduce((s, l) => s + lineTotal(l), 0);
  // Hidden markup on top of the work cost; the client never sees it.
  const markup = (base * (+q.markup! || 0)) / 100;
  const comList = commissionsOf(q, pros);
  const pct = comList.reduce((s, p) => s + (+p.pct || 0), 0);
  // Commissions stack: the first is a % of the cost, the second a % of cost + first commission.
  let running = base + markup;
  const comAmounts = comList.map((p) => {
    const amount = (running * (+p.pct || 0)) / 100;
    running += amount;
    return amount;
  });
  const listRaw = running;
  // Client discount is shown on the PDF and comes off the price.
  const d = Math.min(Math.max(+q.discount! || 0, 0), 90);
  // Price before VAT rounds up to the next ten shekels (6,058.82 → 6,060), as in V6.
  const afterPct = Math.ceil(Math.round(listRaw * (1 - d / 100) * 100) / 100 / 10) * 10;
  // A fixed shekel discount comes off the total before VAT, after the % discount and rounding.
  const amt = Math.min(Math.max(Math.round(+q.discountAmt! || 0), 0), afterPct);
  const price = afterPct - amt;
  const list = d ? afterPct / (1 - d / 100) : afterPct; // price before any discount
  const coms = comList.map((p, i) => ({ ...p, amount: comAmounts[i] }));
  const comTotal = coms.reduce((s, c) => s + c.amount, 0);
  const vat = Math.round((price * (+settings.vat || 0)) / 100);
  return { base, markup, pct, discountPct: d, discountAmt: amt, pctOff: list - afterPct, list, discount: list - price, price, coms, comTotal, vat, total: price + vat, net: price - comTotal };
}

/** Price of each part of the quote (מטבח, ארון קיר…) for the client, before VAT.
 *  Each part's share of the work cost is applied to the full price before discounts, so markup and
 *  commissions are included; the parts add up exactly to that price. `end` is the index of the
 *  part's last line (the subtotal row goes after it). */
export function sectionTotals(q: Quote, list: number) {
  const secs: { title: string; base: number; end: number }[] = [];
  let cur: { title: string; base: number; end: number } | null =
    q.lines[0]?.type === "head" ? null : { title: q.project, base: 0, end: -1 };
  q.lines.forEach((l, i) => {
    if (l.type === "head") {
      if (cur) secs.push(cur);
      cur = { title: l.desc, base: 0, end: i };
    } else if (cur) {
      cur.base += lineTotal(l);
      cur.end = i;
    }
  });
  if (cur) secs.push(cur);
  const parts = secs.filter((s) => s.end >= 0);
  const totalBase = parts.reduce((s, x) => s + x.base, 0);
  const target = Math.round(list);
  const out = parts.map((s) => ({ ...s, amount: totalBase ? Math.round((list * s.base) / totalBase) : 0 }));
  if (out.length && totalBase) out[out.length - 1].amount += target - out.reduce((s, x) => s + x.amount, 0);
  return out;
}

/* ---------- catalog tree ---------- */
export const kids = (cat: CatNode[], pid: string) =>
  cat.filter((c) => c.parentId === pid).sort((a, b) => Number(b.folder) - Number(a.folder));

export function ancestors(cat: CatNode[], n: CatNode) {
  const out: CatNode[] = [];
  let p = cat.find((c) => c.id === n.parentId);
  while (p) {
    out.unshift(p);
    const pid = p.parentId;
    p = cat.find((c) => c.id === pid);
  }
  return out;
}

export const label = (n: CatNode) => n.name || n.desc || "פריט ללא תיאור";
export const pathOf = (cat: CatNode[], n: CatNode) => [...ancestors(cat, n), n].map(label).join(" › ");

/** Price can sit at any level; an item without its own price takes the nearest one above it. */
export function priceOf(cat: CatNode[], n: CatNode): { price: number; unit: CatNode["unit"]; from?: CatNode } {
  for (const x of [n, ...ancestors(cat, n).reverse()])
    if (+(x.price || 0) > 0) return { price: +x.price!, unit: x.unit || "u", from: x === n ? undefined : x };
  return { price: 0, unit: n.unit || "u" };
}

/** Price of a picked item: every level on the way adds its own price (front 1,100 + handle 250 = 1,350).
 *  The unit comes from the deepest level that has a price. */
export function pathPrice(cat: CatNode[], n: CatNode): { price: number; unit: CatNode["unit"] } {
  let price = 0;
  let unit: CatNode["unit"];
  for (const x of [...ancestors(cat, n), n]) {
    const p = +(x.price || 0);
    if (p > 0) { price += p; unit = x.unit || "u"; }
  }
  return { price, unit: unit || n.unit || "u" };
}

/** Quote text: the descriptions written on the levels above (their names never, so "פרזול" or "מגירות"
 *  don't leak in), then the picked item's description, or its name when it has none. */
export function composeDesc(cat: CatNode[], n: CatNode) {
  const parts: string[] = [];
  const push = (v: string) => { if (v && !parts.includes(v)) parts.push(v); };
  // A level above only adds real description text — not a repeat of its own name ("פרזול").
  ancestors(cat, n).forEach((x) => { const d = (x.desc || "").trim(); if (d !== x.name.trim()) push(d); });
  push((n.desc || "").trim() || n.name.trim());
  return parts.join(", ");
}

/** Lines added before the fix above can start with folder names ("פרזול, מגירות, …"): drop those. */
export function tidyLineDesc(l: Line): string {
  if (!l.path || !l.desc) return l.desc;
  const names = l.path.split("›").slice(0, -1).map((s) => s.trim());
  const parts = l.desc.split(",");
  while (parts.length > 1 && names.includes(parts[0].trim())) parts.shift();
  return parts.join(",").trim();
}

/** Quote text when the item has no custom description: its names down the tree. */
export const autoDesc = (cat: CatNode[], n: CatNode) =>
  [...ancestors(cat, n), n].map((x) => x.name.trim()).filter(Boolean).join(", ");

/** One-time tidy on load: earlier versions could leave trailing ", , ," in descriptions. */
export const tidyCat = (cat: CatNode[]) =>
  cat.map((c) => (c.desc && /[,\s]+$/.test(c.desc) ? { ...c, desc: c.desc.replace(/[,\s]+$/, "") } : c));

/** Hardware (the top folder "פרזול") always shows its quantities to the client, whatever the catalog says. */
export const isHardware = (x: CatNode) => !x.parentId && x.name.trim() === "פרזול";
export const showQtyOf = (cat: CatNode[], n: CatNode) => [n, ...ancestors(cat, n)].some((x) => x.showQty || isHardware(x));

export const leafCount = (cat: CatNode[], id: string): number =>
  kids(cat, id).reduce((s, c) => s + (c.folder ? leafCount(cat, c.id) : 1), 0);

export const optPrice = (n: CatNode, o?: CatOption) =>
  o && o.price != null && String(o.price) !== "" ? Number(o.price) : n.price || 0;

export const lineFrom = (cat: CatNode[], n: CatNode, o?: CatOption): Line => {
  const base = composeDesc(cat, n) || pathOf(cat, n);
  const opt = o ? [n.optLabel?.trim(), o.name.trim()].filter(Boolean).join(" ") : "";
  const p = pathPrice(cat, n);
  // Every priced level becomes its own component with its own quantity.
  const parts: LinePart[] = o
    ? []
    : [...ancestors(cat, n), n]
        .filter((x) => +(x.price || 0) > 0)
        .map((x) => ({ id: uid(), name: x.name.trim() || label(x), unit: x.unit || "u", price: +x.price!, qty: 1, showQty: showQtyOf(cat, x) }));
  return {
    id: uid(),
    type: "cat",
    catId: n.id,
    path: pathOf(cat, n) + (o ? ` › ${o.name}` : ""),
    unit: o ? n.unit || "u" : p.unit,
    qty: 1,
    price: o ? optPrice(n, o) : p.price,
    desc: opt ? `${base}, ${opt}` : base,
    showQty: parts.length ? parts.some((p) => p.showQty) : showQtyOf(cat, n),
    ...(parts.length ? { parts } : {}),
  };
};

/** Keeps the tree uniform: an item is a "folder" exactly when it has sub-items.
 *  Older catalogs stored colors as `options` on an item; those become sub-items. */
export function normalizeCat(cat: CatNode[]): CatNode[] {
  let out = [...cat];
  for (const n of cat) {
    if (!n.options?.length) continue;
    const base = n.desc || n.name;
    for (const o of n.options)
      out.push({
        id: o.id, parentId: n.id, name: o.name, folder: false, unit: n.unit, price: optPrice(n, o),
        desc: [base, [n.optLabel?.trim(), o.name.trim()].filter(Boolean).join(" ")].filter(Boolean).join(", "),
      });
    out = out.map((x) => (x.id === n.id ? { ...x, options: undefined, optLabel: undefined } : x));
  }
  const parents = new Set(out.map((x) => x.parentId));
  return out.map((x) => (x.folder === parents.has(x.id) ? x : { ...x, folder: parents.has(x.id) }));
}

export function descendantIds(cat: CatNode[], id: string): string[] {
  return kids(cat, id).flatMap((c) => [c.id, ...descendantIds(cat, c.id)]);
}

/** "What clients say about us" lines for the message that goes with a quote; empty when no links are set. */
export function reviewLines(s: Settings) {
  const links = [
    s.reviewsGoogle?.trim() && `⭐ ביקורות בגוגל: ${s.reviewsGoogle.trim()}`,
    s.reviewsMidrag?.trim() && `⭐ חוות דעת במידרג: ${s.reviewsMidrag.trim()}`,
  ].filter(Boolean) as string[];
  return links.length ? ["מה הלקוחות שלנו אומרים עלינו:", ...links] : [];
}

/** Where a client who got a kitchen can write a review (Google, Bezeq B144). */
export function reviewAskLinks(s: Settings) {
  return [
    s.reviewAskGoogle?.trim() && `גוגל: ${s.reviewAskGoogle.trim()}`,
    s.reviewAskB144?.trim() && `בזק (B144): ${s.reviewAskB144.trim()}`,
  ].filter(Boolean) as string[];
}

/** The review request Erez sends from his WhatsApp after the job; he can edit it before sending. */
export function reviewAskText(q: Quote, s: Settings) {
  const name = (q.client.name || "").trim().split(/\s+/)[0];
  return [
    `שלום${name ? ` ${name}` : ""},`,
    "תודה שבחרתם בנויה מטבחים, היה לי כיף לעבוד איתכם ומקווה שאתם נהנים מהמטבח החדש.",
    "אם אתם מרוצים, אשמח מאוד אם תקדישו דקה ותכתבו כמה מילים. זה עוזר לי מאוד:",
    ...reviewAskLinks(s),
    "",
    "תודה רבה!",
    `${s.owner || "ארז"}, נויה מטבחים`,
  ].join("\n");
}

/** The follow-up message from the settings, filled in for this quote. */
export function followUpText(q: Quote, s: Settings, origin: string) {
  const name = (q.client.name || "").trim().split(/\s+/)[0];
  return (s.followUpText || "")
    .replace(/\{שם\}/g, name)
    .replace(/\{פרויקט\}/g, q.project.trim() ? ` ל${q.project.trim()}` : "")
    .replace(/\{מספר\}/g, qnum(q))
    .replace(/\{קישור\}/g, `${origin}/q/${q.id}`)
    .replace(/\{בעלים\}/g, s.owner || "ארז");
}

/** The plan email (subject and message), sent with the plan's PDF attached. */
export const planSubject = (p: Plan) => `תכנון ${p.title || "מטבח"} - נויה מטבחים`;

export function planMessage(p: Plan, s: Settings, origin = "") {
  return [
    `שלום ${p.client.name || ""},`.replace(" ,", ","),
    "",
    p.clientView === "3d" ? `מצורפת הדמיית תלת-ממד של ${p.title || "המטבח"}.` : `מצורף התכנון של ${p.title || "המטבח"}: שרטוט עם מידות ותמונת תלת-ממד.`,
    ...(origin ? [`אפשר גם לסובב אותו בתלת-ממד כאן: ${origin}/p/${p.id}`] : []),
    "אשמח לשמוע מה דעתך ואם יש מה לשנות.",
    "",
    "בברכה,",
    s.owner,
    "נויה מטבחים",
    s.phone,
  ].join("\n");
}

/** WhatsApp text with the link to the client's plan page (3D to turn around, drawings, no prices). */
export function planWaText(p: Plan, s: Settings, origin: string) {
  const name = (p.client.name || "").trim().split(/\s+/)[0];
  return [
    `שלום${name ? ` ${name}` : ""},`,
    `מצורף התכנון של ${p.title || "המטבח"}. בקישור אפשר לסובב אותו בתלת-ממד${p.clientView === "3d" ? "" : " ולראות את השרטוט עם המידות"}:`,
    `${origin}/p/${p.id}`,
    "אשמח לשמוע מה דעתך ואם יש מה לשנות.",
    "",
    `${s.owner || "ארז"}, נויה מטבחים`,
  ].join("\n");
}

/** The plan pictures the client gets: all those marked, or the single one marked before there could be several. */
export function clientRenders(p?: { shownRender?: string; shownRenders?: string[] } | null): string[] {
  if (!p) return [];
  return p.shownRenders?.length ? p.shownRenders : p.shownRender ? [p.shownRender] : [];
}

/** A WhatsApp chat with this phone, with the text typed in. Not wa.me: its redirect turns ⭐ and other emoji into "�". */
export function waText(phone: string, text: string) {
  let ph = (phone || "").replace(/\D/g, "");
  if (ph.startsWith("0")) ph = "972" + ph.slice(1);
  return `https://api.whatsapp.com/send?${ph ? `phone=${ph}&` : ""}text=${encodeURIComponent(text)}`;
}

export function waLink(q: Quote, settings: Settings, total: number, origin: string) {
  const text =
    `שלום ${q.client.name},\n` +
    `מצורפת הצעת מחיר ${qnum(q)} מנויה מטבחים${q.project ? ` עבור ${q.project}` : ""}.\n` +
    `לצפייה בהצעה ולאישור: ${origin}/q/${q.id}\n\n` +
    (reviewLines(settings).length ? reviewLines(settings).join("\n") + "\n\n" : "") +
    `${settings.owner}, נויה מטבחים`;
  return waText(q.client.phone, text);
}
