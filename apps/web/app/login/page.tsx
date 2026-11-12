"use client";

import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase-browser";

export default function Login() {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">(
    "idle",
  );
  const [error, setError] = useState("");

  async function sendLink(e: React.FormEvent) {
    e.preventDefault();
    setState("sending");
    const supabase = supabaseBrowser();
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: `${location.origin}/auth/callback` },
    });
    if (error) {
      setError(error.message);
      setState("error");
    } else {
      setState("sent");
    }
  }

  return (
    <main className="container" style={{ maxWidth: 420, paddingTop: 100 }}>
      <h1 style={{ fontSize: 26, marginBottom: 8 }}>⚡ Tokenwise</h1>
      <p style={{ color: "var(--muted)", marginBottom: 24 }}>
        Sign in with a magic link — no password.
      </p>
      {state === "sent" ? (
        <div className="panel">
          <p>
            Check your inbox — we sent a sign-in link to <b>{email}</b>.
          </p>
        </div>
      ) : (
        <form onSubmit={sendLink} className="panel" style={{ display: "grid", gap: 12 }}>
          <input
            type="email"
            required
            placeholder="you@company.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            style={{
              background: "var(--bg)",
              border: "1px solid var(--border)",
              borderRadius: 8,
              padding: "12px 14px",
              color: "var(--text)",
              fontSize: 15,
            }}
          />
          <button className="btn" disabled={state === "sending"}>
            {state === "sending" ? "Sending…" : "Send magic link"}
          </button>
          {state === "error" && (
            <p style={{ color: "#f85149", fontSize: 13 }}>{error}</p>
          )}
        </form>
      )}
    </main>
  );
}
