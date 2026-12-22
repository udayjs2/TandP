// Per-customer web-app manifest so "Add to Home Screen" on Android opens straight to the customer's own stamp card.
export default function handler(req, res) {
  const c = String(req.query?.c || "").replace(/[^a-z0-9]/gi, "").slice(0, 40);
  res.setHeader("Content-Type", "application/manifest+json");
  res.setHeader("Cache-Control", "no-store");
  res.status(200).send(JSON.stringify({
    name: "T&P Rewards", short_name: "T&P Rewards", description: "Your T&P Textiles stamp card",
    id: "/card", start_url: `/card${c ? `?c=${c}` : ""}`, scope: "/card", display: "standalone", background_color: "#2f3f87", theme_color: "#2f3f87",
    icons: [{ src: "/icon-192.png", sizes: "192x192", type: "image/png" }, { src: "/icon-512.png", sizes: "512x512", type: "image/png" }, { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }],
  }));
}
