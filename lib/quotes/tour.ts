// The kitchen tour: where the camera goes and what it looks at, worked out from the layout.
// It starts from the wide view, passes the tall cabinets, oven, sink and cooktop, turns around the island
// and comes back. The camera stays on the open side: never inside a cabinet, the island or a wall.
import { endWallLen, FRONT_THICK, hasCounter, heightsOf, islandBox, mainWallIndex, placed, wallGeometry, type KitchenLayout } from "./layout";

type P3 = [number, number, number];
export type TourStop = { eye: P3; look: P3 };

const clamp = (v: number, a: number, b: number) => (a > b ? (a + b) / 2 : Math.max(a, Math.min(b, v)));

/** How far left and right the camera may go without a side wall standing between it and what it looks at (depth z). */
function sideLimits(l: KitchenLayout, z: number): [number, number] {
  const mi = mainWallIndex(l), len = l.walls[mi].length;
  const leftTo = l.walls.length === 3 ? l.walls[0].length : l.ends?.left ? endWallLen(l, "left") : 0;
  const rightTo = l.walls.length > 1 ? l.walls[mi + 1].length : l.ends?.right ? endWallLen(l, "right") : 0;
  return [leftTo > z ? 45 : -Infinity, rightTo > z ? len - 45 : Infinity];
}

/** The wide view the tour starts and ends at: the usual 3D view, moved in if a side wall would hide the kitchen. */
export function tourWide(l: KitchenLayout, view: TourStop): TourStop {
  let [a, b] = sideLimits(l, heightsOf(l).depth + FRONT_THICK + 60);
  // a wall closing most of the kitchen's open side isn't drawn from behind, only its end is: stand so the end is beside the kitchen, not in front of it
  const n = l.walls.length, len = l.walls[mainWallIndex(l)].length;
  if (n > 1 && l.ends?.right && endWallLen(l, "right") > len / 2) a = Math.max(a, len - endWallLen(l, "right") + 50);
  if (n === 3 && l.ends?.left && endWallLen(l, "left") > len / 2) b = Math.min(b, endWallLen(l, "left") - 50);
  return { ...view, eye: [clamp(view.eye[0], a, b), view.eye[1], view.eye[2]] };
}

/** Stops in cm (x right, y up, z toward the room), without the wide view at both ends. */
export function tourStops(l: KitchenLayout): TourStop[] {
  const h = heightsOf(l), geo = wallGeometry(l), mi = mainWallIndex(l), main = l.walls[mi];
  const run = h.depth + FRONT_THICK, isl = islandBox(l);
  const has = (i: number) => !!l.walls[i]?.base.some((u) => u.kind !== "gap");
  // the free width between the side runs (or the side walls)
  const left = (l.walls.length === 3 && has(0) ? run + 110 : 60), right = main.length - (l.walls.length > 1 && has(mi + 1) ? run + 110 : 60);
  // with an island everything is seen from its far side, over the stools
  const zMin = Math.max(run + 60, isl ? isl.cz + isl.d / 2 + (l.island?.stools ? 95 : 65) : 0);
  const wallUnit = !hasCounter(l);

  // what is worth stopping at, wall by wall from left to right
  type Spot = { wall: number; a: number; y: number };
  const spots: Spot[] = [];
  l.walls.forEach((w, i) => {
    const mine: Spot[] = [];
    for (const u of placed(w.base)) {
      const y = ["fridge", "tall", "tall_oven", "column"].includes(u.kind) ? 125 : u.kind === "sink" || u.kind === "cooktop" ? h.base : 0;
      if (y) mine.push({ wall: i, a: u.a + u.w / 2, y });
    }
    for (const u of placed(w.upper)) if (u.kind === "open") mine.push({ wall: i, a: u.a + u.w / 2, y: 130 });
    mine.sort((a, b) => a.a - b.a);
    // neighbours closer than 130 cm are one stop
    const joined: (Spot & { n: number })[] = [];
    for (const s of mine) {
      const k = joined[joined.length - 1];
      if (k && s.a - k.a < 130) { k.a = (k.a * k.n + s.a) / (k.n + 1); k.y = (k.y * k.n + s.y) / (k.n + 1); k.n++; }
      else joined.push({ ...s, n: 1 });
    }
    // a wall with cabinets but nothing special gets one look at its middle; a long main wall gets both its ends
    if (!joined.length && has(i)) joined.push({ wall: i, a: w.length / 2, y: h.base, n: 1 });
    if (i === mi && joined.length === 1 && w.length > 220) {
      const at = joined[0].a > w.length / 2 ? w.length * 0.22 : w.length * 0.78;
      const extra = { wall: i, a: at, y: wallUnit ? 125 : h.base + 15, n: 1 };
      if (at < joined[0].a) joined.unshift(extra); else joined.push(extra);
    }
    spots.push(...joined);
  });

  const stops: TourStop[] = spots.map((s) => {
    const g = geo[s.wall];
    const look: P3 = [g.x + g.dx * s.a + g.nx * run * 0.8, s.y, g.z + g.dz * s.a + g.nz * run * 0.8];
    const far = wallUnit ? 230 : 175;
    const main = s.wall === mi;
    // the main wall is seen a little from the side, a side wall from further out in the room
    const x = main ? look[0] + (look[0] < (left + right) / 2 ? 55 : -55) : look[0] + g.nx * far;
    const z = main ? run + far : look[2] + 95;
    return { eye: [clamp(x, left, right), 152, Math.max(zMin, z)], look };
  });

  if (isl) {
    // around the island on its open side, from the end the walk finished at to the other one
    const last = stops[stops.length - 1]?.eye[0] ?? right;
    const dir = last > isl.cx ? 1 : -1, r = isl.w / 2 + 110;
    const [a, b] = sideLimits(l, isl.cz - isl.d / 2 - 20);
    for (const deg of [28, 62, 118, 152]) {
      const t = (deg * Math.PI) / 180;
      stops.push({
        eye: [clamp(isl.cx + dir * r * Math.cos(t), a, b), 168, Math.max(zMin, isl.cz + (isl.d / 2 + 150) * Math.sin(t))],
        look: [isl.cx - dir * 25 * Math.cos(t), 85, isl.cz - 20],
      });
    }
  }
  return stops;
}

/** The camera at any moment of the tour (0..1), at an even pace, and how many seconds it takes. In cm. */
export function tourPath(stops: TourStop[], wide: TourStop) {
  const pts = [wide, ...stops, wide].map((s) => [...s.eye, ...s.look]);
  const n = pts.length - 1;
  const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) + 0.6 * Math.hypot(a[3] - b[3], a[4] - b[4], a[5] - b[5]);
  // slopes that never overshoot a stop (monotone cubic), so the smooth path stays within the safe area
  const gap = pts.slice(1).map((p, i) => Math.max(1, dist(pts[i], p)));
  const slope = pts.map((_, i) => pts[0].map((_, k) => {
    if (i === 0 || i === n) return 0;
    const d0 = (pts[i][k] - pts[i - 1][k]) / gap[i - 1], d1 = (pts[i + 1][k] - pts[i][k]) / gap[i];
    return d0 * d1 <= 0 ? 0 : (2 * d0 * d1) / (d0 + d1);
  }));
  const at = (i: number, u: number) => pts[i].map((p0, k) => {
    const p1 = pts[i + 1][k], g = gap[i], u2 = u * u, u3 = u2 * u;
    return p0 * (2 * u3 - 3 * u2 + 1) + slope[i][k] * g * (u3 - 2 * u2 + u) + p1 * (3 * u2 - 2 * u3) + slope[i + 1][k] * g * (u3 - u2);
  });
  const PER = 60;
  const samples: number[][] = [], len: number[] = [0];
  for (let i = 0; i < n; i++) for (let j = 0; j < PER; j++) samples.push(at(i, j / PER));
  samples.push(pts[n]);
  for (let i = 1; i < samples.length; i++) len.push(len[i - 1] + dist(samples[i - 1], samples[i]));
  const total = len[len.length - 1];
  const seconds = clamp(total / 95, 14, 26);
  return {
    seconds,
    at(t: number): TourStop {
      const x = clamp(t, 0, 1);
      // starts and stops softly, even in between
      const e = 0.08, s = x < e ? (x * x) / (2 * e) : x > 1 - e ? 1 - e - ((1 - x) * (1 - x)) / (2 * e) : x - e / 2;
      const want = (s / (1 - e)) * total;
      let lo = 0, hi = len.length - 1;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (len[m] <= want) lo = m; else hi = m; }
      const f = clamp((want - len[lo]) / Math.max(1e-6, len[hi] - len[lo]), 0, 1);
      const p = samples[lo].map((v, k) => v + (samples[hi][k] - v) * f);
      return { eye: [p[0], p[1], p[2]], look: [p[3], p[4], p[5]] };
    },
  };
}
