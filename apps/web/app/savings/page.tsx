import { Nav } from "@/components/Nav";
import { getSavingsOpportunities } from "@/lib/data";

export const dynamic = "force-dynamic";

export default async function Savings() {
  const { demo, opportunities } = await getSavingsOpportunities();
  const total = opportunities.reduce((s, o) => s + o.estUsdMo, 0);

  return (
    <main>
      <Nav active="savings" demo={demo} />
      <div className="container" style={{ paddingBottom: 60 }}>
        <h1 style={{ fontSize: 24, marginBottom: 6 }}>Savings Report</h1>
        <p style={{ color: "var(--muted)", marginBottom: 24 }}>
          {opportunities.length > 0 ? (
            <>
              You're leaving an estimated{" "}
              <b style={{ color: "var(--green)" }}>${total}/mo</b> on the table.
            </>
          ) : (
            "No optimization opportunities detected yet — nice work, or not enough traffic to analyze."
          )}
        </p>

        {opportunities.map((o) => (
          <div key={o.title} className="panel" style={{ marginBottom: 14 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 16 }}>
              <div>
                <h3 style={{ fontSize: 15, marginBottom: 6 }}>{o.title}</h3>
                <p style={{ color: "var(--muted)", fontSize: 14, lineHeight: 1.5 }}>
                  {o.detail}
                </p>
              </div>
              <div style={{ textAlign: "right", minWidth: 120 }}>
                <div style={{ color: "var(--green)", fontWeight: 800, fontSize: 20 }}>
                  ${o.estUsdMo}/mo
                </div>
                <div style={{ color: "var(--muted)", fontSize: 12 }}>{o.effort}</div>
              </div>
            </div>
          </div>
        ))}
      </div>
    </main>
  );
}
