import { useEffect, useState } from "react";
import { ShieldAlert, X } from "lucide-react";
import { ROLE_LABEL } from "./DeleteApprovals";

// Shown when a delete was sent for approval instead of being carried out.
export default function DeleteApprovalToast() {
  const [d, setD] = useState(null);
  useEffect(() => {
    let t;
    const on = (e) => { setD(e.detail); clearTimeout(t); t = setTimeout(() => setD(null), 9000); };
    window.addEventListener("tp-delete-pending", on);
    return () => { window.removeEventListener("tp-delete-pending", on); clearTimeout(t); };
  }, []);
  if (!d) return null;
  const who = (d.required_roles || []).map((r) => ROLE_LABEL[r] || r).join(", ");
  return (
    <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[60] max-w-md w-[92vw] bg-amber-50 border border-amber-300 text-amber-900 rounded-xl shadow-lg px-4 py-3 text-sm flex items-start gap-2" role="status" data-testid="delete-toast">
      <ShieldAlert size={18} className="shrink-0 mt-0.5" />
      <div className="flex-1"><b>Sent for approval — not deleted yet.</b><div className="text-xs mt-0.5">{d.entry_label ? `“${d.entry_label}” stays until the Admin approves. ` : ""}Request sent to {who || "the approvers"}; the Admin's approval is required. Track it in Approvals → Delete requests.</div></div>
      <button onClick={() => setD(null)} aria-label="Close"><X size={14} /></button>
    </div>
  );
}
