import { createClient } from "@supabase/supabase-js";

// Server-side Supabase client with service role key — bypasses RLS.
// Only use in Server Components and Server Actions.
export function createAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  return createClient(url, key, {
    auth: { persistSession: false },
  });
}
