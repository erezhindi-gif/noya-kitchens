"use client";
import { useState } from "react";
import dynamic from "next/dynamic";
import type { KitchenLayout } from "@/lib/quotes/layout";
import KitchenPlan from "./KitchenPlan";

const Kitchen3D = dynamic(() => import("./Kitchen3D"), { ssr: false, loading: () => <div className="nqp-3d" style={{ height: 360 }} /> });

/** The kitchen as the client sees it, on the plan's page and on the quote's: pictures, the 3D to turn around,
 *  and the measured drawings (unless Erez chose 3D only). */
export default function ClientPlanView({ layout, renders = [], only3d = false, note, height = 360 }: { layout: KitchenLayout; renders?: string[]; only3d?: boolean; note: string; height?: number }) {
  const [view, setView] = useState<"3d" | "plan">("3d");
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {renders.map((u) => <img key={u} className="nqp-render" src={`${u}?w=1600`} alt="הדמיה של המטבח" />)}
      <div className="sub">{only3d ? "" : note + " "}{view === "3d" ? "אפשר לסובב ולהתקרב עם האצבע." : "כל המידות בס״מ."}</div>
      {!only3d && (
        <div className="nqp-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={view === "3d"} className="nq-chip" aria-pressed={view === "3d"} onClick={() => setView("3d")}>תלת-ממד</button>
          <button type="button" role="tab" aria-selected={view === "plan"} className="nq-chip" aria-pressed={view === "plan"} onClick={() => setView("plan")}>שרטוט עם מידות</button>
        </div>
      )}
      {view === "3d" || only3d ? <Kitchen3D layout={layout} height={height} noTape={only3d} /> : <KitchenPlan layout={layout} />}
    </>
  );
}
