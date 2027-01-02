import { loadHolidays } from "./lib/holidays";
import { useEffect, useRef, useState } from "react";
import {
  LayoutDashboard, MessagesSquare, Bus, Users, Package, ShoppingCart, CalendarCheck, Wallet, Landmark, Receipt, ShieldCheck, ClipboardCheck, CalendarClock,
  MapPinned, ClipboardList, Bot, Tv, Banknote, Scissors, CalendarDays, Loader2, Boxes, BarChart3, History, Factory, UsersRound, Handshake, LineChart, Store, Ruler, Baby, Trash2, ScrollText, Compass as CompassIcon, FolderOpen } from "lucide-react";
import { supabase } from "./supabaseClient";
import LoginScreen from "./components/LoginScreen";
import Header, { Sidebar, BottomNav } from "./components/Header";
import CommandBar from "./components/CommandBar";
import Dashboard from "./components/Dashboard";
import CommProvider from "./components/CommProvider";
import Communication from "./components/Communication";
import Transport from "./components/Transport";
import { resumeTracking } from "./lib/tracker";
import Retail from "./components/Retail";
import { KidsStock } from "./components/Kids";
import { ReceivedPopup } from "./components/ReceivedMaterials";
import Employees from "./components/Employees";
import Orders from "./components/Orders";
import Attendance from "./components/Attendance";
import Payroll from "./components/Payroll";
import Compass from "./components/Compass";
import SalesTeam, { MyExpenses } from "./components/SalesTeam";
import Finance, { PurchaseRequests } from "./components/Finance";
import Gst from "./components/Gst";
import UserManagement from "./components/UserManagement";
import Planner from "./components/Planner";
import Advances from "./components/Advances";
import OperationLog from "./components/OperationLog";
import AiManager from "./components/AiManager";
import MyAttendance from "./components/MyAttendance";
import FloorDisplay from "./components/FloorDisplay";
import Cutting from "./components/Cutting";
import LeaveRequests from "./components/LeaveRequests";
import PolicyDocuments from "./components/PolicyDocuments";
import ResetPassword from "./components/ResetPassword";
import Inventory from "./components/Inventory";
import CollarCuffs from "./components/CollarCuffs";
import EstimateRates from "./components/EstimateRates";
import FinishedGoods from "./components/FinishedGoods";
import FabricHistory from "./components/FabricHistory";
import Approvals from "./components/Approvals";
import DeleteApprovals from "./components/DeleteApprovals";
import OperationalLog from "./components/OperationalLog";
import DeleteApprovalToast from "./components/DeleteApprovalToast";
import Output from "./components/Output";
import ProgressHistory from "./components/ProgressHistory";
import OrderAssignment from "./components/OrderAssignment";
import { loadGarmentNames } from "./lib/garments";
import Quality from "./components/Quality";
import Reports from "./components/Reports";
import Measurements from "./components/Measurements";
import ModuleShell from "./components/ModuleShell";
import { useFavorites } from "./lib/favorites";
import { MODULE_ROLES, NON_GRANTABLE_MODULES } from "./lib/helpers";

// Full access roles: Admin and HR (HR was explicitly made equal to Admin)
const FULL = ["admin", "hr"];

// QC (quality team) is deliberately not in ALL: it only gets Production Management -> Quality.
const ALL = ["admin", "hr", "gm", "pm", "tl", "cutting_master", "quality_manager", "ironing", "sales_manager", "cutting", "sales", "finance", "user"];

// Top-level modules. Sub-tabs inside each module are filtered by role below.
const TABS = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard, roles: MODULE_ROLES.dashboard },
  { id: "floor-display", label: "Floor Display", icon: Tv, roles: MODULE_ROLES["floor-display"] },
  { id: "production", label: "Production Management", icon: Factory, roles: MODULE_ROLES.production },
  { id: "hr", label: "HR & Workforce", icon: UsersRound, roles: MODULE_ROLES.hr },
  { id: "sales", label: "CRM & Sales", icon: Handshake, roles: MODULE_ROLES.sales },
  { id: "inventory", label: "Inventory & Procurement", icon: Boxes, roles: MODULE_ROLES.inventory },
  { id: "finance", label: "Finance & Accounts", icon: Landmark, roles: MODULE_ROLES.finance },
  { id: "gst", label: "GST", icon: Receipt, roles: MODULE_ROLES.gst },
  { id: "retail", label: "Retail", icon: Store, roles: MODULE_ROLES.retail },
  { id: "compass", label: "T&P Compass", icon: CompassIcon, roles: MODULE_ROLES.compass },
  { id: "transport", label: "Transport", icon: Bus, roles: MODULE_ROLES.transport },
  { id: "communication", label: "Communication", icon: MessagesSquare, roles: MODULE_ROLES.communication },
  { id: "approvals", label: "Approvals", icon: ClipboardCheck, roles: MODULE_ROLES.approvals },
  { id: "reports", label: "Reports & Analytics", icon: LineChart, roles: MODULE_ROLES.reports },
  // AI Factory Manager menu hidden for now. To re-enable, uncomment the next line:
  // { id: "ai", label: "AI Factory Manager", icon: Bot, roles: ["admin", "gm", "pm"] },
  { id: "users", label: "User Management", icon: ShieldCheck, roles: MODULE_ROLES.users },
];

// a scanned cutting-bundle QR opens the app with ?b=… — remember it through login and open the Cutting screen
try { if (new URLSearchParams(window.location.search).get("b")) sessionStorage.setItem("tp_bundle", window.location.search); } catch { /* ignore */ }

export default function App() {
  const [session, setSession] = useState(undefined); // undefined = loading, null = logged out
  const [profile, setProfile] = useState(null);
  const [tab, setTab] = useState("dashboard");
  const [nav, setNav] = useState({ tab: "", sub: "", n: 0 }); // where a Dashboard shortcut wants to land (module + sub-tab)
  const [menuOpen, setMenuOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdVoice, setCmdVoice] = useState(false);
  const [recovering, setRecovering] = useState(false); // opened from a password-reset email
  const favs = useFavorites(profile?.id);
  const [grants, setGrants] = useState([]); // extra modules the Admin granted to this user

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === "PASSWORD_RECOVERY") setRecovering(true);
      setSession(s);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session) {
      setProfile(null);
      return;
    }
    let cancelled = false;
    supabase
      .from("profiles")
      .select("*")
      .eq("id", session.user.id)
      .single()
      .then(({ data }) => {
        if (!cancelled) setProfile(data);
      });
    return () => {
      cancelled = true;
    };
  }, [session]);

  // garment names make cutting counts like KURTI-XL readable everywhere
  useEffect(() => { if (profile?.id) resumeTracking(); }, [profile?.id]);
  useEffect(() => { if (profile?.id) { loadGarmentNames(); loadHolidays(supabase); } }, [profile?.id]);
  useEffect(() => { try { if (profile?.id && sessionStorage.getItem("tp_bundle")) setTab("production"); } catch { /* ignore */ } }, [profile?.id]);
  useEffect(() => {
    if (!profile?.id) {
      setGrants([]);
      return;
    }
    const loadGrants = () =>
      supabase.from("user_module_access").select("modules").eq("user_id", profile.id).maybeSingle()
        .then(({ data }) => setGrants((data?.modules || []).filter((m) => !NON_GRANTABLE_MODULES.includes(m))));
    loadGrants();
    const ch = supabase
      .channel(`my-module-access-${profile.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "user_module_access" }, loadGrants)
      .subscribe();
    return () => supabase.removeChannel(ch);
  }, [profile?.id]);

  // Opening a screen from the menu / a shortcut uses the whole window on laptops: the left pane hides and the top bar
// gets a back arrow + menu button. `hist` remembers where we came from so the arrow goes back one step.
const [focus, setFocus] = useState(false);
const hist = useRef([]);
const curRef = useRef({ tab: "dashboard", sub: "" });
const go = (t, sub = "") => {
  if (t !== "dashboard") { hist.current.push(curRef.current); if (hist.current.length > 30) hist.current.shift(); }
  curRef.current = { tab: t, sub }; setTab(t); setNav({ tab: t, sub, n: Date.now() }); setFocus(t !== "dashboard" && !!sub);
};
const pickTab = (t) => { hist.current = []; curRef.current = { tab: t, sub: "" }; setFocus(false); setTab(t); };
const goBack = () => {
  const prev = hist.current.pop();
  if (!prev || prev.tab === "dashboard") { hist.current = []; curRef.current = { tab: "dashboard", sub: "" }; setFocus(false); setTab("dashboard"); return; }
  curRef.current = prev; setTab(prev.tab); setNav({ tab: prev.tab, sub: prev.sub, n: Date.now() }); setFocus(!!prev.sub);
};
  // Ctrl+K / Cmd+K opens search and ask
  useEffect(() => {
    const k = (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setCmdVoice(false); setCmdOpen((o) => !o); } };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);

  const logout = async () => {
    await supabase.auth.signOut();
    setTab("dashboard");
  };

  if (session === undefined) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-stone-50 text-stone-500">
        <Loader2 className="animate-spin mr-2" size={18} /> Loading…
      </div>
    );
  }

  if (session && recovering) return <ResetPassword onDone={() => setRecovering(false)} />;

  if (!session) return <LoginScreen />;

  if (!profile) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-stone-50 text-stone-500">
        <Loader2 className="animate-spin mr-2" size={18} /> Loading your account…
      </div>
    );
  }

  const role = profile.role;
  const canUsers = role === "admin";

  // sub-tabs of the Production Management and HR & Workforce modules
  const productionTabs = [
    { id: "orders", label: "Orders", icon: Package, roles: ["admin", "gm", "pm", "tl"], render: () => <Orders profile={profile} /> },
    { id: "cutting", label: "Cutting", icon: Scissors, roles: ["admin", "gm", "pm", "tl", "cutting_master", "cutting"], render: () => <Cutting profile={profile} /> },
    { id: "assignment", label: "Order Assignment", icon: ClipboardCheck, roles: ["admin", "gm", "pm", "tl"], render: () => <OrderAssignment profile={profile} /> },
    { id: "output", label: "Output", icon: BarChart3, roles: ["admin", "gm", "pm", "tl", "quality_manager"], render: () => <Output /> },
    { id: "progress-history", label: "Progress History", icon: History, roles: ["admin", "gm", "pm", "tl", "quality_manager"], render: () => <ProgressHistory /> },
    { id: "quality", label: "Quality", icon: ClipboardCheck, roles: ["admin", "gm", "pm", "tl", "quality_manager", "qc"], render: () => <Quality profile={profile} /> },
    { id: "operation-log", label: "Operation Log", icon: ClipboardList, roles: ["admin", "gm", "pm", "tl"], render: () => <OperationLog profile={profile} /> },
    { id: "measurements", label: "Measurements", icon: Ruler, roles: ["admin", "gm", "pm", "tl", "cutting_master", "cutting", "sales_manager", "sales"], render: () => <Measurements profile={profile} /> },
    { id: "planner", label: "Planner", icon: CalendarClock, roles: ["admin", "gm", "pm"], render: () => <Planner /> },
  ];
  const inventoryTabs = [
    { id: "inventory", label: "Inventory", icon: Boxes, roles: ["admin", "hr", "gm", "pm", "cutting_master"], render: () => <Inventory profile={profile} /> },
    { id: "collar-cuffs", label: "Collar & Cuffs", icon: Boxes, roles: ["admin", "hr", "gm", "pm", "cutting_master"], render: () => <CollarCuffs profile={profile} /> },
    { id: "kids-stock", label: "T&P Kids", icon: Baby, roles: ["admin", "hr", "gm", "pm", "cutting_master", "finance"], render: () => <KidsStock profile={profile} section="kids" /> },
    { id: "women-stock", label: "T&P Women", icon: Baby, roles: ["admin", "hr", "gm", "pm", "cutting_master", "finance"], render: () => <KidsStock profile={profile} section="women" /> },
    { id: "estimate-rates", label: "Estimate Rates", icon: Boxes, roles: ["admin", "finance", "gm", "pm"], render: () => <EstimateRates profile={profile} /> },
    { id: "finished-goods", label: "Finished Goods", icon: Boxes, roles: ["admin", "hr", "gm", "pm", "cutting_master", "tl", "finance"], render: () => <FinishedGoods /> },
    { id: "history-logs", label: "History Logs", icon: History, roles: ["admin", "hr", "gm", "pm"], render: () => <FabricHistory /> },
    { id: "purchase", label: "Purchase Requests", icon: ShoppingCart, roles: ["admin", "hr", "gm", "pm", "finance"], render: () => <PurchaseRequests profile={profile} /> },
  ];
  const hrTabs = [
    { id: "employees", label: "Employees", icon: Users, roles: FULL, render: () => <Employees /> },
    { id: "attendance", label: "Attendance", icon: CalendarCheck, roles: FULL, render: () => <Attendance profile={profile} /> }, // full roster marking (GM/PM/TL use My Attendance)
    { id: "my-attendance", label: "My Attendance", icon: MapPinned, roles: ALL, render: () => <MyAttendance profile={profile} /> },
    { id: "leave-requests", label: "Leave Requests", icon: CalendarDays, roles: ALL, render: () => <LeaveRequests profile={profile} /> },
    { id: "payroll", label: "Payroll", icon: Wallet, roles: ALL, render: () => <Payroll profile={profile} /> },
    { id: "my-expenses", label: "My Expenses", icon: Wallet, roles: ALL.filter((r) => r !== "admin"), render: () => <MyExpenses profile={profile} /> },
    { id: "advances", label: "Advances", icon: Banknote, roles: ["admin", "hr", "finance"], render: () => <Advances /> },
    { id: "policy-documents", label: "Policy Documents", icon: FolderOpen, roles: ALL, render: () => <PolicyDocuments profile={profile} /> },
  ];
  // Granted modules open with all their sub-tabs; otherwise sub-tabs follow the user's role.
  const pick = (moduleId, defs) => (grants.includes(moduleId) ? defs : defs.filter((t) => t.roles.includes(role)));

  const subIds = { production: pick("production", productionTabs).map((t) => t.id), hr: pick("hr", hrTabs).map((t) => t.id), inventory: pick("inventory", inventoryTabs).map((t) => t.id), approvals: [...(["admin", "gm", "pm"].includes(role) ? ["approvals"] : []), "deletes", ...(["admin", "gm", "pm", "hr"].includes(role) ? ["oplog"] : [])] };
  const visibleTabs = TABS.filter((t) => t.roles.includes(role) || (t.id !== "users" && grants.includes(t.id)));
  const activeTab = visibleTabs.some((t) => t.id === tab) ? tab : visibleTabs[0]?.id;

  if (activeTab === "floor-display") {
    return <CommProvider profile={profile} activeTab={activeTab} onOpen={() => pickTab("communication")}><FloorDisplay onBack={() => setTab("dashboard")} profile={profile} /></CommProvider>;
  }

  return (
    <CommProvider profile={profile} activeTab={activeTab} onOpen={() => pickTab("communication")}>
    <div className="min-h-screen bg-stone-50 text-stone-900 lg:flex">
      <ReceivedPopup profile={profile} onView={() => setTab("dashboard")} />
      <DeleteApprovalToast />
      <Sidebar hideDesktop={focus} tabs={visibleTabs} tab={activeTab} setTab={pickTab} go={go} subIds={subIds} favs={favs} open={menuOpen} onClose={() => setMenuOpen(false)} profile={profile} onLogout={logout} />
      <div className="flex-1 min-w-0">
      <Header focus={focus && activeTab !== "dashboard"} onBack={goBack} profile={profile} saving={false} onMenu={() => setMenuOpen(true)} onSearch={() => { setCmdVoice(false); setCmdOpen(true); }} onVoice={() => { setCmdVoice(true); setCmdOpen(true); }} />
      <main className="w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 lg:pb-8">
        {activeTab === "dashboard" && <Dashboard profile={profile} go={go} favs={favs} tabs={visibleTabs} subIds={subIds} />}
        {activeTab === "production" && <ModuleShell title="Production Management" subtitle="Orders, cutting, measurements, daily output, quality inspection and the planner." tabs={pick("production", productionTabs)} key={`p${nav.tab === "production" ? nav.n : 0}`} initial={nav.tab === "production" && nav.sub ? nav.sub : (() => { try { return sessionStorage.getItem("tp_bundle") ? "cutting" : undefined; } catch { return undefined; } })()} />}
        {activeTab === "hr" && <ModuleShell title="HR & Workforce Management" subtitle="Employees, attendance, leave, payroll and staff advances." tabs={pick("hr", hrTabs)} key={`h${nav.tab === "hr" ? nav.n : 0}`} initial={nav.tab === "hr" && nav.sub ? nav.sub : undefined} />}
        {activeTab === "sales" && <SalesTeam profile={profile} key={`s${nav.tab === "sales" ? nav.n : 0}`} initial={nav.tab === "sales" && nav.sub ? nav.sub : undefined} />}
        {activeTab === "approvals" && <ModuleShell title="Approvals" subtitle="Approvals waiting for you, delete requests and the operational log." key={`a${nav.tab === "approvals" ? nav.n : 0}`} initial={nav.tab === "approvals" && nav.sub ? nav.sub : undefined} tabs={[
          ...(["admin", "gm", "pm"].includes(profile?.role) ? [{ id: "approvals", label: "Approvals", icon: ClipboardCheck, render: () => <Approvals profile={profile} /> }] : []),
          { id: "deletes", label: "Delete requests", icon: Trash2, render: () => <DeleteApprovals profile={profile} /> },
          ...(["admin", "gm", "pm", "hr"].includes(profile?.role) ? [{ id: "oplog", label: "Operational Log", icon: ScrollText, render: () => <OperationalLog /> }] : []),
        ]} />}
        {activeTab === "inventory" && <ModuleShell title="Inventory & Procurement" subtitle="Fabric, accessories, machines and spare parts, and purchase requests." tabs={pick("inventory", inventoryTabs)} key={`i${nav.tab === "inventory" ? nav.n : 0}`} initial={nav.tab === "inventory" && nav.sub ? nav.sub : undefined} />}
        {activeTab === "retail" && <Retail profile={profile} key={`r${nav.tab === "retail" ? nav.n : 0}`} initial={nav.tab === "retail" && nav.sub ? nav.sub : undefined} />}
        {activeTab === "gst" && <Gst profile={profile} />}
        {activeTab === "transport" && <Transport profile={profile} />}
        {activeTab === "communication" && <Communication profile={profile} />}
        {activeTab === "compass" && <Compass profile={profile} key={`c${nav.tab === "compass" ? nav.n : 0}`} initial={nav.tab === "compass" && nav.sub ? nav.sub : undefined} />}
        {activeTab === "finance" && <Finance profile={profile} key={`f${nav.tab === "finance" ? nav.n : 0}`} initial={nav.tab === "finance" && nav.sub ? nav.sub : undefined} />}
        {activeTab === "reports" && <Reports profile={profile} go={go} key={`x${nav.tab === "reports" ? nav.n : 0}`} initial={nav.tab === "reports" && nav.sub ? nav.sub : undefined} />}
        {activeTab === "ai" && <AiManager profile={profile} />}
        {activeTab === "users" && canUsers && <UserManagement profile={profile} />}
      </main>
      </div>
      <BottomNav tabs={visibleTabs} tab={activeTab} setTab={pickTab} onMore={() => setMenuOpen(true)} />
      {cmdOpen && <CommandBar tabs={visibleTabs} setTab={setTab} go={go} profile={profile} startVoice={cmdVoice} onClose={() => setCmdOpen(false)} />}
    </div>
    </CommProvider>
  );
}
