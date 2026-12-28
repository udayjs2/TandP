// What the Home launcher shows on its right-hand side: for each module, groups of its screens.
// Production, HR, Inventory and Approvals take the real visible screens from App.jsx; for the other
// modules `roles` below mirrors the role rules inside each module (Sales, Finance, Retail, Compass, Reports).
const FULL = ["admin", "hr"];
const SALESY = ["admin", "hr", "gm", "pm", "sales", "sales_manager"];
const ANY = null; // everyone who can open the module

export const HOME_GROUPS = {
  production: [
    { heading: "Orders & cutting", items: [["orders", "Orders"], ["cutting", "Cutting"], ["assignment", "Order Assignment"], ["measurements", "Measurements"]] },
    { heading: "Daily production", items: [["output", "Output"], ["progress-history", "Progress History"], ["quality", "Quality"], ["operation-log", "Operation Log"]] },
    { heading: "Planning", items: [["planner", "Planner"]] },
  ],
  hr: [
    { heading: "People", items: [["employees", "Employees"], ["attendance", "Attendance"], ["my-attendance", "My Attendance"]] },
    { heading: "Leave & pay", items: [["leave-requests", "Leave Requests"], ["payroll", "Payroll"], ["advances", "Advances"], ["my-expenses", "My Expenses"]] },
  ],
  inventory: [
    { heading: "Stock", items: [["inventory", "Inventory"], ["collar-cuffs", "Collar & Cuffs"], ["finished-goods", "Finished Goods"], ["kids-stock", "T&P Kids"], ["women-stock", "T&P Women"]] },
    { heading: "Buying", items: [["purchase", "Purchase Requests"], ["estimate-rates", "Estimate Rates"]] },
    { heading: "Records", items: [["history-logs", "History Logs"]] },
  ],
  approvals: [
    { heading: "Waiting for you", items: [["approvals", "Approvals"], ["deletes", "Delete requests"]] },
    { heading: "History", items: [["oplog", "Operational Log"]] },
  ],
  sales: [
    { heading: "Customers & leads", items: [["leads", "Leads", SALESY], ["actions", "Action Tracker", SALESY], ["customers", "Customers", ANY], ["vendors", "Vendors", SALESY]] },
    { heading: "Orders & pricing", items: [["orders", "Sales Orders", ["admin", "gm", "pm", "sales", "sales_manager"]], ["ratecard", "Rate Card", [...SALESY, "finance"]], ["estimate", "Price Estimate", [...SALESY, "finance"]], ["material", "Material", [...SALESY, "finance"]], ["commission", "Commission", ["admin", "gm", "pm", "sales", "sales_manager"]]] },
    { heading: "Team", items: [["targets", "Targets & Expenses", ["admin", "hr", "gm", "pm"]]] },
  ],
  finance: [
    { heading: "Overview", items: [["overview", "Overview", ["admin", "finance"]], ["profitability", "Order Profitability", ["admin", "finance"]]] },
    { heading: "Money in & out", items: [["invoices", "Invoices", ["admin", "finance"]], ["payments", "Payments", ["admin", "finance"]], ["expenditures", "Expenditures", ["admin", "finance"]]] },
    { heading: "Capital", items: [["investors", "Investors", ["admin", "finance"]], ["loans", "Loans", ["admin", "finance"]]] },
  ],
  retail: [
    { heading: "Selling", items: [["sale", "New sale"], ["invoices", "Invoices"], ["customers", "Customers"], ["products", "Products"]] },
    { heading: "Loyalty", items: [["stamps", "Stamp card"], ["referrals", "Referrals"]] },
    { heading: "Insight & setup", items: [["dashboard", "Dashboard"], ["reporting", "Reporting"], ["config", "Configuration", ["admin", "finance"]]] },
  ],
  compass: [
    { heading: "Yearly plan", items: [["dash", "Dashboard"], ["board", "Year board"], ["month", "Month"], ["list", "All plans & RCA"]] },
  ],
  reports: [
    { heading: "Business", items: [["overview", "Business Overview", ["admin", "finance"]], ["finance", "Finance & Profitability", ["admin", "finance"]], ["periods", "Quarterly, Half-yearly & Yearly", ["admin", "finance"]], ["profit-trends", "Profit Trends", ["admin", "finance"]], ["expense-review", "Expense Review", ["admin", "finance"]], ["deck", "Management Presentation", ["admin", "finance", "gm", "pm"]]] },
    { heading: "Sales & customers", items: [["sales", "Sales & CRM", ["admin", "gm", "pm", "sales", "sales_manager"]], ["cust-profit", "Customer Profitability", ["admin", "finance"]], ["retail", "Received from Retail", ["admin", "finance", "gm", "pm"]]] },
    { heading: "Production & quality", items: [["production", "Production", [...FULL, "gm", "pm", "tl"]], ["quality", "Quality", [...FULL, "gm", "pm", "tl", "quality_manager"]], ["forecast", "Production Forecast", [...FULL, "gm", "pm", "tl"]], ["delivery", "Delivery & Fulfilment", [...FULL, "gm", "pm", "tl"]], ["delivery-perf", "Delivery Performance", [...FULL, "gm", "pm", "tl"]], ["cost-variance", "Cost Variance", ["admin", "finance"]]] },
    { heading: "People & stock", items: [["hr", "HR, Attendance & Payroll", FULL], ["purchases", "Purchases", ["admin", "finance"]], ["inventory", "Inventory & Procurement", [...FULL, "gm", "pm"]], ["dress-inventory", "Dress Inventory", [...FULL, "gm", "pm", "finance"]], ["fabric-yield", "Fabric Yield & Forecast", [...FULL, "gm", "pm"]]] },
    { heading: "KPIs & insights", items: [["kpi", "KPI Dashboard", [...FULL, "gm", "pm"]], ["kpi-analysis", "KPI Analysis", [...FULL, "gm", "pm"]], ["biz-numbers", "Business Numbers", ["admin", "finance"]], ["pm-kpi", "PM KPI Dashboard", ["admin"]], ["gm-kpi", "GM KPI Dashboard", ["admin"]], ["insights", "Insights", [...FULL, "gm", "pm", "tl"]]] },
  ],
  users: [{ heading: "Accounts", items: [] }],
};

// Groups for one module, limited to screens this user can open.
// `visibleIds` (from App.jsx) is given for modules whose screens are built there.
export function groupsFor(moduleId, role, visibleIds) {
  const all = HOME_GROUPS[moduleId] || [];
  const out = all.map((g) => ({
    heading: g.heading,
    items: g.items.filter(([id, , roles]) => (visibleIds ? visibleIds.includes(id) : !roles || roles.includes(role))).map(([id, label]) => ({ id, label })),
  })).filter((g) => g.items.length);
  if (visibleIds) { // any screen not in a group yet still shows up
    const known = new Set(out.flatMap((g) => g.items.map((i) => i.id)));
    const extra = visibleIds.filter((id) => !known.has(id) && !all.some((g) => g.items.some((i) => i[0] === id)));
    if (extra.length) out.push({ heading: "More", items: extra.map((id) => ({ id, label: id })) });
  }
  return out;
}
