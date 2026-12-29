"use client";
// The floor plan where Erez marks where the kitchen tour starts: one touch on the floor, and the walk goes on from there.
import { useMemo } from "react";
import type { KitchenLayout } from "@/lib/quotes/layout";
import { tourFloor } from "@/lib/quotes/tour";

const FILL: Record<string, string> = { wall: "#8d8478", tall: "#b7a488", base: "#ddd0bb", island: "#ddd0bb" };
const NAME: Record<string, string> = { sink: "כיור", cooktop: "כיריים", fridge: "מקרר" };

export default function TourStart({ layout, onPick }: { layout: KitchenLayout; onPick: (p: { x: number; z: number } | undefined) => void }) {
  const f = useMemo(() => tourFloor(layout), [layout]);
  const at = layout.tour ? f.snap(layout.tour) : f.auto;
  const w = f.x1 - f.x0, h = f.z1 - f.z0;
  return (
    <div className="nqp-start">
      <p className="hint">לחץ על הרצפה במקום שממנו הסיור יתחיל. משם הוא הולך לאורך הארונות, ובסוף מראה את כל המטבח מרחוק.</p>
      <svg
        viewBox={`${f.x0} ${f.z0} ${w} ${h}`} role="img" aria-label="מפת המטבח לסימון נקודת ההתחלה"
        onClick={(e) => {
          const m = e.currentTarget.getScreenCTM();
          if (!m) return;
          const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
          onPick(f.snap({ x: p.x, z: p.y }));
        }}
      >
        {f.rects.map((r, i) => <rect key={i} x={r.x0} y={r.z0} width={r.x1 - r.x0} height={r.z1 - r.z0} fill={FILL[r.kind]} stroke="#fff" strokeWidth={r.kind === "wall" ? 0 : 2} />)}
        {f.rects.map((r, i) => {
          const t = r.kind === "island" ? "אי" : r.label && NAME[r.label];
          return t ? <text key={i} x={(r.x0 + r.x1) / 2} y={(r.z0 + r.z1) / 2} textAnchor="middle" dominantBaseline="central" fontSize={17} fill="#4a433c">{t}</text> : null;
        })}
        <circle cx={at.x} cy={at.z} r={20} fill={layout.tour ? "#b0321f" : "#a9824c"} stroke="#fff" strokeWidth={4} />
        <text x={at.x} y={at.z} textAnchor="middle" dominantBaseline="central" fontSize={18} fontWeight={700} fill="#fff">1</text>
      </svg>
      <div className="nqp-tour">
        <span className="hint">{layout.tour ? "ההתחלה סומנה. ▶ סיור במטבח מראה איך זה יוצא." : "עכשיו: התחלה רגילה, מרחוק ומול המטבח."}</span>
        {layout.tour && <button type="button" className="nq-btn sm" onClick={() => onPick(undefined)}>חזרה להתחלה הרגילה</button>}
      </div>
    </div>
  );
}
