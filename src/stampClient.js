import { createClient } from "@supabase/supabase-js";

// The customer stamp card talks to the database as an anonymous visitor only. It never reads, uses or stores an ERP sign-in,
// so even on a phone where a staff member has signed in to the ERP, the card page cannot act with that account.
export const stampClient = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});
