import { computeBusinessNumbers } from "./src/lib/businessNumbers.js";
const d = { range: { from: "2026-12-01", to: "2026-12-27" }, today: "2026-12-27",
 invoices: [{ issue_date: "2026-12-05", amount: 60000, customer_name: "A", linked_order_id: "o1", items: [{ quantity: 240, price: 250 }] }, { issue_date: "2026-12-10", amount: 40000, customer_name: "B", linked_order_id: "o2", items: [{ quantity: 160, price: 250 }] }],
 expenditures: [{ category: "Salary", amount: 40000, expense_date: "2026-12-02" }, { category: "Rent", amount: 10000, expense_date: "2026-12-02" }, { category: "Raw Material", amount: 30000, expense_date: "2026-12-03" }, { category: "Commission", amount: 4000, expense_date: "2026-12-04" }],
 payments: [{ amount: 60000, payment_date: "2026-12-06" }], investments: [], loanPays: [{ amount: 5000, payment_date: "2026-12-08" }],
 orders: [{ customer_name: "A", order_date: "2026-12-05" }, { customer_name: "B", order_date: "2026-01-01" }], claims: [{ amount: 1000, expense_date: "2026-12-09", status: "Approved" }, { amount: 999, expense_date: "2026-12-09", status: "Submitted" }],
 emps: [{ base_salary: 14300, status: "Active" }, { base_salary: 10000 }, { base_salary: 99999, status: "Inactive" }],
 progress: [{ order_id: "o1", date: "2026-12-07", hour_slot: "09-10", item_description: "Shirt", quantity: 10 }, { order_id: "o1", date: "2026-12-07", hour_slot: "10-11", item_description: "Shirt", quantity: 10 }],
 agreements: [{ order_id: "o1", item_rates: [{ description: "Shirt", rate: 250 }], created_at: "2026-12-01" }] };
const r = computeBusinessNumbers(d, { hoursPerDay: 9, targetMonthly: 100000 });
const t = (n, got, want) => console.log(Math.abs(got - want) < 0.01 ? "PASS" : "FAIL", n, got, want);
t("margin%", r.margin.margin, 16); t("pieces", r.breakEven.pieces, 400); t("price", r.breakEven.price, 250); t("fixed", r.breakEven.fixed, 55000); t("cost/piece", r.breakEven.costPer, 85); t("BE pieces", r.breakEven.bePieces, 55000 / 165);
t("cash in", r.cash.cashIn, 60000); t("cash out", r.cash.cashOut, 89000); t("net", r.cash.net, -29000);
t("new customers", r.customer.newCust, 1); t("CAC", r.customer.cac, 5000); t("worth", r.customer.worth, 8000);
t("ROS", r.ros.ros, 16000 / 84000 * 100);
t("profit/hr", r.worthHr.profitPerHour, 16000 / 207); t("need/hr", r.worthHr.needPerHour, 100000 / 243);
t("wage/hr", r.out.wagePerHour, 100); t("headcount", r.out.headcount, 2); t("out/hr", r.out.outPerHour, 5000 / 9); t("pieces/hr", r.out.piecesPerHour, 20 / 9); t("ratio", r.out.outRatio, 5000 / 900);
t("slot rows", r.out.slotRows.length, 2); t("slot avg", r.out.slotRows[0].avgValue, 2500); t("unpriced", r.out.unpricedPieces, 0);
const r2 = computeBusinessNumbers({ ...d, invoices: [], allInvoices: [], expenditures: [], agreements: [] }, {});
console.log("empty-case:", r2.margin.margin, r2.breakEven.bePieces, r2.customer.cac, r2.ros.ros, r2.out.unpricedPieces);
