import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { getPlanForClient } from "@/lib/quotes/store";
import { clientRenders, fdate } from "@/lib/quotes/calc";
import { verifyPayload } from "@/lib/quotes/auth";
import KitchenPlan from "@/components/quotes/KitchenPlan";
import Kitchen3D from "@/components/quotes/Kitchen3D";
import "@/components/quotes/quote-doc.css";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const metadata: Metadata = { robots: { index: false, follow: false } };

// Bare plan sheet that the plan PDF route prints: the same header as the quote, the client,
// the 3D picture and the drawings with measurements. No prices.
export default async function PrintPlanPage({ params, searchParams }: { params: { id: string }; searchParams: { k?: string } }) {
  const found = await getPlanForClient(params.id);
  if (!found) notFound();
  const { plan: p, settings: st } = found;
  // a blocked plan prints only with the short-lived key the PDF route makes for Erez
  if (p.clientView === "blocked" && (await verifyPayload<{ printPlan?: string }>(searchParams.k || ""))?.printPlan !== p.id) notFound();
  return (
    <article className="nq-doc" dir="rtl">
      <div className="nq-bsd">בס״ד</div>
      <header className="nq-d-head">
        <div className="nq-d-band">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="nq-d-logo" src="/images/quote-logo.png" alt="NOYA Kitchens by Erez Hindi" />
        </div>
        <h1>תכנון {p.title || "מטבח"}</h1>
        <div className="nq-d-biz">
          <b>{st.biz}</b>
          <span>{st.address} | {st.owner}: <span className="nq-ltr">{st.phone}</span></span>
          <span><span className="nq-ltr">{st.web}</span></span>
        </div>
      </header>
      <hr className="nq-d-rule" />
      <section className="nq-box nq-d-info">
        <div><b>לקוח:</b> {p.client.name}</div>
        <div><b>תאריך:</b> {fdate((p.updatedAt || p.createdAt).slice(0, 10))}</div>
        <div><b>טלפון:</b> <span className="nq-ltr">{p.client.phone}</span></div>
        <div><b>תכנון:</b> {p.title || "מטבח"}</div>
      </section>
      <section className="nqp-print nqp-plan-doc" dir="rtl">
        {/* a PDF can't turn the 3D, so it leads to the page that does */}
        {p.clientView !== "blocked" && (
          <a href={`https://${headers().get("host")}/p/${p.id}`} style={{ display: "block", textAlign: "center", background: "#a9824c", color: "#fff", borderRadius: 999, padding: "10px 18px", margin: "0 auto 12px", width: "fit-content", fontWeight: 700, textDecoration: "none" }}>
            לחצו כאן כדי לסובב את המטבח בתלת-ממד
          </a>
        )}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {clientRenders(p).map((u) => <img key={u} className="nqp-render" src={`${u}?w=1600`} alt="הדמיה של המטבח" />)}
        <Kitchen3D layout={p.layout} still height={430} />
        {p.clientView !== "3d" && <KitchenPlan layout={p.layout} />}
      </section>
    </article>
  );
}
