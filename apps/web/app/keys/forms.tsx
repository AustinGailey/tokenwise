"use client";

import { useState } from "react";
import { createApiKey, setProviderKey, updateProjectConfig } from "./actions";

const inputStyle: React.CSSProperties = {
  background: "var(--bg)",
  border: "1px solid var(--border)",
  borderRadius: 8,
  padding: "8px 12px",
  color: "var(--text)",
  fontSize: 14,
};

export function CreateKeyForm() {
  const [newKey, setNewKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    try {
      const { plaintext } = await createApiKey(new FormData(e.currentTarget));
      setNewKey(plaintext);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ marginTop: 14 }}>
      {newKey && (
        <div
          className="panel"
          style={{ marginBottom: 12, borderColor: "var(--green)" }}
        >
          <p style={{ fontSize: 13, marginBottom: 6 }}>
            Copy this key now — it won't be shown again:
          </p>
          <code className="inline">{newKey}</code>
        </div>
      )}
      <form onSubmit={onSubmit} style={{ display: "flex", gap: 10 }}>
        <input name="name" placeholder="key name (e.g. production)" required style={inputStyle} />
        <button className="btn" disabled={busy} style={{ padding: "8px 18px", fontSize: 14 }}>
          {busy ? "Creating…" : "Create key"}
        </button>
      </form>
    </div>
  );
}

export function ProviderKeyForm() {
  return (
    <form action={setProviderKey} style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
      <select name="provider" style={inputStyle}>
        <option value="anthropic">anthropic</option>
        <option value="openai">openai</option>
      </select>
      <input
        name="apiKey"
        type="password"
        placeholder="sk-..."
        required
        style={{ ...inputStyle, flex: 1, minWidth: 220 }}
      />
      <button className="btn" style={{ padding: "8px 18px", fontSize: 14 }}>
        Save
      </button>
    </form>
  );
}

export function ConfigForm(props: {
  l1Enabled: boolean;
  l1Ttl: number;
  promptCacheEnabled: boolean;
}) {
  return (
    <form
      action={updateProjectConfig}
      style={{ display: "grid", gap: 10, fontSize: 14 }}
    >
      <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <input type="checkbox" name="promptCacheEnabled" defaultChecked={props.promptCacheEnabled} />
        Auto prompt-cache injection (Anthropic cache_control)
      </label>
      <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <input type="checkbox" name="l1Enabled" defaultChecked={props.l1Enabled} />
        L1 exact-match response cache
      </label>
      <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
        TTL (seconds):
        <input
          name="l1Ttl"
          type="number"
          defaultValue={props.l1Ttl}
          min={60}
          style={{ ...inputStyle, width: 110 }}
        />
      </label>
      <button className="btn" style={{ padding: "8px 18px", fontSize: 14, width: "fit-content" }}>
        Save settings
      </button>
    </form>
  );
}
