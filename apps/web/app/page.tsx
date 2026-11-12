import Link from "next/link";

export default function Landing() {
  return (
    <main>
      <div className="container" style={{ paddingTop: 80, paddingBottom: 80 }}>
        <p className="badge-green">Savings-first AI cost optimization</p>
        <h1 style={{ fontSize: 44, lineHeight: 1.15, margin: "18px 0" }}>
          See what your LLM calls cost.
          <br />
          Then stop paying full rate for repeats.
        </h1>
        <p style={{ color: "var(--muted)", fontSize: 18, maxWidth: 640, lineHeight: 1.6 }}>
          Tokenwise shows you exactly where your LLM spend goes — then cuts it
          automatically with prompt caching and exact-match response caching.
          One base-URL swap. Fail-open by design. We track every dollar saved.
        </p>
        <div style={{ display: "flex", gap: 12, marginTop: 28 }}>
          <Link className="btn" href="/dashboard">
            Get your free Savings Report
          </Link>
          <Link className="btn secondary" href="/dashboard">
            Live demo
          </Link>
        </div>

        <div className="statgrid" style={{ marginTop: 64 }}>
          <div className="panel stat">
            <div className="v" style={{ color: "var(--green)" }}>−90%</div>
            <div className="l">on cached input reads (Anthropic) — enabled automatically</div>
          </div>
          <div className="panel stat">
            <div className="v" style={{ color: "var(--blue)" }}>100%</div>
            <div className="l">saved on exact-match cache hits — no provider call at all</div>
          </div>
          <div className="panel stat">
            <div className="v" style={{ color: "var(--amber)" }}>5 min</div>
            <div className="l">integration: swap your base URL, keep your code</div>
          </div>
        </div>

        <div className="panel" style={{ marginTop: 48 }}>
          <p style={{ color: "var(--muted)", fontSize: 13, marginBottom: 10 }}>
            Integration is one line:
          </p>
          <pre className="block">{`const client = new OpenAI({
  baseURL: "https://YOUR-PROXY.workers.dev/v1",   // ← was api.openai.com
  apiKey: process.env.TOKENWISE_API_KEY,        // twk_...
});`}</pre>
        </div>
      </div>
    </main>
  );
}
