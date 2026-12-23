// Lecture des fichiers Office : archive ZIP, XML, relations, couleurs de thème.
import zlib from "node:zlib";

const MAX = 600e6; // limite de sécurité contre les archives piégées
export function unzip(b) {
  const e = b.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  if (e < 0) throw new Error("archive illisible");
  let at = b.readUInt32LE(e + 16), total = 0; const dir = new Map();
  for (let i = 0, n = b.readUInt16LE(e + 10); i < n; i++) {
    if (b.readUInt32LE(at) !== 0x02014b50) throw new Error("archive illisible");
    const ln = b.readUInt16LE(at + 28);
    dir.set(b.toString("utf8", at + 46, at + 46 + ln).replace(/^\//, "").toLowerCase(), { how: b.readUInt16LE(at + 10), z: b.readUInt32LE(at + 20), size: b.readUInt32LE(at + 24), o: b.readUInt32LE(at + 42), flag: b.readUInt16LE(at + 8) });
    at += 46 + ln + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
  }
  const read = (name) => {
    const f = dir.get(name.replace(/^\//, "").toLowerCase()); if (!f) return null;
    if (f.flag & 1) throw new Error("fichier chiffré");
    if ((total += f.size) > MAX) throw new Error("fichier trop volumineux");
    const s = f.o + 30 + b.readUInt16LE(f.o + 26) + b.readUInt16LE(f.o + 28), raw = b.subarray(s, s + f.z);
    return f.how === 8 ? zlib.inflateRawSync(raw, { maxOutputLength: MAX }) : f.how === 0 ? raw : null;
  };
  return { names: [...dir.keys()], read, text: (n) => read(n)?.toString("utf8") ?? null };
}

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const dec = (s) => (s.includes("&") ? s.replace(/&(#x?[\da-f]+|\w+);/gi, (m, e) => (e[0] === "#" ? String.fromCodePoint(Math.min(0x10ffff, e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : +e.slice(1)) || 32) : ENT[e] ?? m)) : s);
class Node {
  constructor(n, a) { this.n = n; this.a = a; this.c = []; this.t = ""; }
  /** Premier enfant direct, en suivant un chemin « a/b ». */
  get(path) { let x = this; for (const n of path.split("/")) { x = x.c.find((k) => k.n === n); if (!x) return null; } return x; }
  all(n) { return this.c.filter((k) => k.n === n); }
  *walk(n) { for (const k of this.c) { if (k.n === n) yield k; yield* k.walk(n); } }
  find(n) { return this.walk(n).next().value ?? null; }
  val(path) { return this.get(path)?.a.val ?? null; }
  text() { return this.t + this.c.map((k) => k.text()).join(""); }
}
/** Arbre XML sans espaces de noms ; `r:id` garde son préfixe. Aucune entité externe n'est lue. */
export function xml(src) {
  const root = new Node("", {}), stack = [root], re = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<[?!][^>]*>|<\/[^>]+>|<([^\s/>]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  for (const m of (src || "").replace(/^\ufeff/, "").matchAll(re)) {
    const top = stack.at(-1);
    if (m[5] !== undefined) { top.t += dec(m[5]); continue; }
    if (m[1] !== undefined) { top.t += m[1]; continue; }
    if (m[2]) {
      const a = {}; for (const q of m[3].matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) { const k = q[1], v = dec(q[2] ?? q[3]); if (/^r:/.test(k)) a[k] = v; else a[k.replace(/^.*:/, "")] = v; }
      const n = new Node(m[2].replace(/^.*:/, ""), a); n.p = m[2].includes(":") ? m[2].split(":")[0] : "";
      top.c.push(n); if (!m[4]) { stack.push(n); if (stack.length > 400) throw new Error("document trop imbriqué"); }
    } else if (m[0].startsWith("</") && stack.length > 1) stack.pop();
  }
  return root;
}
/** Relations d'une partie : id → { target (chemin complet), type, ext }. */
export function rels(zip, part) {
  const i = part.lastIndexOf("/"), dir = part.slice(0, i + 1), x = xml(zip.text(`${dir}_rels/${part.slice(i + 1)}.rels`)), out = {};
  for (const r of x.walk("Relationship")) { const ext = r.a.TargetMode === "External"; out[r.a.Id] = { ext, type: (r.a.Type || "").split("/").pop(), target: ext ? r.a.Target : norm(r.a.Target.startsWith("/") ? r.a.Target.slice(1) : dir + r.a.Target) }; }
  return out;
}
const norm = (p) => { const o = []; for (const s of p.split("/")) if (s === "..") o.pop(); else if (s && s !== ".") o.push(s); return o.join("/"); };

export const esc = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** Valeur sûre dans une feuille de style : aucun caractère ne peut en sortir. */
export const cssName = (s) => String(s).replace(/[^\p{L}\p{N} ._-]/gu, "").slice(0, 80);
export const num = (v, d = 0) => { const n = parseFloat(v); return Number.isFinite(n) ? n : d; };
export const color = (h) => (/^[0-9a-f]{6}$/i.test(h || "") ? "#" + h.toLowerCase() : null);

const MIME = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", bmp: "image/bmp", webp: "image/webp", svg: "image/svg+xml" };
export function image(zip, target, warn) {
  const ext = target.split(".").pop().toLowerCase(), b = MIME[ext] && zip.read(target);
  if (!b) { warn.images = (warn.images || 0) + 1; return null; }
  return `data:${MIME[ext]};base64,${b.toString("base64")}`;
}

// ---- couleurs
const hsl = (r, g, b) => { r /= 255; g /= 255; b /= 255; const M = Math.max(r, g, b), n = Math.min(r, g, b), l = (M + n) / 2, d = M - n; if (!d) return [0, 0, l]; return [(M === r ? (g - b) / d + (g < b ? 6 : 0) : M === g ? (b - r) / d + 2 : (r - g) / d + 4) / 6, d / (l > 0.5 ? 2 - M - n : M + n), l]; };
const unhsl = (h, s, l) => { const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q, f = (t) => { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 0.5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; }; return [f(h + 1 / 3), f(h), f(h - 1 / 3)].map((v) => Math.round(Math.min(1, Math.max(0, s ? v : l)) * 255)); };
const parts = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)), hex = (v) => "#" + v.map((x) => Math.round(Math.min(255, Math.max(0, x))).toString(16).padStart(2, "0")).join("");
export const tint = (c, t) => { if (!c || !t) return c; const [h, s, l] = hsl(...parts(c)); return hex(unhsl(h, s, t < 0 ? l * (1 + t) : l * (1 - t) + t)); };
export function theme(src) {
  const x = xml(src), out = { colors: {}, major: "Calibri Light", minor: "Calibri" }, cs = x.find("clrScheme");
  for (const k of cs?.c || []) { const v = k.c[0]; out.colors[k.n] = color(v?.a.lastClr || v?.a.val) || "#000000"; }
  out.major = x.find("majorFont")?.get("latin")?.a.typeface || out.major; out.minor = x.find("minorFont")?.get("latin")?.a.typeface || out.minor;
  return out;
}
const PRESET = { black: "000000", white: "ffffff", red: "ff0000", green: "008000", blue: "0000ff", yellow: "ffff00", gray: "808080", orange: "ffa500" };
/** Couleur DrawingML : { c: "#rrggbb", a: opacité }. `map` : correspondance bg1, tx1… */
export function dmlColor(n, th, map = {}, ph) {
  if (!n) return null;
  const k = n.c.find((x) => /Clr$/.test(x.n)); if (!k) return null;
  let c = k.n === "srgbClr" ? color(k.a.val) : k.n === "sysClr" ? color(k.a.lastClr) || (k.a.val === "window" ? "#ffffff" : "#000000") : k.n === "prstClr" ? color(PRESET[k.a.val]) || "#808080" : k.n === "schemeClr" ? (k.a.val === "phClr" ? ph : th.colors[map[k.a.val] || { bg1: "lt1", tx1: "dk1", bg2: "lt2", tx2: "dk2" }[k.a.val] || k.a.val]) : null, a = 1;
  if (!c) return null;
  for (const m of k.c) {
    const v = num(m.a.val) / 100000;
    if (m.n === "alpha") a = v;
    else if (m.n === "lumMod" || m.n === "lumOff" || m.n === "satMod") { const q = hsl(...parts(c)); if (m.n === "lumMod") q[2] *= v; else if (m.n === "lumOff") q[2] += v; else q[1] *= v; q[1] = Math.min(1, q[1]); q[2] = Math.min(1, Math.max(0, q[2])); c = hex(unhsl(...q)); }
    else if (m.n === "tint") c = hex(parts(c).map((x) => 255 - (255 - x) * v));
    else if (m.n === "shade") c = hex(parts(c).map((x) => x * v));
  }
  return { c, a };
}
export const rgba = (k) => (k ? (k.a >= 1 ? k.c : `rgba(${parts(k.c).join(",")},${k.a})`) : "transparent");

// ---- polices de remplacement, à la largeur voisine de l'originale
export const FACES = [["Calibri", "Carlito", "Arial", 90], ["Calibri Light", "Carlito", "Arial", 90], ["Cambria", "Caladea", "Times New Roman", 106], ["Aptos", "", "Arial", 97], ["Aptos Display", "", "Arial", 95], ["Aptos Narrow", "", "Arial Narrow", 97], ["Segoe UI", "", "Arial", 98], ["Candara", "", "Arial", 93], ["Corbel", "", "Arial", 92], ["Constantia", "", "Georgia", 95], ["Consolas", "", "Courier New", 92], ["Tahoma", "", "Arial", 97]]
  .map(([n, a, b, k]) => `@font-face{font-family:"${n}";src:local("${n}")${a ? `,local("${a}")` : ""}}` + ["", "bold", "italic", "bold italic"].map((s) => `@font-face{font-family:"~${n}";${s.includes("bold") ? "font-weight:bold;" : ""}${s.includes("italic") ? "font-style:italic;" : ""}src:local("${b}${s ? " " + s.replace(/\b\w/g, (x) => x.toUpperCase()) : ""}"),local("${b.replaceAll(" ", "")}${/Times|Courier/.test(b) ? "PS" : ""}-${s ? s.replace(/\b\w/g, (x) => x.toUpperCase()).replace(" ", "") : /Times|Courier/.test(b) ? "MT" : "Regular"}${s && /Times|Courier|Arial/.test(b) ? "MT" : ""}");size-adjust:${k}%}`).join("")).join("");
const SERIF = /times|cambria|georgia|garamond|roman|serif|book|palat|constantia|minion|didot|baskerville|century/i, MONO = /courier|consol|mono|menlo|typewriter/i;
export const fontStack = (f) => { const n = cssName(f || "Calibri"); return `'${n}','~${n}',${MONO.test(n) ? "'Courier New',monospace" : SERIF.test(n) && !/sans/i.test(n) ? "'Times New Roman',serif" : "Arial,Helvetica,sans-serif"}`; };
/** Hauteur de ligne naturelle des polices courantes, en multiple de la taille. */
export const lineOf = (f) => ({ Calibri: 1.22, "Calibri Light": 1.22, Cambria: 1.17, Arial: 1.15, Helvetica: 1.15, "Times New Roman": 1.15, Georgia: 1.14, Verdana: 1.22, Tahoma: 1.21, "Segoe UI": 1.33, Aptos: 1.28, "Courier New": 1.13, Garamond: 1.12 })[f] || 1.2;

// ---- graphiques : redessinés à partir des valeurs enregistrées dans le fichier
export function chart(src, w, h, th, map, lookup) {
  const x = xml(src), plot = x.find("plotArea"); if (!plot) return "";
  const pal = [1, 2, 3, 4, 5, 6].map((i) => th.colors["accent" + i] || "#4472c4"), font = Math.max(6, Math.min(10, w / 45)), T = (tx, X, Y, a = "middle", o = "") => `<text x="${X.toFixed(1)}" y="${Y.toFixed(1)}" text-anchor="${a}" ${o}>${esc(tx)}</text>`;
  const pts = (n) => { const o = []; for (const p of n ? n.walk("pt") : []) o[+p.a.idx] = p.get("v")?.text() ?? ""; const f = !o.length && lookup && n?.find("f")?.text(); return f ? lookup(f) : o; };
  const fmt = (v) => (Math.abs(v) >= 1e4 || Number.isInteger(v) ? Math.round(v).toLocaleString("fr-FR") : +v.toPrecision(3) + "").replace(/\u202f/g, "\u00a0").replace(".", ",");
  const groups = plot.c.filter((k) => /Chart$/.test(k.n)), series = [];
  for (const g of groups) for (const s of g.all("ser")) {
    const i = series.length, cat = s.get("cat") || s.get("xVal"), val = s.get("val") || s.get("yVal"), sp = s.get("spPr"), c = dmlColor(sp?.get("solidFill"), th, map) || dmlColor(sp?.get("ln/solidFill"), th, map);
    const dp = {}; for (const d of s.all("dPt")) { const q = dmlColor(d.get("spPr/solidFill"), th, map); if (q) dp[d.val("idx")] = q.c; }
    series.push({ type: g.n.replace(/3D/, ""), g, name: pts(s.get("tx")).join(" ") || (s.get("tx")?.find("f") ? "" : s.get("tx")?.text()) || "Série " + (i + 1), cat: pts(cat), v: Array.from(pts(val), (q) => (q === undefined || q === "" ? null : num(q, null))), color: c?.c || pal[i % 6], dp });
  }
  if (!series.length) return "";
  const titles = x.find("chart")?.get("title"), title = titles ? [...titles.walk("t")].map((t) => t.t).join("") || (series.length === 1 ? series[0].name : "") : "";
  let top = title ? font * 2.6 : font, out = title ? T(title, w / 2, font * 1.7, "middle", `font-size="${font * 1.35}"`) : "", bottom = h - font * 0.8;
  const pie = /pie|doughnut/i.test(series[0].type), legend = x.find("legend") ? (pie ? series[0].cat.map((c, i) => [c, series[0].dp[i] || pal[i % 6]]) : series.map((s) => [s.name, s.color])) : [];
  if (legend.length) { let rows = [[]], lw = 0; for (const l of legend) { const q = l[0].length * font * 0.52 + font * 2.4; if (lw + q > w * 0.94 && rows.at(-1).length) { rows.push([]); lw = 0; } rows.at(-1).push([...l, q]); lw += q; } rows = rows.slice(0, 4); bottom -= rows.length * font * 1.6; rows.forEach((r, j) => { let X = (w - r.reduce((a, l) => a + l[2], 0)) / 2; const Y = bottom + font * (1.6 * j + 1.7); for (const [n, c, q] of r) { out += `<rect x="${X}" y="${Y - font * 0.75}" width="${font * 0.8}" height="${font * 0.8}" fill="${c}"/>` + T(n, X + font * 1.2, Y, "start"); X += q; } }); bottom -= font * 0.4; }
  if (pie) {
    const s = series[0], v = s.v.map((q) => Math.max(0, q || 0)), sum = v.reduce((a, b) => a + b, 0) || 1, R = Math.max(1, Math.min(w * 0.45, (bottom - top) / 2 - 2)), X = w / 2, Y = (top + bottom) / 2, hole = /doughnut/i.test(s.type) ? R * 0.55 : 0; let a = -Math.PI / 2;
    v.forEach((q, i) => { const b = a + (q / sum) * 2 * Math.PI * 0.99999, L = b - a > Math.PI ? 1 : 0, P = (r, t) => `${(X + r * Math.cos(t)).toFixed(2)} ${(Y + r * Math.sin(t)).toFixed(2)}`; if (q) { out += `<path d="M${P(R, a)}A${R} ${R} 0 ${L} 1 ${P(R, b)}${hole ? `L${P(hole, b)}A${hole} ${hole} 0 ${L} 0 ${P(hole, a)}` : `L${X} ${Y}`}Z" fill="${s.dp[i] || pal[i % 6]}" stroke="#fff"/>`; if (q / sum > 0.05 && x.find("showPercent")?.a.val !== "0") out += T(Math.round((q / sum) * 100) + " %", X + Math.cos((a + b) / 2) * (hole ? (R + hole) / 2 : R * 0.65), Y + Math.sin((a + b) / 2) * (hole ? (R + hole) / 2 : R * 0.65) + font * 0.35, "middle", 'fill="#fff"'); } a = b; });
  } else {
    const horiz = groups[0].val("barDir") === "bar", scatter = /scatter|bubble/i.test(series[0].type), grouping = groups[0].val("grouping") || "", stack = /stacked/i.test(grouping), pct = grouping === "percentStacked", n = Math.max(...series.map((s) => Math.max(s.v.length, s.cat.length))), cats = series.find((s) => s.cat.length)?.cat || [];
    const tot = (i) => series.reduce((a, s) => a + Math.abs(s.v[i] || 0), 0) || 1, val = (s, i) => (s.v[i] == null ? null : pct ? (s.v[i] / tot(i)) * 100 : s.v[i]); let lo = 0, hi = -Infinity;
    for (let i = 0; i < n; i++) { if (stack || pct) { let p = 0, m = 0; for (const s of series) { const q = val(s, i) || 0; if (q > 0) p += q; else m += q; } hi = Math.max(hi, p); lo = Math.min(lo, m); } else for (const s of series) { const q = val(s, i); if (q != null) { hi = Math.max(hi, q); lo = Math.min(lo, q); } } }
    if (!(hi > lo)) hi = lo + 1; const ax = plot.get("valAx/scaling"); if (ax?.get("max")) hi = num(ax.val("max")); if (ax?.get("min")) lo = num(ax.val("min"));
    const raw = (hi - lo) / 5, mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((k) => k >= raw * 0.999); lo = Math.floor(lo / step + 1e-9) * step; hi = Math.ceil(hi / step - 1e-9) * step;
    const ticks = []; for (let t = lo; t <= hi + step / 1e6; t += step) ticks.push(+t.toPrecision(12));
    const lab = (t) => fmt(t) + (pct ? " %" : ""), long = horiz ? Math.min(w * 0.35, Math.max(...cats.map((c) => (c || "").length), 1) * font * 0.55) : Math.max(...ticks.map((t) => lab(t).length)) * font * 0.55, L = long + font * 1.4, Rr = w - font, B = bottom - font * 1.7, H = B - top, W = Rr - L;
    const Y = (v) => B - ((v - lo) / (hi - lo)) * H, Xv = (v) => L + ((v - lo) / (hi - lo)) * W;
    for (const t of ticks) out += horiz ? `<path d="M${Xv(t)} ${top}V${B}" stroke="#d9d9d9"/>` + T(lab(t), Xv(t), B + font * 1.3) : `<path d="M${L} ${Y(t)}H${Rr}" stroke="#d9d9d9"/>` + T(lab(t), L - font * 0.5, Y(t) + font * 0.35, "end");
    if (scatter) { const xs = series.flatMap((s) => s.cat.map(Number)).filter(Number.isFinite), a = Math.min(...xs), b = Math.max(...xs), X = (v) => L + ((v - a) / (b - a || 1)) * W; out += T(fmt(a), L, B + font * 1.3) + T(fmt(b), Rr, B + font * 1.3, "end"); for (const s of series) s.v.forEach((v, i) => { if (v != null) out += `<circle cx="${X(+s.cat[i])}" cy="${Y(v)}" r="${font * 0.3}" fill="${s.color}"/>`; }); }
    else {
      const band = (horiz ? H : W) / n, bars = series.filter((s) => /bar/i.test(s.type)), bw = (band * 0.7) / (stack || pct ? 1 : bars.length || 1), every = Math.ceil((Math.max(...cats.map((c) => (c || "").length), 1) * font * 0.55 + 4) / band);
      for (let i = 0; i < n; i++) if (cats[i] !== undefined && (horiz || i % every === 0)) out += horiz ? T(cats[i], L - font * 0.5, B - band * (i + 0.5) + font * 0.35, "end") : T(cats[i], L + band * (i + 0.5), B + font * 1.3);
      const base = {}; bars.forEach((s, k) => { for (let i = 0; i < n; i++) { const v = val(s, i); if (v == null) continue; const key = i + (v < 0 ? "-" : "+"), from = stack || pct ? base[key] || 0 : Math.max(lo, 0), to = stack || pct ? from + v : v; base[key] = to; const o = band * i + band * 0.15 + (stack || pct ? 0 : k * bw), c = s.dp[i] || s.color; out += horiz ? `<rect x="${Math.min(Xv(from), Xv(to))}" y="${B - o - bw}" width="${Math.abs(Xv(to) - Xv(from))}" height="${bw}" fill="${c}"/>` : `<rect x="${L + o}" y="${Math.min(Y(from), Y(to))}" width="${bw}" height="${Math.abs(Y(to) - Y(from))}" fill="${c}"/>`; } });
      const cum = []; for (const s of series.filter((q) => !/bar/i.test(q.type))) { const area = /area/i.test(s.type), p = []; for (let i = 0; i < n; i++) { let v = val(s, i); if (v == null) continue; if (stack || pct) v = cum[i] = (cum[i] || 0) + v; p.push([L + band * (i + 0.5), Y(v)]); } if (!p.length) continue; const d = "M" + p.map((q) => q.map((z) => z.toFixed(1)).join(" ")).join("L"); out += area ? `<path d="${d}L${p.at(-1)[0]} ${Y(Math.max(lo, 0))}L${p[0][0]} ${Y(Math.max(lo, 0))}Z" fill="${s.color}" fill-opacity=".75"/>` : `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2"/>`; }
    }
    out += horiz ? `<path d="M${L} ${top}V${B}" stroke="#888"/>` : `<path d="M${L} ${Y(Math.max(lo, Math.min(hi, 0)))}H${Rr}" stroke="#888"/>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" style="width:${w}pt;height:${h}pt;display:block;font-family:Arial" font-size="${font}" fill="#404040">${out}</svg>`;
}
