import { useEffect, useRef, useState } from "react";
import { Camera, Check } from "lucide-react";
import { Modal, Btn } from "./ui";
import { sampleRgb, describeColor } from "../lib/colorDetect";

// Take (or choose) a photo of the fabric / swatch, tap the colour, and get its name, RGB and hex.
// The camera button opens the phone camera; on a computer it opens the file picker.
export default function ColorCapture({ extra = {}, onPick, onClose }) {
  const canvasRef = useRef(null);
  const imgRef = useRef(null); // ImageData of the drawn photo
  const [pt, setPt] = useState(null);
  const [res, setRes] = useState(null);
  const [err, setErr] = useState("");
  const [has, setHas] = useState(false);

  const measure = (x, y) => {
    const img = imgRef.current; if (!img) return;
    const rgb = sampleRgb(img, x, y, Math.max(4, Math.round(img.width / 60)));
    if (!rgb) return setErr("Could not read that spot — tap another place.");
    setErr(""); setPt([x, y]); setRes(describeColor(rgb, extra));
  };
  const onFile = (e) => {
    const f = e.target.files?.[0]; if (!f) return;
    setErr("");
    const url = URL.createObjectURL(f), im = new Image();
    im.onload = () => {
      const maxW = 480, sc = Math.min(1, maxW / im.width), w = Math.round(im.width * sc), h = Math.round(im.height * sc);
      const c = canvasRef.current; if (!c) return;
      c.width = w; c.height = h;
      const ctx = c.getContext("2d", { willReadFrequently: true }); ctx.drawImage(im, 0, 0, w, h);
      imgRef.current = ctx.getImageData(0, 0, w, h);
      URL.revokeObjectURL(url); setHas(true); measure(w / 2, h / 2); // start at the centre of the photo
    };
    im.onerror = () => { setErr("That file could not be opened as a photo."); URL.revokeObjectURL(url); };
    im.src = url;
  };
  const tap = (e) => {
    const c = canvasRef.current; if (!c || !imgRef.current) return;
    const r = c.getBoundingClientRect(), p = e.touches?.[0] || e;
    measure(((p.clientX - r.left) / r.width) * c.width, ((p.clientY - r.top) / r.height) * c.height);
  };
  useEffect(() => () => { imgRef.current = null; }, []);

  return (
    <Modal title="Find a colour from a photo" onClose={onClose}>
      <p className="text-xs text-stone-500 mb-2">Take a photo of the fabric or swatch in good daylight (no flash), then tap the colour in the picture. Photos can look a little lighter or darker than the cloth, so check the result against the fabric.</p>
      <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-900 text-white text-sm cursor-pointer">
        <Camera size={15} /> Take / choose photo
        <input type="file" accept="image/*" capture="environment" className="hidden" onChange={onFile} data-testid="color-photo" />
      </label>
      <div className="mt-3 relative inline-block max-w-full" style={{ display: has ? "inline-block" : "none" }}>
        <canvas ref={canvasRef} onClick={tap} className="max-w-full rounded-lg border border-stone-300 cursor-crosshair" style={{ touchAction: "none" }} data-testid="color-canvas" />
        {pt && canvasRef.current && (
          <span className="absolute w-5 h-5 -ml-2.5 -mt-2.5 rounded-full border-2 border-white shadow ring-2 ring-stone-900 pointer-events-none"
            style={{ left: `${(pt[0] / canvasRef.current.width) * 100}%`, top: `${(pt[1] / canvasRef.current.height) * 100}%` }} />
        )}
      </div>
      {err && <p className="text-xs text-rose-600 mt-2">{err}</p>}
      {res && (
        <div className="mt-3 flex items-center gap-3 border border-stone-200 rounded-xl p-3" data-testid="color-result">
          <span className="w-12 h-12 rounded-lg border border-stone-300 shrink-0" style={{ background: res.hex }} />
          <div className="text-sm min-w-0">
            <div className="font-semibold">{res.name}{res.exact ? "" : " (closest name)"}</div>
            <div className="text-xs text-stone-500 font-mono">RGB {res.rgb.join(", ")} · {res.hex.toUpperCase()}</div>
          </div>
        </div>
      )}
      <div className="flex justify-end gap-2 mt-4">
        <Btn variant="ghost" onClick={onClose}>Cancel</Btn>
        <Btn disabled={!res} onClick={() => { onPick({ name: res.name, hex: res.hex }); onClose(); }}><Check size={14} /> Use this colour</Btn>
      </div>
    </Modal>
  );
}
