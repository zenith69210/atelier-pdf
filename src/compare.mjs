// Comparaison de deux documents : ordre de lecture, différences de texte,
// appariement des pages et différences d'image. Aucune dépendance au moteur PDF.

// ---------------------------------------------------------------- mots

const LIG = { "\ufb00": "ff", "\ufb01": "fi", "\ufb02": "fl", "\ufb03": "ffi", "\ufb04": "ffl" };
/** Forme comparée d'un mot : apostrophes, ligatures et césures ne comptent pas comme des différences. */
export const keyOf = (t) => t.normalize("NFC").replace(/[\ufb00-\ufb04]/g, (c) => LIG[c]).replace(/[\u2018\u2019\u02bc]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\u00ad/g, "").replace(/(?<=\p{L})[-\u2010\u2011](?=\p{L})/gu, "");

const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
const union = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];

/** Range les lignes dans l'ordre de lecture : colonnes de gauche à droite, puis de haut en bas. */
export function order(lines) {
  if (lines.length < 2) return lines;
  // Couloir vertical vide séparant deux vraies colonnes de texte (et non les cases d'un tableau).
  const xs = [...lines].sort((a, b) => a.r[0] - b.r[0]);
  let right = xs[0].r[2], best = null;
  for (let i = 1; i < xs.length; i++) {
    const gap = xs[i].r[0] - right;
    if (gap > 8 && (!best || gap > best.gap)) best = { gap, i };
    right = Math.max(right, xs[i].r[2]);
  }
  if (best) {
    const wide = (g) => g.length >= 2 && g.map((l) => l.r[2] - l.r[0]).sort((a, b) => a - b)[g.length >> 1] > 85;
    const L = xs.slice(0, best.i), R = xs.slice(best.i);
    if (wide(L) && wide(R)) {
      // Un tableau placé sous les deux colonnes se lit après elles, même s'il n'occupe que la gauche.
      const low = Math.max(...R.map((l) => l.r[3]), ...L.filter((l) => l.r[2] - l.r[0] > 85).map((l) => l.r[3])) - 2, tail = L.filter((l) => l.r[1] >= low), head = L.filter((l) => l.r[1] < low);
      if (tail.length > 2 && !wide(tail) && head.length) return [...order(head), ...order(R), ...order(tail)];
      return [...order(L), ...order(R)];
    }
  }
  const ys = [...lines].sort((a, b) => a.r[1] - b.r[1]);
  let bottom = ys[0].r[3], cut = null;
  for (let i = 1; i < ys.length; i++) {
    const gap = ys[i].r[1] - bottom;
    if (gap > 0 && (!cut || gap > cut.gap)) cut = { gap, i };
    bottom = Math.max(bottom, ys[i].r[3]);
  }
  if (cut) return [...order(ys.slice(0, cut.i)), ...order(ys.slice(cut.i))];
  // Lignes qui se chevauchent en hauteur : regroupées par rangée, puis de gauche à droite.
  const mid = (l) => (l.r[1] + l.r[3]) / 2, rows = [];
  for (const l of [...lines].sort((a, b) => mid(a) - mid(b))) {
    const row = rows.at(-1);
    if (row && mid(l) - mid(row[0]) < (l.r[3] - l.r[1]) * 0.5) row.push(l); else rows.push([l]);
  }
  return rows.flatMap((r) => r.sort((a, b) => a.r[0] - b.r[0]));
}

const digits = (l) => l.words.map((w) => w.t).join(" ").replace(/\d+/g, "#");
const inMargin = (l, h) => { const y = (l.r[1] + l.r[3]) / 2; return y < h * 0.1 || y > h * 0.9; };

/**
 * En-têtes et pieds de page, comparés à part pour ne pas couper le texte : lignes de marge
 * répétées à la même hauteur sur la plupart des pages, et détachées du reste. Un titre
 * arrivé par hasard en haut de page n'en est pas un.
 */
export function runningLines(pages) {
  const seen = new Map(), out = new Set();
  pages.forEach((p, i) => { for (const l of p.lines) if (!l.turned && inMargin(l, p.h)) { const k = digits(l) + "@" + Math.round(l.r[1] / 3); if (!seen.has(k)) seen.set(k, []); seen.get(k).push([i, l]); } });
  const need = Math.max(2, pages.length * 0.6), group = (k) => { const [t, y] = [k.slice(0, k.lastIndexOf("@")), +k.slice(k.lastIndexOf("@") + 1)]; return [y - 1, y, y + 1].flatMap((v) => seen.get(t + "@" + v) || []); };
  if (pages.length > 1) for (const [k, own] of seen) if (new Set(group(k).map(([i]) => i)).size >= need) for (const [, l] of own) out.add(l);
  for (let again = true; again; ) {
    again = false;
    pages.forEach((p) => { for (const l of p.lines) if (out.has(l) && p.lines.some((o) => o !== l && !out.has(o) && o.r[3] > l.r[1] - 5 && o.r[1] < l.r[3] + 5)) { out.delete(l); again = true; } });
  }
  return out;
}

/** Découpe une ligne {chars:[{c, r, size, color, bold, italic, font}]} en mots. */
export function splitWords(chars) {
  const out = [];
  let w = null;
  for (const ch of chars) {
    if (/[\s\u200b]/.test(ch.c)) { w = null; continue; }
    if (!w || CJK.test(ch.c)) { w = { t: "", r: ch.r, size: ch.size, color: ch.color, bold: ch.bold, italic: ch.italic, font: ch.font }; out.push(w); }
    w.t += ch.c; w.r = union(w.r, ch.r);
    if (CJK.test(ch.c)) w = null;
  }
  return out;
}

/** Suite de mots d'un document : { body, margin }. */
export function tokens(pages, running) {
  const body = [], margin = [];
  let line = 0, cut = null; // cut : mot en suspens, y compris d'une colonne ou d'une page à l'autre
  pages.forEach((p, page) => {
    const flat = p.lines.filter((l) => !l.turned), head = flat.filter((l) => running.has(l));
    const add = (out, lines) => {
      let prev = out === body ? cut : null;
      for (const l of lines) {
        line++;
        l.words.forEach((w, i) => {
          const part = { page, line, r: w.r };
          // Mot coupé en fin de ligne : recollé.
          if (!i && prev && /\p{L}[-\u2010\u00ad]$/u.test(prev.t) && /^\p{L}/u.test(w.t)) { prev.t += w.t; prev.parts.push(part); prev.k = keyOf(prev.t); prev = l.words.length === 1 ? prev : null; return; }
          out.push({ ...w, k: keyOf(w.t), page, parts: [part] });
          prev = i === l.words.length - 1 ? out.at(-1) : null;
        });
      }
      if (out === body) cut = prev;
    };
    add(body, [...order(flat.filter((l) => !head.includes(l))), ...p.lines.filter((l) => l.turned)]);
    add(margin, head.sort((a, b) => a.r[1] - b.r[1] || a.r[0] - b.r[0]));
  });
  return { body, margin };
}

// ---------------------------------------------------------------- alignement

/** Pour chaque mot de `a`, l'indice du mot correspondant de `b`, ou -1. */
export function align(a, b) {
  const ids = new Map(), num = (t) => { let n = ids.get(t.k); if (n === undefined) ids.set(t.k, (n = ids.size)); return n; };
  const A = Int32Array.from(a, num), B = Int32Array.from(b, num), out = new Int32Array(A.length).fill(-1);
  const work = [[0, A.length, 0, B.length]];
  while (work.length) {
    let [a0, a1, b0, b1] = work.pop();
    while (a0 < a1 && b0 < b1 && A[a0] === B[b0]) out[a0++] = b0++;
    while (a0 < a1 && b0 < b1 && A[a1 - 1] === B[b1 - 1]) out[--a1] = --b1;
    const n = a1 - a0, k = b1 - b0;
    if (!n || !k) continue;
    if (n * k > 1e6) {
      const anchors = uniqueAnchors(A, B, a0, a1, b0, b1);
      if (anchors.length) {
        let pa = a0, pb = b0;
        for (const [i, j] of anchors) { out[i] = j; work.push([pa, i, pb, j]); pa = i + 1; pb = j + 1; }
        work.push([pa, a1, pb, b1]);
        continue;
      }
      if (n * k > 3e7) continue; // passages sans rien de commun : remplacés en bloc
    }
    // Plus longue suite commune.
    const w = k + 1, t = new Uint16Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) for (let j = k - 1; j >= 0; j--) t[i * w + j] = A[a0 + i] === B[b0 + j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
    for (let i = 0, j = 0; i < n && j < k; ) {
      if (A[a0 + i] === B[b0 + j]) { out[a0 + i] = b0 + j; i++; j++; }
      else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) i++; else j++;
    }
  }
  return tidy(a, b, out);
}

/** Mots présents une seule fois de chaque côté, gardés dans l'ordre (plus longue suite croissante). */
function uniqueAnchors(A, B, a0, a1, b0, b1) {
  const c = new Map();
  for (let i = a0; i < a1; i++) { const e = c.get(A[i]); if (e) e[0]++; else c.set(A[i], [1, i, 0, 0]); }
  for (let j = b0; j < b1; j++) { const e = c.get(B[j]); if (e) { e[2]++; e[3] = j; } }
  const p = [...c.values()].filter((e) => e[0] === 1 && e[2] === 1).map((e) => [e[1], e[3]]).sort((x, y) => x[0] - y[0]);
  const tails = [], back = new Array(p.length).fill(-1);
  p.forEach(([, j], i) => {
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (p[tails[mid]][1] < j) lo = mid + 1; else hi = mid; }
    if (lo) back[i] = tails[lo - 1];
    tails[lo] = i;
  });
  const out = [];
  for (let i = tails.length ? tails.at(-1) : -1; i >= 0; i = back[i]) out.push(p[i]);
  return out.reverse();
}

/** Supprime les coïncidences isolées (« de », « la ») au milieu d'un passage réécrit. */
function tidy(a, b, m) {
  for (let i = 0, pi = -1, pj = -1; i < m.length; ) {
    if (m[i] < 0) { i++; continue; }
    let e = i; while (e + 1 < m.length && m[e + 1] === m[e] + 1) e++;
    const before = i - pi - 1 + m[i] - pj - 1;
    let ni = e + 1; while (ni < m.length && m[ni] < 0) ni++;
    const nj = ni < m.length ? m[ni] : b.length, after = ni - e - 1 + nj - m[e] - 1;
    let len = 0; for (let x = i; x <= e; x++) len += a[x].k.length;
    const sub = i - pi > 1 && m[i] - pj > 1 && ni - e > 1 && nj - m[e] > 1;
    if (sub && ((e - i < 2 && len <= 8 && before >= 4 && after >= 4) || (e === i && len <= 2 && a[i].parts[0].line === a[i - 1].parts[0].line))) { for (let x = i; x <= e; x++) m[x] = -1; }
    else { pi = e; pj = m[e]; }
    i = e + 1;
  }
  return m;
}

// ---------------------------------------------------------------- liste des différences

const text = (ts) => { const s = ts.map((t) => t.t).join(" "); return s.length > 400 ? s.slice(0, 400) + "…" : s; };
function rects(ts) {
  const out = [];
  for (const p of ts.flatMap((t) => t.parts)) {
    const l = out.at(-1);
    if (l && l.page === p.page && l.line === p.line) l.r = union(l.r, p.r); else out.push({ ...p });
  }
  return out.map(({ page, r }) => ({ page, r }));
}

/** Position, dans l'autre document, du point où un passage a été ajouté ou retiré. */
const spot = (ts, i) => { const t = ts[i] || ts[i - 1]; return t ? { page: t.parts[0].page, y: t.parts[0].r[1] } : null; };

export function textChanges(a, b, m, skipA, skipB) {
  const out = [];
  let i = 0, j = 0;
  const flush = (i1, j1) => {
    const x = a.slice(i, i1).filter((t) => !skipA.has(t.page)), y = b.slice(j, j1).filter((t) => !skipB.has(t.page));
    if (x.length || y.length) out.push({ type: x.length && y.length ? "mod" : x.length ? "del" : "add", before: text(x), after: text(y), a: rects(x), b: rects(y), at: { a: spot(a, i), b: spot(b, j) }, keys: (x.length ? x : y).map((t) => t.k).join(" "), n: Math.max(x.length, y.length) });
  };
  for (let x = 0; x < a.length; x++) if (m[x] >= 0) { flush(x, m[x]); i = x + 1; j = m[x] + 1; }
  flush(a.length, b.length);
  // Même passage retiré ici et ajouté là : déplacé.
  const added = new Map(out.filter((c) => c.type === "add" && c.n >= 2).map((c) => [c.keys, c]));
  for (const c of out) if (c.type === "del" && added.has(c.keys)) {
    const o = added.get(c.keys); added.delete(c.keys);
    Object.assign(c, { type: "move", after: o.after, b: o.b }); o.type = null;
  }
  return out.filter((c) => c.type).map(({ keys, n, ...c }) => c);
}

const num = (v) => String(+v.toFixed(1)).replace(".", ",");
export function styleDiff(x, y) {
  const d = [];
  if (x.font !== y.font) d.push(`police ${x.font} → ${y.font}`);
  if (Math.abs(x.size - y.size) > Math.max(0.4, x.size * 0.04)) d.push(`taille ${num(x.size)} → ${num(y.size)}`);
  if (x.bold !== y.bold) d.push(y.bold ? "mis en gras" : "gras retiré");
  if (x.italic !== y.italic) d.push(y.italic ? "mis en italique" : "italique retiré");
  if ([0, 2, 4].some((k) => Math.abs(parseInt(x.color.slice(k + 1, k + 3), 16) - parseInt(y.color.slice(k + 1, k + 3), 16)) > 24)) d.push(`couleur ${x.color} → ${y.color}`);
  return d.join(", ");
}

export function styleChanges(a, b, m) {
  const out = [];
  let run = null;
  const end = () => { if (run) out.push({ type: "style", note: run.d, before: text(run.x), after: "", a: rects(run.x), b: rects(run.y) }); run = null; };
  for (let i = 0; i < a.length; i++) {
    if (m[i] < 0) { end(); continue; }
    const d = styleDiff(a[i], b[m[i]]);
    if (!d) { end(); continue; }
    if (run?.d !== d) { end(); run = { d, x: [], y: [] }; }
    run.x.push(a[i]); run.y.push(b[m[i]]);
  }
  end();
  return out;
}

// ---------------------------------------------------------------- pages

/** Apparie les pages. `sim(i, j)` va de 0 à 1. Renvoie les rangées { a, b }, null si absente. */
export function pairPages(n, k, sim) {
  const w = k + 1, t = new Float64Array((n + 1) * w), s = new Float32Array(n * k);
  for (let i = 0; i < n; i++) for (let j = 0; j < k; j++) { const v = sim(i, j); s[i * k + j] = v > 0.15 ? v : 0; }
  for (let i = n - 1; i >= 0; i--) for (let j = k - 1; j >= 0; j--) t[i * w + j] = Math.max(t[(i + 1) * w + j], t[i * w + j + 1], s[i * k + j] ? s[i * k + j] + t[(i + 1) * w + j + 1] : 0);
  const rows = [];
  let ga = [], gb = [];
  const gap = () => {
    // Autant de pages différentes de chaque côté : comparées une à une.
    if (ga.length === gb.length) ga.forEach((x, i) => rows.push({ a: x, b: gb[i] }));
    else rows.push(...ga.map((a) => ({ a, b: null })), ...gb.map((b) => ({ a: null, b })));
    ga = []; gb = [];
  };
  let i = 0, j = 0;
  while (i < n && j < k) {
    if (s[i * k + j] && t[i * w + j] === s[i * k + j] + t[(i + 1) * w + j + 1]) { gap(); rows.push({ a: i++, b: j++ }); }
    else if (t[i * w + j] === t[(i + 1) * w + j]) ga.push(i++); else gb.push(j++);
  }
  while (i < n) ga.push(i++); while (j < k) gb.push(j++);
  gap();
  return rows;
}

// ---------------------------------------------------------------- image

/**
 * Zones qui diffèrent entre deux images RVB, hors zones masquées.
 * Un écart est ignoré s'il se retrouve à un pixel près (lissage des contours).
 */
/**
 * La zone a-t-elle seulement glissé avec le texte ? Chaque point dessiné d'un côté doit
 * se retrouver de l'autre, décalé de (dx, dy).
 */
export function onlyMoved(p, q, w, h, r, skip, shifts) {
  const ink = (s, i) => s[i] + s[i + 1] + s[i + 2] < 720;
  const side = (s, d, dx, dy) => {
    let n = 0, bad = 0;
    for (let y = r[1]; y < r[3]; y++) for (let x = r[0]; x < r[2]; x++) {
      const i = (y * w + x) * 3;
      if (skip[y * w + x] || !ink(s, i)) continue;
      n++;
      let ok = false;
      for (let v = -1; v <= 1 && !ok; v++) for (let u = -1; u <= 1 && !ok; u++) {
        const X = x + dx + u, Y = y + dy + v;
        if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
        const o = Y * w + X;
        ok = !!skip[o] || Math.max(Math.abs(s[i] - d[o * 3]), Math.abs(s[i + 1] - d[o * 3 + 1]), Math.abs(s[i + 2] - d[o * 3 + 2])) <= 100;
      }
      if (!ok) bad++;
    }
    return [n, bad];
  };
  return shifts.some(([dx, dy]) => { const [n, x] = side(p, q, dx, dy), [k, y] = side(q, p, -dx, -dy); return n + k > 0 && x <= n * 0.04 && y <= k * 0.04; });
}

export const maskOf = (w, h, rs) => { const m = new Uint8Array(w * h); for (const r of rs) for (let y = Math.max(0, Math.floor(r[1])); y < Math.min(h, Math.ceil(r[3])); y++) m.fill(1, y * w + Math.max(0, Math.floor(r[0])), y * w + Math.max(0, Math.min(w, Math.ceil(r[2])))); return m; };

export function imageDiff(p, q, w, h, masks) {
  const skip = maskOf(w, h, masks), CELL = 8;
  const cw = Math.ceil(w / CELL), ch = Math.ceil(h / CELL), cells = new Uint16Array(cw * ch);
  const far = (s, i, d, j) => Math.max(Math.abs(s[i] - d[j]), Math.abs(s[i + 1] - d[j + 1]), Math.abs(s[i + 2] - d[j + 2]));
  const alone = (s, d, x, y) => {
    const i = (y * w + x) * 3;
    for (let v = Math.max(0, y - 1); v <= Math.min(h - 1, y + 1); v++) for (let u = Math.max(0, x - 1); u <= Math.min(w - 1, x + 1); u++) if (far(s, i, d, (v * w + u) * 3) <= 40) return false;
    return true;
  };
  for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o++) {
    if (skip[o] || far(p, o * 3, q, o * 3) <= 40) continue;
    if (alone(p, q, x, y) || alone(q, p, x, y)) cells[((y / CELL) | 0) * cw + ((x / CELL) | 0)]++;
  }
  // Cases voisines (à deux cases près) réunies en une seule zone.
  const seen = new Uint8Array(cw * ch), out = [];
  for (let c = 0; c < cells.length; c++) {
    if (!cells[c] || seen[c]) continue;
    const stack = [c]; let total = 0, x0 = cw, y0 = ch, x1 = 0, y1 = 0; seen[c] = 1;
    while (stack.length) {
      const e = stack.pop(), x = e % cw, y = (e / cw) | 0;
      total += cells[e]; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      for (let v = Math.max(0, y - 2); v <= Math.min(ch - 1, y + 2); v++) for (let u = Math.max(0, x - 2); u <= Math.min(cw - 1, x + 2); u++) { const f = v * cw + u; if (cells[f] && !seen[f]) { seen[f] = 1; stack.push(f); } }
    }
    if (total >= 6) out.push([x0 * CELL, y0 * CELL, Math.min(w, (x1 + 1) * CELL), Math.min(h, (y1 + 1) * CELL)]);
  }
  // Zones imbriquées ou qui se touchent.
  for (let i = 0; i < out.length; i++) for (let j = 0; j < out.length; j++) if (i !== j && out[i][0] <= out[j][2] && out[j][0] <= out[i][2] && out[i][1] <= out[j][3] && out[j][1] <= out[i][3]) { out[i] = union(out[i], out[j]); out.splice(j, 1); if (j < i) i--; j = -1; }
  const flat = (s, r) => { let lo = 255, hi = 0; for (let y = r[1]; y < r[3]; y++) for (let x = r[0]; x < r[2]; x++) { if (skip[y * w + x]) continue; const i = (y * w + x) * 3, v = (s[i] + s[i + 1] + s[i + 2]) / 3; if (v < lo) lo = v; if (v > hi) hi = v; } return hi - lo < 16; };
  return out.map((r) => ({ r, was: flat(p, r) ? "add" : flat(q, r) ? "del" : "mod" }));
}
