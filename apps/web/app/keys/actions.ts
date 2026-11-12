"use server";

import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase-server";
import { serviceClient } from "@/lib/supabase";
import { sha256Hex, generateTokenwiseKey, encryptProviderKey } from "@/lib/crypto";
import { syncProjectToKV, kvDelete } from "@/lib/kvSync";
import { currentProjectId } from "@/lib/data";

async function requireProject(): Promise<string> {
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("not signed in");
  const projectId = await currentProjectId();
  if (!projectId) throw new Error("no project");
  return projectId;
}

/** Create a twk_ key. Returns plaintext ONCE; only the hash is stored. */
export async function createApiKey(formData: FormData): Promise<{ plaintext: string }> {
  const name = String(formData.get("name") ?? "unnamed").slice(0, 64);
  const projectId = await requireProject();

  const plaintext = generateTokenwiseKey();
  const hash = await sha256Hex(plaintext);

  const db = serviceClient();
  const { error } = await db.from("api_keys").insert({
    project_id: projectId,
    name,
    key_hash: hash,
    key_prefix: plaintext.slice(0, 12),
  });
  if (error) throw new Error(error.message);

  await syncProjectToKV(projectId);
  revalidatePath("/keys");
  return { plaintext };
}

export async function revokeApiKey(formData: FormData): Promise<void> {
  const keyId = String(formData.get("keyId"));
  const projectId = await requireProject();

  const db = serviceClient();
  const { data: key } = await db
    .from("api_keys")
    .select("key_hash")
    .eq("id", keyId)
    .eq("project_id", projectId)
    .single();
  if (!key) throw new Error("key not found");

  await db
    .from("api_keys")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", keyId);
  await kvDelete(`key:${key.key_hash}`);
  revalidatePath("/keys");
}

/** Store a BYOK provider key (encrypted at rest) and sync to the proxy. */
export async function setProviderKey(formData: FormData): Promise<void> {
  const provider = String(formData.get("provider"));
  const apiKey = String(formData.get("apiKey"));
  if (!["openai", "anthropic"].includes(provider)) throw new Error("bad provider");
  if (apiKey.length < 8) throw new Error("key too short");

  const projectId = await requireProject();
  const secret = process.env.KEY_ENCRYPTION_SECRET;
  if (!secret) throw new Error("KEY_ENCRYPTION_SECRET not configured");

  const encrypted = await encryptProviderKey(apiKey, secret);
  const db = serviceClient();
  const { error } = await db
    .from("provider_keys")
    .upsert(
      { project_id: projectId, provider, encrypted_key: encrypted },
      { onConflict: "project_id,provider" },
    );
  if (error) throw new Error(error.message);

  await syncProjectToKV(projectId);
  revalidatePath("/keys");
}

/** Toggle project optimization settings and sync. */
export async function updateProjectConfig(formData: FormData): Promise<void> {
  const projectId = await requireProject();
  const db = serviceClient();
  await db
    .from("projects")
    .update({
      l1_enabled: formData.get("l1Enabled") === "on",
      prompt_cache_enabled: formData.get("promptCacheEnabled") === "on",
      l1_ttl_seconds: Number(formData.get("l1Ttl") ?? 3600),
    })
    .eq("id", projectId);
  await syncProjectToKV(projectId);
  revalidatePath("/keys");
}
