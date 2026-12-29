// The kitchen tour, as a person would see it walking in: eyes at 160 cm all along, starting far away and coming closer,
// then along every run of cabinets, facing the fronts straight on. The way is searched on the floor plan, so it goes
// around the island and never through a cabinet or a wall. All in cm: x right, y up, z from the main wall into the room.
import { endWallLen, FRONT_THICK, hasCounter, heightsOf, islandBox, mainWallIndex, placed, standsOff, upperBox, wallGeometry, type KitchenLayout } from "./layout";

type P2 = { x: number; z: number };
type P3 = [number, number, number];
type Rect = { x0: number; x1: number; z0: number; z1: number };
export type TourPose = { eye: P3; look: P3; /** the lens for a wide frame, degrees up and down */ fov: number };
export type TourShot = { seconds: number; at: (sec: number) => TourPose };

const EYE = 160;
const FOV = 60;
/** The lens for a look up or down (radians): how wide it is, how far the picture is shifted (which keeps the cabinets'
 *  sides upright) and how much the camera really tilts. A tall phone frame sees more, so it isn't a keyhole. */
export function tourLens(aspect: number, pitch: number, fov: number) {
  const shift = clamp(pitch, -0.55, 0.55);
  return { fov: aspect >= 1.4 ? fov : Math.min(84, fov + (1.4 - aspect) * 22), shift, tilt: pitch - shift };
}
/** Standing d from the fronts: the look and the lens that take in everything from the floor up to `top` (cm). */
function frame(d: number, top: number, least = FOV, most = 76): { pitch: number; fov: number } {
  const down = (EYE + 4) / d, up = (top - EYE) / d; // tangents of the lowest and highest angle
  const fov = clamp((Math.atan((down + up) / 2) * 360) / Math.PI, least, most), half = Math.tan((fov * Math.PI) / 360);
  // when even the widest lens can't take it all, the floor comes first
  const want = Math.atan(Math.max(half + (down - up) / 2 > down ? half + (down - up) / 2 : down, down));
  let q = 0;
  while (q < 0.85) {
    const { shift, tilt } = tourLens(1.78, -q, fov);
    if (-tilt + Math.atan(half - Math.tan(shift)) >= want) break;
    q += 0.01;
  }
  return { pitch: (-q * 180) / Math.PI, fov };
}
/** The same before tall cabinets: never cut, neither at the floor nor at the highest door, with a little air around. */
const whole = (d: number, top: number) => frame(d - 8, top, FOV, 82);
const WALK = 58; // cm a second, a slow stroll
const TURN = 21; // degrees a second
const BODY = 32; // how close to anything the walker may pass
const LEAN = 6; // and may stand, with the back to it

const clamp = (v: number, a: number, b: number) => (a > b ? (a + b) / 2 : Math.max(a, Math.min(b, v)));
const rectDist = (r: Rect, p: P2) => Math.hypot(Math.max(r.x0 - p.x, 0, p.x - r.x1), Math.max(r.z0 - p.z, 0, p.z - r.z1));
const crosses = (r: Rect, a: P2, b: P2) => {
  // the slab test: does the segment pass through the rectangle?
  let t0 = 0, t1 = 1;
  for (const [p, d, lo, hi] of [[a.x, b.x - a.x, r.x0, r.x1], [a.z, b.z - a.z, r.z0, r.z1]]) {
    if (Math.abs(d) < 1e-6) { if (p <= lo || p >= hi) return false; continue; }
    const u = (lo - p) / d, v = (hi - p) / d;
    t0 = Math.max(t0, Math.min(u, v));
    t1 = Math.min(t1, Math.max(u, v));
  }
  return t1 - t0 > 1e-6;
};

const TALL = ["fridge", "tall", "tall_oven", "column"];
/** nearer than this a fridge is just a black wall */
const TALL_FROM = 150;
type Room = { /** what the eyes can't pass over: the island counts only from a little inside its edges */ solid: Rect[]; /** fridges and tall cabinets: passed at a distance */ tall: Rect[]; /** every cabinet of the walls */ units: Rect[]; island: Rect | null; far: number; mid: number; run: number };

function roomOf(l: KitchenLayout): Room {
  const h = heightsOf(l), geo = wallGeometry(l), mi = mainWallIndex(l), len = l.walls[mi].length, n = l.walls.length;
  const run = h.depth + FRONT_THICK, solid: Rect[] = [], tall: Rect[] = [], units: Rect[] = [];
  const span = (ax: number, az: number, bx: number, bz: number) => solid.push({ x0: Math.min(ax, bx), x1: Math.max(ax, bx), z0: Math.min(az, bz), z1: Math.max(az, bz) });
  l.walls.forEach((w, i) => {
    const g = geo[i], at = (a: number, d: number): [number, number] => [g.x + g.dx * a + g.nx * d, g.z + g.dz * a + g.nz * d];
    span(...at(0, -15), ...at(w.length, 0));
    const d = run + standsOff(w);
    for (const u of placed(w.base)) if (u.kind !== "gap") { span(...at(u.a, 0), ...at(u.a + u.w, d)); units.push(solid[solid.length - 1]); if (TALL.includes(u.kind)) tall.push(solid[solid.length - 1]); }
    for (const o of w.obstacles || []) if (o.kind === "column") span(...at(o.a, 0), ...at(o.a + o.w, o.d));
  });
  // walls standing across the free ends of the run
  let close = Infinity;
  for (const side of ["left", "right"] as const) {
    if (!l.ends?.[side]) continue;
    const i = side === "left" ? 0 : n - 1, g = geo[i], a = side === "left" ? 0 : l.walls[i].length, el = endWallLen(l, side), out = side === "left" ? -15 : 15;
    const x = g.x + g.dx * a, z = g.z + g.dz * a;
    span(x, z, x + g.dx * out + g.nx * el, z + g.dz * out + g.nz * el);
    if (g.dz && el > len * 0.5) close = Math.min(close, z); // it closes the open side: the walk starts inside
  }
  const b = islandBox(l), island = b && { x0: b.cx - b.w / 2, x1: b.cx + b.w / 2, z0: b.cz - b.d / 2, z1: b.cz + b.d / 2 };
  if (island) {
    // the eyes are well above the island, so with the back to it they may be over its edge: that much further from the fronts
    const over = Math.min(35, b!.w / 4, b!.d / 3);
    solid.push({ x0: island.x0 + over, x1: island.x1 - over, z0: island.z0 + over, z1: island.z1 + (l.island?.stools ? 35 : 0) });
  }
  const deep = Math.max(run, ...geo.map((g, i) => Math.max(g.z, g.z + g.dz * l.walls[i].length)), island ? island.z1 : 0);
  // far enough to take in the whole width, but still a person in the room
  const far = Math.min(close - 45, Math.max(island ? island.z1 + 310 : 0, run + Math.max(300, len * 0.95), Math.min(deep + 150, run + 520)));
  // the middle of the free floor, between the cabinets on both sides
  const has = (i: number) => l.walls[i]?.base.some((u) => u.kind !== "gap");
  const mid = ((n === 3 && has(0) ? run : 0) + len - (n > 1 && has(mi + 1) ? run : 0)) / 2;
  return { solid, tall, units, island, far, mid, run };
}

const clear = (r: Room, p: P2) => Math.min(...r.solid.map((s) => rectDist(s, p)));

/** The way on the floor from one point to another: shortest, but keeping off the cabinets. */
function walkway(r: Room, from: P2, to: P2, body = BODY): P2[] {
  const direct = !r.solid.some((s) => crosses({ x0: s.x0 - body + 2, x1: s.x1 + body - 2, z0: s.z0 - body + 2, z1: s.z1 + body - 2 }, from, to));
  if (direct) return [from, to];
  const G = 10, x0 = Math.min(...r.solid.map((s) => s.x0)) - 200, z0 = 0;
  const nx = Math.ceil((Math.max(...r.solid.map((s) => s.x1)) + 200 - x0) / G) + 1, nz = Math.ceil((Math.max(r.far, from.z, to.z) + 60 - z0) / G) + 1;
  const pt = (i: number): P2 => ({ x: x0 + (i % nx) * G, z: z0 + Math.floor(i / nx) * G });
  const id = (p: P2) => clamp(Math.round((p.z - z0) / G), 0, nz - 1) * nx + clamp(Math.round((p.x - x0) / G), 0, nx - 1);
  const N = nx * nz, cost = new Float64Array(N).fill(Infinity), prev = new Int32Array(N).fill(-1), price = new Float64Array(N);
  // keeping off the cabinets and well off the tall ones; the island may be brushed, the eyes are above it
  const hard = r.island ? r.solid.slice(0, -1) : r.solid;
  for (let i = 0; i < N; i++) {
    const q = pt(i), c = Math.min(...hard.map((s) => rectDist(s, q))), h = Math.min(TALL_FROM, ...r.tall.map((s) => rectDist(s, q)));
    price[i] = clear(r, q) < 3 || c < 3 ? Infinity : 1 + (c < 60 ? ((60 - c) / 40) ** 2 * 3 : 0) + 7 * (1 - h / TALL_FROM);
  }
  const s = id(from), e = id(to);
  price[s] = Math.min(price[s], 4); price[e] = Math.min(price[e], 4);
  cost[s] = 0;
  // Dijkstra with a bucket per centimetre-ish step
  const open: number[][] = [[s]];
  for (let c = 0; c < open.length && prev[e] < 0; c++) for (const i of open[c] || []) {
    if (Math.round(cost[i]) !== c) continue;
    const ix = i % nx, iz = Math.floor(i / nx);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      if ((!a && !b) || ix + a < 0 || ix + a >= nx || iz + b < 0 || iz + b >= nz) continue;
      const j = i + b * nx + a, d = cost[i] + G * Math.hypot(a, b) * price[j];
      if (d < cost[j] - 1e-6) { cost[j] = d; prev[j] = i; (open[Math.round(d)] ||= []).push(j); }
    }
  }
  if (prev[e] < 0) return [];
  const way: P2[] = [to];
  for (let i = prev[e]; i !== s && i >= 0; i = prev[i]) way.push(pt(i));
  way.push(from);
  way.reverse();
  // the grid's staircase, ironed out
  for (let k = 0; k < 12; k++) for (let i = 1; i < way.length - 1; i++) {
    const p = { x: (way[i - 1].x + way[i].x * 2 + way[i + 1].x) / 4, z: (way[i - 1].z + way[i].z * 2 + way[i + 1].z) / 4 };
    if (clear(r, p) >= 4) way[i] = p;
  }
  return way;
}

type Face = { p: (a: number, d: number) => P2; yaw: number; a0: number; a1: number; tall: (a: number) => boolean; /** how high the picture must reach before the tall cabinets there: over the highest door, 0 = none there */ high: (a: number) => number; /** the top of the wall cabinets there, 0 = none */ up: (a: number) => number };
type Stand = P2 & { yaw: number; pitch: number; fov: number; /** from the fronts */ d: number; /** how high the picture reaches */ top: number };

/** Where to stand, run after run, so that every front is seen straight on from its first cabinet to its last, choosing
 *  among all the places that allow it the shortest and most natural walk (and rather far enough to see well). */
function standsFor(r: Room, faces: Face[], from: P2 | null, low = false): Stand[][] {
  type C = P2 & { a: number; d: number; from: number; to: number; own: number; best: number; prev: C | null };
  const blocked = (a: P2, b: P2) => r.solid.some((s) => crosses({ x0: s.x0 - 18, x1: s.x1 + 18, z0: s.z0 - 18, z1: s.z1 + 18 }, a, b));
  let ends: C[] = [];
  const chains: { f: Face; ends: C[] }[] = [];
  for (const f of faces) {
    const cs: C[] = [];
    const rad = (f.yaw * Math.PI) / 180, face = { x: Math.sin(rad), z: -Math.cos(rad) };
    // a fridge on the next wall, right beside the eyes, would fill the picture
    const beside = (p: P2) => Math.max(0, ...r.tall.map((s) => (((s.x0 + s.x1) / 2 - p.x) * face.x + ((s.z0 + s.z1) / 2 - p.z) * face.z > 0 ? 110 - rectDist(s, p) : 0)));
    for (let a = f.a0; a <= f.a1 + 0.1; a += 8) {
      const ideal = low ? 130 : f.tall(a) ? 225 : 190;
      for (let d = 60; d <= ideal; d += 12) {
        const p = f.p(a, d);
        // the walker's own spot is free, and nothing stands between the eyes and the fronts
        if (clear(r, p) < LEAN || r.solid.some((s) => crosses(s, p, f.p(a, 4)))) continue;
        cs.push({ ...p, a, d, from: a - d * 0.8, to: a + d * 0.8, own: 30 + 900 * ((ideal - d) / ideal) ** 2 + (!low && f.tall(a) ? Math.max(0, TALL_FROM - d) * 12 : beside(p) * 5), best: Infinity, prev: null });
      }
    }
    if (!cs.length) continue;
    // the bits of the run that can be seen at all
    const bits: number[] = [];
    for (let a = f.a0 + 6; a <= f.a1 - 6; a += 6) if (cs.some((c) => c.from <= a && c.to >= a)) bits.push(a);
    const need = (seen: number) => bits.find((a) => a > seen) ?? Infinity;
    const step = (a: P2, c: C) => {
      const dx = c.x - a.x, dz = c.z - a.z, back = -(dx * face.x + dz * face.z);
      return Math.hypot(dx, dz) + Math.max(0, back) * 1.2 + (blocked(a, c) ? 220 : 0); // nobody likes walking backwards
    };
    cs.sort((a, b) => a.to - b.to);
    const first = need(-Infinity), before: (P2 & { best: number })[] = ends.length ? ends : from ? [{ ...from, best: 0 }] : [];
    for (const c of cs) {
      if (c.from <= first) {
        if (!before.length) c.best = c.own;
        for (const e of before) { const v = e.best + step(e, c) + c.own; if (v < c.best) { c.best = v; c.prev = ends.length ? (e as C) : null; } }
      }
      for (const q of cs) {
        if (q.to >= c.to) break;
        if (q.best === Infinity || c.from > need(q.to)) continue;
        const v = q.best + step(q, c) + c.own;
        if (v < c.best) { c.best = v; c.prev = q; }
      }
    }
    ends = cs.filter((c) => c.best < Infinity && need(c.to) === Infinity);
    chains.push({ f, ends: cs });
  }
  const out: Stand[][] = chains.map(() => []);
  let c: C | null = ends.length ? ends.reduce((m, x) => (x.best < m.best ? x : m)) : null;
  for (; c; c = c.prev) {
    const k = chains.findIndex((x) => x.ends.includes(c!)), f = chains[k].f;
    // from the floor up: tall cabinets to their top, a low run to well over the counter
    const high = Math.max(...[-0.3, 0, 0.3].map((k) => f.high(c!.a + c!.d * k)));
    const top = high || (low ? 110 : Math.max(150, ...[-0.6, -0.3, 0, 0.3, 0.6].map((k) => Math.min(240, f.up(c!.a + c!.d * k) + 5))));
    out[k].unshift({ x: c.x, z: c.z, yaw: f.yaw, d: c.d, top, ...(high ? whole(c.d, top) : frame(c.d, top)) });
  }
  return out;
}

type Key = P2 & { yaw: number; pitch: number; fov: number; wait?: number };

/** Turns a list of points (with where the eyes point) into a smooth walk at an even pace. */
function shot(keys: Key[], fit?: (k: Key) => { pitch: number; fov: number }, soft = 0.75): TourShot {
  const STEP = 1 / 30, at: number[] = [0];
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1], b = keys[i];
    at.push(at[i - 1] + (a.wait || 0) + Math.hypot(Math.hypot(b.x - a.x, b.z - a.z) / WALK, Math.abs(b.yaw - a.yaw) / TURN, Math.abs(b.pitch - a.pitch) / 16));
  }
  const total = at[at.length - 1] + (keys[keys.length - 1].wait || 0), n = Math.max(2, Math.ceil(total / STEP));
  const raw: number[][] = [];
  for (let i = 0, k = 0; i <= n; i++) {
    const t = i * STEP;
    while (k < keys.length - 2 && at[k + 1] <= t) k++;
    const a = keys[k], b = keys[Math.min(k + 1, keys.length - 1)], from = at[k] + (a.wait || 0), f = clamp((t - from) / Math.max(1e-6, (at[k + 1] ?? from) - from), 0, 1);
    const q: Key = { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f, yaw: a.yaw + (b.yaw - a.yaw) * f, pitch: a.pitch + (b.pitch - a.pitch) * f, fov: a.fov + (b.fov - a.fov) * f };
    const { pitch, fov } = fit ? fit(q) : q;
    raw.push([q.x, q.z, q.yaw, pitch, fov]);
  }
  // two passes of a moving average: no corner in the walk, no jerk of the head
  const w = Math.round(soft / STEP);
  let s = [...Array(2 * w).fill(raw[0]), ...raw, ...Array(2 * w).fill(raw[raw.length - 1])] as number[][];
  for (let pass = 0; pass < 2; pass++) {
    const sum = [0, 0, 0, 0, 0], out: number[][] = [];
    for (let i = 0; i < s.length + w; i++) {
      const add = s[Math.min(i, s.length - 1)], cut = s[Math.max(0, i - 2 * w - 1)];
      if (i === 0) for (let k = 0; k < 5; k++) sum[k] = add[k] * (2 * w + 1);
      else for (let k = 0; k < 5; k++) sum[k] += add[k] - cut[k];
      if (i >= w) out.push(sum.map((v) => v / (2 * w + 1)));
    }
    s = out;
  }
  const seconds = (s.length - 1) * STEP;
  return {
    seconds,
    at(sec) {
      const x = clamp(sec / STEP, 0, s.length - 1), i = Math.min(s.length - 2, Math.floor(x)), f = x - i;
      const [px, pz, yaw, pitch, fov] = s[i].map((v, k) => v + (s[i + 1][k] - v) * f);
      const y = (yaw * Math.PI) / 180, p = (pitch * Math.PI) / 180, D = 200;
      return { fov, eye: [px, EYE, pz], look: [px + Math.sin(y) * Math.cos(p) * D, EYE + Math.sin(p) * D, pz - Math.cos(y) * Math.cos(p) * D] };
    },
  };
}

/** The nearest place to p where a person can stand. */
function standable(r: Room, p: P2): P2 {
  const ok = (q: P2) => q.z > 0 && clear(r, q) >= BODY && !(r.island && rectDist(r.island, q) < 12);
  for (let d = 0; d <= 300; d += 6) for (let k = 0; k < (d ? 24 : 1); k++) {
    const q = { x: p.x + d * Math.cos((k * Math.PI) / 12), z: p.z + d * Math.sin((k * Math.PI) / 12) };
    if (ok(q)) return { x: Math.round(q.x), z: Math.round(q.z) };
  }
  return p;
}

/** The floor plan for marking where the tour starts: what stands on it, how far it goes, and where a touch lands. */
export function tourFloor(l: KitchenLayout) {
  const r = roomOf(l), geo = wallGeometry(l), rects: (Rect & { kind: string; label?: string })[] = [];
  const add = (i: number, a: number, w: number, d0: number, d1: number, kind: string, label?: string) => {
    const g = geo[i], x = [a, a + w].flatMap((u) => [d0, d1].map((v) => g.x + g.dx * u + g.nx * v)), z = [a, a + w].flatMap((u) => [d0, d1].map((v) => g.z + g.dz * u + g.nz * v));
    rects.push({ x0: Math.min(...x), x1: Math.max(...x), z0: Math.min(...z), z1: Math.max(...z), kind, label });
  };
  l.walls.forEach((w, i) => {
    add(i, 0, w.length, -12, 0, "wall");
    for (const u of placed(w.base)) if (u.kind !== "gap") add(i, u.a, u.w, 0, r.run + standsOff(w), TALL.includes(u.kind) ? "tall" : "base", ["sink", "cooktop", "fridge"].includes(u.kind) ? u.kind : undefined);
  });
  if (r.island) rects.push({ ...r.island, kind: "island" });
  const x0 = Math.min(...rects.map((q) => q.x0)) - 70, x1 = Math.max(...rects.map((q) => q.x1)) + 70;
  return { rects, x0, x1, z0: -20, z1: Math.max(r.far, ...rects.map((q) => q.z1)) + 40, auto: farStart(r), snap: (p: P2) => standable(r, p) };
}

/** the usual start: from afar, in the middle */
const farStart = (r: Room): P2 => {
  const s = { x: r.mid, z: r.far };
  return clear(r, s) < BODY ? { x: r.mid, z: Math.min(r.far, r.run + 260) } : s;
};

/** The shots of the tour, one after the other; between them the picture dissolves. */
export function kitchenTour(l: KitchenLayout, aspect = 1.78): TourShot[] {
  const r = roomOf(l), geo = wallGeometry(l), mi = mainWallIndex(l), unit = !hasCounter(l), h = heightsOf(l);
  const yawOf = (g: { nx: number; nz: number }) => (g.nx > 0.5 ? -90 : g.nx < -0.5 ? 90 : 0);
  const farPitch = (z: number) => (Math.atan2((unit ? 125 : 112) - EYE, z) * 180) / Math.PI;

  // the fronts of every wall, from left to right
  const faces: Face[] = [];
  l.walls.forEach((w, i) => {
    const g = geo[i], d0 = r.run + standsOff(w), us = placed(w.base).filter((u) => !["gap", "corner"].includes(u.kind));
    const ups = [...placed(w.upper)].filter((u) => u.kind !== "gap");
    const all = us.length ? us : ups;
    if (!all.length) return;
    faces.push({
      p: (a, d) => ({ x: g.x + g.dx * a + g.nx * (d0 + d), z: g.z + g.dz * a + g.nz * (d0 + d) }), yaw: yawOf(g),
      a0: Math.min(...all.map((u) => u.a)), a1: Math.max(...all.map((u) => u.a + u.w)),
      up: (a) => Math.max(0, ...ups.filter((u) => a >= u.a && a <= u.a + u.w).map((u) => { const b = upperBox(u, h, "upper"); return b.y0 + b.hh; })),
      tall: (a) => unit || us.some((u) => TALL.includes(u.kind) && a >= u.a && a <= u.a + u.w),
      high: (a) => {
        if (!us.some((u) => TALL.includes(u.kind) && a >= u.a && a <= u.a + u.w)) return unit && a >= Math.min(...all.map((u) => u.a)) && a <= Math.max(...all.map((u) => u.a + u.w)) ? 205 : 0;
        return Math.max(205, h.ceiling + 3); // up to the ceiling
      },
    });
  });
  // whenever the eyes are on tall cabinets or on wall cabinets, also in passing while the head turns, all of their height is in the picture
  const views = faces.map((f) => { const o = f.p(0, 0), rad = (f.yaw * Math.PI) / 180; return { f, o, x: Math.sin(rad), z: -Math.cos(rad) }; });
  const strips = l.walls.flatMap((w, i) => placed(w.base).filter((u) => TALL.includes(u.kind)).flatMap((u) => [0.02, 0.35, 0.65, 0.98].map((q) => {
    const g = geo[i], a = u.a + u.w * q, d = r.run + standsOff(w);
    return { x: g.x + g.dx * a + g.nx * d, z: g.z + g.dz * a + g.nz * d, nx: g.nx, nz: g.nz };
  })));
  const fit = (k: Key) => {
    let { pitch, fov } = k;
    for (const { f, o, x, z } of views) {
      const off = Math.abs(((k.yaw - f.yaw + 540) % 360) - 180), d = (o.x - k.x) * x + (o.z - k.z) * z;
      if (off > 55 || d < 60 || d > 330) continue;
      const along = f.p(1, 0), a = (k.x - o.x) * (along.x - o.x) + (k.z - o.z) * (along.z - o.z);
      const across = [-0.6, -0.3, 0, 0.3, 0.6], high = Math.max(...across.map((q) => f.high(a + d * q))), up = Math.max(...across.map((q) => f.up(a + d * q * 1.5))); // the lens opens before they come in
      if (!high && !up) continue;
      const w = clamp((55 - off) / 30, 0, 1), t = high ? whole(d, high) : frame(d, Math.min(245, up + 12), FOV, 80);
      pitch += (t.pitch - pitch) * w;
      fov += (t.fov - fov) * w;
    }
    // and wherever tall cabinets stand in the picture, beside the middle too: from the floor up to the ceiling, as far as a lens goes
    const yaw = (k.yaw * Math.PI) / 180, sin = Math.sin(yaw), cos = Math.cos(yaw);
    const half = Math.tan((fov * Math.PI) / 360), mid = Math.tan((-pitch * Math.PI) / 180);
    let up = half - mid, down = half + mid; // tangents of the picture's upper and lower edge
    const side = Math.tan((tourLens(aspect, 0, fov).fov * Math.PI) / 360) * aspect, up0 = up, down0 = down;
    for (const s of strips) {
      const dx = s.x - k.x, dz = s.z - k.z, deep = dx * sin - dz * cos;
      if (deep < 30 || (k.x - s.x) * s.nx + (k.z - s.z) * s.nz < 5) continue; // behind, or its back
      const w = clamp((1.05 - Math.abs(dx * cos + dz * sin) / deep / side) / 0.25, 0, 1);
      up = Math.max(up, up0 + ((h.ceiling + 6 - EYE) / deep - up0) * w);
      down = Math.max(down, down0 + ((EYE + 6) / deep - down0) * w);
    }
    const most = 2 * Math.tan((84 * Math.PI) / 360), over = up + down - most;
    if (up === up0 && down === down0) return { pitch, fov };
    if (over > 0) { // too near for any lens: both edges give way alike, but never what the picture had to show
      const a = up - up0, b = down - down0;
      up -= (over * a) / (a + b);
      down -= (over * b) / (a + b);
    }
    return { pitch: (-Math.atan((down - up) / 2) * 180) / Math.PI, fov: (Math.atan((up + down) / 2) * 360) / Math.PI };
  };

  const start = farStart(r), open: Key = { ...start, yaw: 0, pitch: farPitch(start.z), fov: FOV, wait: 0.6 };
  const shots: TourShot[] = [];
  let keys: Key[] = [open];
  if (l.tour && faces.length) {
    // a marked start: the walk goes from the end of the run nearer to it, and the first look is along the way
    const s = standable(r, l.tour), f0 = faces[0], f1 = faces[faces.length - 1], first = f0.p(f0.a0, 60), last = f1.p(f1.a1, 60);
    if (Math.hypot(last.x - s.x, last.z - s.z) < Math.hypot(first.x - s.x, first.z - s.z)) {
      faces.reverse();
      faces.forEach((f, i) => { faces[i] = { ...f, p: (a, d) => f.p(f.a0 + f.a1 - a, d), tall: (a) => f.tall(f.a0 + f.a1 - a), high: (a) => f.high(f.a0 + f.a1 - a), up: (a) => f.up(f.a0 + f.a1 - a) }; });
    }
    const deep = r.island ? r.island.z0 : r.run + 170; // beside the run, not in front of the kitchen
    const yaw = s.z > deep ? 0 : s.x > r.mid ? -90 : 90;
    keys = [{ ...s, yaw, pitch: farPitch(yaw ? Math.max(200, Math.abs(s.x - (yaw < 0 ? 0 : 2 * r.mid)) - r.run) : s.z), fov: FOV, wait: 1.2 }];
  }
  // first closer to the middle, still facing the kitchen, and only then along the fronts
  const front = Math.max(r.run + 200, r.island ? r.island.z1 + (l.island?.stools ? 95 : 70) : 0);
  if (!keys[0].yaw && keys[0].z - front > 60) {
    const p = { x: l.tour ? keys[0].x : r.mid, z: front };
    if (clear(r, p) >= BODY && walkway(r, keys[0], p).length === 2) keys.push({ ...p, yaw: 0, pitch: farPitch(front), fov: FOV });
  }
  // the walk on to the next place: i = its number along the same run, top = how high the picture reached before it
  const go = (s: Stand, i: number, ends: boolean, top = 0) => {
      const last = keys[keys.length - 1];
      const way = walkway(r, last, s, i ? LEAN : BODY); // along one run: straight
      const long = way.slice(1).reduce((m, p, k) => m + Math.hypot(p.x - way[k].x, p.z - way[k].z), 0);
      if (!way.length || long > 520) { // too long a detour: cut to it instead of walking it
        shots.push(shot(keys, fit));
        keys = [{ ...s, wait: 0.5 }];
        return;
      }
      // the head turns to the next wall early on the way, then the walk goes on facing it
      let gone = 0, hold = 0;
      const dense: P2[] = [];
      way.slice(1).forEach((p, k) => { const q = way[k], n = Math.max(1, Math.ceil(Math.hypot(p.x - q.x, p.z - q.z) / 12)); for (let j = 1; j <= n; j++) dense.push({ x: q.x + ((p.x - q.x) * j) / n, z: q.z + ((p.z - q.z) * j) / n }); });
      const rad = (s.yaw * Math.PI) / 180, away = (p: P2) => s.d - (p.x - s.x) * Math.sin(rad) + (p.z - s.z) * Math.cos(rad); // from the fronts
      if (l.tour && !s.yaw && !shots.length && keys.length === 1) {
        // walking in from a marked start outside the kitchen: eyes ahead until the cabinets are really in front, not a wall
        const seen = (p: P2) => {
          const at = (d: number) => ({ x: p.x + Math.sin(rad) * d, z: p.z - Math.cos(rad) * d }), d = away(p), t = at(d + 10);
          return r.units.some((u) => rectDist(u, t) < 1) && !r.solid.some((w) => w !== r.solid[r.solid.length - 1] && crosses(w, p, at(d - 4)));
        };
        let at: P2 = last, g = 0;
        for (const p of dense) { g += Math.hypot(p.x - at.x, p.z - at.z); at = p; if (!seen(p)) hold = g; }
        hold = Math.min(hold, long - 1);
      }
      const turn = Math.min(long - hold, 150);
      let q: P2 = last;
      for (const p of dense) {
        gone += Math.hypot(p.x - q.x, p.z - q.z);
        q = p;
        const k = turn < 1 ? 1 : clamp((gone - hold) / turn, 0, 1), e = long < 1 ? 1 : gone / long;
        let pitch = last.pitch + (s.pitch - last.pitch) * e, fov = last.fov + (s.fov - last.fov) * e;
        // already facing the run: wherever the way passes, all of its height
        const d = away(p);
        if (k > 0.85 && d > 40 && d < 215) ({ pitch, fov } = frame(d, Math.max(s.top, top)));
        keys.push({ ...p, yaw: last.yaw + (s.yaw - last.yaw) * k, pitch, fov });
      }
      keys[keys.length - 1] = { ...keys[keys.length - 1], yaw: s.yaw, pitch: s.pitch, fov: s.fov, wait: Math.abs(s.yaw) === 180 ? 1.8 : ends ? 0.9 : 0 };
  };
  const isl = r.island && l.island?.base.some((u) => u.kind !== "gap") && l.island.gap >= 85 ? r.island : null;
  let islandSeen = false;
  const groups = standsFor(r, faces, keys[keys.length - 1]);
  groups.forEach((stands, n) => {
    stands.forEach((s, i) => go(s, i, i === 0 || i === stands.length - 1, i ? stands[i - 1].top : 0));
    // standing in the passage with the main run seen: a turn to the island behind, whole in one look
    if (!isl || islandSeen || !stands.length || stands[0].yaw) return;
    const last = keys[keys.length - 1], z = r.run + standsOff(l.walls[mi]) + 24, d = isl.z0 - z, half = (isl.x1 - isl.x0) / 2, mid = (isl.x0 + isl.x1) / 2;
    const f = frame(d, 110, 72), slack = Math.tan((f.fov * Math.PI) / 360) * 1.78 * d * 0.85 - half;
    const at = { x: clamp(last.x, mid - Math.max(0, slack), mid + Math.max(0, slack)), z };
    if (last.z > isl.z0 + 40 || slack < 0 || Math.abs(at.x - last.x) > 260 || clear(r, at) < LEAN) return;
    // turning the way of the walk: toward the next run, or on with the last steps
    const next = groups.slice(n + 1).find((g) => g.length)?.[0].yaw, side = next || (stands.length > 1 ? stands[stands.length - 1].x - stands[0].x : last.x - mid) || 1;
    // beside a fridge or a tall cabinet no lens takes it whole while the head turns past it: first a few steps aside, still facing the run
    const off = (p: P2) => Math.min(...r.tall.map((t) => rectDist(t, p)), 1e4), aside = { x: at.x, z: last.z }, end = stands[stands.length - 1];
    if (off(last) < 215 && off(aside) > off(last) + 20 && clear(r, aside) >= LEAN && walkway(r, last, aside, LEAN).length === 2) go({ ...end, ...aside }, 1, false, end.top);
    go({ ...at, yaw: side < 0 ? -180 : 180, d, top: 110, ...f }, 1, true);
    islandSeen = true;
  });
  shots.push(shot(keys, fit));

  // where the walk doesn't pass there, the island's own fronts by themselves: from the passage, with the back to the counter
  if (isl && !islandSeen) {
    const face: Face = {
      p: (a, d) => ({ x: isl.x1 - a, z: isl.z0 - d }), yaw: 180, a0: 0, a1: isl.x1 - isl.x0, tall: () => false, high: () => 0, up: () => 0,
    };
    const s = standsFor(r, [face], null, true)[0] || [];
    if (s.length === 1) {
      const w = Math.min(50, (isl.x1 - isl.x0) / 4);
      shots.push(shot([{ ...s[0], x: s[0].x + w, wait: 0.2 }, { ...s[0], x: s[0].x - w, wait: 0.2 }]));
    } else if (s.length) shots.push(shot(s.map((k) => ({ ...k, wait: 0.2 }))));
  }
  // the end: stepping back until the whole kitchen, from its first cabinet to its last, is in the picture, and staying on it
  const all = [...r.units, ...(r.island ? [r.island] : [])], x0 = Math.min(...all.map((q) => q.x0)), x1 = Math.max(...all.map((q) => q.x1));
  if (all.length) {
    const half = Math.tan((tourLens(aspect, 0, FOV).fov * Math.PI) / 360) * 0.93, front = Math.max(...all.map((q) => q.z1)), x = (x0 + x1) / 2; // a little air around
    // the front corners are the first to fall out, to the sides or below. A wall behind is no matter: from its back it isn't drawn
    const z = Math.max(start.z, front + (h.ceiling + 14) / (2 * half), ...all.map((q) => q.z1 + Math.max(x - q.x0, q.x1 - x) / (half * aspect)));
    const near = Math.max(z - 70, r.island ? r.island.z1 + 100 : r.run + 170), low = Math.min(farPitch(z), frame(z - front, h.ceiling + 4).pitch);
    const first = Math.min(z, near), close = !r.island && first - front > 150 ? whole(first - front, h.ceiling + 3) : { pitch: Math.min(farPitch(near), low), fov: FOV };
    shots.push(shot([{ x, z: first, yaw: 0, ...close, wait: 0.2 }, { x, z, yaw: 0, pitch: low, fov: FOV, wait: 2.2 }], fit));
  }
  return shots;
}
