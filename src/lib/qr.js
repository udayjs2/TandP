// Small dependency-free QR code encoder (byte mode, error-correction level M, versions 1–10 ≈ up to 213 characters).
// qrMatrix(text) -> array of rows of 0/1;  qrSvg(text, {size, margin}) -> SVG markup string.
const EXP = new Array(512), LOG = new Array(256);
(() => { let x = 1; for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; } for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]; })();
const gmul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
const rsGen = (n) => { let g = [1]; for (let i = 0; i < n; i++) { const ng = new Array(g.length + 1).fill(0); g.forEach((c, j) => { ng[j] ^= c; ng[j + 1] ^= gmul(c, EXP[i]); }); g = ng; } return g; };
const rsEc = (data, n) => { const g = rsGen(n), r = new Array(n).fill(0); data.forEach((d) => { const f = d ^ r[0]; r.shift(); r.push(0); if (f) g.slice(1).forEach((c, i) => { r[i] ^= gmul(c, f); }); }); return r; };

// level M: [ecCodewordsPerBlock, [[blocks, dataCodewordsPerBlock], ...]]
const M = { 1: [10, [[1, 16]]], 2: [16, [[1, 28]]], 3: [26, [[1, 44]]], 4: [18, [[2, 32]]], 5: [24, [[2, 43]]], 6: [16, [[4, 27]]], 7: [18, [[4, 31]]], 8: [22, [[2, 38], [2, 39]]], 9: [22, [[3, 36], [2, 37]]], 10: [26, [[4, 43], [1, 44]]] };
const ALIGN = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50] };
const dataCap = (v) => M[v][1].reduce((t, [n, d]) => t + n * d, 0);

const bch = (val, gen, bits) => { let v = val << bits; const gl = gen.toString(2).length; for (let i = v.toString(2).length - gl; i >= 0; i--) if ((v >> (i + gl - 1)) & 1) v ^= gen << i; return v; };

function build(text) {
  const bytes = Array.from(new TextEncoder().encode(text));
  let ver = 1; while (ver <= 10 && dataCap(ver) < bytes.length + (ver < 10 ? 2 : 3)) ver++;
  if (ver > 10) throw new Error("QR text too long");
  const bits = []; const put = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push((v >> i) & 1); };
  put(4, 4); put(bytes.length, ver < 10 ? 8 : 16); bytes.forEach((b) => put(b, 8));
  const cap = dataCap(ver) * 8;
  for (let i = 0; i < 4 && bits.length < cap; i++) bits.push(0);
  while (bits.length % 8) bits.push(0);
  const cw = []; for (let i = 0; i < bits.length; i += 8) cw.push(parseInt(bits.slice(i, i + 8).join(""), 2));
  for (let p = 0; cw.length < dataCap(ver); p++) cw.push(p % 2 ? 0x11 : 0xec);
  // split into blocks, add RS, interleave
  const [ecN, groups] = M[ver]; const blocks = []; let pos = 0;
  groups.forEach(([n, d]) => { for (let i = 0; i < n; i++) { const dat = cw.slice(pos, pos + d); pos += d; blocks.push({ dat, ec: rsEc(dat, ecN) }); } });
  const out = []; const maxD = Math.max(...blocks.map((b) => b.dat.length));
  for (let i = 0; i < maxD; i++) blocks.forEach((b) => { if (i < b.dat.length) out.push(b.dat[i]); });
  for (let i = 0; i < ecN; i++) blocks.forEach((b) => out.push(b.ec[i]));
  const stream = []; out.forEach((b) => put2(stream, b, 8));
  return { ver, stream };
}
const put2 = (arr, v, n) => { for (let i = n - 1; i >= 0; i--) arr.push((v >> i) & 1); };

function layout(ver, stream, mask) {
  const n = 17 + ver * 4;
  const m = Array.from({ length: n }, () => new Array(n).fill(null)); // null = free
  const set = (r, c, v) => { if (r >= 0 && c >= 0 && r < n && c < n) m[r][c] = v; };
  const finder = (r, c) => { for (let i = -1; i <= 7; i++) for (let j = -1; j <= 7; j++) { const on = i >= 0 && i <= 6 && j >= 0 && j <= 6 && (i === 0 || i === 6 || j === 0 || j === 6 || (i >= 2 && i <= 4 && j >= 2 && j <= 4)); set(r + i, c + j, on ? 1 : 0); } };
  finder(0, 0); finder(0, n - 7); finder(n - 7, 0);
  const al = ALIGN[ver];
  al.forEach((r) => al.forEach((c) => { if ((r === 6 && c === 6) || (r === 6 && c === al[al.length - 1]) || (c === 6 && r === al[al.length - 1])) return; for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) set(r + i, c + j, Math.max(Math.abs(i), Math.abs(j)) === 1 ? 0 : 1); }));
  for (let i = 8; i < n - 8; i++) { set(6, i, i % 2 ? 0 : 1); set(i, 6, i % 2 ? 0 : 1); }
  set(n - 8, 8, 1); // dark module
  // reserve format + version areas
  const reserved = m.map((row) => row.map((v) => v !== null));
  const reserve = (r, c) => { reserved[r][c] = true; };
  for (let i = 0; i < 9; i++) { reserve(8, i); reserve(i, 8); }
  for (let i = 0; i < 8; i++) { reserve(8, n - 1 - i); reserve(n - 1 - i, 8); }
  if (ver >= 7) for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) { reserve(i, n - 11 + j); reserve(n - 11 + j, i); }
  // data
  let k = 0, up = true;
  for (let c = n - 1; c > 0; c -= 2) {
    if (c === 6) c--;
    for (let t = 0; t < n; t++) {
      const r = up ? n - 1 - t : t;
      for (let d = 0; d < 2; d++) {
        const cc = c - d; if (reserved[r][cc]) continue;
        let bit = k < stream.length ? stream[k] : 0; k++;
        const mk = [(r + cc) % 2 === 0, r % 2 === 0, cc % 3 === 0, (r + cc) % 3 === 0, (Math.floor(r / 2) + Math.floor(cc / 3)) % 2 === 0, ((r * cc) % 2) + ((r * cc) % 3) === 0, (((r * cc) % 2) + ((r * cc) % 3)) % 2 === 0, (((r + cc) % 2) + ((r * cc) % 3)) % 2 === 0][mask];
        m[r][cc] = bit ^ (mk ? 1 : 0);
      }
    }
    up = !up;
  }
  // format info (level M = 00)
  const fmt = (bch((0 << 3) | mask, 0x537, 10) | (((0 << 3) | mask) << 10)) ^ 0x5412;
  const fb = (i) => (fmt >> i) & 1;
  for (let i = 0; i <= 5; i++) m[i][8] = fb(i);
  m[7][8] = fb(6); m[8][8] = fb(7); m[8][7] = fb(8);
  for (let i = 9; i < 15; i++) m[8][14 - i] = fb(i);
  for (let i = 0; i < 8; i++) m[8][n - 1 - i] = fb(i);
  for (let i = 8; i < 15; i++) m[n - 15 + i][8] = fb(i);
  m[n - 8][8] = 1;
  if (ver >= 7) { const vi = (ver << 12) | bch(ver, 0x1f25, 12); for (let i = 0; i < 18; i++) { const b = (vi >> i) & 1, a = Math.floor(i / 3), c = (i % 3) + n - 11; m[a][c] = b; m[c][a] = b; } }
  return m.map((row) => row.map((v) => (v ? 1 : 0)));
}

function penalty(m) {
  const n = m.length; let p = 0;
  const run = (line) => { let cnt = 1; for (let i = 1; i < n; i++) { if (line[i] === line[i - 1]) cnt++; else { if (cnt >= 5) p += cnt - 2; cnt = 1; } } if (cnt >= 5) p += cnt - 2; };
  for (let i = 0; i < n; i++) { run(m[i]); run(m.map((row) => row[i])); }
  for (let r = 0; r < n - 1; r++) for (let c = 0; c < n - 1; c++) if (m[r][c] === m[r][c + 1] && m[r][c] === m[r + 1][c] && m[r][c] === m[r + 1][c + 1]) p += 3;
  const pat = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0], pat2 = [...pat].reverse();
  const hit = (line, i, pp) => pp.every((v, j) => line[i + j] === v);
  for (let i = 0; i < n; i++) { const col = m.map((row) => row[i]); for (let j = 0; j <= n - 11; j++) { if (hit(m[i], j, pat) || hit(m[i], j, pat2)) p += 40; if (hit(col, j, pat) || hit(col, j, pat2)) p += 40; } }
  let dark = 0; m.forEach((row) => row.forEach((v) => { dark += v; }));
  p += Math.floor(Math.abs((dark * 100) / (n * n) - 50) / 5) * 10;
  return p;
}

export function qrMatrix(text) {
  const { ver, stream } = build(String(text));
  let best = null, bp = Infinity;
  for (let mask = 0; mask < 8; mask++) { const m = layout(ver, stream, mask); const p = penalty(m); if (p < bp) { bp = p; best = m; } }
  return best;
}

export function qrSvg(text, { size = 180, margin = 4 } = {}) {
  const m = qrMatrix(text), n = m.length, tot = n + margin * 2;
  let d = ""; m.forEach((row, r) => { let c = 0; while (c < n) { if (row[c]) { let e = c; while (e < n && row[e]) e++; d += `M${c + margin} ${r + margin}h${e - c}v1h-${e - c}z`; c = e; } else c++; } });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${tot} ${tot}" width="${size}" height="${size}" shape-rendering="crispEdges"><rect width="${tot}" height="${tot}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}
