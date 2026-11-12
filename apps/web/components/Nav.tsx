import Link from "next/link";

export function Nav({ active, demo = false }: { active: string; demo?: boolean }) {
  const items = [
    ["dashboard", "Spend"],
    ["savings", "Savings"],
    ["keys", "API Keys"],
  ] as const;
  return (
    <nav className="app">
      <Link href="/" className="logo" style={{ color: "var(--text)" }}>
        ⚡ Tokenwise
      </Link>
      {items.map(([slug, label]) => (
        <Link key={slug} href={`/${slug}`} className={active === slug ? "active" : ""}>
          {label}
        </Link>
      ))}
      <span style={{ marginLeft: "auto", color: "var(--muted)", fontSize: 13 }}>
        {demo ? "demo mode: invented sample data, not measurements" : "live"}
      </span>
    </nav>
  );
}
