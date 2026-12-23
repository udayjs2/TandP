import { useState } from "react";
import SubIcon from "./SubIcon";

// A module = a page with a row of sub-tabs. `tabs` is [{ id, label, icon, render }] and is
// already filtered for the signed-in role by the caller.
export default function ModuleShell({ title, subtitle, tabs, initial }) {
  const [sub, setSub] = useState(initial || tabs[0]?.id);
  const active = tabs.find((t) => t.id === sub) || tabs[0];
  if (!active) return <p className="text-sm text-stone-500">Nothing available for your role in this module.</p>;
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-stone-900">{title}</h1>
        {subtitle && <p className="text-xs text-stone-500 mt-0.5">{subtitle}</p>}
      </div>
      {tabs.length > 1 && (
        <div className="mod-tabs" data-testid="mod-tabs">
          {tabs.map((t) => (
            <button key={t.id} type="button" onClick={() => setSub(t.id)} data-testid="mod-tab" aria-current={active.id === t.id ? "page" : undefined}
              className={`mod-tab ${active.id === t.id ? "mod-tab-active" : ""}`}>
              <SubIcon label={t.label} fallback={t.icon} size={46} active={active.id === t.id} />
              <span className="mod-tab-label">{t.label}</span>
            </button>
          ))}
        </div>
      )}
      <div key={active.id} className={tabs.length > 1 ? "has-shell-bar" : ""}>{active.render()}</div>
    </div>
  );
}
