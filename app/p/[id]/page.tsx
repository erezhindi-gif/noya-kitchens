import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getPlanForClient } from "@/lib/quotes/store";
import { clientRenders } from "@/lib/quotes/calc";
import ClientPlanView from "@/components/quotes/ClientPlanView";
import "@/components/quotes/admin.css";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const metadata: Metadata = { title: "תכנון מטבח - נויה מטבחים", robots: { index: false, follow: false } };

// The plan's link for the client, before there is a quote: pictures, the 3D to turn around and the drawings. No prices.
// Only the layout and the marked pictures reach the browser, and nothing at all when Erez blocked the plan.
export default async function ClientPlanPage({ params }: { params: { id: string } }) {
  const found = await getPlanForClient(params.id);
  if (!found) notFound();
  const { plan: p, settings: st } = found;
  const wa = `https://wa.me/972${st.phone.replace(/\D/g, "").replace(/^0/, "")}`;
  if (p.clientView === "blocked")
    return (
      <div className="nq">
        <div className="nq-client-top"><h1 style={{ fontSize: 20 }}>נויה מטבחים</h1></div>
        <div className="nq-wrap">
          <section className="nq-card nq-stack">
            <h2>התכנון לא זמין כרגע לצפייה</h2>
            <div className="sub">לפרטים אפשר לפנות ל{st.owner}: <span className="ltr">{st.phone}</span></div>
            <div className="nq-client-acts"><a className="nq-btn" href={wa} target="_blank" rel="noopener">הודעה ל{st.owner} בוואטסאפ</a></div>
          </section>
        </div>
      </div>
    );
  const only3d = p.clientView === "3d";
  return (
    <div className="nq">
      <div className="nq-client-top">
        <h1 style={{ fontSize: 20 }}>התכנון שלכם מנויה מטבחים</h1>
        <div className="sub">{[p.client.name && `לכבוד ${p.client.name}`, p.title].filter(Boolean).join(" · ")}</div>
      </div>
      <div className="nq-wrap">
        <div className="nq-client-acts">
          <a className="nq-btn" href={`/api/p/${p.id}/pdf?file=1`} target="_blank" rel="noopener">פתיחה כ-PDF</a>
          <a className="nq-btn" href={wa} target="_blank" rel="noopener">שאלה ל{st.owner} בוואטסאפ</a>
        </div>
        <section className="nq-card nqp-client">
          <h2>{p.title || "תכנון המטבח"}</h2>
          <ClientPlanView layout={p.layout} renders={clientRenders(p)} only3d={only3d} note="בקנה מידה." height={440} client={p.client.name} />
        </section>
      </div>
    </div>
  );
}
