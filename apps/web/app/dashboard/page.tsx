import { Nav } from "@/components/Nav";
import { SpendChart } from "@/components/SpendChart";
import { getDashboardData } from "@/lib/data";

export const dynamic = "force-dynamic";

export default async function Dashboard() {
  const { demo, days, models, totalRequests } = await getDashboardData();
  const paid = days.reduce((s, d) => s + d.paidUsd, 0);
  const saved = days.reduce((s, d) => s + d.savedUsd, 0);
  const pct = paid + saved > 0 ? Math.round((saved / (paid + saved)) * 100) : 0;

  return (
    <main>
      <Nav active="dashboard" demo={demo} />
      <div className="container" style={{ paddingBottom: 60 }}>
        <h1 style={{ fontSize: 24, marginBottom: 20 }}>Spend — last 14 days</h1>

        <div className="statgrid" style={{ marginBottom: 24 }}>
          <div className="panel stat">
            <div className="v">${paid.toFixed(2)}</div>
            <div className="l">Paid to providers</div>
          </div>
          <div className="panel stat">
            <div className="v" style={{ color: "var(--green)" }}>${saved.toFixed(2)}</div>
            <div className="l">Verified savings</div>
          </div>
          <div className="panel stat">
            <div className="v" style={{ color: "var(--green)" }}>{pct}%</div>
            <div className="l">Of would-have-paid spend eliminated</div>
          </div>
          <div className="panel stat">
            <div className="v">{totalRequests.toLocaleString()}</div>
            <div className="l">Requests proxied</div>
          </div>
        </div>

        <div className="panel" style={{ marginBottom: 24 }}>
          {days.length > 0 ? (
            <SpendChart data={days} />
          ) : (
            <p style={{ color: "var(--muted)" }}>
              No traffic yet — point your SDK at the proxy to see spend here.
            </p>
          )}
        </div>

        <div className="panel">
          <h2 style={{ fontSize: 16, marginBottom: 12 }}>By model</h2>
          <table>
            <thead>
              <tr>
                <th>Model</th><th>Provider</th><th>Requests</th><th>Paid</th><th>Saved</th>
              </tr>
            </thead>
            <tbody>
              {models.map((m) => (
                <tr key={m.model}>
                  <td>{m.model}</td>
                  <td>{m.provider}</td>
                  <td>{m.requests.toLocaleString()}</td>
                  <td>${m.paidUsd.toFixed(2)}</td>
                  <td style={{ color: "var(--green)" }}>${m.savedUsd.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </main>
  );
}
