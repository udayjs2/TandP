import { Star } from "lucide-react";
import { Card } from "./ui";
import { groupsFor } from "../lib/homeCatalog";

// Dashboard card: the person's favourite modules and screens, one click each. Anything they can no longer open is left out.
export default function Favorites({ favs, tabs, subIds, profile, go }) {
  const role = profile?.role;
  const items = (favs?.list || []).map((f) => {
    const m = tabs.find((t) => t.id === f.module);
    if (!m) return null;
    if (!f.sub) return { ...f, label: m.label, moduleName: m.label, icon: m.icon };
    const it = groupsFor(f.module, role, subIds[f.module]).flatMap((g) => g.items).find((i) => i.id === f.sub);
    return it ? { ...f, label: it.label, moduleName: m.label, icon: m.icon } : null;
  }).filter(Boolean);
  return (
    <Card className="p-4" data-testid="favorites">
      <div className="flex items-center gap-1.5 mb-2 font-semibold text-sm" style={{ color: "#2f3f87" }}><Star size={15} className="text-amber-500" fill="currentColor" /> My favourites</div>
      {items.length ? (
        <div className="flex flex-wrap gap-2">
          {items.map((i) => { const Icon = i.icon; return (
            <button key={`${i.module}|${i.sub}`} type="button" onClick={() => go(i.module, i.sub)} data-testid="fav-chip"
              className="flex items-center gap-2 rounded-xl border border-stone-200 bg-stone-50 hover:bg-indigo-50 hover:border-indigo-200 px-3 py-2 text-left">
              <span className="w-8 h-8 rounded-lg flex items-center justify-center text-white shrink-0" style={{ background: "#2f3f87" }}><Icon size={16} /></span>
              <span><span className="block text-sm font-medium leading-tight">{i.label}</span>{i.sub ? <span className="block text-[11px] text-stone-500">{i.moduleName}</span> : null}</span>
            </button>); })}
        </div>
      ) : (
        <p className="text-sm text-stone-500">No favourites yet. Open the left menu, click a module and tap the <Star size={12} className="inline text-amber-500" /> beside a screen you use often. It will show here.</p>
      )}
    </Card>
  );
}
