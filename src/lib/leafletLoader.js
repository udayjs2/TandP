// Leaflet + OpenStreetMap: free, no account or API key. Loaded from a CDN the first time the map is opened.
let p = null;
export function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (p) return p;
  p = new Promise((resolve, reject) => {
    const css = document.createElement("link");
    css.rel = "stylesheet"; css.href = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css"; document.head.appendChild(css);
    const s = document.createElement("script");
    s.src = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js";
    s.onload = () => resolve(window.L); s.onerror = () => { p = null; reject(new Error("Could not load the map. Check the internet connection.")); };
    document.head.appendChild(s);
  });
  return p;
}
