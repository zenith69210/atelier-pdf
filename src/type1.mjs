// Conversion d'une police Type 1 (LaTeX, anciens PDF) en CFF, seule forme admise avec les textes réécrits par MuPDF.
// Les contours sont exacts ; les indications de rendu pour petits écrans (« hints ») sont abandonnées.
const decrypt = (b, r, skip) => { const o = Buffer.alloc(b.length); for (let i = 0; i < b.length; i++) { o[i] = b[i] ^ (r >> 8); r = ((b[i] + r) * 52845 + 22719) & 65535; } return o.subarray(skip); };
const STD = (() => { const o = {}, a = "space exclam quotedbl numbersign dollar percent ampersand quoteright parenleft parenright asterisk plus comma hyphen period slash zero one two three four five six seven eight nine colon semicolon less equal greater question at A B C D E F G H I J K L M N O P Q R S T U V W X Y Z bracketleft backslash bracketright asciicircum underscore quoteleft a b c d e f g h i j k l m n o p q r s t u v w x y z braceleft bar braceright asciitilde".split(" "); a.forEach((n, i) => (o[32 + i] = n)); Object.assign(o, { 193: "grave", 194: "acute", 195: "circumflex", 196: "tilde", 197: "macron", 198: "breve", 199: "dotaccent", 200: "dieresis", 202: "ring", 203: "cedilla", 205: "hungarumlaut", 206: "ogonek", 207: "caron", 225: "AE", 227: "ordfeminine", 232: "Lslash", 233: "Oslash", 234: "OE", 235: "ordmasculine", 241: "ae", 245: "dotlessi", 248: "lslash", 249: "oslash", 250: "oe", 251: "germandbls" }); return o; })();

function parse(data) {
  if (data[0] === 0x80) { const p = []; let i = 0; while (data[i] === 0x80 && data[i + 1] < 3) { const n = data.readUInt32LE(i + 2); p.push(data.subarray(i + 6, i + 6 + n)); i += 6 + n; } data = Buffer.concat(p); }
  const at = data.indexOf("eexec"); if (at < 0) throw new Error("police Type 1 illisible"); const clear = data.toString("latin1", 0, at); let i = at + 5; while ([32, 9, 10, 13].includes(data[i])) i++;
  let enc = data.subarray(i); if (/^[0-9a-f\s]{8}/i.test(enc.toString("latin1", 0, 8))) enc = Buffer.from(enc.toString("latin1").replace(/[^0-9a-f]/gi, ""), "hex");
  if (/\/(WeightVector|BlendDesignMap)\b/.test(clear)) throw new Error("police à axes multiples");
  const b = decrypt(enc, 55665, 4), s = b.toString("latin1"), iv = +(/\/lenIV\s+(-?\d+)/.exec(s)?.[1] ?? 4), get = (p, n) => (iv < 0 ? b.subarray(p, p + n) : decrypt(b.subarray(p, p + n), 4330, iv)), subrs = [], glyphs = [], cs = s.indexOf("/CharStrings");
  const rs = /dup\s+(\d+)\s+(\d+)\s+(?:RD|-\||\S+) /g; rs.lastIndex = Math.max(0, s.indexOf("/Subrs")); let x; if (s.includes("/Subrs")) while ((x = rs.exec(s)) && (cs < 0 || x.index < cs || s.indexOf("/Subrs") > cs)) { subrs[+x[1]] = get(rs.lastIndex, +x[2]); rs.lastIndex += +x[2]; }
  const rg = /\/([^\s/{}[\]()<>%]+)\s+(\d+)\s+(?:RD|-\||\S+) /g; rg.lastIndex = cs + 12; while ((x = rg.exec(s))) { if (glyphs.length && /\bend\b/.test(s.slice(x.last ?? glyphs.end, x.index))) break; glyphs.push([x[1], get(rg.lastIndex, +x[2])]); rg.lastIndex += +x[2]; glyphs.end = rg.lastIndex; }
  const nd = glyphs.findIndex((g) => g[0] === ".notdef"); if (nd > 0) [glyphs[0], glyphs[nd]] = [glyphs[nd], glyphs[0]]; else if (nd < 0) glyphs.unshift([".notdef", Buffer.from([139, 139, 13, 14])]); // même ordre que FreeType
  return { glyphs, subrs, name: /\/FontName\s*\/(\S+)/.exec(clear)?.[1] || "Police", matrix: (/\/FontMatrix\s*[[{]([^\]}]*)/.exec(clear)?.[1] || "0.001 0 0 0.001 0 0").trim().split(/\s+/).map(Number) };
}

/** Exécute un glyphe Type 1 et rend sa largeur et ses contours en coordonnées absolues. */
function run(font, name, depth = 0) {
  const code = font.glyphs.find((g) => g[0] === name)?.[1], path = []; let st = [], ps = [], x = 0, y = 0, w = 0, sb = 0, flex = null, end = false, open = false; if (!code) return { w: 0, sb: 0, path };
  const mv = (dx, dy) => { x += dx; y += dy; if (flex) flex.push([x, y]); else { path.push(["m", x, y]); open = true; } }, line = (dx, dy) => { if (!open) { path.push(["m", x, y]); open = true; } x += dx; y += dy; path.push(["l", x, y]); }, curve = (a, b, c, d, e, f) => { if (!open) { path.push(["m", x, y]); open = true; } const x1 = x + a, y1 = y + b, x2 = x1 + c, y2 = y1 + d; x = x2 + e; y = y2 + f; path.push(["c", x1, y1, x2, y2, x, y]); };
  const exec = (b, lvl) => {
    for (let i = 0; i < b.length && !end; ) {
      const v = b[i++]; if (v >= 32) { if (v <= 246) st.push(v - 139); else if (v <= 250) st.push((v - 247) * 256 + b[i++] + 108); else if (v <= 254) st.push(-(v - 251) * 256 - b[i++] - 108); else { st.push(b.readInt32BE(i)); i += 4; } continue; }
      const op = v === 12 ? 100 + b[i++] : v, a = st;
      switch (op) {
        case 13: sb = a[0]; x = sb; w = a[1]; st = []; break; case 107: sb = a[0]; x = sb; y = a[1]; w = a[2]; st = []; break;
        case 21: mv(a.at(-2), a.at(-1)); st = []; break; case 22: mv(a.at(-1), 0); st = []; break; case 4: mv(0, a.at(-1)); st = []; break;
        case 5: line(a[0], a[1]); st = []; break; case 6: line(a[0], 0); st = []; break; case 7: line(0, a[0]); st = []; break;
        case 8: curve(...a); st = []; break; case 30: curve(0, a[0], a[1], a[2], a[3], 0); st = []; break; case 31: curve(a[0], 0, a[1], a[2], 0, a[3]); st = []; break;
        case 9: open = false; st = []; break; case 14: end = true; break; case 11: return;
        case 10: { const n = st.pop(); if (font.subrs[n] && lvl < 12) exec(font.subrs[n], lvl + 1); break; }
        case 112: { const d = st.pop(), n = st.pop(); st.push(n / d); break; }
        case 116: { const o = st.pop(), n = st.pop(), args = n ? st.splice(-n) : []; if (o === 1) flex = []; else if (o === 2) ps = []; else if (o === 0 && flex) { const f = flex; flex = null; if (f.length === 7) { if (!open) { path.push(["m", ...f[0]]); open = true; } path.push(["c", ...f[1], ...f[2], ...f[3]], ["c", ...f[4], ...f[5], ...f[6]]); } ps = [y, x]; } else if (o === 3) ps = [3]; else ps = args.reverse(); break; }
        case 117: st.push(ps.pop() ?? 0); break; case 133: x = a[0]; y = a[1]; st = []; break;
        case 106: { if (depth > 3) { end = true; break; } const [asb, adx, ady, bc, ac] = a, base = run(font, STD[bc], depth + 1), acc = run(font, STD[ac], depth + 1), dx = sb - asb + adx; path.push(...base.path, ...acc.path.map(([k, ...c]) => [k, ...c.map((q, j) => q + (j % 2 ? ady : dx))])); end = true; break; }
        default: st = [];
      }
    }
  };
  exec(code, 0); return { w, sb, path };
}

const int = (v) => (v >= -107 && v <= 107 ? [v + 139] : v >= 108 && v <= 1131 ? [((v - 108) >> 8) + 247, (v - 108) & 255] : v >= -1131 && v <= -108 ? [((-v - 108) >> 8) + 251, (-v - 108) & 255] : [28, (v >> 8) & 255, v & 255]);
const num = (v) => { if (Number.isInteger(v) && Math.abs(v) < 32000) return int(v); const f = Math.round(v * 65536) | 0; return [255, (f >>> 24) & 255, (f >> 16) & 255, (f >> 8) & 255, f & 255]; };
const real = (v) => { const s = String(+v.toPrecision(8)).replace("e-", "c").replace("e", "b").replace(/-/g, "e").replace(".", "a").replace(/\+/g, "") + "f", h = s.length % 2 ? s + "f" : s; return [30, ...Buffer.from(h, "hex")]; };
const off5 = (v) => [29, (v >>> 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255];
const index = (l) => { if (!l.length) return Buffer.from([0, 0]); const h = Buffer.alloc(3 + 4 * (l.length + 1)); h.writeUInt16BE(l.length, 0); h[2] = 4; let at = 1; l.forEach((b, i) => { h.writeUInt32BE(at, 3 + 4 * i); at += b.length; }); h.writeUInt32BE(at, 3 + 4 * l.length); return Buffer.concat([h, ...l]); };

export function type1ToCff(data) {
  const font = parse(Buffer.from(data)); if (font.glyphs.length < 2 || font.glyphs.length > 60000) throw new Error("police Type 1 illisible"); const box = [Infinity, Infinity, -Infinity, -Infinity], widths = [];
  const chars = font.glyphs.map(([name]) => {
    const g = run(font, name), out = []; let x = 0, y = 0, first = true; widths.push(g.w); const r = (v) => Math.round(v * 65536) / 65536, pt = (a, b) => { box[0] = Math.min(box[0], a); box[1] = Math.min(box[1], b); box[2] = Math.max(box[2], a); box[3] = Math.max(box[3], b); const o = [...num(r(a - x)), ...num(r(b - y))]; x = a; y = b; return o; };
    for (const [k, ...c] of g.path) { if (k === "m") { if (first) out.push(...num(r(g.w))); first = false; out.push(...pt(c[0], c[1]), 21); } else if (k === "l") out.push(...pt(c[0], c[1]), 5); else out.push(...pt(c[0], c[1]), ...pt(c[2], c[3]), ...pt(c[4], c[5]), 8); }
    if (first) out.push(...num(r(g.w))); out.push(14); return Buffer.from(out);
  });
  const names = font.glyphs.slice(1).map((g) => Buffer.from(g[0], "latin1")), charset = Buffer.alloc(1 + 2 * names.length); names.forEach((_, i) => charset.writeUInt16BE(391 + i, 1 + 2 * i));
  const b = box[0] === Infinity ? [0, 0, 0, 0] : [Math.floor(box[0]), Math.floor(box[1]), Math.ceil(box[2]), Math.ceil(box[3])], priv = Buffer.from([...int(0), 20, ...int(0), 21]), head = Buffer.from([1, 0, 4, 4]), name = index([Buffer.from(font.name.replace(/[^\x21-\x7e]|[[\](){}<>/%]/g, "").slice(0, 100) || "Police")]), str = index(names), gs = index([]), cs = index(chars);
  const top = (o) => index([Buffer.from([...b.flatMap(int), 5, ...(font.matrix.some((v, i) => Math.abs(v - [0.001, 0, 0, 0.001, 0, 0][i]) > 1e-9) ? [...font.matrix.flatMap(real), 12, 7] : []), ...off5(o[0]), 15, ...off5(o[1]), 17, ...off5(priv.length), ...off5(o[2]), 18])]), base = head.length + name.length + top([0, 0, 0]).length + str.length + gs.length;
  return { cff: Buffer.concat([head, name, top([base, base + charset.length, base + charset.length + cs.length]), str, gs, charset, cs, priv]), widths, glyphs: font.glyphs.map((g) => g[0]) };
}
