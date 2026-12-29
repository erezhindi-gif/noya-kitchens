// The quote connector (MCP) that Erez adds to his Claude account. Claude can read the catalog,
// build draft quotes and look up quotes — it never sends anything to clients.
import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { z } from "zod";
import { calc, defaultCommissions, fdate, lineTotal, markSentFields, money, pathOf, qnum, STATUS_LABEL, todayIL, uid, waLink } from "@/lib/quotes/calc";
import { catalogForPrompt, linesFromDraft } from "@/lib/quotes/agent";
import { addSpend, getData, getLeadFile, getMarketing, getSecrets, putCatalog, putLead, putPlan, putQuote } from "@/lib/quotes/store";
import { CHANNELS, CHANNEL_LABEL } from "@/lib/marketing/channels";
import { monthName, monthRange, per, report } from "@/lib/marketing/report";
import { SOURCE_LABEL, STAGE_LABEL, ago, findPhone, leadStage } from "@/lib/quotes/leads";
import { syncLeads } from "@/lib/quotes/lead-sync";
import { describeLayout, layoutWarnings, normalizeLayout } from "@/lib/quotes/layout";
import { DESIGN_BRIEF } from "@/lib/quotes/design-brief";
import { DEFAULT_RULES, describeTakeoff, planQuantities } from "@/lib/quotes/takeoff";
import { passwordStamp, verifyPayload } from "@/lib/quotes/auth";
import type { CatNode, Lead, Plan, Quote } from "@/lib/quotes/types";
import { MAIL_ERRORS, sendQuoteMail, validEmail } from "@/lib/quotes/send-quote";

export const runtime = "nodejs";
export const maxDuration = 60;

const SITE = process.env.SITE_URL || "https://www.noya-k.co.il";
const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });

const SectionSchema = z.object({
  title: z.string().describe("כותרת החלק, למשל מטבח, ארון קיר, ארון אמבטיה"),
  items: z
    .array(
      z.object({
        catalog_id: z.string().describe("המזהה של הפריט מתוך search_catalog, בדיוק כפי שהוא"),
        quantities: z
          .array(z.number())
          .describe("כמות אחת לכל 'רמה עם מחיר' של הפריט, לפי הסדר: מטרים לרמה למטר, יחידות לרמה ליחידה. כל כמות חייבת להיות כזו שארז אמר במפורש או אישר. אסור להעתיק כמות מרמה אחת לאחרת בלי לשאול"),
        from_plan: z.array(z.string()).optional().describe("כשההצעה נבנית מתכנון: לכל כמות, מאיזו כמות בתכנון היא באה (המפתח מ-plan_takeoff, למשל fronts_m או hw:מגירה), באותו סדר. ריק = לא מהתכנון. ככה ההצעה מתעדכנת כשהתכנון משתנה"),
      })
    )
    .default([]),
  custom_lines: z
    .array(z.object({ description: z.string(), qty: z.number(), price: z.number() }))
    .default([])
    .describe("רק לדבר שארז ציין במפורש עם מחיר ואין לו פריט בקטלוג"),
});

const findQuote = (quotes: Quote[], ref: string) => {
  const r = ref.trim().toLowerCase();
  return quotes.find((q) => qnum(q).toLowerCase() === r || q.id === r);
};

/** The quote as Claude sees it: every line numbered, components with their quantities and prices. */
function describeQuote(q: Quote, d: Awaited<ReturnType<typeof getData>>) {
  const c = calc(q, d.settings, d.pros);
  const unit = (u?: string) => (u === "m" ? "מ׳" : "יח׳");
  const lines = q.lines.map((l, i) => {
    if (l.type === "head") return `[${i + 1}] ## ${l.desc}`;
    const parts = l.parts?.length
      ? " — " + l.parts.map((p) => `${p.name} ${p.qty} ${unit(p.unit)} × ${money(p.price)}`).join(" + ")
      : l.type === "lump" ? ` — מחיר כולל ${money(l.price)}`
      : l.type === "text" ? ""
      : ` — ${l.qty} ${unit(l.unit)} × ${money(l.price)}`;
    return `[${i + 1}] ${l.desc}${parts}${lineTotal(l) ? ` = ${money(lineTotal(l))}` : ""}`;
  });
  const coms = (q.commissions || []).filter((x) => +x.pct > 0).map((x) => `${x.name || "עמלה"} ${x.pct}%`).join(", ");
  return [
    `${qnum(q)} · ${q.client.name} ${q.client.phone}${q.client.email ? ` ${q.client.email}` : ""} · ${q.project} · ${STATUS_LABEL[q.status]}`,
    ...lines,
    q.delivery ? `אספקה: ${q.delivery}` : "",
    `עמלות: ${coms || "אין"} · עלות: ${money(c.base)} · ללקוח לפני מע״מ: ${money(c.price)} · כולל מע״מ: ${money(c.total)}`,
    `קישור: ${SITE}/admin?q=${q.id}`,
  ].filter(Boolean).join("\n");
}

const catRow = (cat: CatNode[], n: CatNode) =>
  `${n.id} | ${pathOf(cat, n)}${n.folder ? " (תיקייה)" : ""}${n.desc ? ` | תיאור: ${n.desc}` : ""}${+(n.price || 0) > 0 ? ` | ${money(+n.price!)} ${n.unit === "m" ? "למטר" : "ליחידה"}` : ""}${n.aliases ? ` | כינויים: ${n.aliases}` : ""}`;

const NodeFields = {
  name: z.string().optional().describe("שם קצר בקטלוג"),
  description: z.string().optional().describe("התיאור שהלקוח רואה בהצעה"),
  unit: z.enum(["m", "u"]).optional().describe("m = למטר, u = ליחידה"),
  price: z.number().optional().describe("מחיר עלות של הרמה הזאת; 0 = בלי מחיר"),
  aliases: z.string().optional().describe("כינויים לחיפוש, מופרדים בפסיק"),
};

const handler = createMcpHandler(
  (server) => {
    server.registerTool(
      "search_catalog",
      {
        title: "חיפוש בקטלוג של נויה מטבחים",
        description:
          "מחזיר את פריטי הקטלוג: מזהה | נתיב | התיאור שנכתב בהצעה | כינויים | רמות עם מחיר. " +
          "חובה להשתמש בו לפני create_quote_draft, כדי לבחור מזהים אמיתיים. אפשר לסנן במילת חיפוש (לפי שם, תיאור או כינוי), או להשאיר ריק לכל הקטלוג.",
        inputSchema: z.object({
          query: z.string().default("").describe("מילת חיפוש, או ריק"),
          full_tree: z.boolean().default(false).describe("true לעריכת הקטלוג: כל הצמתים כולל תיקיות, עם יחידה ומחיר של כל רמה"),
        }),
        annotations: { readOnlyHint: true },
      },
      async ({ query, full_tree }) => {
        const { cat } = await getData();
        const all = full_tree ? cat.map((n) => catRow(cat, n)) : catalogForPrompt(cat).split("\n");
        const q = query.trim().toLowerCase();
        const rows = q ? all.filter((r) => r.toLowerCase().includes(q)) : all;
        return text(rows.length ? rows.join("\n") : `לא נמצאו פריטים עבור "${query}". נסה מילה אחרת או חיפוש ריק לכל הקטלוג.`);
      }
    );

    server.registerTool(
      "create_quote_draft",
      {
        title: "בניית טיוטת הצעת מחיר",
        description:
          "שומר טיוטת הצעה חדשה במערכת של ארז (סטטוס טיוטה, לא נשלחת ללקוח). " +
          "הפריטים חייבים להיות מזהים מ-search_catalog. " +
          "לפני הקריאה: אם לפריט יש כמה 'רמות עם מחיר' (למשל חזית + ידית) וארז נתן כמות רק לחלק מהן, שאל אותו על הכמות החסרה ואל תנחש. " +
          "אם כמה פריטים בקטלוג מתאימים לאותה בקשה, שאל איזה מהם. קרא לכלי רק אחרי שכל הכמויות והבחירות ברורות. " +
          "אחרי השמירה, הצג לארז את הסיכום והקישור, וכל מה שלא נמצא בקטלוג.",
        inputSchema: z.object({
          client_name: z.string(),
          client_phone: z.string().default(""),
          project: z.string().describe("שם כללי לפרויקט, למשל 'דירה ברח׳ הרצל' או 'מטבח'"),
          delivery: z.string().default("").describe("זמן אספקה אם נאמר, למשל 'אספקה 45 ימי עבודה'"),
          notes: z.string().default("").describe("הערות ללקוח, שיופיעו בהצעה"),
          sections: z.array(SectionSchema),
          not_found: z.array(z.string()).default([]).describe("דברים שארז ביקש ואין להם פריט בקטלוג"),
          remove_commission: z.boolean().default(false).describe("true רק אם ארז ביקש במפורש בלי עמלה. אחרת כל הצעה מקבלת את העמלה הקבועה"),
          client_email: z.string().default(""),
          lead_id: z.string().optional().describe("מזהה הפנייה מ-list_leads, כשההצעה נבנית לפנייה"),
          plan_id: z.string().optional().describe("מזהה התכנון (שרטוט ותלת-ממד) מ-list_plans, כשההצעה נבנית מתכנון. השרטוט יוצג ללקוח עם ההצעה"),
        }),
      },
      async (args) => {
        const data = await getData();
        const { lines, notFound } = linesFromDraft(
          { client_name: args.client_name, client_phone: args.client_phone, project: args.project, delivery: args.delivery,
            notes: args.notes, sections: args.sections, not_found: args.not_found },
          data.cat
        );
        const date = todayIL();
        const seq = data.quotes.filter((q) => q.date === date).reduce((m, q) => Math.max(m, q.seq), 0) + 1;
        const q: Quote = {
          id: uid(12), date, seq, status: "draft",
          client: { name: args.client_name, phone: args.client_phone, ...(args.client_email ? { email: args.client_email } : {}) },
          project: args.project, lines, pros: [], round: false,
          commissions: args.remove_commission ? [] : defaultCommissions(data.settings),
          delivery: args.delivery || "אספקה 45 ימי עבודה",
          notes: args.notes,
          internalNotes: notFound.length ? `לא נמצא בקטלוג (להשלים): ${notFound.join(", ")}` : "",
        };
        await putQuote(q);
        const lead = args.lead_id ? data.leads.find((l) => l.id === args.lead_id) : undefined;
        if (lead) await putLead({ ...lead, quoteId: q.id });
        const plan = args.plan_id ? data.plans.find((p) => p.id === args.plan_id) : undefined;
        if (plan) {
          q.planId = plan.id;
          await putQuote(q);
          await putPlan({ ...plan, quoteId: q.id });
        }
        const c = calc(q, data.settings, data.pros);
        return text(
          [
            `נשמרה טיוטה ${qnum(q)} ללקוח ${q.client.name}.`,
            `סה״כ לפני מע״מ: ${money(c.price)} · כולל מע״מ: ${money(c.total)}${q.commissions?.length ? ` · כולל עמלה קבועה ${q.commissions[0].pct}%` : " · בלי עמלה"}.`,
            `שורות: ${lines.filter((l) => l.type !== "head").length}.`,
            notFound.length ? `לא נמצא בקטלוג: ${notFound.join(", ")}.` : "",
            `לפתיחה ועריכה: ${SITE}/admin?q=${q.id}`,
          ].filter(Boolean).join("\n")
        );
      }
    );

    server.registerTool(
      "add_to_quote",
      {
        title: "הוספה להצעה קיימת",
        description:
          "מוסיף פריטים להצעה קיימת (לפי מספר ההצעה). חלק עם אותה כותרת כמו חלק קיים — הפריטים נכנסים לסוף אותו חלק; כותרת חדשה — נפתח חלק חדש בסוף. " +
          "אותם כללים כמו בבנייה: מזהים מ-search_catalog, ולשאול על כמויות חסרות לפני הקריאה. לא ניתן לשנות הצעה שהלקוח כבר אישר.",
        inputSchema: z.object({
          number: z.string().describe("מספר ההצעה, למשל NQ261025-05 (אפשר למצוא עם list_quotes)"),
          sections: z.array(SectionSchema),
          not_found: z.array(z.string()).default([]),
        }),
      },
      async ({ number, sections, not_found }) => {
        const d = await getData();
        const q = findQuote(d.quotes, number);
        if (!q) return text(`לא נמצאה הצעה ${number}.`);
        if (q.status === "approved") return text(`ההצעה ${qnum(q)} כבר אושרה על ידי הלקוח ולא משנים אותה. אפשר לבנות הצעה חדשה.`);
        const missing = [...not_found];
        for (const sec of sections) {
          const { lines, notFound } = linesFromDraft(
            { client_name: "", client_phone: "", project: q.project, delivery: "", notes: "", sections: [sec], not_found: [] },
            d.cat
          );
          missing.push(...notFound);
          const body = lines[0]?.type === "head" ? lines.slice(1) : lines;
          const title = sec.title.trim();
          const headAt = title ? q.lines.findIndex((l) => l.type === "head" && l.desc.trim() === title) : -1;
          if (headAt >= 0) {
            let end = headAt + 1;
            while (end < q.lines.length && q.lines[end].type !== "head") end++;
            q.lines.splice(end, 0, ...body);
          } else if (!title) {
            q.lines.push(...body);
          } else {
            q.lines.push({ id: uid(), type: "head" as const, qty: 1, price: 0, desc: title }, ...body);
          }
        }
        if (missing.length) q.internalNotes = [q.internalNotes, `לא נמצא בקטלוג (להשלים): ${missing.join(", ")}`].filter(Boolean).join("\n");
        await putQuote(q);
        return text(`עודכנה ההצעה.\n${missing.length ? `לא נמצא בקטלוג: ${missing.join(", ")}\n` : ""}${describeQuote(q, d)}`);
      }
    );

    server.registerTool(
      "update_quote",
      {
        title: "עריכת הצעה קיימת",
        description:
          "משנה הצעה קיימת: כמויות של שורה (לפי מספר השורה מ-get_quote), תיאור שורה, הסרת שורות, ופרטי לקוח/פרויקט/אספקה/הערות/עמלה. " +
          "קרא קודם ל-get_quote כדי לדעת את מספרי השורות. אל תנחש כמויות. לא ניתן לשנות הצעה שהלקוח כבר אישר.",
        inputSchema: z.object({
          number: z.string(),
          set_quantities: z
            .array(z.object({ line: z.number().int(), quantities: z.array(z.number()).describe("כמות לכל רכיב בשורה לפי הסדר; לשורה בלי רכיבים — מספר אחד") }))
            .default([]),
          set_descriptions: z.array(z.object({ line: z.number().int(), description: z.string() })).default([]),
          remove_lines: z.array(z.number().int()).default([]).describe("מספרי שורות להסרה"),
          client_name: z.string().optional(),
          client_phone: z.string().optional(),
          project: z.string().optional(),
          delivery: z.string().optional(),
          notes: z.string().optional(),
          commission_pct: z.number().optional().describe("העמלה הקבועה באחוזים; 0 = בלי עמלה"),
        }),
      },
      async (a) => {
        const d = await getData();
        const q = findQuote(d.quotes, a.number);
        if (!q) return text(`לא נמצאה הצעה ${a.number}.`);
        if (q.status === "approved") return text(`ההצעה ${qnum(q)} כבר אושרה על ידי הלקוח ולא משנים אותה.`);
        const bad: number[] = [];
        const at = (n: number) => { const l = q.lines[n - 1]; if (!l) bad.push(n); return l; };
        for (const s of a.set_quantities) {
          const l = at(s.line);
          if (!l) continue;
          if (l.parts?.length) l.parts.forEach((p, i) => { if (s.quantities[i] !== undefined) p.qty = s.quantities[i]; });
          else if (s.quantities[0] !== undefined) l.qty = s.quantities[0];
        }
        for (const s of a.set_descriptions) { const l = at(s.line); if (l) l.desc = s.description; }
        if (a.remove_lines.length) {
          const drop = new Set(a.remove_lines.map((n) => at(n)?.id).filter(Boolean));
          q.lines = q.lines.filter((l) => !drop.has(l.id));
        }
        if (a.client_name !== undefined) q.client.name = a.client_name;
        if (a.client_phone !== undefined) q.client.phone = a.client_phone;
        if (a.project !== undefined) q.project = a.project;
        if (a.delivery !== undefined) q.delivery = a.delivery;
        if (a.notes !== undefined) q.notes = a.notes;
        if (a.commission_pct !== undefined) {
          const rest = (q.commissions || []).slice(1);
          q.commissions = a.commission_pct > 0 ? [{ name: "עמלה קבועה", pct: a.commission_pct }, ...rest] : rest;
        }
        await putQuote(q);
        return text(`${bad.length ? `שים לב: אין שורות במספרים ${bad.join(", ")}.\n` : ""}עודכנה ההצעה.\n${describeQuote(q, d)}`);
      }
    );

    server.registerTool(
      "edit_catalog",
      {
        title: "עריכת הקטלוג",
        description:
          "מוסיף פריטים ותתי-פריטים לקטלוג ומעדכן פריטים קיימים (שם, תיאור, יחידה, מחיר, כינויים). " +
          "קודם search_catalog עם full_tree=true כדי לראות את העץ והמזהים. מחירים רק כפי שארז אמר במפורש — לא מחשבים אחוזים בעצמך אלא אם ביקש. " +
          "לפני הקריאה, הצג לארז בקצרה מה ישתנה ובקש אישור.",
        inputSchema: z.object({
          add: z
            .array(z.object({
              ref: z.string().optional().describe("כינוי זמני, כדי שפריט אחר באותה קריאה יוכל להיות תת-פריט שלו"),
              parent: z.string().describe("מזהה של פריט קיים, ref של פריט שנוסף בקריאה הזאת, או ריק לרמה העליונה"),
              name: z.string(),
              description: NodeFields.description,
              unit: NodeFields.unit,
              price: NodeFields.price,
              aliases: NodeFields.aliases,
              folder: z.boolean().default(false).describe("true לתיקייה מארגנת בלבד, ששמה לא מופיע בהצעה"),
            }))
            .default([]),
          update: z.array(z.object({ id: z.string(), ...NodeFields })).default([]),
        }),
      },
      async ({ add, update }) => {
        const { cat } = await getData();
        const refs = new Map<string, string>();
        const errors: string[] = [];
        const added: CatNode[] = [];
        for (const a of add) {
          const parentId = !a.parent ? "" : refs.get(a.parent) ?? (cat.some((n) => n.id === a.parent) ? a.parent : null);
          if (parentId === null) { errors.push(`"${a.name}": לא נמצא פריט אב ${a.parent}`); continue; }
          const n: CatNode = { id: uid(), parentId, name: a.name.trim(), folder: a.folder };
          if (a.description) n.desc = a.description.trim();
          if (a.price) { n.price = a.price; n.unit = a.unit || "u"; } else if (a.unit) n.unit = a.unit;
          if (a.aliases) n.aliases = a.aliases;
          cat.push(n);
          added.push(n);
          if (a.ref) refs.set(a.ref, n.id);
        }
        const changed: CatNode[] = [];
        for (const u of update) {
          const n = cat.find((x) => x.id === u.id);
          if (!n) { errors.push(`לא נמצא פריט ${u.id}`); continue; }
          if (u.name !== undefined) n.name = u.name.trim();
          if (u.description !== undefined) n.desc = u.description.trim();
          if (u.unit !== undefined) n.unit = u.unit;
          if (u.price !== undefined) { n.price = u.price; if (u.price && !n.unit) n.unit = "u"; }
          if (u.aliases !== undefined) n.aliases = u.aliases;
          changed.push(n);
        }
        if (added.length || changed.length) await putCatalog(cat);
        return text([
          added.length ? "נוספו:\n" + added.map((n) => catRow(cat, n)).join("\n") : "",
          changed.length ? "עודכנו:\n" + changed.map((n) => catRow(cat, n)).join("\n") : "",
          errors.length ? "לא בוצע:\n" + errors.join("\n") : "",
          "הצעות קיימות לא משתנות; המחירים החדשים חלים על פריטים שיתווספו מעכשיו.",
        ].filter(Boolean).join("\n\n"));
      }
    );

    server.registerTool(
      "whatsapp_link",
      {
        title: "קישור וואטסאפ ללקוח",
        description:
          "מחזיר קישור שפותח וואטסאפ אל הלקוח עם הודעה מוכנה וקישור להצעה, ומסמן את ההצעה כנשלחה (מתחיל מעקב). " +
          "קרא רק כשארז ביקש לשלוח. הצג לו את הקישור כקישור ללחיצה — השליחה עצמה היא לחיצה שלו בוואטסאפ.",
        inputSchema: z.object({ number: z.string() }),
      },
      async ({ number }) => {
        const d = await getData();
        const q = findQuote(d.quotes, number);
        if (!q) return text(`לא נמצאה הצעה ${number}.`);
        if (!q.client.phone.replace(/\D/g, "")) return text(`אין טלפון ללקוח בהצעה ${qnum(q)}. בקש מארז את המספר ועדכן עם update_quote.`);
        const c = calc(q, d.settings, d.pros);
        const link = waLink(q, d.settings, c.total, SITE);
        const wasDraft = q.status === "draft";
        markSentFields(q);
        if (wasDraft) await putQuote(q);
        return text(`לשליחה ל${q.client.name}: ${link}\n${wasDraft ? "ההצעה סומנה כנשלחה, תזכורת מעקב בעוד 5 ימים." : `סטטוס: ${STATUS_LABEL[q.status]}.`}`);
      }
    );

    server.registerTool(
      "email_quote",
      {
        title: "שליחת ההצעה במייל עם PDF",
        description:
          "שולח את ההצעה ללקוח מה-Gmail של ארז, עם קובץ ה-PDF מצורף וקישור לאישור. המייל יוצא מיד ונשמר אצל ארז בדואר היוצא. " +
          "לתשובה למייל קיים שבו לקוח ביקש הצעה: מצא את המייל עם כלי ה-Gmail, קח את כתובת השולח ואת הנושא, ושלח עם subject = 'Re: ' + הנושא המקורי. " +
          "לפני הקריאה חובה להציג לארז: אל מי, נושא, ונוסח ההודעה — ולשלוח רק אחרי שאישר במפורש.",
        inputSchema: z.object({
          number: z.string(),
          to: z.string().describe("כתובת המייל של הלקוח"),
          subject: z.string().optional().describe("ריק = 'הצעת מחיר <מספר> - נויה מטבחים'"),
          message: z.string().optional().describe("גוף ההודעה בטקסט רגיל. ריק = נוסח ברירת המחדל עם קישור לאישור"),
          in_reply_to: z.string().optional().describe("Message-ID של המייל המקורי (למשל <abc@mail.gmail.com>), אם ידוע — כדי שהתשובה תשורשר"),
        }),
      },
      async (a) => {
        const d = await getData();
        const q = findQuote(d.quotes, a.number);
        if (!q) return text(`לא נמצאה הצעה ${a.number}.`);
        if (!validEmail(a.to)) return text("כתובת המייל לא תקינה.");
        const r = await sendQuoteMail(q, d.settings, { to: a.to, subject: a.subject, message: a.message, inReplyTo: a.in_reply_to }, SITE);
        if (!r.ok) return text(MAIL_ERRORS[r.error]);
        q.client.email = a.to.trim();
        markSentFields(q);
        await putQuote(q);
        return text(`ההצעה ${qnum(q)} נשלחה ל-${a.to} עם PDF מצורף. סטטוס: ${STATUS_LABEL[q.status]}.`);
      }
    );

    server.registerTool(
      "list_leads",
      {
        title: "פניות שמחכות להצעת מחיר",
        description: "רשימת הפניות (בקשות להצעת מחיר ממייל, וואטסאפ וטלפון) עם מזהה, לקוח, מקור, מתי הגיעה, מה ביקש ואיפה זה עומד. בודק קודם אם נכנסו מיילים חדשים.",
        inputSchema: z.object({ show: z.enum(["waiting", "open", "all"]).default("waiting") }),
        annotations: { readOnlyHint: true },
      },
      async ({ show }) => {
        await syncLeads().catch(() => null);
        const d = await getData();
        const rows = d.leads
          .map((l) => ({ l, s: leadStage(l, d.quotes) }))
          // same tabs as the admin's פניות screen: "open" = no quote yet or a quote not sent yet; once sent it lives under הצעות
          .filter(({ s }) => show === "all" || (show === "waiting" ? s.stage === "waiting" : s.stage === "waiting" || s.stage === "draft"))
          .sort((a, b) => b.l.createdAt.localeCompare(a.l.createdAt))
          .slice(0, 30)
          .map(({ l, s }) =>
            `${l.id} | ${l.name || "ללא שם"} | ${[l.phone, l.email].filter(Boolean).join(" ")} | ${SOURCE_LABEL[l.source]} ${ago(l.createdAt)} | ${s.overdue ? "מחכה מעל יומיים" : STAGE_LABEL[s.stage]}${s.quote ? ` (${qnum(s.quote)})` : ""}${l.files?.length ? ` | 📎 ${l.files.length} קבצים` : ""}\n   ${(l.subject ? l.subject + ": " : "") + l.text.replace(/\s+/g, " ").slice(0, 300)}`
          );
        return text(rows.length ? rows.join("\n") : show === "waiting" ? "אין פניות שמחכות להצעה." : "אין פניות.");
      }
    );

    server.registerTool(
      "lead_files",
      {
        title: "הקבצים של פנייה",
        description: "התמונות והקבצים שהלקוח שלח בפנייה (סקיצה, תוכנית, הצעה ממקום אחר, תמונות של החדר). תמונות חוזרות כתמונה; PDF חוזר כטקסט שחולץ ממנו (לפי עמודים) ועם התמונות שבתוכו. לקרוא כשארז מבקש לתכנן מטבח או לבנות הצעה לפי הקבצים של לקוח. lead_id מ-list_leads.",
        inputSchema: { lead_id: z.string() },
        annotations: { readOnlyHint: true },
      },
      async ({ lead_id }) => {
        const d = await getData();
        const l = d.leads.find((x) => x.id === lead_id);
        if (!l) return text("לא נמצאה פנייה כזו. אפשר לראות את הפניות עם list_leads (show: all).");
        if (!l.files?.length) return text(`בפנייה של ${l.name || "הלקוח"} אין קבצים.`);
        const sharp = (await import("sharp")).default;
        type Part = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
        const parts: Part[] = [{ type: "text", text: `הקבצים בפנייה של ${l.name || "הלקוח"} (${l.files.length}):` }];
        let images = 0;
        const addImage = async (buf: Buffer, raw?: { width: number; height: number; channels: 1 | 2 | 3 | 4 }) => {
          if (images >= 8) return;
          const img = await sharp(buf, raw ? { raw } : {}).rotate().resize(1400, 1400, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 78 }).toBuffer();
          parts.push({ type: "image", data: img.toString("base64"), mimeType: "image/jpeg" });
          images++;
        };
        for (const f of l.files.slice(0, 8)) {
          const file = await getLeadFile(f.id).catch(() => null);
          if (!file) { parts.push({ type: "text", text: `${f.name}: לא נמצא` }); continue; }
          try {
            if (f.type.startsWith("image/")) {
              parts.push({ type: "text", text: `תמונה: ${f.name}` });
              await addImage(file.data);
            } else if (f.type === "application/pdf") {
              const { getDocumentProxy, extractText, extractImages } = await import("unpdf");
              const pdf = await getDocumentProxy(new Uint8Array(file.data));
              const { totalPages, text: pages } = await extractText(pdf, { mergePages: false });
              const body = (pages as string[]).map((t, i) => `--- עמוד ${i + 1} ---\n${t.trim()}`).join("\n").slice(0, 30000);
              parts.push({ type: "text", text: `PDF: ${f.name}, ${totalPages} עמודים. הטקסט שבו (בעברית הסדר יכול לצאת הפוך):\n${body}` });
              for (let p = 1; p <= totalPages && images < 8; p++) {
                for (const im of await extractImages(pdf, p).catch(() => [])) {
                  if (im.width < 200 || im.height < 150) continue;
                  parts.push({ type: "text", text: `תמונה מתוך ${f.name}, עמוד ${p}` });
                  await addImage(Buffer.from(im.data), { width: im.width, height: im.height, channels: im.channels as 1 | 2 | 3 | 4 });
                  if (images >= 8) break;
                }
              }
            } else {
              parts.push({ type: "text", text: `${f.name} (${f.type}): קובץ מסוג שאי אפשר לקרוא כאן. אפשר לפתוח אותו במסך הפניות.` });
            }
          } catch {
            parts.push({ type: "text", text: `${f.name}: לא הצלחתי לקרוא את הקובץ.` });
          }
        }
        parts.push({ type: "text", text: `מסך הפניות: ${SITE}/admin?view=leads` });
        return { content: parts };
      }
    );

    server.registerTool(
      "add_lead",
      {
        title: "הוספת פנייה",
        description:
          "שומר בקשה להצעת מחיר ברשימת הפניות, כדי שלא תישכח. לרוב ארז משתף הודעת וואטסאפ או מכתיב פרטים. " +
          "חלץ שם, טלפון, מייל ומה הלקוח ביקש; מה שלא ידוע — השאר ריק (אל תמציא). אחרי השמירה הצע לבנות לה הצעה.",
        inputSchema: z.object({
          name: z.string().default(""),
          phone: z.string().default(""),
          email: z.string().default(""),
          source: z.enum(["whatsapp", "email", "phone", "site", "other"]).default("whatsapp"),
          request: z.string().describe("מה הלקוח ביקש, במילים שלו ככל האפשר"),
          received: z.string().optional().describe("מתי הגיעה הפנייה, ISO, אם ידוע. ריק = עכשיו"),
          has_files: z.boolean().default(false).describe("true אם ארז שיתף תמונה או קובץ של הלקוח. תאר ב-request מה רואים בהם (מידות, סקיצה, סגנון)"),
          channel: z.enum(CHANNELS).optional().describe(`מאיפה הלקוח שמע על נויה, רק אם ידוע: ${CHANNELS.map((c) => `${c}=${CHANNEL_LABEL[c]}`).join(", ")}`),
        }),
      },
      async (a) => {
        const lead: Lead = {
          id: uid(12),
          createdAt: a.received && !isNaN(Date.parse(a.received)) ? new Date(a.received).toISOString() : new Date().toISOString(),
          source: a.source,
          ...(a.channel ? { channel: a.channel } : {}),
          name: a.name.trim(),
          phone: a.phone.trim() || findPhone(a.request),
          email: a.email.trim(),
          text: a.request.trim(),
        };
        await putLead(lead);
        return text(`נשמרה פנייה מ${lead.name || "לקוח"} (${SOURCE_LABEL[lead.source]}). מזהה: ${lead.id}. היא מופיעה ב"פניות" עד שתיבנה לה הצעה.
לפתיחת מסך הפניות: ${SITE}/admin?view=leads${a.has_files ? "\nאת התמונות והקבצים עצמם מצרפים לפנייה שם, בכפתור 📎 קובץ." : ""}`);
      }
    );

    server.registerTool(
      "set_lead_channel",
      {
        title: "סימון מקור לפנייה",
        description: "רושם מאיפה לקוח שמע על נויה (מודעת גוגל, פרופיל גוגל, המלצה…), לפנייה קיימת. lead_id מתוך list_leads.",
        inputSchema: z.object({ lead_id: z.string(), channel: z.enum(CHANNELS) }),
      },
      async ({ lead_id, channel }) => {
        const d = await getData();
        const l = d.leads.find((x) => x.id === lead_id);
        if (!l) return text("לא נמצאה פנייה כזאת.");
        await putLead({ ...l, channel });
        return text(`נרשם: ${l.name || "הלקוח"} הגיע מ${CHANNEL_LABEL[channel]}.`);
      }
    );

    server.registerTool(
      "add_ad_spend",
      {
        title: "רישום הוצאת פרסום",
        description: "רושם כסף שארז שילם על פרסום (למשל 'גוגל השבוע 280'), כדי שהדוח יחשב עלות לפנייה ולמטבח. רק סכום שארז אמר.",
        inputSchema: z.object({
          channel: z.enum(CHANNELS).describe("gads = מודעות גוגל, meta = מודעות פייסבוק/אינסטגרם, אחרים לפי הצורך"),
          amount: z.number().positive().describe("הסכום בשקלים"),
          date: z.string().optional().describe("YYYY-MM-DD; ריק = היום"),
          note: z.string().default(""),
        }),
      },
      async ({ channel, amount, date, note }) => {
        const day = date && /^\d{4}-\d\d-\d\d$/.test(date) ? date : todayIL();
        await addSpend({ id: uid(12), date: day, channel, amount: Math.round(amount), note: note.slice(0, 200) });
        const m = await getMarketing();
        const month = day.slice(0, 7);
        const sum = m.spends.filter((s) => s.date.startsWith(month) && s.channel === channel).reduce((t, s) => t + s.amount, 0);
        return text(`נרשם: ${money(amount)} על ${CHANNEL_LABEL[channel]} (${fdate(day)}). סה״כ ${CHANNEL_LABEL[channel]} ב${monthName(month)}: ${money(sum)}.`);
      }
    );

    server.registerTool(
      "marketing_report",
      {
        title: "דוח שיווק",
        description: "כמה פניות, הצעות ומטבחים הביא כל מקור, כמה הוצא על פרסום, עלות לפנייה ולמטבח, ביקורים ולחיצות באתר. ל'איך היה החודש?', 'מה עובד?'.",
        inputSchema: z.object({ month: z.string().optional().describe("YYYY-MM; ריק = החודש הנוכחי") }),
        annotations: { readOnlyHint: true },
      },
      async ({ month }) => {
        const mo = month && /^\d{4}-\d\d$/.test(month) ? month : todayIL().slice(0, 7);
        const [d, m] = await Promise.all([getData(), getMarketing()]);
        const r = report(d, m, monthRange(mo));
        const t = r.total;
        const cost = (v: number | null) => (v === null ? "—" : money(v));
        const rows = r.rows.map((x) =>
          `${x.ch === "none" ? "לא סומן מקור" : CHANNEL_LABEL[x.ch]}: הוצאה ${x.spend ? money(x.spend) : "0"} · ביקורים ${x.visits} · חיוג/וואטסאפ ${x.calls + x.wa} · טפסים ${x.forms} · פניות ${x.leads} (עלות לפנייה ${cost(per(x.spend, x.leads))}) · הצעות ${x.sent} · נסגרו ${x.won}${x.revenue ? ` · ${money(x.revenue)}` : ""}`);
        return text([
          `דוח שיווק ${monthName(mo)} · יעד ${m.goal} מטבחים`,
          `סה״כ: פניות ${t.leads} · הצעות ${t.sent} · נסגרו ${t.won} · הכנסה לפני מע״מ ${money(t.revenue)} · הוצאה ${money(t.spend)} · עלות לפנייה ${cost(per(t.spend, t.leads))} · עלות למטבח ${cost(per(t.spend, t.won))}`,
          ...rows,
          r.untaggedLeads.length ? `פניות בלי מקור: ${r.untaggedLeads.map((l) => `${l.name || l.phone} (${l.id})`).join(", ")}` : "",
          `המסך המלא: ${SITE}/admin (לשונית שיווק)`,
        ].filter(Boolean).join("\n"));
      }
    );

    server.registerTool(
      "close_lead",
      {
        title: "סימון פנייה כלא רלוונטית",
        description: "מוציא פנייה מהרשימה של מחכות להצעה (לא לקוח, ספק, כבר טופל). רק כשארז ביקש.",
        inputSchema: z.object({ lead_id: z.string() }),
      },
      async ({ lead_id }) => {
        const d = await getData();
        const l = d.leads.find((x) => x.id === lead_id);
        if (!l) return text("לא נמצאה פנייה כזאת.");
        await putLead({ ...l, closed: true });
        return text(`הפנייה של ${l.name || "הלקוח"} סומנה כלא רלוונטית.`);
      }
    );

    server.registerTool(
      "list_quotes",
      {
        title: "רשימת הצעות המחיר",
        description: "ההצעות האחרונות עם מספר, לקוח, פרויקט, סטטוס וסכום. אפשר לסנן לפי סטטוס או חיפוש חופשי.",
        inputSchema: z.object({
          status: z.enum(["all", "draft", "sent", "approved", "rejected"]).default("all"),
          search: z.string().default(""),
        }),
        annotations: { readOnlyHint: true },
      },
      async ({ status, search }) => {
        const d = await getData();
        const s = search.trim();
        const rows = d.quotes
          .filter((q) => status === "all" || q.status === status)
          .filter((q) => !s || `${q.client.name} ${q.project} ${qnum(q)} ${q.client.phone}`.includes(s))
          .sort((a, b) => qnum(b).localeCompare(qnum(a)))
          .slice(0, 30)
          .map((q) => {
            const c = calc(q, d.settings, d.pros);
            return `${qnum(q)} | ${fdate(q.date)} | ${q.client.name || "ללא שם"} | ${q.project} | ${STATUS_LABEL[q.status]} | ${money(c.price)} לפני מע״מ`;
          });
        return text(rows.length ? rows.join("\n") : "אין הצעות שמתאימות.");
      }
    );

    server.registerTool(
      "get_quote",
      {
        title: "פרטי הצעה",
        description: "כל הפרטים של הצעה אחת לפי המספר שלה (למשל NQ261025-05): שורות ממוספרות [1], [2]…, רכיבים, כמויות, מחירים פנימיים, עמלות וסכומים. מספרי השורות משמשים לעריכה עם update_quote.",
        inputSchema: z.object({ number: z.string().describe("מספר ההצעה, למשל NQ261025-05") }),
        annotations: { readOnlyHint: true },
      },
      async ({ number }) => {
        const d = await getData();
        const q = findQuote(d.quotes, number);
        if (!q) return text(`לא נמצאה הצעה ${number}.`);
        const plan = q.planId ? d.plans.find((p) => p.id === q.planId) : undefined;
        return text(describeQuote(q, d) + (plan ? `\n\nנבנתה מתכנון ${plan.id}:\n${describeLayout(plan.layout)}` : ""));
      }
    );

    const baseUnit = z.object({
      kind: z.enum(["doors", "drawers", "sink", "cooktop", "oven", "dishwasher", "fridge", "tall", "tall_oven", "corner", "gap", "panel", "column", "open"]),
      inside: z.object({ shelves: z.number().optional(), drawers: z.number().optional().describe("מגירות פנימיות"), pull: z.enum(["pantry", "trash"]).optional().describe("מזווה או פח נשלף") }).optional().describe("מה יש בתוך הארון"),
      side: z.enum(["left", "right", "both", "none"]).optional().describe("ריק = אוטומטי: דופן גלויה 2 ס״מ בכל צד שאין בו קיר או ארון. מכריחים או מבטלים רק אם ארז ביקש"),
      glass: z.enum(["clear", "smoked"]).optional().describe("doors: ויטרינה, דלתות זכוכית במסגרת"),
      handleSide: z.enum(["left", "right"]).optional().describe("tall ו-fridge: באיזה צד של הדלת הידית. ריק = אוטומטי: בשתי דלתות גבוהות או בשני מקררים צמודים הידיות נפגשות באמצע, ובדלת בודדת הידית לא בצד של הקיר"),
      fridgeType: z.enum(["standing", "built"]).optional().describe("fridge: built = אינטגרלי מאחורי חזיתות"),
      hob: z.enum(["induction", "gas"]).optional().describe("cooktop: סוג הכיריים"),
      hobW: z.number().optional().describe("cooktop: רוחב הכיריים, למשל 60, 75, 90"),
      sink: z.object({ mount: z.enum(["under", "top"]).optional(), bowls: z.number().optional(), color: z.enum(["steel", "black", "white"]).optional(), faucet: z.enum(["steel", "black", "gold"]).optional() }).optional().describe("sink: סוג הכיור והברז"),
      cornerType: z.enum(["carousel", "pullout", "door"]).optional().describe("corner: דלת על הפס עם קרוסלה, מנגנון לאמנס (pullout) או דלת רגילה, במקום פינה סגורה. הפינה צריכה לפחות עומק ועוד 25"),
      w: z.number().describe("רוחב בס״מ"),
      y: z.number().optional().describe("גובה תחתית הארון מהרצפה בס״מ, רק אם שונה מהשורה"),
      h: z.number().optional().describe("גובה הארון בס״מ, רק אם שונה מהשורה"),
      d: z.number().optional().describe("עומק בס״מ, רק אם שונה מהשורה"),
      splits: z.array(z.number()).optional().describe("panel: גובהי החלקים מלמטה למעלה, למשל [70, 95, 89]; fronts באותו סדר"),
      parts: z.array(z.object({
        kind: z.enum(["doors", "drawers", "lift", "panel", "niche", "oven", "microwave", "coffee"]),
        h: z.number().describe("גובה החלק"),
        n: z.number().optional().describe("דלתות, מגירות או מדפים בנישה"),
        d: z.number().optional().describe("עומק החלק, רק אם שונה מהעמודה"),
        recess: z.number().optional().describe("niche: עומק פנימי מהמסגרת עד הגב, ברירת מחדל 10"),
        frame: z.number().optional().describe("niche: עובי המסגרת, ברירת מחדל 2"),
        tv: z.boolean().optional().describe("niche: מסך טלוויזיה שחור על גב הנישה. הגודל מחושב לבד: הפתח הפנימי פחות tvGap מכל צד"),
        tvGap: z.number().optional().describe("niche: רווח בין המסך למסגרת מכל צד, ברירת מחדל 4"),
      })).optional().describe("column: החלקים מלמטה למעלה; fronts רץ על כל החזיתות של העמודה, מהחלק התחתון"),
      n: z.number().optional().describe("מספר דלתות/מגירות (ב-tall_oven: מספר המגירות מתחת לתנור, 30 ס״מ כל אחת). ריק = ברירת מחדל"),
      color: z.string().optional().describe("צבע משלו לארון או למכשיר: גוון בלורן bl:CODE (למשל bl:ZA02SM, מצא עם bluran_colors), או black/#hex למקרר. ריק = כמו שאר המטבח (מקרר: שחור)"),
      fronts: z.array(z.string()).optional().describe("צבע לכל דלת/מגירה בארון בנפרד (דלתות משמאל לימין, מגירות מלמעלה למטה), למשל [\"\", \"bl:ZA03SM\"] = רק הדלת השנייה בצבע אחר. ריק = כמו הארון"),
    });
    const upperUnit = z.object({
      kind: z.enum(["doors", "lift", "open", "shelf", "hood", "corner", "gap"]),
      hoodType: z.enum(["chimney", "flat"]).optional().describe("hood: עם ארובה או שטוח"),
      inside: z.object({ shelves: z.number().optional(), drawers: z.number().optional().describe("מגירות פנימיות"), pull: z.enum(["pantry", "trash"]).optional().describe("מזווה או פח נשלף") }).optional().describe("מה יש בתוך הארון"),
      side: z.enum(["left", "right", "both"]).optional().describe("פאנל גמר בצד גלוי"),
      glass: z.enum(["clear", "smoked"]).optional().describe("doors: ויטרינה, דלתות זכוכית במסגרת"),

      w: z.number().describe("רוחב בס״מ"),
      n: z.number().optional().describe("מספר דלתות/קלפות/מדפים"),
      d: z.number().optional().describe("עומק הארון בס״מ, רק אם שונה מברירת המחדל של השורה (35 בעליונים, 60 בשורה העליונה)"),
      h: z.number().optional().describe("גובה הארון בס״מ, רק אם שונה מהשורה"),
      y: z.number().optional().describe("גובה תחתית הארון מהרצפה בס״מ, רק אם שונה מהשורה"),
      color: z.string().optional().describe("גוון בלורן משלו לארון העליון: bl:CODE. ריק = כמו העליונים"),
      fronts: z.array(z.string()).optional().describe("גוון לכל דלת/קלפה בנפרד: bl:CODE לכל אחת, ריק = כמו הארון"),
      recess: z.number().optional().describe("open: נישה, עומק פנימי מהמסגרת עד הגב"),
      frame: z.number().optional().describe("open: נישה, עובי המסגרת"),
      tv: z.boolean().optional().describe("open: מסך טלוויזיה שחור על גב הנישה, בגודל הפתח הפנימי פחות tvGap מכל צד"),
      tvGap: z.number().optional().describe("open: רווח בין המסך למסגרת מכל צד, ברירת מחדל 4"),
    });
    server.registerTool(
      "bluran_colors",
      {
        title: "מניפת הגוונים של בלורן",
        description: "גווני החזיתות של בלורן (אקריל PURE, HPL, PL איטליה, ננו, PET, פולימר, פורניר, למיטקס, זכוכית): שם, קוד וקולקציה. חיפוש לפי שם, קוד או קולקציה (למשל שנהב, ZA02, אלון, פורניר). בתכנון משתמשים בערך bl:CODE.",
        inputSchema: { search: z.string().default("") },
      },
      async ({ search }) => {
        const { BLURAN } = await import("@/lib/quotes/bluran");
        const t = search.trim();
        const rows = BLURAN.filter((x) => !t || `${x.name} ${x.code} ${x.group}`.includes(t)).slice(0, 80);
        if (!rows.length) return { content: [{ type: "text" as const, text: "לא נמצא גוון כזה בבלורן" }] };
        return { content: [{ type: "text" as const, text: rows.map((x) => `bl:${x.code} · ${x.name} · ${x.group}`).join("\n") }] };
      }
    );
    server.registerTool(
      "list_plans",
      {
        title: "תכנונים (שרטוט ותלת-ממד)",
        description: "התכנונים האחרונים: מזהה, לקוח, שם, צורה ומידות, ואם כבר נבנתה מהם הצעה. עם plan_id — הפירוט המלא של תכנון אחד.",
        inputSchema: z.object({ plan_id: z.string().optional(), search: z.string().default("") }),
        annotations: { readOnlyHint: true },
      },
      async ({ plan_id, search }) => {
        const d = await getData();
        if (plan_id) {
          const p = d.plans.find((x) => x.id === plan_id);
          if (!p) return text("לא נמצא תכנון כזה.");
          const q = d.quotes.find((x) => x.id === p.quoteId || x.planId === p.id);
          return text(`${p.title} · ${p.client.name || "ללא שם"} ${p.client.phone || ""}\n${describeLayout(p.layout)}${q ? `\nהצעה: ${qnum(q)}` : "\nעוד בלי הצעה"}\n${SITE}/admin?plan=${p.id}`);
        }
        const rows = [...d.plans]
          .filter((p) => !search || `${p.client.name} ${p.client.phone} ${p.title}`.includes(search))
          .sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt))
          .slice(0, 20)
          .map((p) => {
            const q = d.quotes.find((x) => x.id === p.quoteId || x.planId === p.id);
            return `${p.id} | ${p.client.name || "ללא שם"} | ${p.title} | ${p.layout.walls.map((w) => w.length).join("+")} ס״מ${p.layout.island ? " + אי" : ""} | ${q ? `הצעה ${qnum(q)}` : "בלי הצעה"}`;
          });
        return text(rows.length ? rows.join("\n") : "אין תכנונים.");
      }
    );

    server.registerTool(
      "plan_takeoff",
      {
        title: "כמויות מתכנון",
        description: "הכמויות של תכנון, לבניית הצעת מחיר ממנו: מטר רץ לפי שורה, מטר רבוע חזיתות, משטח, סוקל, קרניז, חיפויים ופרזול. במטבח מחיר החזיתות לפי מטר רץ, בארון קיר או קיר טלוויזיה לפי מטר רבוע, ובכל מקרה אחר לפי מה שארז מסביר. מתאימים לפריטי הקטלוג עם search_catalog, ואם לא ברור איזה דגם או חומר, שואלים את ארז שאלה מרוכזת לפני create_quote_draft עם plan_id.",
        inputSchema: { plan_id: z.string() },
        annotations: { readOnlyHint: true },
      },
      async ({ plan_id }) => {
        const d = await getData();
        const p = d.plans.find((x) => x.id === plan_id);
        if (!p) return text("לא נמצא תכנון כזה.");
        const keys = planQuantities(p.layout, { ...DEFAULT_RULES, ...(d.settings.shopRules || {}) }).map((x) => `${x.key} = ${x.value} (${x.label})`).join("\n");
        return text(`${p.title} · ${p.client.name || "ללא שם"}\n${describeTakeoff(p.layout, { ...DEFAULT_RULES, ...(d.settings.shopRules || {}) })}\n\nמפתחות לכמויות (from_plan ב-create_quote_draft, כדי שההצעה תתעדכן כשהתכנון משתנה):\n${keys}\n\nדפי ייצור: ${SITE}/admin/shop/${p.id}`);
      }
    );

    server.registerTool(
      "kitchen_design_brief",
      {
        title: "תכנון אופציות למטבח ממידות חדר",
        description: "לקרוא לפני שמתכננים מטבח ממידות חדר, כשארז מבקש שתתכנן לו או תבנה כמה אופציות. מחזיר את השאלות שחובה לשאול אותו לפני שמתחילים (מדיח, כיריים, מקרר, תנור ועוד), את כללי התכנון, ואיך לשמור ולהציג את האופציות.",
        inputSchema: {},
        annotations: { readOnlyHint: true },
      },
      async () => text(DESIGN_BRIEF)
    );

    server.registerTool(
      "set_kitchen_layout",
      {
        title: "שרטוט ותלת-ממד למטבח",
        description:
          "שומר תכנון מטבח (בלשונית 'תכנונים' במערכת), בס״מ. ממנו נבנים שרטוט בקנה מידה עם קווי מידה ותצוגת תלת-ממד. תכנון נבנה לפני ההצעה; כשהוא מוכן, בונים ממנו הצעה עם create_quote_draft ו-plan_id, והשרטוט מוצג ללקוח עם ההצעה וב-PDF. " +
          "תכנון חדש: בלי plan_id, עם client_name (וטלפון אם ידוע). תיקון תכנון קיים: plan_id מ-list_plans (או מ-get_quote של הצעה שנבנתה ממנו) — שלח את כל התכנון המעודכן, לא רק את השינוי. " +
          "לרוב ארז שולח צילום של סקיצה ידנית: קרא ממנה את אורכי הקירות, את הארונות לפי הסדר ואת הרוחב של כל אחד. " +
          "כל מידה חייבת להגיע מהסקיצה או מארז. אם מידה חסרה או לא קריאה, שאל לפני השמירה (שאלה אחת מרוכזת) — לא מנחשים. היוצא מן הכלל: כשארז מבקש שתתכנן אופציות ממידות חדר, קרא קודם ל-kitchen_design_brief ופעל לפיו; שם מותר לבחור רוחבי ארונות, אבל לא את מידות החדר. " +
          "walls: קיר אחד = מטבח ישר, שניים = ר׳ (הראשי ואז הימני), שלושה = ח׳ (שמאלי, ראשי, ימני). " +
          "ארונות בכל קיר מסודרים משמאל לימין כשעומדים מול הקיר. סכום הרוחבות לא יעלה על אורך הקיר (שטח שנשאר פנוי — gap). " +
          "בפינה שבה הארונות ממשיכים, הקיר שאחרי הפינה מתחיל ב-corner ברוחב עומק הארונות (60 בתחתון, 35 בעליון). " +
          "פינה של ארז היא ארון סגור עם פס חזית בלי ידית בכל צד, למשל פינה 67 על 67 = עומק 60 ועוד פס 7: הקיר שלפני הפינה מסתיים ב-corner 67, והקיר שאחריה מתחיל ב-corner 67. " +
          "tall_oven מלמטה למעלה: מגירות של 30 (n, ברירת מחדל 2), תנור 60, קלפה למיקרו 60 בצבע החזיתות עם ידית בתחתית, ומה שנשאר עד גובה הארון הגבוה — דלת. " +
          "סוגים בתחתון: doors דלתות, drawers מגירות, sink כיור, cooktop כיריים (עם מגירות), oven תנור מתחת למשטח, dishwasher מדיח, fridge מקרר, tall ארון גבוה, tall_oven ארון גבוה עם תנור ומיקרו, corner, gap. " +
          "בעליון: doors, lift קלפה, open מדפים פתוחים, shelf מדף צף (n מדפים, h המרחק שהם תופסים, frame עובי), hood קולט אדים, corner, gap (למשל חלון). בתחתון גם open תא פתוח. " +
          "שתי שורות עליונים: upper היא השורה הרגילה (מ-145, גובה 70, עומק 35), ו-top היא שורה שנייה מעליה ועד התקרה (עומק 60). לכל ארון עליון אפשר לתת d (עומק), h (גובה) ו-y (תחתית מהרצפה) משלו, למשל קלפה בעומק 30 מתחת לשורה בעומק 60. " +
          "צבעים: front/upper הם גווני בלורן בלבד: bl:CODE (חפש עם bluran_colors), אפשר גם לכל ארון color ולכל דלת fronts; counter אחד מ-white_stone beige_stone grey_stone black_stone wood או #hex. ידיות: handles bar = ידית חיצונית (ברירת מחדל), integral = ידית אינטגרלית (חריץ בחזית), none = בלי ידיות. " +
          "גבהים (h) רק אם שונים מהרגיל: משטח 90, סוקל 10, תחתית עליונים 145, גובה עליונים 70, ארון גבוה 220, תקרה 260, עומק 60, ניתוק מהרצפה 0. " +
          "לא רק מטבחים: קיר טלוויזיה או ארון קיר נבנים עם colors.counter \"none\" (בלי משטח), h.plinth 0 (בלי סוקל) ו-h.floorGap (ניתוק מהרצפה, כל הארונות מתחילים ממנו). panel = חיפוי בלי ארון במישור החזיתות, עם splits. column = עמודה ברוחב אחד עם parts מלמטה למעלה: doors, drawers, lift, panel, niche (נישה עם recess ו-frame). לכל ארון בתחתון אפשר גם y, h, d. בעליון open עם n: 0 ו-recess ו-frame הוא נישה. הגובה של כל החלקים ועוד הניתוק לא יעלה על התקרה. " +
          "בכל קיר אפשר לציין מה יש בחדר: openings (חלונות ודלתות), obstacles (עמודים וקורות), points (נקודות מים, ניקוז, חשמל וגז). המערכת מזהירה כשארון מסתיר פתח או נכנס בעמוד. " +
          "כללים של ארז: דלת ברוחב 60 ס״מ לכל היותר, רחב יותר מחלקים לכמה דלתות, ובעליון עד גובה 60 אפשר קלפה רחבה. העומק הוא של גוף הארון, החזית 2 ס״מ נוספת עליו (עומק 60 = 62 עם החזית). בכל צד גלוי שאין בו קיר או ארון מתווספת אוטומטית דופן 2 ס״מ. " +
          "אחרי השמירה הצג לארז את הסיכום ואת האזהרות אם יש, ותן את הקישור לבדיקה.",
        inputSchema: z.object({
          plan_id: z.string().optional().describe("תכנון קיים לעדכון"),
          client_name: z.string().default(""),
          client_phone: z.string().default(""),
          title: z.string().default("").describe("שם התכנון, למשל מטבח או ארון קיר"),
          walls: z.array(z.object({
            length: z.number().describe("אורך הקיר בס״מ"), base: z.array(baseUnit), upper: z.array(upperUnit),
            top: z.array(upperUnit).optional().describe("שורה שנייה של ארונות עליונים, מעל העליונים ועד התקרה (ברירת מחדל: עומק 60, באותו מישור של התחתונים)"),
            off: z.number().optional().describe("כל הארונות בקיר מרוחקים מהקיר, בס״מ (למשל 10 כדי שמקרר עמוק ייכנס). הארונות נשארים בעומק הרגיל, לא מגדילים d. הפינה בקיר שאחריו גדלה באותה מידה: 67 ועוד 10 = 77"),
            openings: z.array(z.object({ kind: z.enum(["window", "door"]), a: z.number().describe("מרחק מהקצה השמאלי של הקיר"), w: z.number(), y: z.number().optional().describe("תחתית מהרצפה: חלון 100, דלת 0 כברירת מחדל"), h: z.number().optional().describe("גובה: חלון 120, דלת 210 כברירת מחדל") })).optional().describe("חלונות ודלתות בקיר"),
            obstacles: z.array(z.object({ kind: z.enum(["column", "beam"]), a: z.number(), w: z.number(), d: z.number().describe("כמה בולט מהקיר"), h: z.number().optional().describe("קורה: גובה מתחת לתקרה, ברירת מחדל 30") })).optional().describe("עמודים וקורות"),
            points: z.array(z.object({ kind: z.enum(["water", "drain", "power", "gas"]), a: z.number(), y: z.number() })).optional().describe("נקודות מים, ניקוז, חשמל וגז: מרחק מהקצה וגובה"),
          })).min(1).max(3),
          island: z.object({ w: z.number(), d: z.number().default(90), gap: z.number().default(110).describe("מעבר פנוי בין ארונות הקיר הראשי לאי"),
            sideGap: z.number().optional().describe("יחד עם align: מעבר פנוי בין הארונות שבצד הזה (או הקיר, אם אין שם ארונות) לבין צד האי. כשארז אומר 'מרווח 120 בין האי לארונות משני הצדדים' במטבח ר׳: gap=120, sideGap=120, align = הצד שבו עומדים ארונות הקיר הניצב. ריק = צמוד לקיר"),
            base: z.array(baseUnit),
            seat: z.number().optional().describe("ישיבה בגב האי, בס״מ: הארונות בעומק d פחות seat בצד החזיתות (הפונה לקיר הראשי), והמשטח בעומק d בולט רק לאחור. בצד החזיתות בליטה רגילה של 2. ריק = בלי ישיבה"),
            plinth: z.string().optional().describe("צבע הסוקל של האי בלבד: גוון בלורן bl:CODE. ריק = כמו הסוקל של המטבח"),
            stoolStyle: z.enum(["wood"]).optional().describe("סגנון הכיסאות: wood = כיסאות עץ כפריים עם משענת. ריק = עגולים על רגל מתכת"),
            legs: z.number().optional().describe("רגל בכל פינה של האי ומסגרת באותו פרופיל בכל דופן, בס״מ, למשל 7. כל דופן בעובי הזה ומחוץ ל-w: אי באורך 220 עם רגליים 7 הוא w 206"),
            backColor: z.string().optional().describe("צבע לחיפוי הגב של האי ולדופן הגלויה שלו: גוון בלורן bl:CODE. רק אם ארז ביקש. ריק = כמו החזיתות. החזיתות עצמן תמיד בצבע המטבח"),
            stools: z.number().optional().describe("מספר כיסאות בר בצד הישיבה, מחולקים שווה לאורך האי"),
            align: z.enum(["left", "right"]).optional().describe("מאיזה צד של הקיר הראשי (כשעומדים מולו) נקבע מקום האי: left או right. בלי sideGap האי צמוד לקיר בצד הזה, ואת זה עושים רק אם ארז ביקש צמוד. עם sideGap האי במרחק הזה מהארונות. ריק = באמצע. ארונות האי מסודרים משמאל לימין כשעומדים מול חזיתות האי (עם הגב לקיר הראשי): הראשון בצד הימני של הקיר הראשי, האחרון בצד השמאלי שלו") }).optional(),
          h: z.object({
            base: z.number().optional(), upperFrom: z.number().optional(), upper: z.number().optional(), tall: z.number().optional(),
            ceiling: z.number().optional(), depth: z.number().optional(), upperDepth: z.number().optional(), topDepth: z.number().optional(),
            plinth: z.number().optional().describe("גובה סוקל, 0 = בלי סוקל"), floorGap: z.number().optional().describe("ניתוק מהרצפה בס״מ"),
          }).optional(),
          colors: z.object({ front: z.string().optional(), upper: z.string().optional(), counter: z.string().optional().describe("white_stone beige_stone grey_stone black_stone wood none (בלי משטח) או #hex"), handles: z.enum(["bar", "integral", "none"]).optional(), modelTall: z.string().optional().describe("שילוב כפרי, יחד עם model: הדגם הזה בדלתות הגבוהות (למשל gauda, מסגרת עם פסים), והשורה העליונה, מגירות נמוכות מ-20 וחזיתות פורניר נשארות חלקות"), model: z.string().optional().describe("דגם החזיתות, פולימר בלורן: klen panama berlin gauda-open acropolis elize angli-light asam asam-hariz boston dror dror-medorag england england-medorag firentze gauda gauda-medorag kan kan-hafuch korfu leeds manchester miconos miconos-vitrina milano napoli nis papa paris pireus porta rockfor roma saloniki sardinia shangrila sizilia sparta toskana tripoli tunis verona. ריק = חלקה. הצבע מקבוצת פולימר בבלורן (bluran_colors)"), grip: z.enum(["front", "black", "alu"]).optional().describe("צבע הידית האינטגרלית: front = בצבע הארון, black = שחור (ברירת מחדל), alu = אלומיניום"), plinth: z.string().optional().describe("צבע הסוקל: bl:CODE או front = כמו החזיתות. ריק = כהה") }).optional(),
          handle: z.object({ style: z.enum(["bar", "knob", "edge"]).optional(), length: z.number().optional(), finish: z.enum(["steel", "black", "gold", "bronze"]).optional() }).optional().describe("דגם הידית כשיש ידיות חיצוניות"),
          lighting: z.object({ underCabinet: z.boolean().optional(), nicheLed: z.boolean().optional(), spots: z.number().optional(), pendants: z.number().optional() }).optional().describe("תאורה: פס לד מתחת לעליונים, לד בנישות, ספוטים בתקרה, תליונים מעל האי"),
          cornice: z.object({ h: z.number().optional().describe("גובה הקרניז"), toCeiling: z.boolean().optional().describe("קרניז עד התקרה"), over: z.number().optional().describe("בליטה, ברירת מחדל 2") }).optional().describe("קרניז מעל הארונות הגבוהים ביותר"),
          props: z.union([z.array(z.object({ kind: z.enum(["coffee", "mixer"]), wall: z.number().describe("מספר הקיר, 0 = הראשון"), a: z.number().describe("מרכז המכשיר, ס״מ מהקצה השמאלי של הקיר") })), z.string()]).optional().describe("מכשירים שעומדים על השיש, רק לתמונה: מכונת קפה ומיקסר"),
          counter: z.object({ over: z.number().optional().describe("בליטת המשטח מעבר לחזיתות, ברירת מחדל 2"), fallLeft: z.boolean().optional().describe("מפל עד הרצפה בקצה השמאלי החופשי"), fallRight: z.boolean().optional().describe("מפל עד הרצפה בקצה הימני החופשי"), splash: z.number().optional().describe("חיפוי קיר מאותה אבן, גובה בס״מ") }).optional(),
          ends: z.object({ left: z.literal("wall").optional(), right: z.literal("wall").optional(), leftLen: z.number().optional(), rightLen: z.number().optional() }).optional().describe("תיחום: קיר ניצב בקצה החופשי של המטבח (שמאל של הקיר הראשון, ימין של האחרון), leftLen/rightLen = אורכו בס״מ. בלי זה הקצה פתוח. רווח בין ארון לקיר: gap בתחילת השורה או קיר ארוך מסכום הארונות"),
        }),
      },
      async ({ plan_id, client_name, client_phone, title, ...raw }) => {
        const d = await getData();
        const layout = normalizeLayout(raw);
        if (!layout) return text("לא התקבלו קירות. צריך לפחות קיר אחד עם אורך.");
        let p: Plan | undefined = plan_id ? d.plans.find((x) => x.id === plan_id) : undefined;
        if (plan_id && !p) return text(`לא נמצא תכנון ${plan_id}. אפשר לראות את התכנונים עם list_plans.`);
        const now = new Date().toISOString();
        if (p) {
          if (p.layout?.tour && !layout.tour) layout.tour = p.layout.tour; // where the tour starts is Erez's own mark
          p = { ...p, layout, ...(title ? { title } : {}), ...(client_name ? { client: { ...p.client, name: client_name, ...(client_phone ? { phone: client_phone } : {}) } } : {}) };
        } else {
          p = { id: uid(12), createdAt: now, title: title || "מטבח", layout, client: { name: client_name, phone: client_phone }, clientView: "3d" };
        }
        await putPlan(p);
        const warns = layoutWarnings(layout);
        const linked = d.quotes.find((x) => x.id === p!.quoteId || x.planId === p!.id);
        return text(
          `נשמר תכנון ${p.title} ל${p.client.name || "לקוח"} (מזהה ${p.id}).\n${describeLayout(layout)}` +
          (warns.length ? `\n\nלתשומת לב:\n- ${warns.join("\n- ")}` : "") +
          `\n\nלבדיקה ותיקון במערכת: ${SITE}/admin?plan=${p.id}` +
          (linked ? `\nמקושר להצעה ${qnum(linked)}; כך הלקוח רואה: ${SITE}/q/${linked.id}` : `\nעוד אין לו הצעה. כשארז רוצה: create_quote_draft עם plan_id=${p.id}.`)
        );
      }
    );
  },
  {
    serverInfo: { name: "noya-quotes", version: "1.23.0" },
    instructions:
      "מערכת הצעות המחיר של נויה מטבחים (ארז). תהליך: 1) search_catalog כדי למצוא את הפריטים. " +
      "2) אם חסרה כמות לרכיב כלשהו (למשל ידית לחזיתות), או שיש כמה פריטים אפשריים, שאל את ארז שאלה אחת מרוכזת עם כל החסרים — לפני שבונים. " +
      "3) create_quote_draft רק כשהכול ברור. אל תנחש כמויות ואל תעתיק כמות בין רכיבים. " +
      "כל טיוטה מקבלת אוטומטית את העמלה הקבועה; remove_commission=true רק אם ארז ביקש במפורש בלי עמלה. " +
      "להוספה להצעה קיימת: add_to_quote. לשינוי כמויות, תיאורים, הסרת שורות או פרטים: get_quote ואז update_quote. לא בונים הצעה חדשה כשארז ביקש לשנות קיימת. אם ארז רוצה לשנות הצעה ולא אמר איזו: list_quotes, הצג לו רשימה ממוספרת קצרה (מספר, לקוח, פרויקט, סכום) ושאל איזו, ורק אחר כך get_quote.  לשליחה ללקוח: whatsapp_link, או email_quote למייל עם PDF (גם כתשובה למייל שבו הלקוח ביקש הצעה) — תמיד אחרי שארז אישר נמען ונוסח. לעריכת הקטלוג (פריטים, תתי-פריטים, מחירים): search_catalog עם full_tree=true ואז edit_catalog, אחרי שארז אישר את השינויים. פניות (בקשות להצעה): כשארז משתף הודעה מלקוח או אומר 'תוסיף פנייה' — add_lead (לא create_quote_draft! פנייה היא לא הצעה; אחרי השמירה תן לארז את הקישור למסך הפניות שהכלי מחזיר). 'מה מחכה?' — list_leads. שרטוט או הדמיה של מטבח (לרוב מצילום של סקיצה ידנית): set_kitchen_layout — נשמר כתכנון בלשונית 'תכנונים', רק עם מידות שמופיעות בסקיצה או שארז אמר. כשארז נותן מידות חדר ומבקש שתתכנן או שתבנה אופציות: קודם kitchen_design_brief, שואלים את השאלות שלו, ורק אחרי התשובות בונים. 'מה התכנונים?' — list_plans. הצעה מתכנון: קודם plan_takeoff בשביל הכמויות, ואז create_quote_draft עם plan_id. כשבונים הצעה לפנייה, העבר lead_id ואת פרטי הלקוח מהפנייה ל-create_quote_draft. שיווק: 'שילמתי על פרסום' — add_ad_spend; 'איך היה החודש?' / 'מה עובד?' — marketing_report; כשידוע מאיפה לקוח שמע עלינו — channel ב-add_lead או set_lead_channel. דבר עם ארז בעברית.",
  }
);

// Only tokens issued by this site's sign-in, for the current password.
const verify = async (_req: Request, token?: string) => {
  if (!token) return undefined;
  const t = await verifyPayload<{ t: string; cid: string; ps: string; exp: number }>(token);
  if (!t || t.t !== "at" || t.ps !== (await passwordStamp(await getSecrets()))) return undefined;
  return { token, clientId: t.cid, scopes: ["quotes"], expiresAt: Math.floor(t.exp / 1000) };
};

const authed = withMcpAuth(handler, verify, { required: true, resourceMetadataPath: "/.well-known/oauth-protected-resource" });
export { authed as GET, authed as POST, authed as DELETE };
