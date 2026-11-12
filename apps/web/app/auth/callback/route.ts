import { NextResponse, type NextRequest } from "next/server";
import { supabaseServer } from "@/lib/supabase-server";
import { serviceClient } from "@/lib/supabase";

/**
 * Magic-link callback: exchanges the code for a session, then ensures the
 * user has an org + default project (first-login bootstrap).
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const next = searchParams.get("next") ?? "/dashboard";

  if (code) {
    const supabase = await supabaseServer();
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error && data.user) {
      await bootstrapUser(data.user.id, data.user.email ?? "");
      return NextResponse.redirect(`${origin}${next}`);
    }
  }
  return NextResponse.redirect(`${origin}/login`);
}

/** Idempotent: create org + membership + default project on first login. */
async function bootstrapUser(userId: string, email: string) {
  const db = serviceClient();

  const { data: existing } = await db
    .from("org_members")
    .select("org_id")
    .eq("user_id", userId)
    .limit(1);
  if (existing && existing.length > 0) return;

  const { data: org } = await db
    .from("orgs")
    .insert({ name: email.split("@")[1] ?? "My Org" })
    .select("id")
    .single();
  if (!org) return;

  await db.from("org_members").insert({
    org_id: org.id,
    user_id: userId,
    role: "owner",
  });
  await db.from("projects").insert({ org_id: org.id, name: "default" });
}
