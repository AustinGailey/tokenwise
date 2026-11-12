/**
 * Demo mode: when Supabase env vars are absent (fresh clone, no setup),
 * the app renders with mock data and skips auth so it runs out of the box.
 */
export function isConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  );
}
