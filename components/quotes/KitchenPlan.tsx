// The to-scale drawing of a kitchen: a front view of each wall and a view from above, with
// measurement lines like a carpenter's drawing. Everything is drawn in centimeters (the SVG viewBox
// is in cm), so proportions are exact at any size. No hooks: renders on the server for the PDF too.
import "./plan.css";
import { polymerDecor, polymerOf, type PolymerModel } from "@/lib/quotes/polymer";
import {
  BASE_LABEL, COUNTER_COLORS, PART_LABEL, POINT_LABEL, beamHeight, handleOf, sidesOf, SIDE_PANEL, FRONT_THICK, openingBox, FRONT_COLORS, baseUnitTop, colorOf, corniceBoxes, columnParts, cornerPart, modelAt, islandEndW, mainWallIndex, crossDepth, standOff, type Stood, counterSpans, counterSpansOver, wallFillers, besideFiller, WALL_FILLER, endWallLen, frontsFrom, hasCounter, heightsOf, islandBox, islandEnds, islandExtras, islandSeat, panelHeights, partsOf, placed, tvSize, drawerHeights, wallSides, tallOvenParts, tallDoors, shelfYs, onCounter, tallHandleRight, sideHandleY, upperBox, wallGeometry, wallName,
  type BaseUnit, type LayoutWall, type KitchenLayout, type LayoutHeights, type UpperRow, type UpperUnit,
  fridgeNiche, FRIDGE_BLACK,
} from "@/lib/quotes/layout";

const INK = "#3a3530";
const LINE = "#6d655c";
const DIM = "#8a5a2b";
const STEEL = "#cfd3d6";
const GLASS = "#2c2c2c";
const GAP = 0.3; // gap between fronts, cm (Erez: 3 mm in all, on every side)

type Ctx = { hl: ReturnType<typeof handleOf>; h: LayoutHeights; top: number; front: string; upper: string; counter: string; handles: boolean; grip: boolean; gripColor?: "front" | "black" | "alu"; model?: PolymerModel; layout: KitchenLayout; f: number; plinth: string };

/** Dark fronts (anthracite, black, walnut…) get light writing on them. */
const isDark = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return ((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114 < 120;
};

/** Erez's rule: with integral handles, the fronts above the fridge line (over the fridge, over the microwave, the uppers
 *  and the top row) and the pantry doors get no grip, they open by push; a bar handle stays where it was */
const push = <S,>(c: Ctx, side: S) => (c.grip ? undefined : side);

/** y in the SVG for a height above the floor */
const Y = (c: Ctx, cm: number) => c.top - cm;

/** r: which front this is, for painting it with a touch (see paintFront) */
function Front({ c, x, y0, w, h, fill, handle, r, glass }: { c: Ctx; x: number; y0: number; w: number; h: number; fill: string; handle?: "top" | "bottom" | "side-l" | "side-r" | "mid"; r?: string; glass?: string }) {
  const g = GAP / 2;
  const rx = x + g, ry = Y(c, y0 + h) + g, rw = Math.max(0.5, w - GAP), rh = Math.max(0.5, h - GAP);
  const hl = Math.min(c.hl.length, rw * 0.9);
  let bar: React.ReactNode = null;
  if (c.grip && handle) {
    // integral handle: a dark grip groove along the front's edge (top for base units, bottom for uppers, the inner side for tall doors)
    const t = 1.4;
    // black by default, aluminum, or the cabinet's own color (shown as a thin outlined groove)
    const gf = c.gripColor === "alu" ? "#b9bcbf" : c.gripColor === "front" ? fill : "#2f2a26";
    const gs = c.gripColor === "front" ? { stroke: "#8b8378", strokeWidth: 0.3 } : {};
    bar = handle === "top" ? <rect x={rx} y={ry} width={rw} height={t} fill={gf} opacity={0.85} {...gs} />
      : handle === "bottom" ? <rect x={rx} y={ry + rh - t} width={rw} height={t} fill={gf} opacity={0.85} {...gs} />
      : <rect x={handle === "side-r" ? rx + rw - t : rx} y={ry} width={t} height={rh} fill={gf} opacity={0.85} {...gs} />;
  } else if (c.handles && handle) {
    if (handle === "top" || handle === "bottom" || handle === "mid") {
      const hy = handle === "top" ? ry + 4 : handle === "bottom" ? ry + rh - 4 : ry + rh / 2;
      bar = c.hl.style === "knob" ? <circle cx={rx + rw / 2} cy={hy} r={1.3} fill={c.hl.hex} />
        : c.hl.style === "edge" ? <line x1={rx} x2={rx + rw} y1={handle === "top" ? ry + 0.8 : ry + rh - 0.8} y2={handle === "top" ? ry + 0.8 : ry + rh - 0.8} stroke={c.hl.hex} strokeWidth={1.2} />
        : <line x1={rx + rw / 2 - hl / 2} x2={rx + rw / 2 + hl / 2} y1={hy} y2={hy} stroke={c.hl.hex} strokeWidth={1.1} strokeLinecap="round" />;
    } else {
      const hx = handle === "side-l" ? rx + 4 : rx + rw - 4;
      const vl = Math.min(30, rh * 0.4);
      bar = <line x1={hx} x2={hx} y1={Y(c, sideHandleY(y0, h)) - vl / 2} y2={Y(c, sideHandleY(y0, h)) + vl / 2} stroke={INK} strokeWidth={1.1} strokeLinecap="round" />;
    }
  }
  return (
    <g data-front={r}>
      <rect x={rx} y={ry} width={rw} height={rh} fill={fill} stroke={LINE} strokeWidth={0.35} />
      {glass && <rect x={rx + 2.5} y={ry + 2.5} width={Math.max(0.5, rw - 5)} height={Math.max(0.5, rh - 5)} fill={glass === "smoked" ? "#8d9499" : "#d7e6ec"} stroke={LINE} strokeWidth={0.3} />}
      {!glass && (() => {
        // the door model: the inner panel's outline and the board lines
        const dec = polymerDecor(modelAt(c.layout, r, h), rw, rh);
        if (!dec) return null;
        return (
          <>
            {dec.inner && <rect x={rx + dec.inner.x} y={ry + dec.inner.y} width={dec.inner.w} height={dec.inner.h} fill={dec.glass ? "#d7e6ec" : "none"} stroke={LINE} strokeWidth={0.4} />}
            {dec.inner2 && <rect x={rx + dec.inner2.x} y={ry + dec.inner2.y} width={dec.inner2.w} height={dec.inner2.h} fill="none" stroke={LINE} strokeWidth={0.25} />}
            {dec.diags.map(([ax, ay, bx, by2], i) => <line key={"dg" + i} x1={rx + ax} y1={ry + ay} x2={rx + bx} y2={ry + by2} stroke={LINE} strokeWidth={Math.min(4, rw / 6)} strokeOpacity={0.25} />)}
            {dec.lines.map((lx, i) => <line key={i} x1={rx + lx} x2={rx + lx} y1={ry + (dec.inner ? dec.inner.y : 0.3)} y2={ry + (dec.inner ? dec.inner.y + dec.inner.h : rh - 0.3)} stroke={LINE} strokeWidth={0.3} />)}
          </>
        );
      })()}
      {bar}
    </g>
  );
}

const Hatch = ({ c, x, y0, w, h }: { c: Ctx; x: number; y0: number; w: number; h: number }) => (
  <rect x={x} y={Y(c, y0 + h)} width={w} height={h} fill="url(#nqp-hatch)" stroke={LINE} strokeWidth={0.35} />
);

/** the carpenter's mark for a corner: a big X over its whole width */
const Cross = ({ c, x, y0, w, h }: { c: Ctx; x: number; y0: number; w: number; h: number }) => (
  <path d={`M${x} ${Y(c, y0 + h)}L${x + w} ${Y(c, y0)}M${x} ${Y(c, y0)}L${x + w} ${Y(c, y0 + h)}`} stroke={INK} strokeWidth={0.6} fill="none" />
);

const Label = ({ c, x, y, t, light }: { c: Ctx; x: number; y: number; t: string; light?: boolean }) => (
  <text x={x} y={y} fontSize={c.f * 0.85} textAnchor="middle" fill={light ? "#fff" : INK} direction="rtl" style={{ fontFamily: "inherit" }}>{t}</text>
);

/** doors side by side; the handle sits on the inner edges */
/** doors side by side; fills = a color per door (left to right), else fill */
function Doors({ c, x, y0, w, h, n, fill, fills = [], at, r, glass }: { c: Ctx; x: number; y0: number; w: number; h: number; n: number; fill: string; fills?: (string | undefined)[]; at?: "top" | "bottom"; r: string; glass?: string }) {
  const dw = w / n;
  return <>{Array.from({ length: n }, (_, i) => <Front key={i} c={c} x={x + i * dw} y0={y0} w={dw} h={h} fill={fills[i] || fill} handle={at} r={`${r}.${i}`} glass={glass} />)}</>;
}
/** fronts one above the other; fills = a color per front (top to bottom), else fill */
function Stack({ c, x, y0, w, h, n, fill, fills = [], handle = "top", r, set = false }: { c: Ctx; x: number; y0: number; w: number; h: number; n: number; fill: string; fills?: (string | undefined)[]; handle?: "top" | "mid" | "bottom" | null; r: string; /** a drawer set: bottom and middle 30, top what is left */ set?: boolean }) {
  // fronts are numbered from the top
  const hs = set ? drawerHeights(n, h) : Array.from({ length: n }, () => h / n);
  let top = y0 + h;
  return <>{hs.slice().reverse().map((dh, i) => { top -= dh; return <Front key={i} c={c} x={x} y0={top} w={w} h={dh} fill={fills[i] || fill} handle={handle ?? undefined} r={`${r}.${i}`} />; })}</>;
}

/** A niche seen from the front: the frame around a recessed back */
function Niche({ c, x, y0, w, h, frame, fill, r, n = 0, label, tv, tvGap }: { c: Ctx; x: number; y0: number; w: number; h: number; frame: number; fill: string; r: string; n?: number; label: string; tv?: boolean; tvGap?: number }) {
  const screen = tv ? tvSize(w, h, frame, tvGap) : null;
  return (
    <g data-front={r}>
      <rect x={x} y={Y(c, y0 + h)} width={w} height={h} fill={fill} stroke={LINE} strokeWidth={0.35} />
      <rect x={x + frame} y={Y(c, y0 + h) + frame} width={Math.max(0.5, w - frame * 2)} height={Math.max(0.5, h - frame * 2)} fill="#d9d3c8" stroke={LINE} strokeWidth={0.35} />
      {Array.from({ length: n }, (_, i) => {
        const yy = Y(c, y0 + (h * (i + 1)) / (n + 1));
        return <line key={i} x1={x + frame} x2={x + w - frame} y1={yy} y2={yy} stroke={LINE} strokeWidth={0.8} />;
      })}
      {screen && <rect x={x + (w - screen.w) / 2} y={Y(c, y0 + h / 2) - screen.h / 2} width={screen.w} height={screen.h} fill="#111" />}
      {(screen || (w >= 15 && h >= 10)) && <Label c={c} x={x + w / 2} y={Y(c, y0 + h / 2)} t={screen ? `טלוויזיה ${cm(screen.w)} על ${cm(screen.h)}` : label} light={!!screen} />}
    </g>
  );
}

/** A unit's own color, and a color per door/drawer, falling back to the kitchen's */
const unitFills = (u: { color?: string; fronts?: string[] }, base: string) => {
  const own = u.color ? colorOf(u.color, FRONT_COLORS, base) : base;
  return { own, parts: (u.fronts || []).map((v) => (v ? colorOf(v, FRONT_COLORS, own) : undefined)) };
};

function BaseShape({ c, u, x, units, index, at }: { c: Ctx; u: BaseUnit; x: number; units: BaseUnit[]; index: number; at: string }) {
  const { h } = c;
  const r = `${at}.base.${index}`;
  const f0 = frontsFrom(h), f1 = h.base - h.counter, fh = f1 - f0;
  const n = partsOf(u.kind, u.w, u.n);
  const { own: fr, parts: pf } = unitFills(u, c.front);
  const plinth = u.y === undefined && h.plinth > 0 ? <rect x={x} y={Y(c, h.plinth)} width={u.w} height={h.plinth} fill={c.plinth} /> : null;
  const mid = x + u.w / 2;
  // a cabinet with its own bottom or height
  const by = u.y ?? f0, bh = u.h ?? (u.kind === "tall" ? h.tall - by : f1 - by);
  switch (u.kind) {
    case "open":
      return <>{plinth}<Niche c={c} x={x} y0={by} w={u.w} h={bh} frame={u.frame ?? 2} fill={fr} r={`${r}.-1`} n={partsOf("open", u.w, u.n)} label="תא פתוח" /></>;
    case "panel": {
      let y = by;
      return <>{plinth}{panelHeights(u, h).map((ph, i) => {
        const front = <Front key={i} c={c} x={x} y0={y} w={u.w} h={ph} fill={pf[i] || fr} r={`${r}.${i}`} />;
        y += ph;
        return front;
      })}</>;
    }
    case "column":
      return (
        <>
          {plinth}
          {columnParts(u, h).map((p, i) => {
            if (p.kind === "niche") return <Niche key={i} c={c} x={x} y0={p.y0} w={u.w} h={p.h} frame={p.frame ?? 2} fill={fr} r={`${r}.-1`} n={p.n} label={`נישה ${cm(p.h)}`} tv={p.tv} tvGap={p.tvGap} />;
            if (p.kind === "oven" || p.kind === "microwave" || p.kind === "coffee") return <g key={i}><Front c={c} x={x} y0={p.y0} w={u.w} h={p.h} fill={GLASS} /><Label c={c} x={mid} y={Y(c, p.y0 + p.h / 2)} t={PART_LABEL[p.kind]} light /></g>;
            if (p.kind === "panel") return <Front key={i} c={c} x={x} y0={p.y0} w={u.w} h={p.h} fill={pf[p.from] || fr} r={`${r}.${p.from}`} />;
            if (p.kind === "doors") return <g key={i}>{Array.from({ length: p.count }, (_, k) => <Front key={k} c={c} x={x + (k * u.w) / p.count} y0={p.y0} w={u.w / p.count} h={p.h} fill={pf[p.from + k] || fr} handle={p.y0 + p.h > 120 ? "bottom" : "top"} r={`${r}.${p.from + k}`} />)}</g>;
            return <g key={i}>{Array.from({ length: p.count }, (_, k) => <Front key={k} c={c} x={x} y0={p.y0 + p.h - ((k + 1) * p.h) / p.count} w={u.w} h={p.h / p.count} fill={pf[p.from + k] || fr} handle={p.y0 + p.h > 120 ? "bottom" : "top"} r={`${r}.${p.from + k}`} />)}</g>;
          })}
        </>
      );
    case "gap":
      return u.w >= 25 ? <Label c={c} x={mid} y={Y(c, h.base / 2)} t="פנוי" /> : null;
    case "corner": {
      // the corner cabinet: the dead square behind the other run is hatched and crossed, at the height of the
      // fronts; the filler strip shows without a handle
      const p = cornerPart(units, index, crossDepth(c.layout, at === "island" ? "island" : Number(at), index));
      const hatchA = index === 0 && units.length > 1 ? 0 : p.filler.w;
      return (
        <>
          {plinth}
          <Hatch c={c} x={x + hatchA} y0={f0} w={u.w - p.filler.w} h={fh} />
          <Cross c={c} x={x + hatchA} y0={f0} w={u.w - p.filler.w} h={fh} />
          {p.filler.w > 0.01 && <Front c={c} x={x + p.filler.a} y0={f0} w={p.filler.w} h={fh} fill={fr} r={`${r}.-1`} handle={u.cornerType ? "top" : undefined} />}
        </>
      );
    }
    case "doors":
    case "sink":
      return <>{plinth}<Doors c={c} x={x} y0={by} w={u.w} h={bh} n={n} fill={fr} fills={pf} at="top" r={r} glass={u.glass} />{u.kind === "sink" && <Label c={c} x={mid} y={Y(c, by + bh / 2)} t={u.sink?.bowls === 2 ? "כיור כפול" : "כיור"} light={isDark(fr)} />}</>;
    case "drawers":
    case "cooktop":
      return <>{plinth}<Stack c={c} x={x} y0={by} w={u.w} h={bh} n={n} fill={fr} fills={pf} r={r} set />{u.kind === "cooktop" && <rect x={x + (u.w - Math.min(u.hobW || u.w - 8, u.w)) / 2} y={Y(c, h.base) - 1.2} width={Math.min(u.hobW || u.w - 8, u.w)} height={1.2} fill={GLASS} />}</>;
    case "dishwasher":
      return <>{plinth}<Front c={c} x={x} y0={f0} w={u.w} h={fh} fill={pf[0] || fr} handle="top" r={`${r}.0`} /><Label c={c} x={mid} y={Y(c, f0 + fh / 2)} t="מדיח" light={isDark(pf[0] || fr)} /></>;
    case "oven": {
      const dr = Math.min(18, fh * 0.25);
      return (
        <>
          {plinth}
          <Front c={c} x={x} y0={f0} w={u.w} h={dr} fill={pf[0] || fr} handle="top" r={`${r}.0`} />
          <Front c={c} x={x} y0={f0 + dr} w={u.w} h={fh - dr} fill={GLASS} />
          <line x1={x + 6} x2={x + u.w - 6} y1={Y(c, f1 - 5)} y2={Y(c, f1 - 5)} stroke={STEEL} strokeWidth={1.2} />
          <Label c={c} x={mid} y={Y(c, f0 + dr + (fh - dr) / 2)} t="תנור" light />
        </>
      );
    }
    case "fridge": {
      const built = u.fridgeType === "built";
      const body = built ? fr : colorOf(u.color || FRIDGE_BLACK, FRONT_COLORS, STEEL);
      // a standing fridge: black, 192 high, a cabinet above it up to the tall cabinets (Erez's standard)
      const nn = fridgeNiche(u, h);
      const fx = x, fw = built ? u.w : nn.inner, fh = built ? h.tall : nn.fh;
      const freezer = fh * 0.36, gx = tallHandleRight(c.layout, at === "island" ? "island" : Number(at), index) ? fx + fw - 5 : fx + 5;
      return (
        <>
          {!built && nn.over && <Front c={c} x={fx} y0={nn.over.y0} w={fw} h={nn.over.hh} fill={pf[0] || fr} handle={push(c, "bottom" as const)} r={`${r}.0`} />}
          <rect data-front={`${r}.-1`} x={fx + 0.3} y={Y(c, fh)} width={fw - 0.6} height={fh} fill={body} stroke={LINE} strokeWidth={0.35} />
          <line x1={fx + 0.3} x2={fx + fw - 0.3} y1={Y(c, freezer)} y2={Y(c, freezer)} stroke={LINE} strokeWidth={0.5} />
          <line x1={gx} x2={gx} y1={Y(c, freezer + 45)} y2={Y(c, freezer + 10)} stroke="#8b9094" strokeWidth={1.4} strokeLinecap="round" />
          <line x1={gx} x2={gx} y1={Y(c, freezer - 10)} y2={Y(c, freezer - 40)} stroke="#8b9094" strokeWidth={1.4} strokeLinecap="round" />
          <Label c={c} x={mid} y={Y(c, fh * 0.65)} t={built ? "מקרר" : `מקרר ${fh}`} light={isDark(body)} />
        </>
      );
    }
    case "tall": {
      // doors up to the fridge line and above it; fronts are numbered from the top
      const ds = tallDoors(u, h);
      let yy = by;
      return <>{plinth}{ds.map((dh, i) => { const y = yy; yy += dh; const k = ds.length - 1 - i; return <Front key={i} c={c} x={x} y0={y} w={u.w} h={dh} fill={pf[k] || fr} handle={push(c, ds.length === 2 && i === 1 ? "bottom" : tallHandleRight(c.layout, at === "island" ? "island" : Number(at), index) ? "side-r" : "side-l")} r={`${r}.${k}`} />; })}</>;
    }
    case "tall_oven": {
      const t = tallOvenParts(u, h);
      return (
        <>
          {plinth}
          <Stack c={c} x={x} y0={t.d0} w={u.w} h={t.d1 - t.d0} n={t.drawers} fill={fr} fills={pf.slice(0, t.drawers)} r={r} />
          <Front c={c} x={x} y0={t.d1} w={u.w} h={t.o1 - t.d1} fill={GLASS} />
          <Label c={c} x={mid} y={Y(c, (t.d1 + t.o1) / 2)} t="תנור" light />
          {t.m1 > t.o1 + 2 && <Front c={c} x={x} y0={t.o1} w={u.w} h={t.m1 - t.o1} fill={pf[t.drawers] || fr} handle="bottom" r={`${r}.${t.drawers}`} />}
          {t.m1 > t.o1 + 2 && <Label c={c} x={mid} y={Y(c, (t.o1 + t.m1) / 2)} t="מיקרו" light={isDark(pf[t.drawers] || fr)} />}
          {t.rest && <Front c={c} x={x} y0={t.m1} w={u.w} h={h.tall - t.m1} fill={pf[t.drawers + 1] || fr} handle={push(c, "bottom" as const)} r={`${r}.${t.drawers + 1}`} />}
        </>
      );
    }
  }
}

function UpperShape({ c, u, x, row, depthTag, r }: { c: Ctx; u: UpperUnit; x: number; row: UpperRow; depthTag: boolean; r: string }) {
  const { y0, hh: uh, d } = upperBox(u, c.h, row);
  const n = partsOf(u.kind, u.w, u.n, true);
  const shape = upperFront(c, u, x, y0, uh, n, r);
  // when depths differ on a wall, each cabinet says how deep it is
  // (a thin board has no room for a label)
  if (!shape || !depthTag || u.kind === "hood" || u.kind === "corner" || u.w < 15 || uh < 10) return shape;
  return (
    <g>
      {shape}
      <text x={x + u.w / 2} y={Y(c, y0 + uh / 2) + c.f * 0.3} fontSize={c.f * 0.7} textAnchor="middle" fill={u.kind === "open" ? INK : isDark(u.color ? colorOf(u.color, FRONT_COLORS, c.upper) : c.upper) ? "#f3efe8" : DIM} direction="rtl">עומק {cm((u as Stood).own ?? d)}</text>
    </g>
  );
}

function upperFront(c: Ctx, u: UpperUnit, x: number, y0: number, uh: number, n: number, r: string) {
  const { own: fu, parts: pf } = unitFills(u, c.upper);
  switch (u.kind) {
    case "gap":
      return null;
    case "corner":
      return <><Hatch c={c} x={x} y0={y0} w={u.w} h={uh} /><Cross c={c} x={x} y0={y0} w={u.w} h={uh} /></>;
    case "doors":
      return <Doors c={c} x={x} y0={y0} w={u.w} h={uh} n={n} fill={fu} fills={pf} at={push(c, "bottom" as const)} r={r} glass={u.glass} />;
    case "shelf":
      return <g>{Array.from({ length: n }, (_, i) => <rect key={i} data-front={`${r}.-1`} x={x + 0.3} y={Y(c, y0 + (uh * i) / n + (u.frame ?? 4))} width={u.w - 0.6} height={u.frame ?? 4} fill={fu} stroke={LINE} strokeWidth={0.35} />)}</g>;
    case "lift":
      return <Stack c={c} x={x} y0={y0} w={u.w} h={uh} n={n} fill={fu} fills={pf} handle={push(c, "bottom" as const) ?? null} r={r} />;
    case "open":
      if (u.recess || u.frame) return <Niche c={c} x={x} y0={y0} w={u.w} h={uh} frame={u.frame ?? 2} fill={fu} r={`${r}.-1`} n={n} label={`נישה ${cm(uh)}`} tv={u.tv} tvGap={u.tvGap} />;
      return (
        <g>
          <rect x={x + 0.3} y={Y(c, y0 + uh)} width={u.w - 0.6} height={uh} fill={u.color ? colorOf(u.color, FRONT_COLORS, "#e9e4da") : "#e9e4da"} stroke={LINE} strokeWidth={0.6} />
          {shelfYs(uh, n, onCounter(y0, c.h)).map((sy, i) => {
            const yy = Y(c, y0 + sy);
            return <line key={i} x1={x + 0.3} x2={x + u.w - 0.3} y1={yy} y2={yy} stroke={LINE} strokeWidth={0.8} />;
          })}
        </g>
      );
    case "hood": {
      if (u.hoodType === "flat") return <rect x={x + 1} y={Y(c, y0 + 12)} width={u.w - 2} height={12} fill={STEEL} stroke={LINE} strokeWidth={0.35} />;
      const cw = Math.min(30, u.w * 0.4);
      const canopy = 14;
      return (
        <g>
          <rect x={x + u.w / 2 - cw / 2} y={Y(c, c.top - 2)} width={cw} height={c.top - 2 - (y0 + canopy)} fill={STEEL} stroke={LINE} strokeWidth={0.35} />
          <polygon points={`${x + 1},${Y(c, y0)} ${x + u.w - 1},${Y(c, y0)} ${x + u.w / 2 + cw / 2 + 2},${Y(c, y0 + canopy)} ${x + u.w / 2 - cw / 2 - 2},${Y(c, y0 + canopy)}`} fill={STEEL} stroke={LINE} strokeWidth={0.35} />
        </g>
      );
    }
  }
}

/* ---------- measurement lines ---------- */
function HDim({ c, x0, x1, y, t }: { c: Ctx; x0: number; x1: number; y: number; t: string }) {
  const k = c.f * 0.35;
  return (
    <g stroke={DIM} strokeWidth={0.35}>
      <line x1={x0} x2={x1} y1={y} y2={y} />
      <line x1={x0 - k} x2={x0 + k} y1={y + k} y2={y - k} />
      <line x1={x1 - k} x2={x1 + k} y1={y + k} y2={y - k} />
      {x1 - x0 > c.f * 1.1 && <text x={(x0 + x1) / 2} y={y - c.f * 0.3} fontSize={c.f * 0.8} textAnchor="middle" fill={DIM} stroke="none">{t}</text>}
    </g>
  );
}
function VDim({ c, x, y0, y1, t }: { c: Ctx; x: number; y0: number; y1: number; t: string }) {
  const k = c.f * 0.35;
  const a = Y(c, y0), b = Y(c, y1);
  return (
    <g stroke={DIM} strokeWidth={0.35}>
      <line x1={x} x2={x} y1={a} y2={b} />
      <line x1={x - k} x2={x + k} y1={a + k} y2={a - k} />
      <line x1={x - k} x2={x + k} y1={b + k} y2={b - k} />
      {Math.abs(y1 - y0) > c.f * 1.1 && (
        <text x={x - c.f * 0.3} y={(a + b) / 2} fontSize={c.f * 0.8} textAnchor="middle" fill={DIM} stroke="none" transform={`rotate(-90 ${x - c.f * 0.3} ${(a + b) / 2})`}>{t}</text>
      )}
    </g>
  );
}
const cm = (v: number) => String(Math.round(v * 10) / 10);

function ctxOf(l: KitchenLayout, length: number): Ctx {
  const h = heightsOf(l);
  const front = colorOf(l.colors?.front, FRONT_COLORS, FRONT_COLORS.white.hex);
  return {
    layout: l,
    h,
    top: 0,
    front,
    upper: colorOf(l.colors?.upper || l.colors?.front, FRONT_COLORS, front),
    counter: colorOf(l.colors?.counter, COUNTER_COLORS, COUNTER_COLORS.white_stone.hex),
    handles: !l.colors?.handles || l.colors.handles === "bar",
    hl: handleOf(l),
    grip: l.colors?.handles === "integral",
    gripColor: l.colors?.grip,
    model: polymerOf(l.colors?.model),
    plinth: !l.colors?.plinth ? "#5b544d" : l.colors.plinth === "front" ? front : colorOf(l.colors.plinth, FRONT_COLORS, "#5b544d"),
    f: Math.min(11, Math.max(6, length * 0.024)),
  };
}

/** Front view of one run of cabinets (a wall, or the island). */
export function Elevation({ layout, title, length, base, upper, top = [], island = false, at, wallL = false, wallR = false, wall, fallL = false, fallR = false }: { layout: KitchenLayout; title: string; length: number; base: BaseUnit[]; upper: UpperUnit[]; top?: UpperUnit[]; island?: boolean; at: string; /** a wall stands across this end */ wallL?: boolean; wallR?: boolean; /** what the room has on this wall */ wall?: LayoutWall; /** the counter runs down to the floor at this end */ fallL?: boolean; fallR?: boolean }) {
  const depthTag = top.some((u) => u.kind !== "gap") || upper.some((u) => u.d !== undefined) || top.some((u) => u.d !== undefined);
  const real = layout;
  layout = standOff(layout);
  const stoodWall = layout !== real && !island ? layout.walls[Number(at)] : undefined;
  if (stoodWall) { base = stoodWall.base; upper = stoodWall.upper; top = stoodWall.top || []; }
  const c = ctxOf(layout, length);
  if (island && layout.island?.plinth) c.plinth = colorOf(layout.island.plinth, FRONT_COLORS, c.plinth);
  const { h } = c;
  const splash = island || !hasCounter(layout) ? 0 : layout.counter?.splash || 0;
  const hasUpper = upper.some((u) => u.kind !== "gap");
  const hasTop = top.some((u) => u.kind !== "gap");
  const reach = (us: UpperUnit[], row: UpperRow) => us.filter((u) => u.kind !== "gap").map((u) => { const b = upperBox(u, h, row); return b.y0 + b.hh; });
  const highest = Math.max(0, ...reach(upper, "upper"), ...reach(top, "top"));
  const hasTall = base.some((u) => ["fridge", "tall", "tall_oven"].includes(u.kind));
  const baseReach = Math.max(0, ...base.map((u) => baseUnitTop(u, h)));
  const hasHood = upper.some((u) => u.kind === "hood");
  const free = !hasCounter(layout); // a wall unit, not a kitchen: only as high as its cabinets
  const roomTop = Math.max(0, ...(wall?.openings || []).map((o) => openingBox(o).y + openingBox(o).h), (wall?.obstacles?.length ? h.ceiling : 0));
  const shownTop = island ? h.base + 2 : roomTop && !free ? Math.min(h.ceiling, Math.max(h.base + 30, baseReach, roomTop, hasUpper || hasTop ? highest : 0, hasTall ? h.tall + 10 : 0)) : free ? Math.min(h.ceiling, Math.max(baseReach, hasUpper || hasTop ? highest : 0)) : Math.min(h.ceiling, Math.max(h.base + 30, baseReach, hasUpper || hasTop ? highest + (hasHood && !hasTop ? 30 : hasTop ? 0 : 10) : 0, hasTall ? h.tall + 10 : 0));
  c.top = shownTop;
  const f = c.f;
  const left = f * (hasTall ? 4.6 : 3.2), right = f * 1.2, topPad = f * (hasTop ? 3 : 1.6), bottom = f * 4.4;
  const vb = `${-left} ${-topPad} ${length + left + right} ${shownTop + topPad + bottom}`;
  const pb = placed(base), pu = placed(upper), pt = placed(top);
  const drawn = <U extends UpperUnit & { a: number }>(u: U, row: UpperRow, i: number) => (!island && Number.isFinite(Number(at)) ? besideFiller(layout, Number(at), row, i, u) : u);
  const spans = counterSpansOver(layout, at === "island" ? "island" : Number(at), base, h.depth);
  return (
    <figure className="nqp-fig">
      <figcaption>{title} · {cm(length)} ס״מ</figcaption>
      <svg viewBox={vb} className="nqp-svg" role="img" aria-label={`${title}, חזית בקנה מידה`} style={{ fontFamily: "inherit" }}>
        <defs>
          <pattern id="nqp-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="6" height="6" fill="#efebe4" />
            <line x1="0" y1="0" x2="0" y2="6" stroke="#c9c0b4" strokeWidth="1.2" />
          </pattern>
        </defs>
        {!island && <rect x={0} y={0} width={length} height={shownTop} fill="#f8f6f2" />}
        {island && !!layout.island?.legs && [islandEnds(layout).start ? -layout.island.legs : null, islandEnds(layout).end ? length : null].map((x) => x === null ? null
          : <rect key={"lg" + x} x={x} y={Y(c, h.base - h.counter)} width={layout.island!.legs} height={h.base - h.counter} fill={colorOf(layout.island!.backColor || layout.colors?.front, FRONT_COLORS, FRONT_COLORS.white.hex)} stroke={INK} strokeWidth={0.5} />)}
        {(wall?.openings || []).map((o, i) => {
          const b = openingBox(o), y1 = Math.min(shownTop, b.y + b.h);
          return (
            <g key={"o" + i}>
              <rect x={o.a} y={Y(c, y1)} width={o.w} height={y1 - b.y} fill={o.kind === "window" ? "#dbe9f2" : "#ece6da"} stroke={INK} strokeWidth={0.6} />
              {o.kind === "door" && <line x1={o.a} x2={o.a + o.w} y1={Y(c, b.y)} y2={Y(c, y1)} stroke={LINE} strokeWidth={0.4} strokeDasharray="3 2" />}
              {o.kind === "window" && <line x1={o.a + o.w / 2} x2={o.a + o.w / 2} y1={Y(c, y1)} y2={Y(c, b.y)} stroke={INK} strokeWidth={0.4} />}
              <text x={o.a + o.w / 2} y={Y(c, y1) + f * 0.9} fontSize={f * 0.7} textAnchor="middle" fill={INK} direction="rtl">{o.kind === "door" ? "דלת" : "חלון"} {cm(o.w)}</text>
            </g>
          );
        })}
        {(wall?.obstacles || []).map((o, i) => o.kind === "column"
          ? <rect key={"ob" + i} x={o.a} y={0} width={o.w} height={shownTop} fill="url(#nqp-hatch)" stroke={INK} strokeWidth={0.8} />
          : <rect key={"ob" + i} x={o.a} y={Y(c, h.ceiling)} width={o.w} height={Math.max(0, h.ceiling >= shownTop ? beamHeight(o) - (h.ceiling - shownTop) : beamHeight(o))} fill="url(#nqp-hatch)" stroke={INK} strokeWidth={0.8} />)}
        {pu.map((u0, i) => { const u = drawn(u0, "upper", i); return <UpperShape key={"u" + i} c={c} u={u} x={u.a} row="upper" depthTag={depthTag} r={`${at}.upper.${i}`} />; })}
        {pt.map((u0, i) => { const u = drawn(u0, "top", i); return <UpperShape key={"t" + i} c={c} u={u} x={u.a} row="top" depthTag={depthTag} r={`${at}.top.${i}`} />; })}
        {pb.map((u, i) => <BaseShape key={"b" + i} c={c} u={u} x={u.a} units={base} index={i} at={at} />)}
        {!island && corniceBoxes(layout, { length, base, upper, top }).map((b, i) => <rect key={"cn" + i} x={b.a} y={Y(c, Math.min(shownTop, b.y + b.h))} width={b.w} height={Math.max(0, Math.min(shownTop, b.y + b.h) - b.y)} fill={c.front} stroke={LINE} strokeWidth={0.4} />)}
        {!island && wall && Number.isFinite(Number(at)) && wallFillers(layout, Number(at)).map((f, i) => (
          <rect key={"wf" + i} x={f.x} y={Y(c, f.y1)} width={WALL_FILLER} height={f.y1 - f.y0} fill={f.color ? colorOf(f.color, FRONT_COLORS, c.front) : c.front} stroke={INK} strokeWidth={0.5} />
        ))}
        {(["base", "upper", "top"] as const).flatMap((row) => (row === "base" ? pb : row === "upper" ? pu : pt).flatMap((u, i) => {
          const s = sidesOf(layout, at === "island" ? "island" : Number(at), row, i);
          if (!s.left && !s.right) return [];
          const bu = u as BaseUnit, b = row === "base" ? null : upperBox(u as UpperUnit, h, row);
          const y0 = b ? b.y0 : bu.y === undefined ? 0 : bu.y, y1 = b ? b.y0 + b.hh : baseUnitTop(bu, h) - (["doors", "drawers", "sink", "cooktop", "dishwasher"].includes(u.kind) && bu.h === undefined ? h.counter : 0);
          const fr = u.color ? colorOf(u.color, FRONT_COLORS, c.front) : c.front;
          // beside a lower unit the panel starts on the counter, not at the floor
          const sideList: [number, number | undefined, number | undefined][] = [];
          if (s.left) sideList.push([u.a - SIDE_PANEL, s.leftFrom, s.leftTo]);
          if (s.right) sideList.push([u.a + u.w, s.rightFrom, s.rightTo]);
          const caps = [s.left ? s.leftCap : undefined, s.right ? s.rightCap : undefined].filter((x): x is NonNullable<typeof x> => !!x);
          return [
            ...sideList.map(([sx, from, to]) => { const yb = Math.max(y0, from ?? y0), yt = Math.min(y1, to ?? y1); return <rect key={`sd${row}${i}-${sx}`} x={sx} y={Y(c, yt)} width={SIDE_PANEL} height={Math.max(0, yt - yb)} fill={fr} stroke={INK} strokeWidth={0.5} />; }),
            // the panel's turn under the full-depth cabinet beside it
            ...caps.map((cp, k) => <rect key={`cap${row}${i}-${k}`} x={cp.a} y={Y(c, cp.y)} width={cp.b - cp.a} height={SIDE_PANEL} fill={fr} stroke={INK} strokeWidth={0.5} />),
          ];
        }))}
        {splash > 0 && spans.map((s, i) => <rect key={"sp" + i} x={s.a} y={Y(c, h.base + splash)} width={s.w} height={splash} fill={c.counter} stroke={LINE} strokeWidth={0.3} opacity={0.8} />)}
        {spans.map((s, i) => <rect key={"c" + i} x={s.a} y={Y(c, h.base)} width={s.w} height={h.counter} fill={c.counter} stroke={LINE} strokeWidth={0.4} />)}
        {spans.length > 0 && fallL && <rect x={spans[0].a - h.counter} y={Y(c, h.base)} width={h.counter} height={h.base} fill={c.counter} stroke={LINE} strokeWidth={0.4} />}
        {spans.length > 0 && fallR && <rect x={spans[spans.length - 1].a + spans[spans.length - 1].w} y={Y(c, h.base)} width={h.counter} height={h.base} fill={c.counter} stroke={LINE} strokeWidth={0.4} />}
        {(wall?.points || []).map((o, i) => (
          <g key={"pt" + i}>
            <circle cx={o.a} cy={Y(c, o.y)} r={f * 0.45} fill={o.kind === "water" ? "#2c6fbb" : o.kind === "drain" ? "#6b7280" : o.kind === "gas" ? "#c2410c" : "#ca8a04"} stroke="#fff" strokeWidth={0.5} />
            <text x={o.a} y={Y(c, o.y) - f * 0.6} fontSize={f * 0.65} textAnchor="middle" fill={INK} direction="rtl">{POINT_LABEL[o.kind]}</text>
          </g>
        ))}
        <line x1={-left * 0.3} x2={length + right * 0.6} y1={shownTop} y2={shownTop} stroke={INK} strokeWidth={1} />
        <line x1={0} x2={0} y1={0} y2={shownTop} stroke={wallL ? "#5b544d" : "#b9b1a6"} strokeWidth={wallL ? 3 : 0.6} />
        <line x1={length} x2={length} y1={0} y2={shownTop} stroke={wallR ? "#5b544d" : "#b9b1a6"} strokeWidth={wallR ? 3 : 0.6} />

        {/* widths of the base units, then the whole wall */}
        {pb.flatMap((u, i) => {
          // the 2 cm wall filler gets its own dimension, the cabinet the rest
          const ws = !island && Number.isFinite(Number(at)) ? wallSides(layout, Number(at), "base", i) : { left: false, right: false };
          const a0 = u.a + (ws.left ? WALL_FILLER : 0), a1 = u.a + u.w - (ws.right ? WALL_FILLER : 0), yy = shownTop + f * 1.7;
          return [
            ...(ws.left ? [<HDim key={"dfl" + i} c={c} x0={u.a} x1={a0} y={yy} t={cm(WALL_FILLER)} />] : []),
            <HDim key={"db" + i} c={c} x0={a0} x1={a1} y={yy} t={cm(a1 - a0)} />,
            ...(ws.right ? [<HDim key={"dfr" + i} c={c} x0={a1} x1={u.a + u.w} y={yy} t={cm(WALL_FILLER)} />] : []),
          ];
        })}
        <HDim c={c} x0={0} x1={length} y={shownTop + f * 3.6} t={cm(length)} />
        {/* upper widths in the free space between the counter and the uppers; the top row's above it */}
        {hasUpper && pu.map((u, i) => u.kind === "gap" ? null : <HDim key={"du" + i} c={c} x0={u.a} x1={u.a + u.w} y={Y(c, h.upperFrom) + f * (depthTag ? 2.2 : 1.4)} t={cm(u.w)} />)}
        {hasTop && pt.map((u, i) => u.kind === "gap" ? null : <HDim key={"dt" + i} c={c} x0={u.a} x1={u.a + u.w} y={Y(c, shownTop) - f * 1.2} t={cm(u.w)} />)}

        {/* heights */}
        {!free && <VDim c={c} x={-f * 1.3} y0={0} y1={h.base} t={cm(h.base)} />}
        {free && <VDim c={c} x={-f * 1.3} y0={0} y1={baseReach} t={cm(baseReach)} />}
        {free && h.floorGap > 0 && <text x={length / 2} y={shownTop + f * 0.9} fontSize={f * 0.7} textAnchor="middle" fill={DIM} direction="rtl">ניתוק מהרצפה {cm(h.floorGap)}</text>}
        {pb.flatMap((u, i) => {
          const pieces = u.kind === "panel" && u.splits?.length ? panelHeights(u, h).reduce<{ y: number; h: number }[]>((a, ph) => [...a, { y: (a.length ? a[a.length - 1].y + a[a.length - 1].h : u.y ?? frontsFrom(h)), h: ph }], []) : u.kind === "column" ? columnParts(u, h).map((p) => ({ y: p.y0, h: p.h })) : [];
          return pieces.map((p, k) => <text key={`ph${i}-${k}`} x={u.a + 1.5} y={Y(c, p.y + p.h) + f * 0.85} fontSize={f * 0.65} fill={DIM}>{cm(p.h)}</text>);
        })}
        {/* above the counter: a mark at the bottom and top of every upper and top-row unit on this wall, so the
            chain shows the heights that are really drawn (not the kitchen's default upper heights) */}
        {(hasUpper || hasTop) && (() => {
          const marks = new Set<number>([Math.round(h.base * 10) / 10]);
          for (const [us, row] of [[upper, "upper"], [top, "top"]] as const) for (const u of us) {
            if (u.kind === "gap") continue;
            const b = upperBox(u, h, row);
            for (const y of [b.y0, Math.min(shownTop, b.y0 + b.hh)]) if (y >= h.base) marks.add(Math.round(y * 10) / 10);
          }
          // a unit standing on the counter (an open unit, a shutter cabinet) counts too
          for (const u of base) if (u.y !== undefined && u.y >= h.base - 1) for (const y of [u.y, Math.min(shownTop, baseUnitTop(u, h))]) if (y >= h.base) marks.add(Math.round(y * 10) / 10);
          const ys = Array.from(marks).sort((a, b) => a - b);
          return ys.slice(1).map((y, i) => <VDim key={"vh" + i} c={c} x={-f * 1.3} y0={ys[i]} y1={y} t={cm(y - ys[i])} />);
        })()}
        {hasTall && <VDim c={c} x={-f * 3.2} y0={0} y1={h.tall} t={cm(h.tall)} />}
      </svg>
    </figure>
  );
}

/** The kitchen from above: walls, cabinet runs, sink and cooktop, island, wall lengths. */
export function PlanView({ layout }: { layout: KitchenLayout }) {
  const l = standOff(layout);
  const geo = wallGeometry(l);
  const h = heightsOf(l);
  const isl = islandBox(l);
  const pts: [number, number][] = [];
  geo.forEach((g, i) => {
    const L = l.walls[i].length;
    pts.push([g.x, g.z], [g.x + g.dx * L, g.z + g.dz * L], [g.x + g.nx * h.depth, g.z + g.nz * h.depth]);
  });
  if (isl) pts.push([isl.cx - isl.w / 2, isl.cz - isl.d / 2], [isl.cx + isl.w / 2, isl.cz + isl.d / 2]);
  const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
  const span = Math.max(maxX - minX, maxZ - minZ);
  const f = Math.min(13, Math.max(7, span * 0.026));
  const pad = f * 7;
  const front = colorOf(l.colors?.front, FRONT_COLORS, FRONT_COLORS.white.hex);
  const counter = colorOf(l.colors?.counter, COUNTER_COLORS, COUNTER_COLORS.white_stone.hex);
  const P = (g: (typeof geo)[number], a: number, d: number) => [g.x + g.dx * a + g.nx * d, g.z + g.dz * a + g.nz * d] as const;
  const poly = (ps: (readonly [number, number])[]) => ps.map((p) => p.join(",")).join(" ");

  return (
    <figure className="nqp-fig">
      <figcaption>מבט מלמעלה</figcaption>
      <svg viewBox={`${minX - pad} ${minZ - pad} ${maxX - minX + pad * 2} ${maxZ - minZ + pad * 2}`} className="nqp-svg nqp-plan" role="img" aria-label="תוכנית המטבח מלמעלה בקנה מידה">
        {geo.map((g, i) => {
          const w = l.walls[i];
          return (
            <g key={i}>
              <polygon points={poly([P(g, 0, 0), P(g, w.length, 0), P(g, w.length, -8), P(g, 0, -8)])} fill="#5b544d" />
              {(w.openings || []).map((o, k) => <polygon key={"op" + k} points={poly([P(g, o.a, 0.5), P(g, o.a + o.w, 0.5), P(g, o.a + o.w, -8.5), P(g, o.a, -8.5)])} fill={o.kind === "window" ? "#dbe9f2" : "#fff"} stroke={INK} strokeWidth={0.6} />)}
              {(w.obstacles || []).map((o, k) => <polygon key={"ob" + k} points={poly([P(g, o.a, 0), P(g, o.a + o.w, 0), P(g, o.a + o.w, o.d), P(g, o.a, o.d)])} fill={o.kind === "column" ? "#5b544d" : "none"} stroke={INK} strokeWidth={0.7} strokeDasharray={o.kind === "beam" ? "6 3" : undefined} />)}
              {i === 0 && l.ends?.left && <polygon points={poly([P(g, -8, -8), P(g, 0, -8), P(g, 0, endWallLen(l, "left")), P(g, -8, endWallLen(l, "left"))])} fill="#5b544d" />}
              {i === geo.length - 1 && l.ends?.right && <polygon points={poly([P(g, w.length, -8), P(g, w.length + 8, -8), P(g, w.length + 8, endWallLen(l, "right")), P(g, w.length, endWallLen(l, "right"))])} fill="#5b544d" />}
              {placed(w.base).map((u, k) => {
                if (u.kind === "gap") return null;
                if (u.kind === "corner") {
                  const p = cornerPart(w.base, k, crossDepth(l, i, k)), cd = (u.d ?? h.depth) + FRONT_THICK;
                  if (p.w <= 0.01) return null;
                  return <polygon key={k} points={poly([P(g, u.a + p.a, 0), P(g, u.a + p.a + p.w, 0), P(g, u.a + p.a + p.w, cd), P(g, u.a + p.a, cd)])} fill={counter} stroke={LINE} strokeWidth={0.6} />;
                }
                const tall = ["fridge", "tall", "tall_oven", "panel", "column"].includes(u.kind);
                const fill = u.kind === "fridge" ? (u.color ? colorOf(u.color, FRONT_COLORS, STEEL) : STEEL) : tall || !hasCounter(l) ? (u.color ? colorOf(u.color, FRONT_COLORS, front) : front) : counter;
                const dp = (u.d ?? h.depth) + FRONT_THICK;
                // off its wall: a tall unit leaves the gap behind it, a base one has the counter over it
                const bk = tall ? (l.walls[i] as { stood?: number }).stood || 0 : 0;
                const c = P(g, u.a + u.w / 2, (bk + dp) / 2);
                return (
                  <g key={k}>
                    <polygon points={poly([P(g, u.a, bk), P(g, u.a + u.w, bk), P(g, u.a + u.w, dp), P(g, u.a, dp)])} fill={fill} stroke={LINE} strokeWidth={0.6} />
                    {u.kind === "sink" && u.sink?.bowls === 2 && <line x1={c[0]} x2={c[0]} y1={c[1] - 20} y2={c[1] + 20} stroke={LINE} strokeWidth={0.8} transform={g.dz ? `rotate(90 ${c[0]} ${c[1]})` : undefined} />}
                    {u.kind === "sink" && <rect x={c[0] - Math.min(u.w - 14, 50) / 2} y={c[1] - 20} width={Math.min(u.w - 14, 50)} height={40} rx={5} fill="#b8bdc1" stroke={LINE} strokeWidth={0.5} transform={g.dz ? `rotate(90 ${c[0]} ${c[1]})` : undefined} />}
                    {u.kind === "cooktop" && [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sz], j) => (
                      <circle key={j} cx={c[0] + sx * Math.min(14, u.w / 4.5)} cy={c[1] + sz * 12} r={7} fill="none" stroke={GLASS} strokeWidth={1.4} />
                    ))}
                    {tall && <text x={c[0]} y={c[1] + f * 0.3} fontSize={f * 0.75} textAnchor="middle" fill={INK} direction="rtl">{BASE_LABEL[u.kind]}</text>}
                  </g>
                );
              })}
              {/* upper cabinets as dashed outlines at their own depth (the top row with longer dashes) */}
              {([["upper", w.upper, "4 3"], ["top", w.top || [], "10 4"]] as const).map(([row, us, dash]) =>
                placed(us as UpperUnit[]).map((u, k) => {
                  if (u.kind === "gap" || u.kind === "corner") return null;
                  const d = upperBox(u, h, row).d;
                  return <polygon key={row + k} points={poly([P(g, u.a, 0), P(g, u.a + u.w, 0), P(g, u.a + u.w, d), P(g, u.a, d)])} fill="none" stroke={DIM} strokeWidth={0.7} strokeDasharray={dash} />;
                }))}
              {(() => {
                const a = P(g, 0, -8 - f * 1.8), b = P(g, w.length, -8 - f * 1.8);
                const m = P(g, w.length / 2, -8 - f * (g.dz ? 5.6 : 2.3));
                
                return (
                  <g stroke={DIM} strokeWidth={0.6}>
                    <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} />
                    <text x={m[0]} y={m[1]} fontSize={f * 0.85} textAnchor="middle" fill={DIM} stroke="none" direction="rtl">
                      {wallName(l, i)} {cm(w.length)}
                    </text>
                  </g>
                );
              })()}
            </g>
          );
        })}
        {isl && l.island && (
          <g>
            {l.island.align && l.island.sideGap && (() => {
              // the two passages Erez set: to the main run, and to the cabinets on the side
              const s = l.island.align === "left" ? -1 : 1, x1 = isl.cx + s * (isl.w / 2 + (islandExtras(l) ? islandEndW(l) : 0)), x2 = x1 + s * l.island.sideGap;
              const y2 = isl.cz - isl.d / 2, y1 = y2 - l.island.gap;
              return (
                <g stroke={DIM} strokeWidth={0.6}>
                  <line x1={x1} x2={x2} y1={isl.cz} y2={isl.cz} />
                  <line x1={isl.cx} x2={isl.cx} y1={y1} y2={y2} />
                  <text x={(x1 + x2) / 2} y={isl.cz - f * 0.4} fontSize={f * 0.85} textAnchor="middle" fill={DIM} stroke="none">{cm(l.island.sideGap)}</text>
                  <text x={isl.cx + f * 1.3} y={(y1 + y2) / 2 + f * 0.3} fontSize={f * 0.85} textAnchor="middle" fill={DIM} stroke="none">{cm(l.island.gap)}</text>
                </g>
              );
            })()}
            <rect x={isl.cx - isl.w / 2} y={isl.cz - isl.d / 2} width={isl.w} height={isl.d} fill={counter} stroke={LINE} strokeWidth={0.8} />
            {/* framed ends: a leg at each corner */}
            {!!l.island.legs && [islandEnds(l).start ? 1 : 0, islandEnds(l).end ? -1 : 0].filter(Boolean).map((s) => {
              const g = geo[mainWallIndex(l)], t = l.island!.legs!, D = isl.d;
              const at = (along: number, deep: number, wd: number, dp: number, k: string, f2: string) => {
                const p = (a: number, b: number) => [isl.cx + g.dx * a + g.nx * b, isl.cz + g.dz * a + g.nz * b] as const;
                return <polygon key={k} points={poly([p(along, deep), p(along + wd, deep), p(along + wd, deep + dp), p(along, deep + dp)])} fill={f2} stroke={LINE} strokeWidth={0.6} />;
              };
              const x0 = s > 0 ? isl.w / 2 : -isl.w / 2 - t;
              return <g key={"leg" + s}>{at(x0, -D / 2, t, D, "e", counter)}{at(x0, -D / 2, t, t, "a", LINE)}{at(x0, D / 2 - t, t, t, "b", LINE)}</g>;
            })}
            {islandExtras(l) && islandSeat(l) > 0 && (
              // where the cabinets end and the seating overhang begins
              <line x1={isl.cx - isl.w / 2} x2={isl.cx + isl.w / 2} y1={isl.cz + isl.d / 2 - islandSeat(l)} y2={isl.cz + isl.d / 2 - islandSeat(l)} stroke={INK} strokeWidth={0.5} strokeDasharray="4 3" />
            )}
            {islandExtras(l) && Array.from({ length: l.island.stools || 0 }, (_, k) => (
              <circle key={"st" + k} cx={isl.cx - isl.w / 2 + (isl.w * (k + 0.5)) / (l.island!.stools || 1)} cy={isl.cz + isl.d / 2 + 12} r={18} fill="#e9e4da" stroke={INK} strokeWidth={0.5} />
            ))}
            <text x={isl.cx} y={isl.cz + f * 0.3} fontSize={f * 0.85} textAnchor="middle" fill={INK} direction="rtl">אי {cm(isl.w)}×{cm(isl.d)}{islandSeat(l) > 0 && islandExtras(l) ? ` · ישיבה ${cm(islandSeat(l))}` : ""}</text>
          </g>
        )}
      </svg>
    </figure>
  );
}

/** The back of the island (the seating side): the cladding and the exposed side panels under the counter. */
function IslandBack({ layout }: { layout: KitchenLayout }) {
  const isl = layout.island!;
  const h = heightsOf(layout), ends = islandEnds(layout), seat = islandSeat(layout);
  const under = h.base - h.counter;
  const back = colorOf(isl.backColor || layout.colors?.front, FRONT_COLORS, FRONT_COLORS.white.hex);
  const counter = colorOf(layout.colors?.counter, COUNTER_COLORS, COUNTER_COLORS.white_stone.hex);
  // seen from the back, the island's start (its first unit's end) is on the right
  const EW = islandEndW(layout), L = ends.end ? EW : 0, R = ends.start ? EW : 0, W = isl.w + L + R;
  const pad = 14, top = h.base + 6;
  const f = Math.min(11, Math.max(6, W * 0.024));
  const t = isl.legs || 0, fr = 3, D = isl.d;
  return (
    <>
    <figure className="nqp-fig">
      <figcaption>אי · צד הגב (הישיבה){seat ? ` · בליטה ${cm(seat)} ס״מ` : ""}{isl.stools ? ` · ${isl.stools} כיסאות` : ""}</figcaption>
      <svg viewBox={`${-pad} 0 ${W + pad * 2} ${top + pad * 2}`} className="nqp-svg" role="img" aria-label="אי מצד הגב">
        <rect x={0} y={top - h.base} width={W} height={h.counter} fill={counter} stroke={LINE} strokeWidth={0.4} />
        <rect x={L} y={top - under} width={isl.w} height={under} fill={back} stroke={LINE} strokeWidth={0.4} />
        {L > 0 && <rect x={0} y={top - under} width={L} height={under} fill={back} stroke={INK} strokeWidth={0.5} />}
        {R > 0 && <rect x={L + isl.w} y={top - under} width={R} height={under} fill={back} stroke={INK} strokeWidth={0.5} />}
        <line x1={-pad / 2} x2={W + pad / 2} y1={top} y2={top} stroke={INK} strokeWidth={0.6} />
        <text x={W / 2} y={top - under / 2} fontSize={f * 0.85} textAnchor="middle" fill={isDark(back) ? "#fff" : INK} direction="rtl">חיפוי גב {cm(isl.w)}×{cm(under)}</text>
        <text x={W / 2} y={top + f * 1.2} fontSize={f * 0.8} textAnchor="middle" fill={INK}>{cm(W)}</text>
      </svg>
    </figure>
    {t > 0 && (
      <figure className="nqp-fig">
        <figcaption>אי · דופן מהצד: רגליים {cm(t)}×{cm(t)} ומסגרת</figcaption>
        <svg viewBox={`${-pad * 3} 0 ${D + pad * 6} ${top + pad * 2}`} className="nqp-svg" role="img" aria-label="דופן האי מהצד">
          <rect x={-2} y={top - h.base} width={D + 2} height={h.counter} fill={counter} stroke={LINE} strokeWidth={0.4} />
          <rect x={0} y={top - under} width={D} height={under} fill={back} stroke={INK} strokeWidth={0.5} />
          <rect x={t} y={top - under + t} width={D - 2 * t} height={under - 2 * t} fill="#000" fillOpacity={0.07} stroke={INK} strokeWidth={0.5} />
          {[t, D - t].map((x) => <line key={x} x1={x} x2={x} y1={top - under} y2={top} stroke={INK} strokeWidth={0.5} />)}
          <line x1={-pad} x2={D + pad} y1={top} y2={top} stroke={INK} strokeWidth={0.6} />
          <text x={D / 2} y={top + fr * 3} fontSize={f} textAnchor="middle" fill={INK}>{cm(D)}</text>
        </svg>
      </figure>
    )}
    </>
  );
}

/** All the drawings of a kitchen: the plan and one front view per wall (and the island). */
export default function KitchenPlan({ layout }: { layout: KitchenLayout }) {
  return (
    <div className="nqp">
      <PlanView layout={layout} />
      {layout.walls.map((w, i) => (
        <Elevation key={i} layout={layout} title={wallName(layout, i)} length={w.length} base={w.base} upper={w.upper} top={w.top} at={String(i)}
          wallL={i === 0 && !!layout.ends?.left} wallR={i === layout.walls.length - 1 && !!layout.ends?.right} wall={w}
          fallL={i === 0 && !!layout.counter?.fallLeft} fallR={i === layout.walls.length - 1 && !!layout.counter?.fallRight} />
      ))}
      {layout.island && <Elevation layout={layout} title="אי (הצד הפונה לארונות)" length={layout.island.w} base={layout.island.base} upper={[]} island at="island" />}
      {layout.island && islandExtras(layout) && <IslandBack layout={layout} />}
      <div className="nqp-note">כל המידות בס״מ. השרטוט בקנה מידה.</div>
    </div>
  );
}
