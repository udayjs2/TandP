// T&P Kids stock → PDF and Excel (photo, name, sizes, counts, prices). Libraries load only when a button is clicked.
const inr = (n) => `₹${(Number(n) || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const pdfSafe = (s) => String(s ?? "").replace(/₹/g, "Rs. ").replace(/[–—]/g, "-").replace(/[•·]/g, "-").replace(/[^\x20-\x7E -ÿ]/g, "?");
const stamp = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const priceOf = (d, s) => Number(s?.price ?? d.price) || 0;

const download = (blob, name) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
};

// a small JPEG of a dress photo (fetched, scaled down); null when it can't be loaded
async function thumb(url, max = 260) {
  if (!url) return null;
  try {
    const r = await fetch(url);
    if (!r.ok) return null;
    const bmp = await createImageBitmap(await r.blob());
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
    const g = c.getContext("2d");
    g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(bmp, 0, 0, c.width, c.height);
    return { data: c.toDataURL("image/jpeg", 0.82), w: c.width, h: c.height };
  } catch { return null; }
}
async function thumbs(items) {
  const out = new Map();
  const queue = items.slice();
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (queue.length) { const d = queue.shift(); out.set(d.id, await thumb(d.cover)); }
  }));
  return out;
}

export async function exportKidsPdf(items, title = "T&P Kids") {
  const { jsPDF } = await import("jspdf");
  const pics = await thumbs(items);
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), M = 36;
  const NAVY = [46, 63, 138];
  const total = items.reduce((t, d) => t + d.total, 0);
  const head = () => {
    doc.setFillColor(...NAVY); doc.rect(0, 0, W, 54, "F");
    doc.setTextColor(255); doc.setFont("helvetica", "bold"); doc.setFontSize(18); doc.text(pdfSafe(`${title} - Stock`), M, 34);
    doc.setFont("helvetica", "normal"); doc.setFontSize(9);
    doc.text(pdfSafe(`${items.length} dresses | ${total} pieces | ${stamp()}`), W - M, 34, { align: "right" });
    doc.setTextColor(30);
  };
  head();
  let y = 70;
  const BLOCK = 112;
  for (const d of items) {
    if (y + BLOCK > H - 40) { doc.addPage(); head(); y = 70; }
    // photo
    const p = pics.get(d.id);
    const bx = M, bw = 72, bh = 96;
    doc.setDrawColor(220); doc.rect(bx, y, bw, bh);
    if (p) {
      const k = Math.min(bw / p.w, bh / p.h); const w = p.w * k, h = p.h * k;
      try { doc.addImage(p.data, "JPEG", bx + (bw - w) / 2, y + (bh - h) / 2, w, h); } catch { /* skip a bad picture */ }
    } else { doc.setFontSize(7); doc.setTextColor(150); doc.text("no photo", bx + bw / 2, y + bh / 2, { align: "center" }); doc.setTextColor(30); }
    // name
    const tx = bx + bw + 12, tw = W - M - tx;
    doc.setFont("helvetica", "bold"); doc.setFontSize(11);
    doc.text(pdfSafe(d.name), tx, y + 12, { maxWidth: tw - 70 });
    doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(110);
    doc.text(pdfSafe([d.category, d.price > 0 ? inr(d.price) : null].filter(Boolean).join("  |  ")), tx, y + 25);
    doc.setTextColor(30); doc.setFont("helvetica", "bold"); doc.setFontSize(9);
    doc.text(`Total ${d.total}`, W - M, y + 12, { align: "right" });
    // sizes / count / price grid
    const n = Math.max(1, d.sizes.length), lab = 38, cw = Math.min(46, (tw - lab) / n), rh = 18, gy = y + 36;
    const rows = [["Size", (s) => s.size], ["Count", (s) => String(s.qty)], ["Price", (s) => (priceOf(d, s) > 0 ? String(Math.round(priceOf(d, s))) : "-")]];
    rows.forEach(([name, fn], r) => {
      const ry = gy + r * rh;
      if (r === 0) { doc.setFillColor(...NAVY); doc.rect(tx, ry, lab + cw * n, rh, "F"); doc.setTextColor(255); } else { doc.setTextColor(30); }
      doc.setDrawColor(210); doc.setFont("helvetica", r === 0 ? "bold" : "normal"); doc.setFontSize(8);
      doc.rect(tx, ry, lab, rh); doc.text(name, tx + 4, ry + 12);
      d.sizes.forEach((s, i) => {
        const cx = tx + lab + i * cw; doc.rect(cx, ry, cw, rh);
        const v = fn(s);
        if (r === 1 && Number(s.qty) === 0) doc.setTextColor(200, 60, 60);
        doc.text(pdfSafe(v), cx + cw / 2, ry + 12, { align: "center" });
        if (r === 0) doc.setTextColor(255); else doc.setTextColor(30);
      });
    });
    doc.setTextColor(30);
    y += BLOCK;
  }
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) { doc.setPage(i); doc.setFontSize(8); doc.setTextColor(130); doc.text(`Page ${i} of ${pages}`, W / 2, H - 18, { align: "center" }); }
  doc.save(`${title.replace(/[^A-Za-z0-9]+/g, "-")}-Stock-${stamp()}.pdf`);
}

export async function exportKidsXlsx(items, title = "T&P Kids") {
  const mod = await import("exceljs/dist/exceljs.min.js");
  const ExcelJS = mod.default || mod;
  const pics = await thumbs(items);
  const wb = new ExcelJS.Workbook();
  wb.creator = "T&P Textiles ERP";
  const NAVY = "FF2E3F8A";
  const hdr = (row) => { row.font = { bold: true, color: { argb: "FFFFFFFF" } }; row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: NAVY } }; row.alignment = { vertical: "middle" }; };

  // Sheet 1: photo + one row per size
  const ws = wb.addWorksheet("Stock");
  ws.columns = [{ header: "Photo", width: 16 }, { header: "Dress", width: 38 }, { header: "Category", width: 14 }, { header: "Size", width: 9 }, { header: "Count", width: 9 }, { header: "Price (Rs.)", width: 12 }, { header: "Barcode", width: 14 }];
  hdr(ws.getRow(1)); ws.getRow(1).height = 20; ws.views = [{ state: "frozen", ySplit: 1 }];
  let r = 2;
  for (const d of items) {
    const start = r;
    const rowsN = Math.max(1, d.sizes.length);
    const h = Math.max(16, Math.ceil(100 / rowsN));
    (d.sizes.length ? d.sizes : [null]).forEach((s) => {
      const row = ws.getRow(r++);
      row.values = [null, d.name, d.category || "", s?.size || "", s ? Number(s.qty) : "", s ? priceOf(d, s) : "", s?.barcode || ""];
      row.height = h; row.alignment = { vertical: "middle" };
      row.getCell(6).numFmt = "#,##0.00";
      if (s && Number(s.qty) === 0) row.getCell(5).font = { color: { argb: "FFC0392B" } };
    });
    const end = r - 1;
    if (end > start) { ws.mergeCells(start, 1, end, 1); ws.mergeCells(start, 2, end, 2); ws.mergeCells(start, 3, end, 3); }
    ws.getCell(start, 2).font = { bold: true };
    const p = pics.get(d.id);
    if (p) {
      const id = wb.addImage({ base64: p.data, extension: "jpeg" });
      const hpx = Math.min(rowsN * h * 1.33 - 4, 112); const k = Math.min(hpx / p.h, 100 / p.w);
      ws.addImage(id, { tl: { col: 0.05, row: start - 1 + 0.05 }, ext: { width: p.w * k, height: p.h * k } });
    }
    for (let c = 1; c <= 7; c++) ws.getCell(end, c).border = { bottom: { style: "thin", color: { argb: "FFBBBBBB" } } };
  }

  // Sheet 2: one line per dress, sizes across
  const sizesAll = [...new Set(items.flatMap((d) => d.sizes.map((s) => s.size)))].sort((a, b) => parseInt(a) - parseInt(b));
  const wm = wb.addWorksheet("Counts by size");
  wm.columns = [{ header: "Dress", width: 38 }, { header: "Category", width: 14 }, ...sizesAll.map((s) => ({ header: s, width: 8 })), { header: "Total", width: 9 }];
  hdr(wm.getRow(1)); wm.views = [{ state: "frozen", ySplit: 1, xSplit: 1 }];
  items.forEach((d) => { const by = Object.fromEntries(d.sizes.map((s) => [s.size, Number(s.qty)])); wm.addRow([d.name, d.category || "", ...sizesAll.map((s) => by[s] ?? ""), d.total]); });
  const tr = wm.addRow(["Total", "", ...sizesAll.map((s) => items.reduce((t, d) => t + (Number(d.sizes.find((x) => x.size === s)?.qty) || 0), 0)), items.reduce((t, d) => t + d.total, 0)]);
  tr.font = { bold: true };

  const buf = await wb.xlsx.writeBuffer();
  download(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `${title.replace(/[^A-Za-z0-9]+/g, "-")}-Stock-${stamp()}.xlsx`);
}
