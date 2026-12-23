import { useCallback, useEffect, useState } from "react";
import { supabase } from "../supabaseClient";

// A person's favourite modules / screens. Stored in the database (user_favorites) so they follow the person
// to any device; if the table is not there yet (migration_124 not run) it falls back to this browser only.
const MAX = 12;
const key = (m, s = "") => `${m}|${s}`;
const lsKey = (uid) => `tp_favs_${uid}`;
const EVT = "tp-favs-changed";

export function useFavorites(userId) {
  const [list, setList] = useState([]); // [{module, sub}]
  const [local, setLocal] = useState(false);

  const load = useCallback(async () => {
    if (!userId) return setList([]);
    let data, error; try { ({ data, error } = await supabase.from("user_favorites").select("module, sub, created_at").eq("user_id", userId).order("created_at")); } catch (e) { error = e; }
    if (error) {
      setLocal(true);
      try { setList(JSON.parse(localStorage.getItem(lsKey(userId)) || "[]")); } catch { setList([]); }
      return;
    }
    setLocal(false); setList((data || []).map((r) => ({ module: r.module, sub: r.sub || "" })));
  }, [userId]);

  useEffect(() => { load(); const f = () => load(); window.addEventListener(EVT, f); return () => window.removeEventListener(EVT, f); }, [load]);

  const has = (m, s = "") => list.some((f) => key(f.module, f.sub) === key(m, s));
  const toggle = async (m, s = "") => {
    const on = has(m, s);
    if (!on && list.length >= MAX) return { error: `You can keep up to ${MAX} favourites. Remove one first.` };
    const next = on ? list.filter((f) => key(f.module, f.sub) !== key(m, s)) : [...list, { module: m, sub: s }];
    setList(next);
    if (local) { try { localStorage.setItem(lsKey(userId), JSON.stringify(next)); } catch { /* ignore */ } }
    else {
      const q = on ? supabase.from("user_favorites").delete().eq("user_id", userId).eq("module", m).eq("sub", s) : supabase.from("user_favorites").insert({ user_id: userId, module: m, sub: s });
      let error = null; try { ({ error } = await q); } catch (e) { error = e; }
      if (error) { setLocal(true); try { localStorage.setItem(lsKey(userId), JSON.stringify(next)); } catch { /* ignore */ } } // table not there yet: keep it on this browser
    }
    window.dispatchEvent(new Event(EVT));
    return {};
  };
  return { list, has, toggle, local, max: MAX };
}
