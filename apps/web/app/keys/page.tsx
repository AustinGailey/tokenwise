import { Nav } from "@/components/Nav";
import { isConfigured } from "@/lib/config";
import { currentProjectId } from "@/lib/data";
import { supabaseServer } from "@/lib/supabase-server";
import { CreateKeyForm, ProviderKeyForm, ConfigForm } from "./forms";
import { revokeApiKey } from "./actions";

export const dynamic = "force-dynamic";

export default async function Keys() {
  if (!isConfigured()) return <DemoKeys />;

  const projectId = await currentProjectId();
  const supabase = await supabaseServer();

  const [{ data: keys }, { data: providerKeys }, { data: project }] =
    await Promise.all([
      supabase
        .from("api_keys")
        .select("id, name, key_prefix, created_at, revoked_at")
        .eq("project_id", projectId!)
        .order("created_at", { ascending: false }),
      supabase
        .from("provider_keys")
        .select("provider, created_at")
        .eq("project_id", projectId!),
      supabase
        .from("projects")
        .select("l1_enabled, l1_ttl_seconds, prompt_cache_enabled")
        .eq("id", projectId!)
        .single(),
    ]);

  return (
    <main>
      <Nav active="keys" />
      <div className="container" style={{ paddingBottom: 60 }}>
        <h1 style={{ fontSize: 24, marginBottom: 20 }}>API Keys</h1>

        <div className="panel" style={{ marginBottom: 20 }}>
          <h2 style={{ fontSize: 16, marginBottom: 10 }}>Tokenwise keys</h2>
          <table>
            <thead>
              <tr><th>Name</th><th>Key</th><th>Created</th><th>Status</th><th></th></tr>
            </thead>
            <tbody>
              {(keys ?? []).map((k) => (
                <tr key={k.id}>
                  <td>{k.name}</td>
                  <td><code className="inline">{k.key_prefix}…</code></td>
                  <td>{new Date(k.created_at).toLocaleDateString()}</td>
                  <td>
                    {k.revoked_at ? (
                      <span style={{ color: "var(--muted)" }}>revoked</span>
                    ) : (
                      <span className="badge-green">active</span>
                    )}
                  </td>
                  <td>
                    {!k.revoked_at && (
                      <form action={revokeApiKey}>
                        <input type="hidden" name="keyId" value={k.id} />
                        <button className="btn secondary" style={{ padding: "4px 12px", fontSize: 12 }}>
                          Revoke
                        </button>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <CreateKeyForm />
        </div>

        <div className="panel" style={{ marginBottom: 20 }}>
          <h2 style={{ fontSize: 16, marginBottom: 10 }}>Provider keys (BYOK)</h2>
          <p style={{ color: "var(--muted)", fontSize: 14, marginBottom: 12 }}>
            AES-GCM encrypted at rest; decrypted only inside the proxy at request time.
            Connected: {(providerKeys ?? []).map((p) => p.provider).join(", ") || "none"}
          </p>
          <ProviderKeyForm />
        </div>

        <div className="panel">
          <h2 style={{ fontSize: 16, marginBottom: 10 }}>Optimization settings</h2>
          <ConfigForm
            l1Enabled={project?.l1_enabled ?? false}
            l1Ttl={project?.l1_ttl_seconds ?? 3600}
            promptCacheEnabled={project?.prompt_cache_enabled ?? true}
          />
        </div>
      </div>
    </main>
  );
}

function DemoKeys() {
  return (
    <main>
      <Nav active="keys" demo />
      <div className="container" style={{ paddingBottom: 60 }}>
        <h1 style={{ fontSize: 24, marginBottom: 20 }}>API Keys</h1>
        <div className="panel">
          <p style={{ color: "var(--muted)" }}>
            Demo mode — connect Supabase (see <code className="inline">.env.example</code>)
            to manage real keys.
          </p>
        </div>
      </div>
    </main>
  );
}
