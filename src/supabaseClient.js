import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!url || !key) {
  console.warn(
    "Supabase env vars are missing. Copy .env.example to .env and fill in your project URL and anon key."
  );
}

export const supabase = createClient(url, key);

// Deletes by anyone except the Admin go for approval instead of happening (see migration_114.sql). The database holds the entry back;
// here we only tell the person, so a delete that "did nothing" is explained. App.jsx shows the message (DeleteApprovalToast).
const origFrom = supabase.from.bind(supabase);
const origRpc = supabase.rpc.bind(supabase);
const tell = async (table) => {
  try {
    const { data } = await origRpc("delete_request_recent", { p_table: table || null });
    if (data && typeof window !== "undefined") window.dispatchEvent(new CustomEvent("tp-delete-pending", { detail: data }));
  } catch { /* the Approvals page still lists the request */ }
};
supabase.from = (table) => {
  const qb = origFrom(table);
  const origDelete = qb.delete.bind(qb);
  qb.delete = (...args) => {
    const fb = origDelete(...args);
    const origThen = fb.then.bind(fb);
    fb.then = (ok, bad) => origThen(async (res) => { if (res && !res.error) await tell(table); return ok ? ok(res) : res; }, bad);
    return fb;
  };
  return qb;
};
supabase.rpc = (name, args, opts) => {
  const b = origRpc(name, args, opts);
  const origThen = b.then.bind(b);
  b.then = (ok, bad) => origThen(async (res) => { if (res?.data && typeof res.data === "object" && res.data.pending === true) await tell(null); return ok ? ok(res) : res; }, bad);
  return b;
};
