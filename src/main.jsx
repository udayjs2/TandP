import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App.jsx";
import TrackOrder from "./components/TrackOrder.jsx";
import StampCard from "./components/StampCard.jsx";
import { AgreementPage, FeedbackPage, DeliveryPage, ExtraRequestPage } from "./components/CustomerPages.jsx";

const q = new URLSearchParams(window.location.search);
// Old Home Screen icons of the stamp card point at "/" (the ERP). If this phone has a stamp card saved and nobody is signed in
// to the ERP here, open the card instead of the staff login.
try {
  const onRoot = window.location.pathname === "/" && !window.location.search;
  const saved = localStorage.getItem("tp_stamp_card");
  const signedIn = Object.keys(localStorage).some((k) => /^sb-.*-auth-token$/.test(k));
  const standalone = window.matchMedia?.("(display-mode: standalone)").matches || window.navigator.standalone === true;
  if (onRoot && saved && !signedIn && standalone) window.location.replace(`/card?c=${encodeURIComponent(saved)}`);
} catch { /* ignore */ }
const page = q.get("stamp") === "1" || window.location.pathname.replace(/\/+$/, "") === "/card" ? <StampCard /> : q.get("track") === "1" ? <TrackOrder /> : q.get("agree") === "1" ? <AgreementPage /> : q.get("feedback") === "1" ? <FeedbackPage /> : q.get("delivery") === "1" ? <DeliveryPage /> : q.get("extra") === "1" ? <ExtraRequestPage /> : <App />;

ReactDOM.createRoot(document.getElementById("root")).render(<React.StrictMode>{page}</React.StrictMode>);
