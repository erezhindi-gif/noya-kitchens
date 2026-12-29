"use client";
// The kitchen in 3D, built from the same centimeters as the drawing, so the proportions match.
// The client turns it with a finger. In `still` mode (the PDF) it renders one frame into an image.
// It draws only when something changed and never swaps to another quality when it stops, so nothing jumps
// and the graphics card stays free for the other windows. Erez paints fronts on it with a touch (`paint`).
import { useEffect, useRef, useState, type MutableRefObject } from "react";
import type * as T from "three";
import {
  COUNTER_COLORS, FRONT_COLORS, FRONT_THICK, SIDE_PANEL, FRIDGE_BLACK, fridgeNiche, beamHeight, sidesOf, type Sides, colorOf, corniceBoxes, handleOf, columnParts, openingBox, cornerPart, modelAt, islandEndW, crossDepth, standOff, type Stood, counterDepth, counterSpans, counterSpansOver, wallFillers, besideFiller, WALL_FILLER, endWallLen, frontsFrom, hasCounter, heightsOf, islandBox, islandEnds, islandExtras, islandSeat, panelHeights, tvSize, mainWallIndex, partsOf, placed, drawerHeights, tallOvenParts, tallDoors, shelfYs, onCounter, tallHandleRight, sideHandleY, upperBox, wallGeometry,
  type BaseUnit, type KitchenLayout, type LayoutHeights, type UpperRow, type UpperUnit,
} from "@/lib/quotes/layout";
import { bluranImg, bluranOf } from "@/lib/quotes/bluran";
import { polymerDecor } from "@/lib/quotes/polymer";
import TourStart from "./TourStart";
import { kitchenTour, tourLens, type TourPose, type TourShot } from "@/lib/quotes/tour";
import { downloadBlob } from "./pdf";
import { kitchenLight, type LightMark, type Room } from "./kitchenLight";
import { grainTexture, oakTexture, paneMaterial, stoneTexture } from "./kitchenTextures";

type Three = typeof import("three");
type Mats = Record<"front" | "upper" | "carcass" | "upperCarcass" | "counter" | "plinth" | "steel" | "glass" | "handle" | "wall" | "floor" | "shelf" | "sink" | "grip" | "black" | "zone" | "display" | "inox" | "groove" | "stool", T.Material>;

const M = 0.01; // cm → m
const SWATCH = 1.2; // how much of a board (m) the swatch photo of a wood or stone front shows

// Bluran swatches stay loaded between rebuilds, so painting a door doesn't flash
const swatches = new Map<string, T.Texture>();
function shade(three: Three, hex: string, k: number) {
  const c = new three.Color(hex);
  return c.multiplyScalar(k);
}

/** Builds the whole kitchen as one group, in meters. */
function buildKitchen(three: Three, layout: KitchenLayout, showInside = false) {
  const l = standOff(layout);
  const h = heightsOf(l);
  const front = colorOf(l.colors?.front, FRONT_COLORS, FRONT_COLORS.white.hex);
  const upper = colorOf(l.colors?.upper || l.colors?.front, FRONT_COLORS, front);
  const counter = colorOf(l.colors?.counter, COUNTER_COLORS, COUNTER_COLORS.white_stone.hex);
  const stoneTop = (l.colors?.counter || "white_stone").endsWith("_stone");
  const handles = !l.colors?.handles || l.colors.handles === "bar";
  const grip = l.colors?.handles === "integral";
  const hl = handleOf(l);
  const seamLine = new three.LineBasicMaterial({ color: "#000000", transparent: true, opacity: 0.3 });
  const seamLight = new three.LineBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.16 });
  /** a light line on a dark front, a dark line on a light one */
  const seamFor = (m: T.Material) => {
    const c = (m as T.MeshStandardMaterial).color;
    if (!c || (m as T.MeshStandardMaterial).map) return seamLine;
    const hsl = { h: 0, s: 0, l: 1 };
    c.getHSL(hsl);
    return hsl.l < 0.42 ? seamLight : seamLine;
  };
  // the door model (Bluran polymer): a raised frame around the panel, board grooves, or glass
  const std = (color: T.ColorRepresentation, rough = 0.6, metal = 0, extra: Partial<T.MeshStandardMaterialParameters> = {}) =>
    new three.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra });
  // Bluran shades: the swatch photo laid on the doors (wood, stone, concrete…), or its color; high gloss shines.
  // The PDF waits for every swatch to load before it takes its picture.
  const loading: Promise<unknown>[] = [];
  const cache = new Map<string, T.Material>();
  const matOf = (v: string | undefined, fallback: T.Material) => {
    if (!v) return fallback;
    const hit = cache.get(v);
    if (hit) return hit;
    const bl = bluranOf(v);
    let m: T.Material;
    if (bl && bl.tex) {
      const mat = std("#ffffff", bl.gloss ? 0.18 : 0.5);
      mat.userData = { swatch: true, grain: /אלון|אגוז|פורניר|אורן|מייפל|בוק|אבוני|זית טבעי|עץ/.test(bl.name) ? grainTexture(three) : undefined };
      const url = bluranImg(bl);
      const have = swatches.get(url);
      if (have) mat.map = have;
      else loading.push(new Promise((ok) => {
        new three.TextureLoader().load(url, (t) => { t.colorSpace = three.SRGBColorSpace; t.wrapS = t.wrapT = three.MirroredRepeatWrapping; t.anisotropy = 8; swatches.set(url, t); mat.map = t; mat.needsUpdate = true; ok(t); }, undefined, () => { mat.color.set(bl.hex); ok(null); });
      }));
      m = mat;
    } else m = std(colorOf(v, FRONT_COLORS, "#f2f1ec"), bl?.gloss || bl?.group === "זכוכית" ? 0.15 : 0.55);
    cache.set(v, m);
    return m;
  };
  const mats: Mats = {
    front: matOf(l.colors?.front, std(front, 0.55)),
    upper: matOf(l.colors?.upper || l.colors?.front, std(upper, 0.55)),
    carcass: std(shade(three, front, 0.55), 0.8),
    upperCarcass: std(shade(three, upper, 0.55), 0.8),
    counter: std(counter, 0.35),
    plinth: l.colors?.plinth ? (l.colors.plinth === "front" ? std(front, 0.55) : std(colorOf(l.colors.plinth, FRONT_COLORS, "#4a4642"), 0.6)) : std("#4a4642", 0.9),
    steel: std("#d4d7da", 0.32, 0.8),
    glass: std("#0c0c0d", 0.07, 0),
    handle: hl.metal > 0.5 ? std(new three.Color(hl.hex).multiplyScalar(1.45), 0.3, hl.metal) : std(hl.hex, 0.35, hl.metal),
    wall: std("#f4f1eb", 0.92, 0, { side: three.FrontSide }),
    floor: std("#ffffff", 0.42, 0),
    shelf: std("#e3ddd2", 0.7),
    sink: std("#c3c8cb", 0.3, 0.85),
    // the integral handle's groove: black, aluminum, or the cabinet's own color (set per front below)
    grip: l.colors?.grip === "alu" ? std("#b9bcbf", 0.35, 0.7) : std("#2b2724", 0.85),
    groove: std("#000000", 0.9, 0, { transparent: true, opacity: 0.22 }),
    stool: std("#2f2a26", 0.55),
    black: std("#141414", 0.4, 0.2),
    zone: std("#3a3a3c", 0.25, 0.1),
    display: std("#0b1a22", 0.2, 0.1, { emissive: new three.Color("#16384a"), emissiveIntensity: 0.6 }),
    inox: std("#d2d5d7", 0.24, 0.92),
  };
  /** a unit's own material, and one per door/drawer (index as in the drawing: left to right, top to bottom) */
  const unitMats = (u: { color?: string; fronts?: string[] }, base: T.Material) => {
    const own = matOf(u.color, base);
    return (i: number) => matOf(u.fronts?.[i] || undefined, own);
  };
  // a standing fridge in its usual black: brushed dark steel, which shows the room in it
  const darkSteel = std("#3f4042", 0.27, 0.85);
  const root = new three.Group();
  const led = std("#fff4d6", 0.4, 0, { emissive: new three.Color("#ffe6ae"), emissiveIntensity: 2.2 });

  const box = (parent: T.Object3D, mat: T.Material, w: number, hh: number, d: number, cx: number, cy: number, cz: number) => {
    const m = new three.Mesh(new three.BoxGeometry(Math.max(0.1, w) * M, Math.max(0.1, hh) * M, Math.max(0.1, d) * M), mat);
    m.position.set(cx * M, cy * M, cz * M);
    if (mat.userData.swatch) {
      // the pattern keeps its true size and runs on from door to door, as fronts cut from one board do
      const uv = m.geometry.attributes.uv, p = m.geometry.attributes.position, n = m.geometry.attributes.normal;
      for (let i = 0; i < uv.count; i++) {
        const x = p.getX(i) + cx * M, y = p.getY(i) + cy * M, z = p.getZ(i) + cz * M;
        if (Math.abs(n.getX(i)) > 0.5) uv.setXY(i, z / SWATCH, y / SWATCH);
        else if (Math.abs(n.getY(i)) > 0.5) uv.setXY(i, x / SWATCH, z / SWATCH);
        else uv.setXY(i, x / SWATCH, y / SWATCH);
      }
    }
    parent.add(m);
    return m;
  };

  let slab = 0;
  const strip = (parent: T.Object3D, w: number, hh: number, d: number, cx: number, cy: number, cz: number) => { box(parent, led, w, hh, d, cx, cy, cz).userData = { led: "strip" } satisfies LightMark; };
  /** the counter's stone keeps its scale on a piece of any size */
  const counterMat = (w: number, d: number) => {
    if (!stoneTop) return mats.counter;
    const tex = stoneTexture(three, counter, l.colors?.counter === "black_stone").clone();
    tex.repeat.set(w / 240, d / 240);
    tex.offset.set((slab * 0.37) % 1, (slab++ * 0.61) % 1); // every slab from another place in the stone
    tex.needsUpdate = true;
    return std("#ffffff", 0.2, 0, { map: tex });
  };
  /** marks a mesh as part of a front, so a touch can paint it (see paintFront) */
  const tag = (m: T.Mesh, front: string | undefined, panel: T.Mesh = m) => {
    if (front) m.userData = { front, panel };
    return m;
  };
  /** A door or drawer front with its handle; (x0,y0) is its lower-left corner on the run's face at depth z. */
  // Erez's rule: with integral handles, the fronts above the fridge line (over the fridge, over the microwave, the
  // uppers and the top row) and the pantry doors get no grip, they open by push; a bar handle stays as it was
  const push = <S,>(side: S) => (grip ? undefined : side);
  const frontPanel = (p: T.Object3D, mat: T.Material, x0: number, y0: number, w: number, hh: number, z: number, side: "top" | "bottom" | "mid" | "mid-r" | undefined, ref?: string, glass?: string) => {
    if (showInside) return; // the view with the fronts off, to see what's in the cabinets
    // "mid-r": a tall door's handle on its right edge (away from a wall on the left)
    const handle = side === "mid-r" ? "mid" : side;
    const ex = (off: number) => (side === "mid-r" ? x0 + w - off : x0 + off);
    if (glass) {
      // a vitrine: glass in a frame
      const t = 2.2;
      tag(box(p, mat, w - 0.4, t, 1.8, x0 + w / 2, y0 + hh - t / 2 - 0.2, z + 0.9), ref);
      tag(box(p, mat, w - 0.4, t, 1.8, x0 + w / 2, y0 + t / 2 + 0.2, z + 0.9), ref);
      tag(box(p, mat, t, hh - 0.4, 1.8, x0 + t / 2 + 0.2, y0 + hh / 2, z + 0.9), ref);
      tag(box(p, mat, t, hh - 0.4, 1.8, x0 + w - t / 2 - 0.2, y0 + hh / 2, z + 0.9), ref);
      const pane = new three.Mesh(new three.BoxGeometry((w - t * 2) * M, (hh - t * 2) * M, 0.6 * M), std(glass === "smoked" ? "#3d4347" : "#dfeef7", 0.08, 0, { transparent: true, opacity: glass === "smoked" ? 0.65 : 0.3 }));
      pane.position.set((x0 + w / 2) * M, (y0 + hh / 2) * M, (z + 0.9) * M);
      p.add(pane);
      if (handles && handle) box(p, mats.handle, Math.min(16, w * 0.45), 1.2, 1.6, x0 + w / 2, handle === "top" ? y0 + hh - 4 : y0 + 4, z + 2.6);
      return;
    }
    // 3 mm between fronts, and a thin dark outline so every front reads on its own
    const panel = tag(box(p, mat, w - 0.3, hh - 0.3, 1.8, x0 + w / 2, y0 + hh / 2, z + 0.9), ref);
    const seam = new three.LineSegments(new three.EdgesGeometry(panel.geometry), seamFor(mat));
    seam.position.copy(panel.position);
    p.add(seam);
    const dec = polymerDecor(modelAt(l, ref, hh), w, hh);
    if (dec) {
      const fz = z + 1.8;
      if (dec.inner) {
        const { x: ix, y: iy, w: iw, h: ih } = dec.inner;
        // the frame stands 0.6 proud of the panel
        tag(box(p, mat, w - 0.3, iy - 0.15, 0.6, x0 + w / 2, y0 + 0.15 + (iy - 0.15) / 2, fz + 0.3), ref, panel);
        tag(box(p, mat, w - 0.3, hh - iy - ih - 0.15, 0.6, x0 + w / 2, y0 + iy + ih + (hh - iy - ih - 0.15) / 2, fz + 0.3), ref, panel);
        tag(box(p, mat, ix - 0.15, ih, 0.6, x0 + 0.15 + (ix - 0.15) / 2, y0 + iy + ih / 2, fz + 0.3), ref, panel);
        tag(box(p, mat, w - ix - iw - 0.15, ih, 0.6, x0 + ix + iw + (w - ix - iw - 0.15) / 2, y0 + iy + ih / 2, fz + 0.3), ref, panel);
        // the 3 mm between fronts, all around: the frame stands proud and would hide the outline of the panel behind it
        const edge = new three.LineSegments(new three.EdgesGeometry(new three.BoxGeometry((w - 0.3) * M, (hh - 0.3) * M, 0.02 * M)), seamFor(mat));
        edge.position.set((x0 + w / 2) * M, (y0 + hh / 2) * M, (fz + 0.64) * M);
        p.add(edge);
        for (const [gx, gy, gw, gh2] of [[x0 + w / 2, y0 + 0.075, w, 0.15], [x0 + w / 2, y0 + hh - 0.075, w, 0.15], [x0 + 0.075, y0 + hh / 2, 0.15, hh], [x0 + w - 0.075, y0 + hh / 2, 0.15, hh]]) box(p, mats.groove, gw, gh2, 0.1, gx, gy, fz + 0.3);
        // a thin shadow line where the frame steps down to the panel, so the design reads in any light
        const sl = 0.45, sz = fz + 0.62;
        box(p, mats.groove, iw + sl * 2, sl, 0.05, x0 + ix + iw / 2, y0 + iy - sl / 2, sz);
        box(p, mats.groove, iw + sl * 2, sl, 0.05, x0 + ix + iw / 2, y0 + iy + ih + sl / 2, sz);
        box(p, mats.groove, sl, ih, 0.05, x0 + ix - sl / 2, y0 + iy + ih / 2, sz);
        box(p, mats.groove, sl, ih, 0.05, x0 + ix + iw + sl / 2, y0 + iy + ih / 2, sz);
        if (dec.glass) {
          const pane = new three.Mesh(new three.BoxGeometry(iw * M, ih * M, 0.4 * M), std("#dfeef7", 0.08, 0, { transparent: true, opacity: 0.35 }));
          pane.position.set((x0 + ix + iw / 2) * M, (y0 + iy + ih / 2) * M, (fz + 0.1) * M);
          p.add(pane);
        }
      }
      if (dec.inner2) {
        // the second line of a stepped frame
        const q = dec.inner2, sz2 = fz + 0.1;
        box(p, mats.groove, q.w, 0.3, 0.05, x0 + q.x + q.w / 2, y0 + q.y, sz2);
        box(p, mats.groove, q.w, 0.3, 0.05, x0 + q.x + q.w / 2, y0 + q.y + q.h, sz2);
        box(p, mats.groove, 0.3, q.h, 0.05, x0 + q.x, y0 + q.y + q.h / 2, sz2);
        box(p, mats.groove, 0.3, q.h, 0.05, x0 + q.x + q.w, y0 + q.y + q.h / 2, sz2);
      }
      for (const [ax, ay, bx, by2] of dec.diags) {
        // a barn door brace, raised like the frame
        const len = Math.hypot(bx - ax, by2 - ay), br = new three.Mesh(new three.BoxGeometry(len * M, Math.min(9, w / 5) * M, 0.6 * M), mat);
        br.position.set((x0 + (ax + bx) / 2) * M, (y0 + (ay + by2) / 2) * M, (fz + 0.3) * M);
        br.rotation.z = Math.atan2(by2 - ay, bx - ax);
        p.add(br);
      }
      const gy = dec.inner ? dec.inner.y : 0.4, gh = dec.inner ? dec.inner.h : hh - 0.8;
      for (const lx of dec.lines) box(p, mats.groove, 0.35, gh, 0.2, x0 + lx, y0 + gy + gh / 2, fz + 0.05);
    }
    if (grip && handle) {
      // integral handle: a grip groove milled into the edge of the front
      const gm = l.colors?.grip === "front" ? mat : mats.grip;
      if (handle === "mid") tag(box(p, gm, 1.6, hh - 0.4, 0.5, ex(1.2), y0 + hh / 2, z + 1.6), ref, panel);
      else tag(box(p, gm, w - 0.4, 1.6, 0.5, x0 + w / 2, handle === "top" ? y0 + hh - 1.2 : y0 + 1.2, z + 1.6), ref, panel);
      return;
    }
    if (!handles || !handle) return;
    const hy = handle === "top" ? y0 + hh - 4 : handle === "bottom" ? y0 + 4 : sideHandleY(y0, hh);
    if (hl.style === "knob") {
      const knob = new three.Mesh(new three.CylinderGeometry(1.2 * M, 1.2 * M, 2.4 * M, 18), mats.handle);
      knob.rotation.x = Math.PI / 2;
      knob.position.set((handle === "mid" ? ex(5) : x0 + w / 2) * M, hy * M, (z + 2.8) * M);
      p.add(knob);
    } else if (hl.style === "edge") {
      if (handle === "mid") tag(box(p, mats.handle, 1, hh - 0.4, 1.2, ex(0.8), y0 + hh / 2, z + 2.2), ref, panel);
      else tag(box(p, mats.handle, w - 0.4, 1, 1.2, x0 + w / 2, handle === "top" ? y0 + hh - 0.7 : y0 + 0.7, z + 2.2), ref, panel);
    } else if (handle === "mid") tag(box(p, mats.handle, 1.2, Math.min(Math.max(hl.length, 30), hh * 0.5), 1.6, ex(5), hy, z + 2.6), ref, panel);
    else tag(box(p, mats.handle, Math.min(hl.length, w * 0.9), 1.2, 1.6, x0 + w / 2, hy, z + 2.6), ref, panel);
  };

  /** A built-in oven: black glass door in a steel frame, a control strip with a display and knobs, a bar handle. */
  const oven = (p: T.Object3D, x: number, y0: number, w: number, hh: number, z: number) => {
    box(p, mats.inox, w - 0.4, hh - 0.4, 1.6, x + w / 2, y0 + hh / 2, z + 0.8);
    const strip = Math.min(9, hh * 0.16), sy = y0 + hh - strip / 2 - 0.6;
    box(p, mats.black, w - 2.4, strip - 1.2, 0.4, x + w / 2, sy, z + 1.8);
    box(p, mats.display, Math.min(10, w * 0.18), strip * 0.45, 0.3, x + w / 2, sy, z + 2.05);
    for (const dx of [-0.32, 0.32]) {
      const knob = new three.Mesh(new three.CylinderGeometry(1.5 * M, 1.5 * M, 1.6 * M, 20), mats.inox);
      knob.rotation.x = Math.PI / 2;
      knob.position.set((x + w / 2 + dx * w) * M, sy * M, (z + 2.4) * M);
      p.add(knob);
    }
    box(p, mats.glass, w - 4, hh - strip - 3.5, 0.5, x + w / 2, y0 + (hh - strip) / 2 + 0.8, z + 1.85);
    box(p, mats.inox, w - 10, 1.4, 1.6, x + w / 2, y0 + hh - strip - 3.2, z + 3.2);
  };
  /** An induction hob flush in the counter: black glass with four cooking zones and a touch strip; gas: grates and burners. */
  const cooktop = (p: T.Object3D, cx: number, y: number, cz: number, w: number, gas = false) => {
    const d = 51;
    box(p, mats.glass, w, 0.5, d, cx, y + 0.25, cz);
    if (gas) {
      const nx = w >= 80 ? 3 : 2;
      for (let i = 0; i < nx; i++) for (const oz of [-0.22, 0.22]) {
        const ox = (i + 0.5) / nx - 0.5;
        const burner = new three.Mesh(new three.CylinderGeometry(3.5 * M, 4 * M, 2 * M, 20), mats.black);
        burner.position.set((cx + ox * w) * M, (y + 1.5) * M, (cz + oz * d) * M);
        p.add(burner);
        box(p, mats.black, Math.min(w / nx - 3, 22), 0.8, 1, cx + ox * w, y + 3, cz + oz * d);
        box(p, mats.black, 1, 0.8, 20, cx + ox * w, y + 3, cz + oz * d);
      }
      return;
    }
    for (const [ox, oz, r] of [[-0.25, -0.22, 9], [0.25, -0.22, 7.5], [-0.25, 0.2, 7.5], [0.25, 0.2, 9]] as const) {
      const ring = new three.Mesh(new three.RingGeometry((r - 0.5) * M, r * M, 40), mats.zone);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set((cx + ox * w) * M, (y + 0.52) * M, (cz + oz * d) * M);
      p.add(ring);
    }
    box(p, mats.zone, w * 0.5, 0.05, 2.4, cx, y + 0.53, cz + d / 2 - 3);
  };
  /** A modern faucet: a column with a curved spout over the basin. */
  const faucet = (p: T.Object3D, cx: number, y: number, z: number, finish?: string) => {
    const metal = finish === "black" ? std("#17171a", 0.35, 0.3) : finish === "gold" ? std("#b08d4a", 0.3, 0.8) : mats.inox;
    const col = new three.Mesh(new three.CylinderGeometry(1.5 * M, 1.8 * M, 28 * M, 20), metal);
    col.position.set(cx * M, (y + 14) * M, z * M);
    p.add(col);
    const arc = new three.Mesh(new three.TorusGeometry(9 * M, 1.3 * M, 12, 24, Math.PI), metal);
    arc.rotation.y = Math.PI / 2;
    arc.position.set(cx * M, (y + 28) * M, (z + 9) * M);
    p.add(arc);
    box(p, metal, 1.2, 4, 1.2, cx + 2.2, y + 22, z);
  };

  /** The body of a cabinet: solid, or with the fronts off an open box showing what's inside. */
  const body = (p: T.Object3D, mat: T.Material, x: number, y0: number, w: number, hh: number, z: number, u?: { inside?: { shelves?: number; drawers?: number; pull?: string }; kind?: string; cornerType?: string }, stack?: number) => {
    if (!showInside && !(u as { glass?: string } | undefined)?.glass) return box(p, mat, w - 0.2, hh, z, x + w / 2, y0 + hh / 2, z / 2);
    const t = 1.8, cz = z / 2, cx = x + w / 2, cy = y0 + hh / 2;
    box(p, mat, w - 0.2, hh, 0.8, cx, cy, 0.4);
    box(p, mat, t, hh, z, x + t / 2, cy, cz);
    box(p, mat, t, hh, z, x + w - t / 2, cy, cz);
    box(p, mat, w - 0.2, t, z, cx, y0 + t / 2, cz);
    box(p, mat, w - 0.2, t, z, cx, y0 + hh - t / 2, cz);
    const inner = w - t * 2 - 0.4;
    const metal = mats.inox, wood = mats.shelf;
    let room = hh, from = y0;
    if (u?.inside?.drawers || stack) {
      // inner drawers from the bottom: each an open tray
      const n = u?.inside?.drawers || stack || 0, dh = u?.inside?.drawers ? Math.min(16, (hh * 0.6) / n) : (hh - t * 2) / n;
      for (let i = 0; i < n; i++) {
        const y = y0 + t + i * dh + 0.5;
        box(p, metal, inner, 0.6, z - 6, cx, y, cz + 1);
        box(p, wood, inner, dh * 0.6, 1, cx, y + dh * 0.3, z - 2.5);
        box(p, metal, 1, dh * 0.5, z - 6, x + t + 0.9, y + dh * 0.25, cz + 1);
        box(p, metal, 1, dh * 0.5, z - 6, x + w - t - 0.9, y + dh * 0.25, cz + 1);
      }
      room -= n * dh + t;
      from += n * dh + t;
    }
    if (u?.inside?.pull === "trash") {
      const bw = inner / 2 - 1.5, bh = Math.min(hh - 12, 40);
      for (const k of [-1, 1]) box(p, mats.black, bw, bh, z - 14, cx + (k * (bw + 1.5)) / 2, y0 + t + bh / 2 + 2, cz + 2);
    }
    if (u?.inside?.pull === "pantry") {
      const shelves = Math.max(3, Math.floor(hh / 35));
      for (let i = 0; i < shelves; i++) {
        const y = y0 + t + 5 + (i * (hh - 12)) / shelves;
        box(p, metal, inner * 0.92, 0.5, z - 6, cx, y, cz + 1);
        box(p, metal, inner * 0.92, 7, 0.4, cx, y + 3.5, z - 3);
        box(p, metal, 0.4, 7, z - 6, x + t + inner * 0.05, y + 3.5, cz + 1);
        box(p, metal, 0.4, 7, z - 6, x + w - t - inner * 0.05, y + 3.5, cz + 1);
      }
    }
    if (u?.inside?.shelves) for (let i = 1; i <= u.inside.shelves; i++) box(p, wood, inner, 1.8, z - 3, cx, from + (room * i) / (u.inside.shelves + 1), cz);
    if (u?.cornerType === "carousel") for (const k of [0.3, 0.7]) {
      const disc = new three.Mesh(new three.CylinderGeometry(Math.min(inner, z) * 0.42 * M, Math.min(inner, z) * 0.42 * M, 1.2 * M, 28), metal);
      disc.position.set(cx * M, (y0 + hh * k) * M, cz * M);
      p.add(disc);
    }
    if (u?.cornerType === "pullout") for (const k of [0.3, 0.7]) box(p, metal, inner * 0.9, 1, z - 5, cx, y0 + hh * k, cz);
    return undefined;
  };
  /** A finished panel on the exposed side of a cabinet. */
  const sidePanels = (p: T.Object3D, mat: T.Material, sides: Sides, x: number, w: number, y0: number, hh: number, z: number) => {
    const deep = z + FRONT_THICK;
    // beside a lower unit the panel sits on the counter; under an upper cabinet beside it, it stops
    const one = (from: number | undefined, to: number | undefined, cx: number) => {
      const yb = Math.max(y0, from ?? y0), top = Math.min(y0 + hh, to ?? y0 + hh);
      if (top - yb > 0.5) box(p, mat, SIDE_PANEL, top - yb, deep, cx, yb + (top - yb) / 2, deep / 2);
    };
    if (sides.left) one(sides.leftFrom, sides.leftTo, x - SIDE_PANEL / 2);
    if (sides.right) one(sides.rightFrom, sides.rightTo, x + w + SIDE_PANEL / 2);
    // where a full-depth cabinet ends the panel, the panel turns and runs under it, between it and the flap below
    for (const cap of [sides.left ? sides.leftCap : undefined, sides.right ? sides.rightCap : undefined]) {
      if (!cap) continue;
      const cd = cap.d + FRONT_THICK;
      box(p, mat, cap.b - cap.a, SIDE_PANEL, cd, (cap.a + cap.b) / 2, cap.y - SIDE_PANEL / 2, cd / 2);
    }
  };
  /** A niche: a frame in the plane of the fronts, its back `recess` behind it. */
  const niche = (p: T.Object3D, mat: T.Material, x: number, y0: number, w: number, hh: number, front: number, recess: number, frame: number, shelves: number, ref?: string, tv?: boolean, tvGap?: number) => {
    const back = Math.max(0.1, front - recess);
    if (tv) {
      // a thin screen against the back of the niche
      const s = tvSize(w, hh, frame, tvGap);
      box(p, mats.black, s.w, s.h, 2.5, x + w / 2, y0 + hh / 2, back + 1.25);
      box(p, mats.glass, s.w - 1, s.h - 1, 0.2, x + w / 2, y0 + hh / 2, back + 2.6);
    }
    tag(box(p, mat, w, hh, back, x + w / 2, y0 + hh / 2, back / 2), ref);
    const mid = front - recess / 2;
    tag(box(p, mat, frame, hh, recess, x + frame / 2, y0 + hh / 2, mid), ref);
    tag(box(p, mat, frame, hh, recess, x + w - frame / 2, y0 + hh / 2, mid), ref);
    tag(box(p, mat, w - frame * 2, frame, recess, x + w / 2, y0 + frame / 2, mid), ref);
    tag(box(p, mat, w - frame * 2, frame, recess, x + w / 2, y0 + hh - frame / 2, mid), ref);
    for (let i = 1; i <= shelves; i++) tag(box(p, mat, w - frame * 2, 1.8, recess, x + w / 2, y0 + (hh * i) / (shelves + 1), mid), ref);
    if (l.lighting?.nicheLed) strip(p, w - frame * 2 - 2, 0.6, 1.5, x + w / 2, y0 + hh - frame - 0.3, front - 3);
  };

  const bowlMat = (color: string, w: number, d: number) => { const m = std(color, 0.35, 0.1); m.userData.bowl = { w: w * M, d: d * M }; return m; };
  /** One run of base cabinets along local x, backs at z=0, fronts facing +z. */
  const baseRun = (p: T.Object3D, units: BaseUnit[], depth: number, hs: LayoutHeights, at: string, withCounter = true, fall?: { left?: boolean; right?: boolean }) => {
    const f0 = frontsFrom(hs), f1 = hs.base - hs.counter, fh = f1 - f0;
    const z = depth; // the body; its front comes on top of it
    const atNum = at === "island" ? ("island" as const) : Number(at);
    const pl = placed(units);
    const plinthMat = at === "island" && l.island?.plinth ? matOf(l.island.plinth, mats.plinth) : mats.plinth;
    for (let idx = 0; idx < pl.length; idx++) {
      const u = pl[idx];
      const x = u.a, w = u.w, n = partsOf(u.kind, u.w, u.n);
      const r = (part: number) => `${at}.base.${idx}.${part}`;
      if (u.kind === "gap") continue;
      if (u.kind === "corner") {
        // a closed corner cabinet: only its filler strip shows, without a handle
        const c = cornerPart(units, idx, crossDepth(l, atNum, idx)), cd = u.d ?? depth;
        if (c.w > 0.01) {
          // at the start of a run the plinth goes on to the other run's plinth, which stands 6 cm back
          const pa = c.a > 0 ? c.a - 6 : c.a, pw = c.a + c.w - pa;
          if (hs.plinth > 0) box(p, plinthMat, pw, hs.plinth, cd - 6, x + pa + pw / 2, hs.plinth / 2, (cd - 6) / 2);
          body(p, mats.carcass, x + c.a, f0, c.w, f1 - f0, cd, u);
        }
        if (c.filler.w > 0.01) frontPanel(p, matOf(u.color, mats.front), x + c.filler.a, f0, c.filler.w + 0.4, fh, cd, u.cornerType ? "top" : undefined, r(-1));
        continue;
      }
      if (u.kind === "fridge") {
        const built = u.fridgeType === "built";
        const skin = built ? matOf(u.color, mats.front) : u.color && u.color !== FRIDGE_BLACK ? matOf(u.color, mats.inox) : darkSteel;
        // on a run that stands off its wall the fridge comes forward with it, flush with the fronts
        const fz0 = (u as Stood).own !== undefined ? u.d ?? depth : depth;
        const fd = fz0 + FRONT_THICK;
        // a standing fridge stands in a niche (formica on the neighbors' sides) with a cabinet above it up to the
        // tall cabinets; where it ends the kitchen, a 2 cm side panel closes it
        const nn = fridgeNiche(u, hs);
        const fx = x, fw = built ? w : nn.inner, fh = built ? hs.tall : nn.fh;
        if (!built) {
          sidePanels(p, mats.front, sidesOf(l, atNum, "base", idx), x, w, 0, nn.top, fz0);
          if (nn.over) {
            body(p, mats.carcass, fx, nn.over.y0, fw, nn.over.hh, fz0);
            frontPanel(p, matOf(u.fronts?.[0], mats.front), fx, nn.over.y0, fw, nn.over.hh, fz0, push("bottom" as const), r(0));
          }
        }
        // a real fridge: one or two columns (a wide one is two), freezer below, bar handles, a small display
        const cols = fw >= 100 ? 2 : 1, cw = (fw - 0.6) / cols, fz = fh * 0.36;
        box(p, mats.black, fw - 0.6, fh - 1, fd - 4, fx + fw / 2, (fh - 1) / 2, (fd - 4) / 2);
        for (let k = 0; k < cols; k++) {
          const cx = fx + 0.3 + cw * k + cw / 2;
          tag(box(p, skin, cw - 0.5, fh - fz - 1.2, 3, cx, fz + (fh - fz) / 2, fd - 1.5), r(-1));
          tag(box(p, skin, cw - 0.5, fz - 2, 3, cx, 1 + (fz - 2) / 2, fd - 1.5), r(-1));
          const hx = cols === 2 ? (k === 0 ? cx + cw / 2 - 5 : cx - cw / 2 + 5) : tallHandleRight(l, atNum, idx) ? fx + fw - 5 : fx + 5;
          if (built) { if (handles) { box(p, mats.handle, 1.4, 30, 1.8, hx, fz + 30, fd + 0.8); box(p, mats.handle, 1.4, 22, 1.8, hx, fz - 16, fd + 0.8); } continue; }
          box(p, mats.inox, 1.6, 45, 2.4, hx, fz + 40, fd + 1);
          box(p, mats.inox, 1.6, 30, 2.4, hx, fz - 22, fd + 1);
          box(p, mats.display, 6, 9, 0.3, cx, fz + (fh - fz) * 0.62, fd + 0.1);
        }
        continue;
      }
      const tall = u.kind === "tall" || u.kind === "tall_oven";
      const fm = unitMats(u, mats.front);
      const by = u.y ?? f0, dd = u.d ?? depth, zz = dd;
      if (u.y === undefined && hs.plinth > 0) box(p, plinthMat, w, hs.plinth, dd - 6, x + w / 2, hs.plinth / 2, (dd - 6) / 2);
      if (u.kind === "open") {
        niche(p, matOf(u.color, mats.front), x, by, w, (u.h ?? f1 - by), dd + 1.8, u.recess ?? dd + 1, u.frame ?? 2, n, r(-1));
        continue;
      }
      if (u.kind === "panel") {
        // a front with no cabinet of its own, in the plane of the fronts, closed behind so its side looks whole
        let yy = by;
        panelHeights(u, hs).forEach((ph, i) => {
          box(p, mats.carcass, w - 0.2, ph, zz, x + w / 2, yy + ph / 2, zz / 2);
          frontPanel(p, fm(i), x, yy, w, ph, zz, undefined, r(i));
          yy += ph;
        });
        continue;
      }
      if (u.kind === "column") {
        sidePanels(p, matOf(u.color, mats.front), sidesOf(l, atNum, "base", idx), x, w, u.y === undefined ? 0 : by, (columnParts(u, hs).reduce((a, c) => a + c.h, 0)) + (u.y === undefined ? by : 0), dd);
        for (const c of columnParts(u, hs)) {
          const pz = c.d ?? dd;
          const at = c.y0 + c.h > 120 ? "bottom" : "top";
          if (c.kind === "oven" || c.kind === "microwave" || c.kind === "coffee") {
            box(p, mats.carcass, w - 0.2, c.h, pz, x + w / 2, c.y0 + c.h / 2, pz / 2);
            oven(p, x, c.y0, w, c.h, pz);
            continue;
          }
          if (c.kind === "niche") {
            niche(p, matOf(u.color, mats.front), x, c.y0, w, c.h, pz + 1.8, c.recess ?? 10, c.frame ?? 2, c.n ?? 0, r(-1), c.tv, c.tvGap);
            continue;
          }
          box(p, mats.carcass, w - 0.2, c.h, pz, x + w / 2, c.y0 + c.h / 2, pz / 2);
          if (c.kind === "panel") frontPanel(p, fm(c.from), x, c.y0, w, c.h, pz, undefined, r(c.from));
          else if (c.kind === "doors") for (let k = 0; k < c.count; k++) frontPanel(p, fm(c.from + k), x + (k * w) / c.count, c.y0, w / c.count, c.h, pz, at, r(c.from + k));
          else for (let k = 0; k < c.count; k++) frontPanel(p, fm(c.from + k), x, c.y0 + c.h - ((k + 1) * c.h) / c.count, w, c.h / c.count, pz, at, r(c.from + k));
        }
        continue;
      }
      const top = u.h !== undefined ? by + u.h : tall ? hs.tall : f1;
      const bh = top - by;
      const stacked = u.kind === "drawers" || u.kind === "cooktop" ? n : u.kind === "tall_oven" ? tallOvenParts(u, hs).drawers : undefined;
      body(p, mats.carcass, x, by, w, bh, zz, u, stacked);
      sidePanels(p, matOf(u.color, mats.front), sidesOf(l, atNum, "base", idx), x, w, u.y === undefined ? 0 : by, bh + (u.y === undefined ? by : 0), zz);
      switch (u.kind) {
        case "doors":
        case "sink":
          for (let i = 0; i < n; i++) frontPanel(p, fm(i), x + (i * w) / n, by, w / n, bh, zz, "top", r(i), u.glass);
          break;
        case "drawers":
        case "cooktop":
        {
          // bottom and middle drawers 30, the top one what is left
          const hs3 = drawerHeights(n, bh);
          let yy = by;
          hs3.forEach((dh, i) => { frontPanel(p, fm(n - 1 - i), x, yy, w, dh, zz, "top", r(n - 1 - i)); yy += dh; });
          break;
        }
        case "dishwasher":
          frontPanel(p, fm(0), x, f0, w, fh, z, "top", r(0));
          break;
        case "oven": {
          const dr = Math.min(18, fh * 0.25);
          frontPanel(p, fm(0), x, f0, w, dr, z, "top", r(0));
          oven(p, x, f0 + dr, w, fh - dr, z);
          break;
        }
        case "tall": {
          // doors up to the fridge line and above it
          const ds = tallDoors(u, hs);
          let yy = by;
          // above the fridge line the grip is at the door's bottom, in one line with the cabinet over the fridge
          // the handle is never on the wall side
          const midSide = tallHandleRight(l, atNum, idx) ? "mid-r" : "mid";
          ds.forEach((dh, i) => { frontPanel(p, fm(ds.length - 1 - i), x, yy, w, dh, zz, push(ds.length === 2 && i === 1 ? "bottom" : midSide), r(ds.length - 1 - i)); yy += dh; });
          break;
        }
        case "tall_oven": {
          const t = tallOvenParts(u, hs);
          const dh = (t.d1 - t.d0) / t.drawers;
          for (let i = 0; i < t.drawers; i++) frontPanel(p, fm(t.drawers - 1 - i), x, t.d0 + i * dh, w, dh, z, "top", r(t.drawers - 1 - i));
          oven(p, x, t.d1, w, t.o1 - t.d1, z);
          if (t.m1 > t.o1 + 2) frontPanel(p, fm(t.drawers), x, t.o1, w, t.m1 - t.o1, z, "bottom", r(t.drawers));
          if (t.rest) frontPanel(p, fm(t.drawers + 1), x, t.m1, w, top - t.m1, z, push("bottom" as const), r(t.drawers + 1));
          break;
        }
      }
      if (u.kind === "sink") {
        // an undermount basin (the bowl seen in the counter) and a curved faucet
        const sw = Math.min(w - 14, 90), sd = 40, cz = depth / 2 + 2;
        const tone = u.sink?.color === "black" ? "#1c1c1e" : u.sink?.color === "white" ? "#f1efea" : "#8f969b";
        if (u.sink?.mount === "top") box(p, std(tone === "#8f969b" ? "#b4babe" : tone, 0.3, tone === "#8f969b" ? 0.35 : 0), sw + 2, 0.5, sd + 2, x + w / 2, hs.base + 0.1, cz);
        else box(p, mats.sink, sw, 0.3, sd, x + w / 2, hs.base + 0.05, cz);
        const bowls = u.sink?.bowls === 2 ? 2 : 1, bw = (sw - 3 - (bowls - 1) * 3) / bowls;
        for (let k = 0; k < bowls; k++) box(p, bowlMat(tone === "#8f969b" ? "#c2c7ca" : tone, bw, sd - 3), bw, 0.3, sd - 3, x + w / 2 - sw / 2 + 1.5 + bw / 2 + k * (bw + 3), hs.base + 0.2, cz);
        faucet(p, x + w / 2, hs.base, 8, u.sink?.faucet);
      }
      if (u.kind === "cooktop") cooktop(p, x + w / 2, hs.base, depth / 2 + 1, Math.min(u.hobW || 60, w - 2), u.hob === "gas");
    }
    if (withCounter && hasCounter(l)) {
      const over = (l.counter?.over ?? 2) + FRONT_THICK, spans = counterSpansOver(l, atNum, units, depth);
      spans.forEach((s, k) => {
        const cd = counterDepth(units, s, depth);
        box(p, counterMat(s.w, cd + over), s.w, hs.counter, cd + over, s.a + s.w / 2, hs.base - hs.counter / 2, (cd + over) / 2);
        if (l.counter?.splash) box(p, counterMat(s.w, l.counter.splash), s.w, l.counter.splash, 1, s.a + s.w / 2, hs.base + l.counter.splash / 2, 0.5);
        if (fall?.left && k === 0) box(p, counterMat(cd + over, hs.base), hs.counter, hs.base, cd + over, s.a - hs.counter / 2, hs.base / 2, (cd + over) / 2);
        if (fall?.right && k === spans.length - 1) box(p, counterMat(cd + over, hs.base), hs.counter, hs.base, cd + over, s.a + s.w + hs.counter / 2, hs.base / 2, (cd + over) / 2);
      });
    }
  };

  /** a row of upper cabinets; each cabinet may have its own depth, height and bottom */
  const upperRun = (p: T.Object3D, units: UpperUnit[], row: UpperRow, at: string) => {
    const pl = placed(units);
    for (let idx = 0; idx < pl.length; idx++) {
      const u = besideFiller(l, Number(at), row, idx, pl[idx]);
      const x = u.a, w = u.w, n = partsOf(u.kind, u.w, u.n, true);
      const r = (part: number) => `${at}.${row}.${idx}.${part}`;
      const { y0, hh: uh, d } = upperBox(u, h, row);
      if (u.kind === "gap" || u.kind === "corner") continue;
      if (u.kind === "hood") {
        box(p, mats.steel, w - 2, 12, 50, x + w / 2, y0 + 6, 25);
        if (u.hoodType === "flat") continue;
        const cw = Math.min(30, w * 0.4);
        box(p, mats.steel, cw, h.ceiling - y0 - 12, 24, x + w / 2, y0 + 12 + (h.ceiling - y0 - 12) / 2, 12);
        continue;
      }
      if (u.kind === "shelf") {
        const t = u.frame ?? 4;
        for (let i = 0; i < n; i++) tag(box(p, matOf(u.color, mats.upper), w, t, d, x + w / 2, y0 + (uh * i) / n + t / 2, d / 2), r(-1));
        continue;
      }
      if (u.kind === "open" && (u.recess || u.frame)) {
        niche(p, matOf(u.color, mats.upper), x, y0, w, uh, d + 1.8, u.recess ?? d, u.frame ?? 2, n, r(-1), u.tv, u.tvGap);
        continue;
      }
      if (u.kind === "open") {
        // standing on the counter it has no bottom of its own: the counter is its floor
        const om = matOf(u.color, mats.shelf), counter = onCounter(y0, h);
        if (!counter) box(p, om, w, 1.8, d, x + w / 2, y0 + 0.9, d / 2);
        box(p, om, w, 1.8, d, x + w / 2, y0 + uh - 0.9, d / 2);
        box(p, om, 1.8, uh, d, x + 0.9, y0 + uh / 2, d / 2);
        box(p, om, 1.8, uh, d, x + w - 0.9, y0 + uh / 2, d / 2);
        box(p, om, w - 3.6, uh, 0.8, x + w / 2, y0 + uh / 2, 0.4);
        for (const sy of shelfYs(uh, n, counter)) box(p, om, w - 3.6, 1.8, d - 2, x + w / 2, y0 + sy, d / 2);
        continue;
      }
      body(p, mats.upperCarcass, x, y0, w, uh, d, u);
      sidePanels(p, matOf(u.color, mats.upper), sidesOf(l, Number(at), row, idx), x, w, y0, uh, d);
      const um = unitMats(u, mats.upper);
      if (u.kind === "doors") for (let i = 0; i < n; i++) frontPanel(p, um(i), x + (i * w) / n, y0, w / n, uh, d, push("bottom" as const), r(i), u.glass);
      else for (let i = 0; i < n; i++) frontPanel(p, um(n - 1 - i), x, y0 + (i * uh) / n, w, uh / n, d, push("bottom" as const), r(n - 1 - i));
    }
  };

  const geo = wallGeometry(l);
  geo.forEach((g, i) => {
    const w = l.walls[i];
    const grp = new three.Group();
    grp.position.set(g.x * M, 0, g.z * M);
    grp.rotation.y = Math.atan2(-g.dz, g.dx);
    // the wall, with real holes for its windows and doors
    const outline = new three.Shape();
    outline.moveTo(0, 0);
    outline.lineTo(w.length * M, 0);
    outline.lineTo(w.length * M, h.ceiling * M);
    outline.lineTo(0, h.ceiling * M);
    outline.closePath();
    for (const o of w.openings || []) {
      const b = openingBox(o), y1 = Math.min(h.ceiling, b.y + b.h);
      const hole = new three.Path();
      hole.moveTo(o.a * M, b.y * M);
      hole.lineTo((o.a + o.w) * M, b.y * M);
      hole.lineTo((o.a + o.w) * M, y1 * M);
      hole.lineTo(o.a * M, y1 * M);
      hole.closePath();
      outline.holes.push(hole);
    }
    const wall = new three.Mesh(new three.ShapeGeometry(outline), mats.wall);
    wall.userData = WALL;
    grp.add(wall);
    for (const o of w.openings || []) {
      const b = openingBox(o), hh = Math.min(h.ceiling - b.y, b.h), cx = o.a + o.w / 2, cy = b.y + hh / 2;
      // frame all around, sticking out a little into the room
      box(grp, mats.shelf, o.w + 6, 3, 4, cx, b.y + hh + 1.5, -0.5);
      box(grp, mats.shelf, 3, hh + 3, 4, o.a - 1.5, cy, -0.5);
      box(grp, mats.shelf, 3, hh + 3, 4, o.a + o.w + 1.5, cy, -0.5);
      if (o.kind === "window") {
        box(grp, mats.shelf, o.w + 6, 3, 8, cx, b.y - 1.5, 1.5);
        box(grp, mats.shelf, 3, hh, 2, cx, cy, -4);
        const pane = new three.Mesh(new three.PlaneGeometry(o.w * M, hh * M), paneMaterial(three));
        pane.userData = { pane: { w: o.w * M, h: hh * M } } satisfies LightMark;
        pane.position.set(cx * M, cy * M, -4 * M);
        grp.add(pane);
      } else {
        box(grp, std("#ece8df", 0.6), o.w - 1, hh - 0.5, 3, cx, cy, -6);
        box(grp, mats.handle, 12, 1.6, 2, o.a + o.w - 9, b.y + 100, -3.5);
      }
    }
    for (const o of w.obstacles || []) {
      if (o.kind === "column") box(grp, mats.wall, o.w, h.ceiling, o.d, o.a + o.w / 2, h.ceiling / 2, o.d / 2);
      else box(grp, mats.wall, o.w, beamHeight(o), o.d, o.a + o.w / 2, h.ceiling - beamHeight(o) / 2, o.d / 2);
    }
    // where a wall ends in the room, its thickness shows: a face as wide as the wall is thick
    const T = l.wallThick ?? 20;
    const cap = (x: number, z: number, rotY: number) => {
      const face = new three.Mesh(new three.PlaneGeometry(T * M, h.ceiling * M), mats.wall);
      face.position.set(x * M, (h.ceiling / 2) * M, z * M);
      face.rotation.y = rotY;
      face.userData = WALL;
      grp.add(face);
    };
    // a wall standing across the kitchen's free end, if there is one, with its end face
    const cross = (x: number, facing: 1 | -1, len: number) => {
      const side = new three.Mesh(new three.PlaneGeometry(len * M, h.ceiling * M), mats.wall);
      side.position.set(x * M, (h.ceiling / 2) * M, (len / 2) * M);
      side.rotation.y = (facing * Math.PI) / 2;
      side.userData = WALL;
      grp.add(side);
      cap(x - (facing * T) / 2, len, 0);
    };
    if (i === 0) { if (l.ends?.left) cross(0, 1, endWallLen(l, "left")); else cap(0, -T / 2, -Math.PI / 2); }
    if (i === geo.length - 1) { if (l.ends?.right) cross(w.length, -1, endWallLen(l, "right")); else cap(w.length, -T / 2, Math.PI / 2); }
    baseRun(grp, w.base, h.depth, h, String(i), true, { left: i === 0 && l.counter?.fallLeft, right: i === geo.length - 1 && l.counter?.fallRight });
    // the 2 cm filler where a cabinet meets a wall, in front of the cabinet's edge (the cabinet is built narrower)
    for (const f of wallFillers(l, i)) {
      const deep = f.d + FRONT_THICK + 0.3;
      box(grp, matOf(f.color, f.upper ? mats.upper : mats.front), WALL_FILLER, f.y1 - f.y0, deep, f.x + WALL_FILLER / 2, f.y0 + (f.y1 - f.y0) / 2, deep / 2);
      // the seam between the filler and the door, so the filler shows
      box(grp, mats.grip, 0.3, f.y1 - f.y0, 0.2, f.edge, f.y0 + (f.y1 - f.y0) / 2, deep + 0.05);
    }
    for (const q of l.props || []) if (q.wall === i) {
      // on the counter, 45 cm from the wall to its middle
      const y = h.base, cz = 42 + ((w as { stood?: number }).stood || 0) / 2, steel = std("#c9ccce", 0.28, 0.75), dark = std("#1d1d1f", 0.4, 0.2);
      const cyl = (mat: T.Material, r0: number, r1: number, hh: number, x: number, yy: number, z: number, flat = false) => {
        const m = new three.Mesh(new three.CylinderGeometry(r1 * M, r0 * M, hh * M, 28), mat);
        m.position.set(x * M, yy * M, z * M);
        if (flat) m.rotation.x = Math.PI / 2;
        grp.add(m);
      };
      if (q.kind === "coffee") {
        // an espresso machine: a steel body open at the front, the group and its handle, a steam wand, a drip tray, cups on top
        box(grp, steel, 30, 36, 16, q.a, y + 18, cz - 9);
        box(grp, steel, 30, 12, 32, q.a, y + 30, cz);
        box(grp, dark, 30, 5, 34, q.a, y + 2.5, cz);
        box(grp, steel, 26, 0.6, 15, q.a, y + 5.3, cz + 8);
        cyl(dark, 3.6, 3.6, 4, q.a - 3, y + 22, cz + 8);
        cyl(dark, 1.3, 1.3, 13, q.a - 3, y + 21, cz + 17, true);
        cyl(steel, 0.6, 0.6, 14, q.a + 11, y + 18, cz + 12);
        for (const kx of [-9, 0, 9]) cyl(dark, 1.7, 1.7, 1.6, q.a + kx, y + 31, cz + 16.6, true);
        for (const kx of [-7, 0, 7]) cyl(std("#f7f5f0", 0.5), 2.4, 3.2, 5, q.a + kx, y + 38.5, cz - 4);
      } else {
        // a stand mixer: a foot, a column, a rounded head and a steel bowl
        const cream = std("#ece2cf", 0.35, 0.05);
        box(grp, cream, 20, 3.5, 34, q.a, y + 1.8, cz);
        box(grp, cream, 11, 24, 9, q.a, y + 14, cz - 11);
        const head = new three.Mesh(new three.CapsuleGeometry(6.6 * M, 20 * M, 8, 20), cream);
        head.rotation.x = Math.PI / 2;
        head.position.set(q.a * M, (y + 29) * M, cz * M);
        grp.add(head);
        cyl(steel, 7, 10.5, 14, q.a, y + 11, cz + 7);
        cyl(steel, 1.4, 1.4, 7, q.a, y + 20.5, cz + 7);
        cyl(steel, 3.2, 3.2, 1.2, q.a, y + 29, cz + 17, true);
      }
    }
    upperRun(grp, w.upper, "upper", String(i));
    upperRun(grp, w.top || [], "top", String(i));
    if (l.lighting?.underCabinet) for (const u of placed(w.upper)) {
      if (["gap", "corner", "hood", "shelf"].includes(u.kind)) continue;
      const b = upperBox(u, h, "upper");
      strip(grp, u.w - 2, 0.6, 1.5, u.a + u.w / 2, b.y0 - 0.3, b.d - 6);
    }
    for (const b of corniceBoxes(l, w)) box(grp, mats.front, b.w, b.h, b.d + FRONT_THICK + (l.cornice?.over ?? 2), b.a + b.w / 2, b.y + b.h / 2, (b.d + FRONT_THICK + (l.cornice?.over ?? 2)) / 2);
    root.add(grp);
  });

  const isl = islandBox(l);
  if (isl && l.island) {
    const g = geo[mainWallIndex(l)];
    // the island's cabinets face the main wall: its local x runs opposite the wall, local z toward it
    const grp = new three.Group();
    grp.position.set((isl.cx + g.dx * (isl.w / 2) + g.nx * (isl.d / 2)) * M, 0, (isl.cz + g.dz * (isl.w / 2) + g.nz * (isl.d / 2)) * M);
    grp.rotation.y = Math.atan2(g.dz, -g.dx);
    const units = l.island.base.length ? l.island.base : [{ kind: "doors" as const, w: isl.w }];
    if (!islandExtras(l)) {
      baseRun(grp, units, isl.d - FRONT_THICK, h, "island", false);
      // the counter covers the whole island even where there are no cabinets
      if (hasCounter(l)) box(grp, counterMat(isl.w, isl.d + 2), isl.w, h.counter, isl.d + 2, isl.w / 2, h.base - h.counter / 2, isl.d / 2);
    } else {
      // local z: 0 = the back (seating side), d = the fronts facing the main wall
      const seat = islandSeat(l), d = isl.d, ends = islandEnds(l);
      const cab = new three.Group();
      cab.position.z = seat * M;
      grp.add(cab);
      baseRun(cab, units, d - seat - FRONT_THICK, h, "island", false);
      const back = matOf(l.island.backColor, mats.front), under = h.base - h.counter;
      // back cladding over the whole back of the cabinets, under the overhang
      box(grp, back, isl.w, under, SIDE_PANEL, isl.w / 2, under / 2, seat - SIDE_PANEL / 2);
      // exposed ends: a panel the full depth of the island, floor to counter
      const ew = islandEndW(l), t = l.island.legs || 0;
      for (const cx of [ends.start ? -ew / 2 : null, ends.end ? isl.w + ew / 2 : null]) {
        if (cx === null) continue;
        if (!t) { box(grp, back, ew, under, d, cx, under / 2, d / 2); continue; }
        // a leg at each corner, a rail of the same profile above and below, and a panel sunk between them
        for (const z of [t / 2, d - t / 2]) box(grp, back, t, under, t, cx, under / 2, z);
        for (const y of [t / 2, under - t / 2]) box(grp, back, t, t, d - 2 * t, cx, y, d / 2);
        box(grp, back, SIDE_PANEL, under - 2 * t, d - 2 * t, cx, under / 2, d / 2);
      }
      // the counter: d deep over the cabinets and the seating, 2 cm over the fronts, and over the end panels
      if (hasCounter(l)) {
        const x0 = ends.start ? -ew : 0, x1 = isl.w + (ends.end ? ew : 0);
        box(grp, counterMat(x1 - x0, d + 2), x1 - x0, h.counter, d + 2, (x0 + x1) / 2, h.base - h.counter / 2, (d + 2) / 2);
      }
      // bar stools on the seating side, spread along the island
      const n = l.island.stools || 0, sh = Math.max(45, h.base - 25);
      for (let k = 0; k < n; k++) {
        const sx = (isl.w * (k + 0.5)) / n, sz = -12;
        if (l.island.stoolStyle === "wood") {
          // country style: the bentwood cross-back stool — an arched back with an X, a woven straw seat, round splayed legs
          const wood = std("#7d5a3c", 0.7), straw = std("#d2b27c", 0.95), strawDark = std("#b08c56", 0.95);
          const add = (geo: T.BufferGeometry, mat: T.Material) => { const m = new three.Mesh(geo, mat); grp.add(m); return m; };
          const v = (x: number, y: number, z: number) => new three.Vector3((sx + x) * M, y * M, (sz + z) * M);
          const tube = (pts: T.Vector3[], r: number) => add(new three.TubeGeometry(new three.CatmullRomCurve3(pts), Math.max(8, pts.length * 8), r * M, 10), wood);
          const rod = (a: T.Vector3, b: T.Vector3, r0: number, r1 = r0) => {
            const d = b.clone().sub(a), m = add(new three.CylinderGeometry(r1 * M, r0 * M, d.length(), 14), wood);
            m.position.copy(a).addScaledVector(d, 0.5);
            m.quaternion.setFromUnitVectors(new three.Vector3(0, 1, 0), d.normalize());
          };
          const under = sh - 4, sp = (y: number) => 18 - (4.5 * y) / under;
          // the seat: a round wooden rim and a woven pad, in rings
          const rim = add(new three.CylinderGeometry(20 * M, 19 * M, 3.4 * M, 36), wood);
          rim.position.copy(v(0, sh - 2.4, 0));
          for (let q = 0; q < 6; q++) {
            const ring = add(new three.TorusGeometry((2 + q * 3) * M, 1.6 * M, 6, 36), q % 2 ? strawDark : straw);
            ring.rotation.x = Math.PI / 2;
            ring.position.copy(v(0, sh - 0.7, 0));
          }
          // legs, thinner at the foot, with a foot ring of rungs
          for (const a of [-1, 1]) for (const b of [-1, 1]) rod(v(a * sp(0), 0, b * sp(0)), v(a * sp(under), under, b * sp(under)), 1.5, 2);
          for (const y of [24, 40]) {
            for (const b of [-1, 1]) rod(v(-sp(y), y, b * sp(y)), v(sp(y), y, b * sp(y)), 1.1);
            for (const a of [-1, 1]) rod(v(a * sp(y + 5), y + 5, -sp(y + 5)), v(a * sp(y + 5), y + 5, sp(y + 5)), 1.1);
          }
          // the arched back, leaning away from the island, and the X inside it
          const z = (y: number) => -15 - y * 0.16, bk = (x: number, y: number) => v(x, sh + y, z(y));
          tube([bk(-16, -4), bk(-18, 10), bk(-18.5, 24), bk(-15, 34), bk(-6, 38.5), bk(6, 38.5), bk(15, 34), bk(18.5, 24), bk(18, 10), bk(16, -4)], 1.6);
          tube([bk(-16.5, 1), bk(-6, 12), bk(5, 24), bk(12.5, 35)], 1.05);
          tube([bk(16.5, 1), bk(6, 12), bk(-5, 24), bk(-12.5, 35)], 1.05);
          continue;
        }
        const seatM = new three.Mesh(new three.CylinderGeometry(19 * M, 17 * M, 5 * M, 24), mats.stool);
        seatM.position.set(sx * M, (sh - 2.5) * M, sz * M);
        grp.add(seatM);
        const leg = new three.Mesh(new three.CylinderGeometry(2.4 * M, 2.4 * M, (sh - 5) * M, 12), mats.steel);
        leg.position.set(sx * M, ((sh - 5) / 2) * M, sz * M);
        grp.add(leg);
        const foot = new three.Mesh(new three.CylinderGeometry(19 * M, 20 * M, 1.6 * M, 24), mats.steel);
        foot.position.set(sx * M, 0.8 * M, sz * M);
        grp.add(foot);
        const ring = new three.Mesh(new three.TorusGeometry(15 * M, 0.9 * M, 8, 28), mats.steel);
        ring.rotation.x = Math.PI / 2;
        ring.position.set(sx * M, 25 * M, sz * M);
        grp.add(ring);
      }
    }
    root.add(grp);
  }

  // an oak floor under everything, and a ceiling (seen only from below, so it never hides the view from above)
  const bb = new three.Box3().setFromObject(root);
  const fw = bb.max.x - bb.min.x + 3.2, fd = bb.max.z - bb.min.z + 4.2;
  const fx = (bb.min.x + bb.max.x) / 2, fz = (bb.min.z + bb.max.z) / 2 + 1;
  const floorTex = oakTexture(three).clone();
  floorTex.repeat.set(fw, fd); // in meters: the boards are laid by the floor's shader
  floorTex.needsUpdate = true;
  (mats.floor as T.MeshStandardMaterial).map = floorTex;
  mats.floor.userData.planks = true;
  const floor = new three.Mesh(new three.PlaneGeometry(fw, fd), mats.floor);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(fx, 0, fz);
  floor.userData = { room: "flat" } satisfies LightMark;
  root.add(floor);
  const ceiling = new three.Mesh(new three.PlaneGeometry(fw, fd), std("#ffffff", 0.95, 0, { emissive: new three.Color("#ffffff"), emissiveIntensity: 0.32 }));
  ceiling.userData = { room: "flat" } satisfies LightMark;
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.set(fx, h.ceiling * M, fz);
  root.add(ceiling);
  // ceiling spots in rows over the kitchen, pendants over the island
  const spots = l.lighting?.spots || 0;
  if (spots) {
    const cols = Math.ceil(Math.sqrt(spots * 1.6)), rows = Math.ceil(spots / cols);
    for (let i = 0; i < spots; i++) {
      const disc = new three.Mesh(new three.CircleGeometry(4 * M, 20), led);
      disc.rotation.x = Math.PI / 2;
      disc.position.set(bb.min.x + 0.5 + ((i % cols) + 0.5) * ((bb.max.x - bb.min.x - 1) / cols), h.ceiling * M - 0.003, bb.min.z + 0.7 + (Math.floor(i / cols) + 0.5) * ((Math.max(1.5, bb.max.z - bb.min.z) - 0.9) / rows));
      disc.userData = { led: "spot" } satisfies LightMark;
      root.add(disc);
    }
  }
  if (l.lighting?.pendants && isl) {
    const n = l.lighting.pendants;
    for (let i = 0; i < n; i++) {
      const px = isl.cx + ((i + 0.5) / n - 0.5) * isl.w * 0.8;
      const wire = new three.Mesh(new three.CylinderGeometry(0.3 * M, 0.3 * M, (h.ceiling - 165) * M, 6), mats.black);
      wire.position.set(px * M, ((h.ceiling + 165) / 2) * M, isl.cz * M);
      root.add(wire);
      const lamp = new three.Mesh(new three.SphereGeometry(11 * M, 20, 14), led);
      lamp.position.set(px * M, 155 * M, isl.cz * M);
      lamp.userData = { led: "pendant" } satisfies LightMark;
      root.add(lamp);
    }
  }
  // the room the reflections are laid on: up to the walls there are, and the floor's edge where the room goes on
  const reach = { x0: fx - fw / 2 + 0.1, x1: fx + fw / 2 - 0.1 }, inward: T.Vector3[] = [];
  geo.forEach((g, i) => {
    if (l.walls[i].length < 200) return;
    inward.push(new three.Vector3(g.nx, 0, g.nz));
    if (g.nx > 0.5) reach.x0 = Math.max(reach.x0, g.x * M);
    if (g.nx < -0.5) reach.x1 = Math.min(reach.x1, g.x * M);
  });
  const room: Room = { min: new three.Vector3(reach.x0, 0, geo[mainWallIndex(l)].z * M), max: new three.Vector3(reach.x1, h.ceiling * M, fz + fd / 2 - 0.1), walls: inward };
  // the rest of the room, only while the tour walks in it: plain walls where the drawing has none, so it doesn't end in nothing
  const beyond = new three.Group();
  const rw = room.max.x - room.min.x + 0.18, rd = room.max.z - room.min.z + 0.18, back = 0.09; // behind the window glass and the doors of the walls there are
  const side = (nx: number) => (inward.some((n) => n.x * nx > 0.5) ? back : 0);
  for (const [x, z, w, turn] of [[(room.min.x + room.max.x) / 2, room.min.z - back, rw, 0], [(room.min.x + room.max.x) / 2, room.max.z, rw, Math.PI], [room.min.x - side(1), (room.min.z + room.max.z) / 2, rd, Math.PI / 2], [room.max.x + side(-1), (room.min.z + room.max.z) / 2, rd, -Math.PI / 2]]) {
    const m = new three.Mesh(new three.PlaneGeometry(w, h.ceiling * M), mats.wall);
    m.position.set(x, (h.ceiling * M) / 2, z);
    m.rotation.y = turn;
    m.userData = { room: "flat" } satisfies LightMark; // it shades nothing
    m.raycast = () => {}; // and the tape measure and the brush pass through it
    beyond.add(m);
  }
  beyond.visible = false;
  root.add(beyond);
  return { root, beyond, box: bb, room, ready: Promise.all(loading) };
}
const WALL: LightMark = { room: "wall" };

/** shotRef: takes a 16:9 picture from the angle now on screen. paint: while set, a touch on a front paints it. */
export default function Kitchen3D({ layout, still = false, height = 420, shotRef, paint, inside = false, noTape = false, client = "", film = false, onTourStart }: {
  layout: KitchenLayout; still?: boolean; height?: number; shotRef?: MutableRefObject<(() => string) | null>; paint?: (ref: string) => void;
  /** the fronts off, to see what's inside the cabinets */ inside?: boolean;
  /** without the tape measure (a client who gets no measurements) */ noTape?: boolean;
  /** the client's name, on the card that closes the tour */ client?: string;
  /** offer to save the tour as a video (Erez's screen) */ film?: boolean;
  /** offer to mark where the tour starts (Erez's screen) */ onTourStart?: (p: { x: number; z: number } | undefined) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>("3d");
  const [img, setImg] = useState("");
  const [failed, setFailed] = useState(false);
  // where the tour starts changes nothing in the 3D itself
  const { tour: tourFrom, ...drawn } = layout;
  const key = JSON.stringify(drawn);
  const tourFromRef = useRef(tourFrom);
  tourFromRef.current = tourFrom;
  const [marking, setMarking] = useState(false);
  const keyRef = useRef(key);
  keyRef.current = key;
  const insideRef = useRef(inside);
  insideRef.current = inside;
  const paintRef = useRef(paint);
  paintRef.current = paint;
  const swap = useRef<((k: string) => void) | null>(null);
  /** jump to a standard view, like SketchUp's: front, top, left, right, or back to the 3D one */
  const viewTo = useRef<((v: View) => void) | null>(null);
  // the tape measure: on, the reading, and how to clear it
  const [measuring, setMeasuring] = useState(false);
  const [reading, setReading] = useState("");
  const measureRef = useRef(false);
  measureRef.current = measuring;
  const readingRef = useRef(setReading);
  // what the mouse is on now (corner, edge middle, center)
  const [hint, setHint] = useState("");
  const hintRef = useRef(setHint);
  const clearTape = useRef<(() => void) | null>(null);
  // the kitchen tour: the camera walks by itself; "film" is the same walk while it is recorded
  const [touring, setTouring] = useState<"" | "tour" | "film">("");
  const [card, setCard] = useState(false);
  const [progress, setProgress] = useState(0);
  const [video, setVideo] = useState<{ blob: Blob; name: string } | null>(null);
  const [filmErr, setFilmErr] = useState("");
  const tour = useRef<{ start: (film: boolean) => void; stop: () => void } | null>(null);
  const clientRef = useRef(client);
  clientRef.current = client;

  useEffect(() => {
    let disposed = false;
    let cleanup = () => {};
    (async () => {
      const three = await import("three");
      const { OrbitControls } = await import("three/examples/jsm/controls/OrbitControls.js");
      if (disposed || !host.current) return;
      const el = host.current;
      let renderer: T.WebGLRenderer;
      try {
        renderer = new three.WebGLRenderer({ antialias: true, preserveDrawingBuffer: still });
      } catch {
        setFailed(true);
        return;
      }
      const W = el.clientWidth || 700, H = height;
      const ratio = still ? 2 : Math.min(1.5, window.devicePixelRatio || 1);
      renderer.setPixelRatio(ratio);
      renderer.setSize(W, H);
      renderer.toneMapping = three.NeutralToneMapping; // keeps the Bluran colors true
      renderer.toneMappingExposure = 1;
      el.appendChild(renderer.domElement);

      const scene = new three.Scene();
      scene.background = new three.Color("#f4f1ec");
      const light = kitchenLight(three, renderer, scene);
      let builtKey = keyRef.current + insideRef.current;
      let kitchen = buildKitchen(three, JSON.parse(keyRef.current), insideRef.current);
      const { box } = kitchen;

      // a wall unit stands up to the ceiling: the view takes in all of it
      const wallUnit = !hasCounter(JSON.parse(keyRef.current));
      const center = new three.Vector3((box.min.x + box.max.x) / 2, wallUnit ? box.max.y / 2 : 1.0, (box.min.z + box.max.z) / 2);
      const size = Math.max(box.max.x - box.min.x, box.max.z - box.min.z, 2.5);
      const FOV = 42;
      const cam = new three.PerspectiveCamera(FOV, W / H, 0.05, 60);
      // from the room's open side, above eye level; an L is seen from the left so its side wall faces the camera
      const walls = (JSON.parse(keyRef.current) as KitchenLayout).walls.length;
      const side = walls === 2 ? -0.42 : walls === 1 ? 0.18 : 0;
      cam.position.set(center.x + size * side, wallUnit ? center.y + 0.25 : 1.6 + size * 0.2, center.z + size * (wallUnit ? 1.1 : 0.85) + 0.8);
      // a narrow (phone) frame needs the camera further back to fit the whole kitchen
      const back = Math.max(1, (1.25 * H) / W);
      cam.position.sub(center).multiplyScalar(back).add(center);
      cam.lookAt(center);

      if (still) {
        await Promise.all([kitchen.ready, light.light(kitchen.root, kitchen.room, true)]); // the Bluran swatches must be on the doors before the picture is taken
        if (disposed) return;
        scene.add(kitchen.root);
        light.reflect(kitchen.root, kitchen.room);
        renderer.render(scene, cam);
        setImg(renderer.domElement.toDataURL("image/jpeg", 0.9));
        renderer.domElement.remove();
        light.dispose();
        renderer.dispose();
        return;
      }

      const controls = new OrbitControls(cam, renderer.domElement);
      controls.target.copy(center);
      controls.enableDamping = true;
      controls.maxPolarAngle = Math.PI * 0.49;
      controls.minDistance = 0.4;
      controls.maxDistance = size * 3 + 3;
      controls.update();
      let dirty = true;
      const home = cam.position.clone();
      viewTo.current = (v) => {
        stopTour();
        cam.fov = FOV;
        cam.updateProjectionMatrix();
        const d = size * 1.25 + 1.2 * back;
        const at = center.clone();
        const pos = v === "3d" ? home.clone()
          : v === "front" ? new three.Vector3(at.x, at.y, at.z + d)
          : v === "top" ? new three.Vector3(at.x, at.y + d * 1.15, at.z + 0.001)
          : v === "left" ? new three.Vector3(at.x - d, at.y, at.z)
          : new three.Vector3(at.x + d, at.y, at.z);
        controls.target.copy(at);
        cam.position.copy(pos);
        cam.lookAt(at);
        controls.update();
        dirty = true;
      };

      // what a touch can paint, and the glow on the front under the mouse
      const hl = new three.Mesh(new three.BufferGeometry(), new three.MeshBasicMaterial({ color: "#b5835a", transparent: true, opacity: 0.35, depthTest: false }));
      hl.matrixAutoUpdate = false;
      hl.visible = false;
      hl.renderOrder = 10;
      scene.add(hl);

      const invalidate = () => { dirty = true; };
      controls.addEventListener("change", invalidate);

      const dispose3D = (root: T.Object3D) => root.traverse((o) => {
        const m = o as T.Mesh; // the outlines are lines, not meshes, and hold memory too
        if (!m.geometry) return;
        m.geometry.dispose();
        (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x.dispose());
      });
      let asked: boolean | null = null;
      // A kitchen shows only when its light is ready; until then the one before it stays, so nothing flickers.
      // Painting a door moves nothing, so its light is ready at once.
      const show = async (next: typeof kitchen) => {
        const lit = await light.light(next.root, next.room);
        if (disposed || !lit) return next !== kitchen && dispose3D(next.root);
        const old = kitchen;
        scene.remove(old.root);
        kitchen = next;
        scene.add(kitchen.root);
        hl.visible = false;
        const mirror = () => { if (disposed || kitchen !== next) return; light.reflect(kitchen.root, kitchen.room); invalidate(); };
        mirror();
        if (old !== next) dispose3D(old.root); // only now: the new one uses the same shaders, and they needn't be made again
        if (asked !== null) { const film = asked; asked = null; startTour(film); }
        next.ready.then((n) => { if (n.length) mirror(); }); // once more with the swatches on
      };
      // the layout changed (a door painted, a width typed): only the kitchen is rebuilt, the view stays where it is
      swap.current = (k) => {
        if (k + insideRef.current === builtKey) return;
        builtKey = k + insideRef.current;
        show(buildKitchen(three, JSON.parse(k), insideRef.current));
      };
      show(kitchen).catch(() => setFailed(true));
      swap.current(keyRef.current); // it may have changed while the 3D was loading

      // ---- the tour ----
      type Run = { shots: TourShot[]; starts: number[]; secs: number; shot: number; t: number; last: number; ended: boolean; shown: number; film: Film | null };
      type Film = { rec: MediaRecorder; ctx: CanvasRenderingContext2D; logo: HTMLImageElement; keep: boolean };
      let run: Run | null = null;
      const CARD = 2.6; // seconds of the closing card
      const MIX = 0.9; // seconds one shot dissolves into the next
      // the last picture of the shot that ended, fading out over the new one
      const veil = document.createElement("canvas");
      veil.className = "nqp-veil";
      const grab = () => {
        veil.width = renderer.domElement.width;
        veil.height = renderer.domElement.height;
        veil.getContext("2d")!.drawImage(renderer.domElement, 0, 0);
        el.appendChild(veil);
      };
      const fit = (w: number, h: number, pr: number, css: boolean) => {
        renderer.setPixelRatio(pr);
        renderer.setSize(w, h, css);
        cam.aspect = w / h;
        cam.updateProjectionMatrix();
      };
      const endFilm = (keep: boolean) => {
        if (!run?.film) return;
        const f = run.film;
        run.film = null;
        f.keep = keep;
        if (f.rec.state !== "inactive") f.rec.stop();
        renderer.domElement.style.objectFit = "";
        fit(el.clientWidth || W, H, ratio, true);
      };
      // on a wide screen the walk gets a taller picture, so the tall cabinets fit in it from the floor to the ceiling
      let high = H;
      const stageTo = (h: number) => {
        if (h === high) return;
        high = h;
        el.style.height = `${h}px`;
        renderer.setSize(el.clientWidth || W, h);
        cam.aspect = (el.clientWidth || W) / h;
        cam.updateProjectionMatrix();
      };
      const stopTour = () => {
        if (!run) return;
        endFilm(false);
        run = null;
        stageTo(H);
        kitchen.beyond.visible = false;
        veil.remove();
        controls.enabled = true;
        setTouring("");
        setCard(false);
        cam.updateProjectionMatrix(); // the plain lens again
        dirty = true;
      };
      const startTour = (film: boolean) => {
        if (!kitchen.root.parent) { asked = film; return; } // the light is still being worked out: the tour starts right after
        stopTour();
        clearTape.current?.();
        setMeasuring(false);
        hl.visible = false;
        setVideo(null);
        setFilmErr("");
        if (!film) {
          stageTo(Math.round(Math.max(H, Math.min(el.clientWidth / 1.78, window.innerHeight * 0.86))));
          el.scrollIntoView({ block: "nearest", behavior: "smooth" });
        }
        const shots = kitchenTour({ ...JSON.parse(keyRef.current), tour: tourFromRef.current }, film ? 1.78 : cam.aspect);
        const starts: number[] = [];
        const secs = shots.reduce((t, s) => { starts.push(t); return t + s.seconds; }, 0);
        let f: Film | null = null;
        if (film) {
          try {
            f = startFilm();
          } catch {
            setFilmErr("הדפדפן הזה לא יודע לשמור סרטון. אפשר לנסות בכרום במחשב.");
            return;
          }
        }
        run = { shots, starts, secs, shot: 0, t: 0, last: performance.now(), ended: false, shown: -1, film: f };
        controls.enabled = false;
        setView("3d");
        setProgress(0);
        setTouring(film ? "film" : "tour");
      };
      const startFilm = (): Film => {
        // MP4 is what WhatsApp and Instagram take; WebM only where the browser has nothing else
        const type = ["video/mp4;codecs=avc1.640028", "video/mp4;codecs=avc1.42E01F", "video/mp4", "video/webm;codecs=vp9", "video/webm"].find((x) => MediaRecorder.isTypeSupported(x));
        if (!type) throw new Error("no video");
        const c = document.createElement("canvas");
        c.width = 1280;
        c.height = 720;
        const ctx = c.getContext("2d", { alpha: false })!;
        const rec = new MediaRecorder(c.captureStream(30), { mimeType: type, videoBitsPerSecond: 3_000_000 });
        const chunks: Blob[] = [];
        const logo = new Image();
        logo.src = LOGO;
        const f: Film = { rec, ctx, logo, keep: false };
        rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
        rec.onstop = () => {
          if (!f.keep || disposed) return;
          const mp4 = type.startsWith("video/mp4");
          const who = clientRef.current.replace(/[\\/:*?"<>|]/g, " ").trim();
          const v = { blob: new Blob(chunks, { type: mp4 ? "video/mp4" : "video/webm" }), name: `סיור במטבח${who ? " - " + who : ""}.${mp4 ? "mp4" : "webm"}` };
          setVideo(v);
          downloadBlob(v.blob, v.name);
        };
        renderer.domElement.style.objectFit = "contain";
        fit(1280, 720, 1.5, false); // drawn bigger and scaled down, for smooth edges
        rec.start(1000);
        return f;
      };
      const drawFilm = (f: Film, alpha: number, mix: number) => {
        const { ctx } = f;
        ctx.drawImage(renderer.domElement, 0, 0, 1280, 720);
        if (mix > 0) {
          ctx.globalAlpha = mix;
          ctx.drawImage(veil, 0, 0, 1280, 720);
          ctx.globalAlpha = 1;
        }
        if (alpha <= 0) return;
        ctx.globalAlpha = alpha;
        ctx.fillStyle = "#f8f2ea";
        ctx.fillRect(0, 0, 1280, 720);
        const w = 520, h = f.logo.naturalWidth ? (w * f.logo.naturalHeight) / f.logo.naturalWidth : 0;
        if (h) ctx.drawImage(f.logo, 640 - w / 2, 330 - h / 2, w, h);
        if (clientRef.current) {
          ctx.fillStyle = "#4a433c";
          ctx.font = `500 40px ${getComputedStyle(el).fontFamily}`;
          ctx.textAlign = "center";
          ctx.direction = "rtl";
          ctx.fillText(`עבור ${clientRef.current}`, 640, 330 + h / 2 + 80);
        }
        ctx.globalAlpha = 1;
      };
      // like an architecture photographer's shift lens: looking a little down moves the picture instead of tilting the camera,
      // so the cabinets' sides stay upright; only a steeper look really tilts
      const aim = ({ eye, look, fov: wide }: TourPose) => {
        kitchen.beyond.visible = true;
        cam.position.set(eye[0] * M, eye[1] * M, eye[2] * M);
        controls.target.set(look[0] * M, look[1] * M, look[2] * M);
        const flat = Math.hypot(look[0] - eye[0], look[2] - eye[2]), pitch = Math.atan2(look[1] - eye[1], flat);
        const { fov, shift, tilt } = tourLens(cam.aspect, pitch, wide);
        cam.fov = fov;
        cam.updateProjectionMatrix();
        cam.projectionMatrix.elements[9] += Math.tan(shift) / Math.tan((cam.fov * Math.PI) / 360);
        cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
        cam.lookAt(look[0] * M, (eye[1] + Math.tan(tilt) * flat) * M, look[2] * M);
        renderer.render(scene, cam);
      };
      const tourFrame = (now: number) => {
        if (!run) return;
        // a frame after the tab was hidden doesn't jump ahead
        run.t += Math.min(0.1, (now - run.last) / 1000);
        run.last = now;
        const { shots, starts, secs } = run, after = run.t - secs;
        const pose = (n: number, sec: number) => aim(shots[n].at(sec));
        if (run.shot < shots.length - 1 && run.t >= starts[run.shot + 1]) {
          pose(run.shot, shots[run.shot].seconds);
          grab();
          run.shot++;
        }
        const sec = run.t - starts[run.shot];
        pose(run.shot, sec);
        dirty = false;
        const m = run.shot ? Math.max(0, 1 - sec / MIX) : 0, mix = m * m * (3 - 2 * m);
        veil.style.opacity = String(mix);
        if (!mix && veil.parentNode) veil.remove();
        if (run.film) drawFilm(run.film, Math.max(0, Math.min(1, after / 0.7)), mix);
        const pct = Math.round((run.t / (secs + CARD)) * 100);
        if (pct !== run.shown) { run.shown = pct; setProgress(Math.min(100, pct)); }
        if (after > 0 && !run.ended) { run.ended = true; setCard(true); }
        if (after > CARD) {
          endFilm(true);
          viewTo.current?.("3d"); // stops the tour and goes back to the usual view
        }
      };
      const onHide = () => {
        const r = run?.film?.rec;
        if (!r) return;
        if (document.hidden && r.state === "recording") r.pause();
        else if (!document.hidden && r.state === "paused") r.resume();
      };
      document.addEventListener("visibilitychange", onHide);
      // a touch takes over: the view stays where the tour got to, and turns from there
      const onTake = (e: Event) => {
        if (!run) return;
        if (run.film) { e.stopImmediatePropagation(); e.preventDefault(); return; } // while filming only the button stops it
        const paintOrTape = !!paintRef.current;
        stopTour();
        if (paintOrTape) e.stopImmediatePropagation();
      };
      el.addEventListener("pointerdown", onTake, true);
      el.addEventListener("wheel", onTake, { capture: true, passive: false });
      tour.current = { start: startTour, stop: stopTour };

      let raf = 0;
      const loop = (now: number) => {
        if (run) {
          tourFrame(now);
          raf = requestAnimationFrame(loop);
          return;
        }
        controls.update();
        if (dirty) {
          renderer.render(scene, cam);
          dirty = false;
        }
        raf = requestAnimationFrame(loop);
      };
      raf = requestAnimationFrame(loop);

      const ray = new three.Raycaster();
      const ndc = new three.Vector2();
      const frontAt = (e: PointerEvent) => {
        const r = renderer.domElement.getBoundingClientRect();
        ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
        ray.setFromCamera(ndc, cam);
        const hit = ray.intersectObject(kitchen.root, true)[0]?.object;
        return hit?.userData.front ? (hit.userData as { front: string; panel: T.Mesh }) : null;
      };
      let painting = false, lastRef = "", hovered: T.Mesh | null = null;
      const glow = (panel: T.Mesh | null) => {
        if (panel === hovered && hl.visible === !!panel) return;
        hovered = panel;
        hl.visible = !!panel;
        if (panel) {
          panel.updateWorldMatrix(true, false);
          hl.geometry = panel.geometry;
          hl.matrix.copy(panel.matrixWorld);
        }
        invalidate();
      };
      const onDown = (e: PointerEvent) => {
        if (!paintRef.current || e.button !== 0) return;
        const f = frontAt(e);
        if (!f) return; // on the wall or the floor the view turns as usual
        controls.enabled = false;
        painting = true;
        lastRef = f.front;
        paintRef.current(f.front);
      };
      const onMove = (e: PointerEvent) => {
        if (!paintRef.current) {
          if (hl.visible) glow(null);
          if (!measureRef.current) el.style.cursor = "";
          return;
        }
        const f = frontAt(e);
        el.style.cursor = f ? "crosshair" : "";
        glow(f ? f.panel : null);
        if (painting && f && f.front !== lastRef) {
          lastRef = f.front;
          paintRef.current(f.front);
        }
      };
      const onUp = () => {
        painting = false;
        controls.enabled = true;
      };
      // the tape measure, like SketchUp's: two clicks, snapping to the corners and edge middles of what was clicked
      const tape = new three.Group();
      scene.add(tape);
      const tapeMat = new three.MeshBasicMaterial({ color: "#d23c2a", depthTest: false });
      const tapeLine = new three.LineBasicMaterial({ color: "#d23c2a", depthTest: false });
      let tapePts: T.Vector3[] = [];
      // like SketchUp's inference: the corner (end point), the middle of an edge, the middle of the face (of a front or
      // any part), or just the point on the surface
      type Snap = { p: T.Vector3; kind: "end" | "mid" | "center" | "on" };
      const snapTo = (hit: T.Intersection): Snap => {
        const m = hit.object as T.Mesh;
        const g = m.geometry as T.BufferGeometry;
        if (!g.boundingBox) g.computeBoundingBox();
        const b = g.boundingBox!;
        const xs = [b.min.x, (b.min.x + b.max.x) / 2, b.max.x], ys = [b.min.y, (b.min.y + b.max.y) / 2, b.max.y], zs = [b.min.z, (b.min.z + b.max.z) / 2, b.max.z];
        m.updateWorldMatrix(true, false);
        let best: Snap = { p: hit.point.clone(), kind: "on" };
        let bd = Infinity;
        // how far a snap reaches grows with the distance to the camera, so it feels the same near and far
        const reach = Math.max(2.5 * M, cam.position.distanceTo(hit.point) * 0.025);
        for (const x of xs) for (const y of ys) for (const z of zs) {
          const mids = (x !== xs[1] ? 0 : 1) + (y !== ys[1] ? 0 : 1) + (z !== zs[1] ? 0 : 1);
          if (mids > 1) continue;
          const p = new three.Vector3(x, y, z).applyMatrix4(m.matrixWorld);
          const d = p.distanceTo(hit.point);
          // corners win over edge middles when both are close
          const score = d * (mids ? 1.15 : 1);
          if (d < reach && score < bd) { bd = score; best = { p, kind: mids ? "mid" : "end" }; }
        }
        if (best.kind === "on" && hit.face) {
          // the middle of the face that was hit: the box's center pushed out to that face
          const n = hit.face.normal;
          const c = new three.Vector3(xs[1], ys[1], zs[1]);
          if (Math.abs(n.x) > 0.9) c.x = n.x > 0 ? b.max.x : b.min.x;
          else if (Math.abs(n.y) > 0.9) c.y = n.y > 0 ? b.max.y : b.min.y;
          else if (Math.abs(n.z) > 0.9) c.z = n.z > 0 ? b.max.z : b.min.z;
          const p = c.applyMatrix4(m.matrixWorld);
          if (p.distanceTo(hit.point) < reach * 1.6) best = { p, kind: "center" };
        }
        return best;
      };
      const SNAP_COLOR = { end: "#1f9d55", mid: "#1c8fd6", center: "#c026d3", on: "#d23c2a" } as const;
      const SNAP_LABEL = { end: "פינה", mid: "אמצע קצה", center: "מרכז", on: "על המשטח" } as const;
      const hover = new three.Mesh(new three.SphereGeometry(2.4 * M, 14, 12), new three.MeshBasicMaterial({ color: "#1f9d55", depthTest: false, transparent: true, opacity: 0.9 }));
      hover.renderOrder = 21;
      hover.visible = false;
      scene.add(hover);
      const hitAt = (e: PointerEvent) => {
        const r = renderer.domElement.getBoundingClientRect();
        ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
        ray.setFromCamera(ndc, cam);
        return ray.intersectObjects(scene.children, true).find((h) => (h.object as T.Mesh).isMesh && h.object.visible && h.object !== hl && h.object !== hover && h.object.parent !== tape);
      };
      const onTapeMove = (e: PointerEvent) => {
        if (!measureRef.current) { if (hover.visible) { hover.visible = false; invalidate(); } return; }
        const hit = hitAt(e);
        if (!hit) { if (hover.visible) { hover.visible = false; invalidate(); } return; }
        const s = snapTo(hit);
        hover.position.copy(s.p);
        (hover.material as T.MeshBasicMaterial).color.set(SNAP_COLOR[s.kind]);
        hover.visible = true;
        el.style.cursor = "crosshair";
        hintRef.current(SNAP_LABEL[s.kind]);
        invalidate();
      };
      const dot = (p: T.Vector3) => {
        const s = new three.Mesh(new three.SphereGeometry(1.1 * M, 12, 10), tapeMat);
        s.position.copy(p);
        s.renderOrder = 20;
        tape.add(s);
      };
      clearTape.current = () => {
        tape.children.slice().forEach((o) => { tape.remove(o); ((o as T.Mesh).geometry as T.BufferGeometry)?.dispose(); });
        tapePts = [];
        readingRef.current("");
        invalidate();
      };
      let downAt: [number, number] | null = null;
      const onTapeDown = (e: PointerEvent) => { downAt = measureRef.current && e.button === 0 ? [e.clientX, e.clientY] : null; };
      const onTapeUp = (e: PointerEvent) => {
        if (!downAt || !measureRef.current) return;
        const moved = Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]);
        downAt = null;
        if (moved > 5) return; // that was a turn of the view
        const hit = hitAt(e);
        if (!hit) return;
        if (tapePts.length >= 2) clearTape.current?.();
        const p = snapTo(hit).p;
        tapePts.push(p);
        dot(p);
        if (tapePts.length === 2) {
          const [a, b] = tapePts;
          const line = new three.Line(new three.BufferGeometry().setFromPoints([a, b]), tapeLine);
          line.renderOrder = 20;
          tape.add(line);
          const cm = (v: number) => Math.round((v / M) * 10) / 10;
          const dx = cm(Math.abs(b.x - a.x)), dy = cm(Math.abs(b.y - a.y)), dz = cm(Math.abs(b.z - a.z));
          readingRef.current(`${cm(a.distanceTo(b))} ס״מ${[dx, dy, dz].filter((v) => v > 0.2).length > 1 ? ` (לרוחב ${dx}, לגובה ${dy}, לעומק ${dz})` : ""}`);
        } else readingRef.current("לחץ על הנקודה השנייה");
        invalidate();
      };
      el.addEventListener("pointerdown", onTapeDown, true);
      el.addEventListener("pointerup", onTapeUp);
      el.addEventListener("pointermove", onTapeMove);
      el.addEventListener("pointerdown", onDown, true); // before the view control sees it
      el.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);

      if (shotRef) shotRef.current = () => {
        const w = el.clientWidth;
        const SW = 1920, SH = 1080;
        stopTour();
        hl.visible = false;
        renderer.setPixelRatio(1);
        renderer.setSize(SW, SH, false);
        cam.aspect = SW / SH;
        cam.updateProjectionMatrix();
        renderer.render(scene, cam);
        const jpeg = renderer.domElement.toDataURL("image/jpeg", 0.92);
        renderer.setPixelRatio(ratio);
        renderer.setSize(w, H);
        cam.aspect = w / H;
        cam.updateProjectionMatrix();
        invalidate();
        return jpeg;
      };

      const ro = new ResizeObserver(() => {
        const w = el.clientWidth;
        if (!w || run?.film) return; // a video keeps its own size; endFilm fits the view again
        renderer.setSize(w, high);
        cam.aspect = w / high;
        cam.updateProjectionMatrix();
        invalidate();
      });
      ro.observe(el);
      cleanup = () => {
        cancelAnimationFrame(raf);
        endFilm(false);
        run = null;
        tour.current = null;
        document.removeEventListener("visibilitychange", onHide);
        el.removeEventListener("pointerdown", onTake, true);
        el.removeEventListener("wheel", onTake, true);
        ro.disconnect();
        el.removeEventListener("pointerdown", onDown, true);
        el.removeEventListener("pointerdown", onTapeDown, true);
        el.removeEventListener("pointerup", onTapeUp);
        el.removeEventListener("pointermove", onTapeMove);
        el.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        swap.current = null;
        if (shotRef) shotRef.current = null;
        controls.dispose();
        dispose3D(kitchen.root);
        light.dispose();
        renderer.forceContextLoss(); // gives the graphics card's memory back at once
        renderer.dispose();
        renderer.domElement.remove();
      };
    })().catch(() => setFailed(true));
    return () => { disposed = true; cleanup(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [still ? key : "", still, height]);

  useEffect(() => {
    if (!still) swap.current?.(key);
  }, [key, still, inside]);

  if (failed && still) return <div className="nqp-3d still" data-ready="1" />; // the PDF goes out with the drawings only
  if (failed) return <div className="nqp-3d-fail">התצוגה בתלת-ממד לא נתמכת בדפדפן הזה. השרטוט עם המידות מופיע למטה.</div>;
  if (still)
    return (
      <div ref={host} className="nqp-3d still" data-ready={img ? "1" : undefined}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {img && <img src={img} alt="המטבח בתלת-ממד" />}
      </div>
    );
  return (
    <div className="nqp-3d-wrap">
      {/* the views sit above the 3D, next to the other buttons, not on the picture */}
      <div className="nqp-tour" role="group" aria-label="סיור במטבח">
        {touring
          ? <button type="button" className="nq-btn sm" onClick={() => tour.current?.stop()}>{touring === "film" ? "ביטול הסרטון" : "■ עצירה"}</button>
          : <button type="button" className="nq-btn sm pri" onClick={() => tour.current?.start(false)}>▶ סיור במטבח</button>}
        {film && !touring && <button type="button" className="nq-btn sm" onClick={() => tour.current?.start(true)}>🎬 שמירה כסרטון</button>}
        {onTourStart && !touring && <button type="button" className="nq-btn sm" aria-expanded={marking} onClick={() => setMarking(!marking)}>{marking ? "סגירת המפה" : "📍 נקודת התחלה"}</button>}
        {touring === "film" && <span className="hint">מצלם… {progress}%. להשאיר את המסך הזה פתוח</span>}
        {video && !touring && <>
          <button type="button" className="nq-btn sm" onClick={() => downloadBlob(video.blob, video.name)}>⬇ הסרטון מוכן, הורדה שוב</button>
          {canShare(video) && <button type="button" className="nq-btn sm wa" onClick={() => { navigator.share({ files: [new File([video.blob], video.name, { type: video.blob.type })] }).catch(() => {}); }}>שיתוף הסרטון</button>}
          {video.name.endsWith(".webm") && <span className="hint">הדפדפן שמר בפורמט WebM, שלא נפתח בוואטסאפ. בכרום מעודכן נשמר MP4.</span>}
        </>}
        {filmErr && <span className="hint">{filmErr}</span>}
      </div>
      {onTourStart && marking && !touring && <TourStart layout={layout} onPick={onTourStart} />}
      <div className="nqp-views" role="group" aria-label="מבטים">
        {VIEWS.map(([v, label]) => (
          <button key={v} type="button" className="nq-chip" aria-pressed={view === v} onClick={() => { setView(v); viewTo.current?.(v); }}>{label}</button>
        ))}
        {!noTape && <button type="button" className="nq-chip" aria-pressed={measuring} onClick={() => { const on = !measuring; setMeasuring(on); clearTape.current?.(); if (on) setReading("לחץ על הנקודה הראשונה"); }}>📏 מטר</button>}
        {measuring && <span className="nqp-reading">{reading}</span>}
        {measuring && hint && <span className="nqp-snap">{hint}</span>}
      </div>
      <div className="nqp-stage">
        <div ref={host} className="nqp-3d" style={{ height }} />
        {touring && <div className="nqp-tourbar" style={{ width: `${progress}%` }} />}
        <div className={card ? "nqp-endcard on" : "nqp-endcard"} aria-hidden="true">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={LOGO} alt="" />
          {client && <span>עבור {client}</span>}
        </div>
      </div>
    </div>
  );
}

const LOGO = "/images/quote-logo.png";
const canShare = (v: { blob: Blob; name: string }) => !!navigator.canShare?.({ files: [new File([v.blob], v.name, { type: v.blob.type })] });

type View = "3d" | "front" | "top" | "left" | "right";
const VIEWS: [View, string][] = [["3d", "תלת-ממד"], ["front", "חזית"], ["top", "מלמעלה"], ["left", "משמאל"], ["right", "מימין"]];
