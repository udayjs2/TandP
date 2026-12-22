import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App.jsx";
import TrackOrder from "./components/TrackOrder.jsx";
import StampCard from "./components/StampCard.jsx";
import { AgreementPage, FeedbackPage, DeliveryPage, ExtraRequestPage } from "./components/CustomerPages.jsx";

const q = new URLSearchParams(window.location.search);
const page = q.get("stamp") === "1" || window.location.pathname.replace(/\/+$/, "") === "/card" ? <StampCard /> : q.get("track") === "1" ? <TrackOrder /> : q.get("agree") === "1" ? <AgreementPage /> : q.get("feedback") === "1" ? <FeedbackPage /> : q.get("delivery") === "1" ? <DeliveryPage /> : q.get("extra") === "1" ? <ExtraRequestPage /> : <App />;

ReactDOM.createRoot(document.getElementById("root")).render(<React.StrictMode>{page}</React.StrictMode>);
