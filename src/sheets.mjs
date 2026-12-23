// Mise en page d'impression : quelle page va où, sur quelle feuille. Unités : points (1/72 pouce).
export const PAPERS = { A4: [595.28, 841.89], A3: [841.89, 1190.55], A5: [419.53, 595.28], A6: [297.64, 419.53], Letter: [612, 792], Legal: [612, 1008], Tabloid: [792, 1224], Executive: [522, 756], EnvDL: [311.81, 623.62], EnvC5: [459.21, 649.13] };
const M = 12; // marge que les imprimantes ne savent pas couvrir
const GRID = { 2: [1, 2], 4: [2, 2], 6: [2, 3], 9: [3, 3], 16: [4, 4] };
const pct = (v, d) => { const n = parseFloat(String(v ?? "").replace(",", ".")); return Math.min(1000, Math.max(5, Number.isFinite(n) ? n : d)) / 100; };

/** pages : tailles {w,h} du document ; list : indices choisis, dans l'ordre. Rend { W, H, sides: [{ land, items:[{page,z,x,y,box}] }], duplex }. */
export function plan(pages, list, o = {}) {
  const [W, H] = PAPERS[o.paper] || PAPERS.A4, sides = [], dim = (land) => (land ? [H, W] : [W, H]);
  const pick = (score) => (o.orient === "portrait" ? false : o.orient === "paysage" ? true : score(true) > score(false) * 1.001);
  if (o.subset === "impaires" || o.subset === "paires") list = list.filter((i) => (i % 2 === 0) === (o.subset === "impaires"));
  let duplex = o.duplex === "long" || o.duplex === "court" ? o.duplex : null;
  const place = (i, x, y, w, h, z, ax = 0.5) => { const p = pages[i], pw = p.w * z, ph = p.h * z, px = x + (w - pw) * ax, py = y + (h - ph) / 2; return { page: i, z, x: px, y: py, box: [Math.max(x, px), Math.max(y, py), Math.min(x + w, px + pw), Math.min(y + h, py + ph)] }; };
  const fit = (i, w, h) => Math.min(w / pages[i].w, h / pages[i].h);
  if (o.mode === "plusieurs") {
    const [a, b] = GRID[o.per] || GRID[2], per = a * b;
    for (let s = 0; s < list.length; s += per) {
      const lot = list.slice(s, s + per), cells = (land) => { const [w, h] = dim(land), wide = per === 2 || per === 6 ? (land ? [b, a] : [a, b]) : [a, b], g = 10; return { c: wide[0], r: wide[1], g, cw: (w - 2 * M - g * (wide[0] - 1)) / wide[0], ch: (h - 2 * M - g * (wide[1] - 1)) / wide[1] }; };
      const land = pick((l) => { const k = cells(l); return Math.min(...lot.map((i) => fit(i, k.cw, k.ch))); }), k = cells(land);
      sides.push({ land, items: lot.map((i, n) => { const c = o.order === "v" ? Math.floor(n / k.r) : n % k.c, r = o.order === "v" ? n % k.r : Math.floor(n / k.c); return { ...place(i, M + c * (k.cw + k.g), M + r * (k.ch + k.g), k.cw, k.ch, fit(i, k.cw, k.ch)), border: !!o.border }; }) });
    }
  } else if (o.mode === "livret") {
    const l = [...list]; while (l.length % 4) l.push(null); const n = l.length, half = H / 2, cw = half - M, ch = W - 2 * M;
    const two = (a, b) => sides.push({ land: true, items: [a == null ? null : place(a, M, M, cw, ch, fit(a, cw, ch), 1), b == null ? null : place(b, half, M, cw, ch, fit(b, cw, ch), 0)].filter(Boolean) });
    for (let i = 0; i < n / 2; i += 2) { two(l[n - 1 - i], l[i]); two(l[i + 1], l[n - 2 - i]); }
    if (duplex) duplex = "court";
  } else if (o.mode === "affiche") {
    duplex = null; // des feuilles à assembler côte à côte
    const z = pct(o.scale, 200), ov = Math.min(100, Math.max(0, parseFloat(String(o.overlap ?? 5).replace(",", ".")) || 0) * 72 / 25.4);
    for (const i of list) {
      const pw = pages[i].w * z, ph = pages[i].h * z, cut = (land) => { const [w, h] = dim(land), aw = w - 2 * M, ah = h - 2 * M, n = (t, a) => Math.max(1, Math.ceil((t - ov - 0.5) / (a - ov))); return { aw, ah, c: n(pw, aw), r: n(ph, ah) }; };
      const land = pick((l) => { const k = cut(l); return 1 / (k.c * k.r); }), k = cut(land); if (k.c * k.r > 100) throw new Error("Affiche trop grande : plus de 100 feuilles par page. Réduisez l'échelle.");
      for (let r = 0; r < k.r; r++) for (let c = 0; c < k.c; c++) { const x = M - c * (k.aw - ov), y = M - r * (k.ah - ov); sides.push({ land, items: [{ page: i, z, x, y, box: [M, M, Math.min(M + k.aw, x + pw), Math.min(M + k.ah, y + ph)], marks: o.marks !== false }] }); }
    }
  } else for (const i of list) {
    const zoom = (land) => { const [w, h] = dim(land), f = fit(i, w - 2 * M, h - 2 * M); return o.size === "reelle" ? 1 : o.size === "echelle" ? pct(o.scale, 100) : o.size === "reduire" ? Math.min(1, fit(i, w, h) >= 0.999 ? 1 : f) : f; };
    const land = pick((l) => { const [w, h] = dim(l); return fit(i, w, h); }), [w, h] = dim(land); sides.push({ land, items: [place(i, 0, 0, w, h, zoom(land))] });
  }
  const blank = () => ({ land: false, items: [] }); let out = sides;
  if (o.faces === "rectos") out = out.filter((_, i) => i % 2 === 0); else if (o.faces === "versos") { if (out.length % 2) out.push(blank()); out = out.filter((_, i) => i % 2); }
  if (o.faces === "rectos" || o.faces === "versos") duplex = null;
  if (o.reverse) { if (duplex) { if (out.length % 2) out.push(blank()); out = Array.from({ length: out.length / 2 }, (_, i) => out.slice(2 * i, 2 * i + 2)).reverse().flat(); } else out.reverse(); }
  return { W, H, sides: out, duplex, papers: duplex ? Math.ceil(out.length / 2) : out.length };
}
