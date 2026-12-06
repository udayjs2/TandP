import { useEffect, useRef, useState } from "react";
import { supabase } from "../supabaseClient";
import { inputCls } from "./ui";
import { gstinValid, cleanGstin, gstinState, lookupGstin, GST_LOOKUP_ENABLED } from "../lib/gst";

// GSTIN box: when 15 valid characters are typed it looks the number up and calls onFound({name, trade_name, address, state, status}).
export default function GstInput({ value, onChange, onFound, className = "", placeholder = "e.g. 37ABCDE1234F1Z5", ...rest }) {
  const [st, setSt] = useState({ kind: "", text: "" });
  const last = useRef("");
  const run = async (g) => {
    setSt({ kind: "busy", text: "Looking up…" });
    const r = await lookupGstin(supabase, g);
    if (g !== last.current) return;
    if (!r.ok) return setSt({ kind: "warn", text: r.error });
    setSt({ kind: "ok", text: `${r.name || r.trade_name}${r.status ? ` · ${r.status}` : ""}` });
    onFound && onFound(r);
  };
  useEffect(() => {
    const g = cleanGstin(value);
    if (g.length < 15) { last.current = ""; setSt(g.length ? { kind: "hint", text: `${g.length}/15 characters` } : { kind: "", text: "" }); return; }
    if (!gstinValid(g)) { last.current = ""; return setSt({ kind: "warn", text: "Not a valid GSTIN (check the 15 characters)" }); }
    if (g === last.current) return;
    last.current = g;
    if (!GST_LOOKUP_ENABLED) return setSt({ kind: "ok", text: "Valid GSTIN" });
    run(g);
    // eslint-disable-next-line
  }, [value]);
  const color = { ok: "text-emerald-700", warn: "text-amber-700", busy: "text-stone-500", hint: "text-stone-400" }[st.kind] || "";
  return (
    <div>
      <input className={className || inputCls} maxLength={15} placeholder={placeholder} value={value || ""} onChange={(e) => onChange(cleanGstin(e.target.value))} {...rest} />
      {st.text && <p className={`text-[11px] mt-1 ${color}`} data-testid="gst-status">{st.kind === "ok" ? "✓ " : ""}{st.text}{st.kind === "ok" && gstinState(value) ? ` · ${gstinState(value)}` : ""}</p>}
    </div>
  );
}
