// Conversion en Word : reconstruit paragraphes, titres, listes, tableaux, colonnes et
// images à partir de la position des éléments, puis écrit le fichier .docx.
// Aucune dépendance au moteur PDF ; unités : points, origine en haut à gauche.
import zlib from "node:zlib";
import { splitWords, runningLines } from "./compare.mjs";

export const LIG = { "\ufb00": "ff", "\ufb01": "fi", "\ufb02": "fl", "\ufb03": "ffi", "\ufb04": "ffl", "\ufb05": "st", "\ufb06": "st" };
export const uni = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
export const boxOf = (xs) => xs.map((x) => x.r).reduce(uni);
const inside = (r, x, y, m = 0) => x > r[0] - m && x < r[2] + m && y > r[1] - m && y < r[3] + m;
export const cx = (r) => (r[0] + r[2]) / 2, cy = (r) => (r[1] + r[3]) / 2;
const hits = (a, b, m = 0) => a[0] < b[2] + m && b[0] < a[2] + m && a[1] < b[3] + m && b[1] < a[3] + m;
const median = (v) => [...v].sort((a, b) => a - b)[v.length >> 1];
export function common(list, key, weight = () => 1) { const m = new Map(); for (const x of list) { const k = key(x); m.set(k, (m.get(k) || 0) + weight(x)); } let best, n = -1; for (const [k, v] of m) if (v > n) { best = k; n = v; } return best; }

// ---------------------------------------------------------------- lignes

/** Ligne à partir de caractères { c, r, b, size, color, bold, italic, font }. */
function mk(chars) {
  while (chars.length && !chars[0].c.trim()) chars = chars.slice(1);
  while (chars.length && !chars.at(-1).c.trim()) chars = chars.slice(0, -1);
  if (!chars.length) return null;
  const main = chars.filter((c) => !c.va && c.c.trim()), ref = main.length ? main : chars;
  return { chars, r: boxOf(chars), size: common(ref, (c) => c.size), b: median(ref.map((c) => c.b)) };
}
const textOf = (l) => l.chars.map((c) => c.c).join("");
const glue = (a, b, space) => mk([...a.chars, ...(space ? [{ ...a.chars.at(-1), c: " ", va: undefined, r: [a.r[2], a.r[1], b.r[0], a.r[3]] }] : []), ...b.chars]);

/** Lignes très étirées par la justification, prises pour des colonnes : recollées si tous leurs blancs se valent. */
function unstretch(lines) {
  const left = [...lines].sort((a, b) => a.r[0] - b.r[0]), out = [], blanks = (l) => { const g = []; let last = null; for (const c of l.chars) { if (!c.c.trim()) continue; if (last && c.r[0] - last.r[2] > l.size * 0.15) g.push(c.r[0] - last.r[2]); last = c; } return g; };
  while (left.length) {
    const row = [left.shift()];
    for (let i = 0; i < left.length; i++) if (!left[i].turned && !row[0].turned && Math.abs(left[i].b - row[0].b) < 0.6 && left[i].size === row[0].size) { row.push(left[i]); left.splice(i--, 1); }
    // Essaie la rangée entière, puis des groupes de voisins.
    for (let i = 0; i < row.length; ) {
      let j = row.length - 1, m = null;
      for (; j > i; j--) { const grp = row.slice(i, j + 1), g = [...grp.flatMap(blanks), ...grp.slice(1).map((l, k) => l.r[0] - grp[k].r[2])]; if (g.length >= 4 && Math.min(...g) > 0.6 * Math.max(...g)) { m = grp.reduce((a, b) => glue(a, b, true)); m.words = splitWords(m.chars); break; } }
      out.push(m || row[i]); i = m ? j + 1 : i + 1;
    }
  }
  return out;
}

/** Regroupe les morceaux d'une même rangée ; rattache exposants et indices. */
function toRows(lines) {
  let ls = [...lines];
  for (const s of [...ls]) {
    const o = ls.find((l) => l !== s && s.size <= l.size * 0.87 && s.chars.length <= 12 && Math.abs(s.b - l.b) < l.size * 0.65 && Math.abs(s.b - l.b) > l.size * 0.08 && s.r[0] - l.r[2] < l.size * 0.25 && s.r[0] - l.r[2] > -l.size * 0.3);
    if (!o) continue;
    for (const c of s.chars) { c.va = s.b < o.b ? "superscript" : "subscript"; c.size = o.size; }
    const m = mk([...o.chars, ...s.chars]);
    ls = ls.filter((l) => l !== s).map((l) => (l === o ? m : l));
  }
  const rows = [];
  for (const l of ls.sort((a, b) => a.b - b.b)) {
    const row = rows.findLast((q) => Math.abs(q[0].b - l.b) < Math.max(1, 0.3 * Math.min(q[0].size, l.size)));
    if (row) row.push(l); else rows.push([l]);
  }
  return rows.map((row) => {
    const out = [];
    for (const l of row.sort((a, b) => a.r[0] - b.r[0])) {
      const p = out.at(-1), gap = p ? l.r[0] - p.r[2] : 0;
      if (p && gap < Math.max(p.size, l.size)) out[out.length - 1] = glue(p, l, gap > 0.12 * p.size); else out.push(l);
    }
    return out;
  });
}

// ---------------------------------------------------------------- tableaux

function cluster(vals, tol) {
  const out = [];
  for (const v of [...vals].sort((a, b) => a - b)) { const g = out.at(-1); if (g && v - g.at(-1) <= tol) g.push(v); else out.push([v]); }
  return out.map((g) => g.reduce((a, b) => a + b) / g.length);
}

/** Tableaux tracés : grilles formées par des filets horizontaux et verticaux qui se touchent. */
function ruledTables(page) {
  const segs = [...page.hs.map((s) => ({ ...s, h: true, r: [s.x0, s.y, s.x1, s.y] })), ...page.vs.map((s) => ({ ...s, r: [s.x, s.y0, s.x, s.y1] }))], left = new Set(segs), out = [];
  while (left.size) {
    const first = left.values().next().value, grp = [first]; left.delete(first);
    for (let i = 0; i < grp.length; i++) for (const s of left) if (hits(grp[i].r, s.r, 3.2)) { grp.push(s); left.delete(s); }
    const H = grp.filter((s) => s.h), V = grp.filter((s) => !s.h);
    if (!H.length || !V.length) continue;
    const xs = cluster(V.map((v) => v.x), 4), ys = cluster(H.map((h) => h.y), 4), box = boxOf(grp);
    // Tableau ouvert sur les côtés : les filets donnent quand même son étendue.
    if (xs[0] - box[0] > 6) xs.unshift(box[0]); if (box[2] - xs.at(-1) > 6) xs.push(box[2]);
    if (ys[0] - box[1] > 6) ys.unshift(box[1]); if (box[3] - ys.at(-1) > 6) ys.push(box[3]);
    if (xs.length < 2 || ys.length < 2 || xs.at(-1) - xs[0] < 20 || ys.at(-1) - ys[0] < 8) continue;
    const vAt = (i, y) => V.find((v) => Math.abs(v.x - xs[i]) <= 4 && v.y0 - 2 <= y && v.y1 + 2 >= y), hAt = (j, x) => H.find((h) => Math.abs(h.y - ys[j]) <= 4 && h.x0 - 2 <= x && h.x1 + 2 >= x);
    out.push(grid(xs, ys, vAt, hAt, new Set(grp.map((s) => s.src))));
  }
  return out;
}

function grid(xs, ys, vAt, hAt, src) {
  const nc = xs.length - 1, nr = ys.length - 1, own = Array.from({ length: nr }, () => new Array(nc).fill(null)), cells = [];
  const mx = (i) => (xs[i] + xs[i + 1]) / 2, my = (j) => (ys[j] + ys[j + 1]) / 2;
  for (let j = 0; j < nr; j++) for (let i = 0; i < nc; i++) {
    if (own[j][i]) continue;
    let w = 1, h = 1;
    while (i + w < nc && !own[j][i + w] && !vAt(i + w, my(j))) w++;
    const open = (y) => { for (let k = 0; k < w; k++) if (own[y][i + k] || hAt(y, mx(i + k)) || (k && vAt(i + k, my(y)))) return false; return true; };
    while (j + h < nr && open(j + h)) h++;
    const c = { row: j, col: i, w, h, r: [xs[i], ys[j], xs[i + w], ys[j + h]], lines: [], b: { top: hAt(j, mx(i)), left: vAt(i, my(j)), bottom: hAt(j + h, mx(i)), right: vAt(i + w, my(j)) } };
    for (let y = 0; y < h; y++) for (let k = 0; k < w; k++) own[j + y][i + k] = c;
    cells.push(c);
  }
  return { kind: "table", xs, ys, cells, own, src, r: [xs[0], ys[0], xs.at(-1), ys.at(-1)] };
}

/** Répartit les caractères des lignes couvertes entre les cases. Renvoie les lignes restantes. */
function fillTable(t, lines) {
  const rest = [];
  for (const l of lines) {
    if (!inside(t.r, cx(l.r), cy(l.r), 1)) { rest.push(l); continue; }
    const by = new Map(), y = l.b - l.size * 0.3;
    for (const ch of l.chars) { const x = cx(ch.r), c = t.cells.find((k) => inside(k.r, x, y, 0.01)) || t.cells.find((k) => inside(k.r, x, y, 3)); if (c) { if (!by.has(c)) by.set(c, []); by.get(c).push(ch); } }
    for (const [c, chars] of by) { const m = mk(chars); if (m) c.lines.push(m); }
  }
  return rest;
}

/** Tableaux sans filets : rangées successives dont les morceaux s'alignent en colonnes. */
function alignedTables(rows, page) {
  const out = [];
  for (let i = 0; i < rows.length; ) {
    let cols = null, j = i;
    for (; j < rows.length; j++) {
      const row = rows[j];
      if (j > i && row[0].b - rows[j - 1][0].b > 3 * row[0].size) break;
      if (!cols && row.length < 2) break;
      const iv = [...(cols || []), ...row.map((s) => [s.r[0], s.r[2]])].sort((a, b) => a[0] - b[0]), next = [];
      for (const [a, b] of iv) { const p = next.at(-1); if (p && a < p[1] + 2) p[1] = Math.max(p[1], b); else next.push([a, b]); }
      const at = row.map((s) => next.findIndex((c) => s.r[0] >= c[0] - 0.1 && s.r[2] <= c[1] + 0.1));
      if (next.length < 2 || new Set(at).size !== row.length || (cols && next.length < cols.length)) break;
      // Une ligne seule à gauche ne prolonge pas le tableau si c'est du texte courant.
      if (row.length === 1 && at[0] === 0 && !(rows[j + 1]?.length > 1)) break;
      cols = next;
    }
    const run = rows.slice(i, j);
    if (run.filter((r) => r.length > 1).length >= 2 && !run.every((r) => MARK.test(textOf(r[0]).trim()) && r.length === 2)) {
      const box = boxOf(run.flat()), xs = [cols[0][0], ...cols.slice(1).map((c, k) => Math.max((cols[k][1] + c[0]) / 2, c[0] - 8)), cols.at(-1)[1] + 0.5];
      const ys = [box[1] - 1, ...run.slice(1).map((r, k) => (boxOf(run[k])[3] + boxOf(r)[1]) / 2), box[3] + 1];
      const hs = page.hs.filter((h) => !h.used && h.y > ys[0] - 8 && h.y < ys.at(-1) + 8 && h.x1 > box[0] && h.x0 < box[2]);
      const hAt = (y, x) => hs.find((h) => h.x0 - 3 <= x && h.x1 + 3 >= x && Math.abs(h.y - ys[y]) < 8);
      for (const h of hs) { h.used = true; }
      const t = grid(xs, ys, () => true, (y, x) => hAt(y, x) || { none: true }, new Set());
      for (const c of t.cells) c.b = { top: hAt(c.row, cx(c.r)), bottom: hAt(c.row + c.h, cx(c.r)) };
      fillTable(t, run.flat());
      out.push(t); i = j;
    } else { out.push(...(j > i ? run : [rows[i]])); i = Math.max(j, i + 1); }
  }
  return out;
}

// ---------------------------------------------------------------- mise en page

/** Découpe la page en bandes successives : { cols: [[éléments]…] }. */
function layout(items) {
  if (items.length < 2) return [{ cols: [items] }];
  const xs = [...items].sort((a, b) => a.r[0] - b.r[0]);
  let right = xs[0].r[2], best = null;
  for (let i = 1; i < xs.length; i++) { const gap = xs[i].r[0] - right; if (gap > 8 && (!best || gap > best.gap)) best = { gap, i }; right = Math.max(right, xs[i].r[2]); }
  if (best) {
    const wide = (g) => { const t = g.filter((x) => x.chars); return t.length >= 3 && median(t.map((l) => l.r[2] - l.r[0])) > 85; };
    const L = xs.slice(0, best.i), R = xs.slice(best.i);
    if (wide(L) && wide(R)) {
      // Tableau ou image sous les deux colonnes : lu après elles, même s'il n'occupe que la gauche.
      const low = Math.max(...R.filter((x) => x.chars).map((l) => l.r[3]), ...L.filter((x) => x.chars).map((l) => l.r[3])) - 2, under = (x) => !x.chars && x.r[1] >= low, tail = [...L, ...R].filter(under);
      if (tail.length) return [...layout([...L, ...R].filter((x) => !under(x))), ...layout(tail)];
      const a = layout(L), b = layout(R);
      return [{ cols: [...(a.length === 1 ? a[0].cols : [L]), ...(b.length === 1 ? b[0].cols : [R])] }];
    }
  }
  const ys = [...items].sort((a, b) => a.r[1] - b.r[1]);
  let bottom = ys[0].r[3], cut = null;
  for (let i = 1; i < ys.length; i++) { const gap = ys[i].r[1] - bottom; if (gap > 0 && (!cut || gap > cut.gap)) cut = { gap, i }; bottom = Math.max(bottom, ys[i].r[3]); }
  if (!cut) return [{ cols: [items] }];
  const out = [];
  for (const band of [...layout(ys.slice(0, cut.i)), ...layout(ys.slice(cut.i))]) {
    const p = out.at(-1);
    const same = p && p.cols.length === band.cols.length && (band.cols.length === 1 || band.cols.every((c, k) => k === 0 || (boxOf(c)[0] > boxOf(p.cols[k - 1])[2] && boxOf(p.cols[k])[0] > boxOf(band.cols[k - 1])[2])));
    if (same) p.cols = p.cols.map((c, k) => [...c, ...band.cols[k]]); else out.push(band);
  }
  return out;
}

// ---------------------------------------------------------------- paragraphes

const MARK = /^[\u2022\u25cf\u25cb\u25e6\u25aa\u25ab\u25a0\u25a1\u2023\u2043\u00b7\uf0b7\uf0a7\u27a2\u2013\u2014-]$/;
const NUMBER = /^(\(?(\d{1,3}|[a-zA-Z]|[ivxIVX]{1,5})[.)]|\d+(\.\d+)+\.?)$/;

/** Repère une puce ou un numéro en tête de rangée : { mark, seg, x } avec x = début du texte. */
function lead(row, dots) {
  const [a, b] = row;
  const dot = dots.find((d) => !d.used && Math.abs(cy(d.r) - (a.b - a.size * 0.3)) < a.size * 0.35 && a.r[0] - d.r[2] > 1 && a.r[0] - d.r[2] < 30);
  if (dot && row.length === 1) return { mark: dot.mark || "\u2022", dot, x0: dot.r[0], seg: a, x: a.r[0] };
  const t = textOf(a);
  if (b && row.length === 2 && (MARK.test(t) || NUMBER.test(t)) && b.r[0] - a.r[2] < 45) return { mark: t, x0: a.r[0], seg: b, x: b.r[0], label: a };
  const m = /^(\S+)(\s+)/.exec(t);
  if (row.length > 1 || !m || m[0].length >= a.chars.length) return null;
  const seg = mk(a.chars.slice(m[0].length));
  if (!seg) return null;
  const label = mk(a.chars.slice(0, m[1].length));
  if (MARK.test(m[1])) return { mark: m[1], x0: a.r[0], seg, x: seg.r[0], label, dash: /[\u2013\u2014-]/.test(m[1]) };
  if (NUMBER.test(m[1])) return { mark: m[1], x0: a.r[0], seg, x: seg.r[0], label, tight: seg.r[0] - label.r[2] < a.size * 0.5 };
  return null;
}

const wordWidth = (l) => { let w = 0; for (const c of l.chars) { if (!c.c.trim()) break; w = c.r[2] - l.r[0]; } return w; };

/** Forme des paragraphes à partir de rangées consécutives, entre `x0` et `x1`. */
function paragraphs(items, dots) {
  const segs = items.filter(Array.isArray).filter((r) => r.length === 1).map((r) => r[0]), out = [];
  const L = segs.length ? Math.min(...segs.map((s) => s.r[0])) : 0, R = segs.length ? Math.max(...segs.map((s) => s.r[2])) : 0;
  let p = null;
  for (const it of items) {
    if (!Array.isArray(it)) { out.push(it); p = null; continue; }
    let head = lead(it, dots);
    // « 1. Titre » isolé : simple texte ; « 1. » suivi de lignes alignées sur le texte : liste.
    if (head?.tight || head?.dash) { const next = items[items.indexOf(it) + 1]; if (!(Array.isArray(next) && next.length === 1 && Math.abs(next[0].r[0] - head.x) < 1.5) && !(p?.head && Math.abs(p.head.x0 - head.x0) < 1.5)) head = null; }
    if (head?.dot) head.dot.used = true;
    if (it.length > 1 && !head) { out.push({ kind: "tabs", segs: it, lines: [it[0]], r: boxOf(it) }); p = null; continue; }
    const s = head ? head.seg : it[0], prev = p?.lines.at(-1);
    let join = false;
    if (p && !head && Math.abs(prev.size - s.size) <= 0.12 * prev.size && !(NUMBER.test(textOf(s).split(/\s/)[0]) && NUMBER.test(textOf(p.lines[0]).split(/\s/)[0]))) {
      const step = s.b - prev.b, usual = p.step || prev.size * 1.45;
      const near = p.step ? Math.abs(step - p.step) < 0.12 * p.step + 0.3 : step > 0 && step < Math.max(prev.size * 1.75, usual);
      const start = p.head ? p.head.x : p.lines.length > 1 ? p.lines[1].r[0] : null;
      const lined = start !== null ? Math.abs(s.r[0] - start) < 2 : s.r[0] <= prev.r[0] + 2 && prev.r[0] - s.r[0] < 60;
      const limit = Math.max(R, prev.r[2]), full = prev.r[2] + prev.size * 0.25 + wordWidth(s) > limit - prev.size * 0.6 || (step < prev.size * 1.5 && Math.abs(prev.r[2] - s.r[2]) < 1 && Math.abs(prev.r[0] - s.r[0]) < 1 && s.r[2] - s.r[0] > prev.size * 12);
      const mid = Math.abs(cx(s.r) - cx(prev.r)) < 1.5 && Math.abs(s.r[0] - prev.r[0]) > 2 && Math.abs(cx(s.r) - (L + R) / 2) < 4;
      const broken = /[\p{L}][-\u2010\u00ad]$/u.test(textOf(prev)) && /^\p{L}/u.test(textOf(s));
      join = near && ((lined && (full || broken)) || (mid && prev.r[2] - prev.r[0] > (R - L) * 0.6 && full));
      if (join) p.step = p.step || step;
    }
    if (join) { p.lines.push(s); p.r = uni(p.r, s.r); }
    else { p = { kind: "p", lines: [s], head, r: head ? uni(s.r, [head.x0, s.r[1], head.x, s.r[3]]) : s.r }; out.push(p); }
  }
  // Alignement, une fois tous les bords connus.
  const wrapped = out.filter((q) => q.kind === "p" && q.lines.length > 1).map((q) => q.r[2]), edge = wrapped.length ? Math.max(...wrapped) : R;
  for (const q of out) if (q.kind === "p") {
    q.right = q.lines.length > 1 ? (q.r[2] > edge - 60 ? edge : q.r[2]) : null;
    const ls = q.lines, body = ls.slice(0, -1);
    const lefts = ls.slice(1).every((l) => Math.abs(l.r[0] - ls[1].r[0]) < 1.5);
    if (ls.length > 2 ? body.every((l) => Math.abs(l.r[2] - q.r[2]) < 1.5) && lefts : ls.length === 2 && lefts && Math.abs(ls[0].r[2] - edge) < 1 && out.some((o) => o !== q && o.kind === "p" && o.lines.length > 2 && o.lines.slice(0, -1).every((l) => Math.abs(l.r[2] - edge) < 1.5))) q.align = "both";
    else q.align = null;
  }
  return out;
}

const HYPH_A = /(^|[^\p{L}])(peut|ci|celui|celle|ceux|celles|c['\u2019]est|c['\u2019]est-à|est|sont|vis|vis-à|au|par|grand|non|sous|demi|mi|quasi|ex|semi|avant|après|contre|micro|lui|eux|elle|moi|nous|vous|a|dit|jusque|là|rendez|chef|vice|auto|anti|co|self|well)$/iu, HYPH_B = /^(être|ci|là|il|elle|on|ils|elles|je|tu|nous|vous|même|mêmes|dessous|dessus|dire|vis|t|à)(?!\p{L})/iu;

/** Suite de caractères d'un paragraphe : lignes réunies, césures retirées. */
export function flowChars(lines, words) {
  const out = [];
  lines.forEach((l, i) => {
    const cs = l.chars;
    if (i) {
      const last = out.at(-1), before = out.slice(-24, -1).map((c) => c.c).join(""), next = cs.slice(0, 24).map((c) => c.c).join("");
      if (/[-\u2010\u00ad]/.test(last.c) && /\p{L}$/u.test(before) && /^\p{L}/u.test(next)) {
        const a = /[\p{L}'\u2019-]+$/u.exec(before)[0], b = /^[\p{L}-]+/u.exec(next)[0], both = (a + "-" + b).toLowerCase();
        const keep = /^\p{Lu}/u.test(next) && /\p{Ll}$/u.test(before) || words.has(both) || (last.c === "-" && !words.has((a + b).toLowerCase()) && (HYPH_A.test(before) || HYPH_B.test(next)));
        if (!keep) out.pop(); else last.c = "-";
      } else if (!/[\u3040-\u30ff\u3400-\u9fff]/.test(last.c) || !/^[\u3040-\u30ff\u3400-\u9fff]/.test(next)) out.push({ ...last, c: " ", va: undefined });
    }
    out.push(...cs.map((c) => ({ ...c })));
  });
  return out;
}

// ---------------------------------------------------------------- XML

export const esc = (s) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const tw = (pt) => Math.round(pt * 20), emu = (pt) => Math.round(pt * 12700);
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';

function pPr(o) {
  let x = "";
  if (o.style) x += `<w:pStyle w:val="${o.style}"/>`;
  if (o.keepNext) x += "<w:keepNext/>";
  if (o.breakBefore) x += "<w:pageBreakBefore/>";
  x += "<w:widowControl w:val=\"0\"/>";
  if (o.num) x += `<w:numPr><w:ilvl w:val="${o.num.level}"/><w:numId w:val="${o.num.id}"/></w:numPr>`;
  if (o.rule) x += `<w:pBdr><w:bottom w:val="single" w:sz="${Math.max(2, Math.min(48, Math.round(o.rule.t * 8)))}" w:space="1" w:color="${o.rule.color.slice(1)}"/></w:pBdr>`;
  if (o.tabs?.length) x += `<w:tabs>${o.tabs.map((t) => `<w:tab w:val="${t.type}"${t.dots ? ' w:leader="dot"' : ""} w:pos="${tw(t.x)}"/>`).join("")}</w:tabs>`;
  x += `<w:spacing w:before="${Math.max(0, tw(o.before || 0))}" w:after="${Math.max(0, tw(o.after || 0))}"${o.line ? ` w:line="${Math.max(20, tw(o.line))}" w:lineRule="exact"` : ' w:line="240" w:lineRule="auto"'}/>`;
  const l = tw(o.left || 0), r = tw(o.rightInd || 0), f = tw(o.first || 0);
  if (l || r || f || o.num) x += `<w:ind w:left="${l}" w:right="${r}"${f < 0 ? ` w:hanging="${-f}"` : f || o.num ? ` w:firstLine="${f}"` : ""}/>`;
  if (o.jc) x += `<w:jc w:val="${o.jc}"/>`;
  return x;
}

class Doc {
  constructor(base, opts) { this.base = base; this.opts = opts; this.media = []; this.rels = []; this.links = new Map(); this.bullets = new Map(); this.ids = 1; this.parts = []; }
  rel(type, target, ext) { const id = "rId" + (this.rels.length + 10); this.rels.push(`<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${esc(target)}"${ext ? ' TargetMode="External"' : ""}/>`); return id; }
  rPr(c) {
    const b = this.base; let x = "";
    if (c.font !== b.font) x += `<w:rFonts w:ascii="${esc(c.font)}" w:hAnsi="${esc(c.font)}" w:eastAsia="${esc(c.font)}" w:cs="${esc(c.font)}"/>`;
    if (c.bold) x += "<w:b/><w:bCs/>";
    if (c.italic) x += "<w:i/><w:iCs/>";
    if (c.s) x += "<w:strike/>";
    if (c.color !== "#000000") x += `<w:color w:val="${c.color.slice(1)}"/>`;
    const z = Math.max(2, Math.round(c.size * 2)); if (z !== b.half) x += `<w:sz w:val="${z}"/><w:szCs w:val="${z}"/>`;
    if (c.u) x += '<w:u w:val="single"/>';
    if (c.va) x += `<w:vertAlign w:val="${c.va}"/>`;
    return x ? `<w:rPr>${x}</w:rPr>` : "";
  }
  /** Caractères → suites de même mise en forme. `c.x` : contenu XML direct (tabulation, champ). */
  runs(chars, noLinks) {
    let out = "", open = null, style = null, buf = "", link = null;
    const flush = () => { if (buf) out += `<w:r>${style}<w:t xml:space="preserve">${esc(buf)}</w:t></w:r>`; buf = ""; };
    for (const c of chars) {
      const st = this.rPr(c), k = noLinks ? null : c.link || null;
      if (k !== link) { flush(); if (open) out += "</w:hyperlink>"; open = null; if (k) { if (!this.links.has(k)) this.links.set(k, this.rel("hyperlink", k, true)); out += `<w:hyperlink r:id="${this.links.get(k)}">`; open = true; } link = k; }
      if (c.x) { flush(); out += c.x === "tab" ? `<w:r>${st}<w:tab/></w:r>` : `<w:r>${st}<w:fldChar w:fldCharType="begin"/></w:r><w:r>${st}<w:instrText xml:space="preserve"> ${c.x} </w:instrText></w:r><w:r>${st}<w:fldChar w:fldCharType="separate"/></w:r><w:r>${st}<w:t>${esc(c.c)}</w:t></w:r><w:r>${st}<w:fldChar w:fldCharType="end"/></w:r>`; continue; }
      if (st !== style) { flush(); style = st; }
      buf += LIG[c.c] || (c.c === "\u00ad" ? "" : c.c);
    }
    flush();
    return out + (open ? "</w:hyperlink>" : "");
  }
  picture(im, at) {
    const id = this.ids++, w = emu(im.r[2] - im.r[0]), h = emu(im.r[3] - im.r[1]);
    let rid = this.media.find((x) => x.data === im.data)?.rid;
    if (!rid) { const name = `image${this.media.length + 1}.${im.ext}`; rid = this.rel("image", "media/" + name); this.media.push({ name, data: im.data, rid }); }
    const pic = `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="Image ${id}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>`;
    if (!at) return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${w}" cy="${h}"/><wp:docPr id="${id}" name="Image ${id}"/>${pic}</wp:inline></w:drawing></w:r>`;
    return `<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="${id}" behindDoc="${at.behind ? 1 : 0}" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="column"><wp:posOffset>${emu(im.r[0] - at.x0)}</wp:posOffset></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>${emu(at.dy)}</wp:posOffset></wp:positionV><wp:extent cx="${w}" cy="${h}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/><wp:docPr id="${id}" name="Image ${id}"/>${pic}</wp:anchor></w:drawing></w:r>`;
  }

  /** Écrit une suite de blocs entre `x0` et `x1`, à partir de la hauteur `y`. */
  flow(blocks, x0, x1, y, o = {}) {
    const out = [], pend = [];
    let pre = o.pre || "", brk = o.breakBefore;
    const push = (props, body, top, height) => {
      const before = Math.max(0, top - y);
      const anchors = pend.splice(0).map((im) => this.picture(im, { dy: im.r[1] - (y + before), x0, behind: im.behind })).join("");
      out.push({ props: { ...props, before, breakBefore: brk }, body: pre + anchors + body });
      pre = ""; brk = false; y += before + height;
    };
    for (const b of blocks) {
      if (b.kind === "image" && b.float) { pend.push(b); continue; }
      if (b.kind === "image") {
        const w = b.r[2] - b.r[0], mid = Math.abs(cx(b.r) - (x0 + x1) / 2) < 4 && b.r[0] - x0 > 6;
        push({ left: mid ? 0 : Math.max(0, Math.min(b.r[0] - x0, x1 - x0 - w)), jc: mid ? "center" : null }, this.picture(b), b.r[1], b.r[3] - b.r[1]); continue;
      }
      if (b.kind === "rule") {
        const last = out.at(-1);
        if (last && last.props && !last.props.rule && b.y - y < 6 && b.x1 - b.x0 > (x1 - x0) * 0.8) { last.props.rule = b; continue; }
        push({ rule: b, line: 2, left: Math.max(0, b.x0 - x0), rightInd: Math.max(0, x1 - b.x1) }, "", b.y - 2, 2); continue;
      }
      if (b.kind === "table") {
        const last = out.at(-1), gap = Math.max(0, b.r[1] - y);
        // Deux tableaux qui se suivent fusionneraient ; un saut de page a besoin d'un paragraphe.
        if (!last?.props || brk || pre || pend.length) push({ line: Math.max(1, Math.min(gap, 40)) }, "", y + Math.max(0, gap - 40), Math.max(1, Math.min(gap, 40)));
        else { last.props.after = gap; }
        out.push({ xml: this.table(b, x0) }); y = b.r[3]; continue;
      }
      if (b.kind === "tabs") { this.tabbed(b, x0, x1, push, o); continue; }
      this.para(b, x0, x1, push, o);
    }
    if (pend.length || pre || brk) push({ line: 1 }, "", y, 1);
    return { out, y };
  }

  para(p, x0, x1, push, o) {
    const f = p.lines[0], ls = p.lines, L = p.step || f.size * 1.22, h = p.head;
    const props = { line: L };
    const chars = flowChars(ls, this.opts.words);
    const plain = chars.map((c) => c.c).join("");
    let body;
    if (h) {
      const left = h.x - x0; props.left = Math.max(0, left); props.first = -Math.min(h.x - h.x0, Math.max(0, left));
      if (MARK.test(h.mark)) { props.num = this.bullet(h, x0); body = this.runs(chars); }
      else if (h.x - h.label.r[2] < f.size * 0.45) body = this.runs([...h.label.chars, { ...h.label.chars.at(-1), c: " " }, ...chars]);
      else { props.tabs = [{ type: "left", x: Math.max(0, left) }]; body = this.runs([...h.label.chars, { ...h.label.chars.at(-1), x: "tab", c: "" }, ...chars]); }
    } else {
      const left = (ls[1] || f).r[0] - x0, first = f.r[0] - x0 - left, gapL = p.r[0] - x0, gapR = x1 - p.r[2], W = x1 - x0;
      const centred = ls.every((l) => Math.abs(cx(l.r) - (x0 + x1) / 2) < Math.max(2.5, W * 0.006)) && gapL > Math.max(8, W * 0.03) && (ls.length === 1 || p.align !== "both");
      if (centred) props.jc = "center";
      else if (ls.every((l) => Math.abs(l.r[2] - x1) < 2) && f.r[0] - x0 > Math.max(12, W * (o.cell ? 0.05 : 0.3)) && (ls.length === 1 || Math.abs(ls[0].r[0] - ls[1].r[0]) > 1)) props.jc = "right";
      else { props.left = left < 1.6 && !(o.margin && left < 0) ? 0 : left; props.first = Math.abs(first) < 1 ? 0 : first; }
      // Points de conduite d'un sommaire.
      const dots = /\s*(?:\.\s?){4,}\s*(?=\S{1,8}$)/.exec(plain);
      if (dots && ls.length === 1) { chars.splice(dots.index, dots[0].length, { ...chars[dots.index], x: "tab", c: "" }); props.tabs = [{ type: "right", x: p.r[2] - x0, dots: true }]; props.jc = null; props.left = Math.max(0, left); }
      const size = f.size, base = this.opts.heads;
      if (!o.cell && !o.margin && !dots && ls.length <= 3 && plain.length < 200 && /\p{L}/u.test(plain)) { const k = base.findIndex((s) => size >= s - 0.3); if (k >= 0 && k < 3) { props.style = "Heading" + (k + 1); props.keepNext = true; } }
      body = this.runs(chars);
    }
    if (p.right && !props.jc) { const gap = x1 - p.right - (p.align === "both" ? 0 : f.size); props.rightInd = gap > 3 ? gap : 0; if (p.align === "both") props.jc = "both"; }
    // Ligne seule : un peu de place à droite, pour qu'une police à peine plus large ne la coupe pas.
    else if (ls.length === 1 && !props.jc && !props.tabs) props.rightInd = o.cell ? -5 : -Math.min(20, o.slack ?? 0);
    push(props, body, f.b - 0.8 * L, ls.length * L);
  }

  tabbed(b, x0, x1, push, o) {
    const s = b.segs, L = Math.max(...s.map((l) => l.size)) * 1.22, tabs = [], chars = [];
    s.forEach((l, i) => {
      if (i) { const right = i === s.length - 1 && Math.abs(l.r[2] - x1) < 3, mid = !right && s.length === 3 && i === 1 && Math.abs(cx(l.r) - (x0 + x1) / 2) < 5; tabs.push(right ? { type: "right", x: x1 - x0 } : mid ? { type: "center", x: (x1 - x0) / 2 } : { type: "left", x: l.r[0] - x0 }); chars.push({ ...s[i - 1].chars.at(-1), x: "tab", c: "" }); }
      chars.push(...l.chars);
    });
    push({ line: L, left: o.margin ? s[0].r[0] - x0 : Math.max(0, s[0].r[0] - x0), tabs }, this.runs(chars), Math.max(...s.map((l) => l.b)) - 0.8 * L, L);
  }

  bullet(h, x0) {
    const glyph = { "\uf0b7": "\u2022", "\uf0a7": "\u25aa", "\u00b7": "\u2022", "\u25cf": "\u2022" }[h.mark] || h.mark;
    const level = Math.min(8, Math.max(0, Math.round((h.x0 - x0) / 18) - (h.x0 - x0 > 12 ? 1 : 0)));
    if (!this.bullets.has(glyph)) this.bullets.set(glyph, this.bullets.size + 1);
    return { id: this.bullets.get(glyph), level };
  }

  table(t, x0) {
    const w = t.xs.slice(1).map((x, i) => Math.max(1, tw(x) - tw(t.xs[i])));
    const edge = (n, s) => (s ? `<w:${n} w:val="single" w:sz="${Math.max(2, Math.min(48, Math.round((s.t || 0.75) * 8)))}" w:space="0" w:color="${(s.color || "#000000").slice(1)}"/>` : `<w:${n} w:val="nil"/>`);
    let x = `<w:tbl><w:tblPr><w:tblW w:w="${w.reduce((a, b) => a + b)}" w:type="dxa"/><w:tblInd w:w="${tw(t.xs[0] - x0)}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="0" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${w.map((v) => `<w:gridCol w:w="${v}"/>`).join("")}</w:tblGrid>`;
    for (let j = 0; j < t.ys.length - 1; j++) {
      x += `<w:tr><w:trPr><w:cantSplit/><w:trHeight w:val="${Math.max(1, tw(t.ys[j + 1] - t.ys[j]))}" w:hRule="atLeast"/></w:trPr>`;
      for (let i = 0; i < w.length; ) {
        const c = t.own[j][i], first = c.row === j;
        const [a, , b] = c.r, inner = c.lines.length ? boxOf(c.lines) : null;
        const padL = inner ? Math.max(0, Math.min(6, inner[0] - a - 0.5)) : 0, gl = inner ? inner[0] - a : 0, gr = inner ? b - inner[2] : 0, padR = inner && (gl > gr + 4 || Math.abs(gl - gr) < 3) ? Math.max(0, Math.min(6, gr - 0.5)) : 0;
        x += `<w:tc><w:tcPr><w:tcW w:w="${w.slice(i, i + c.w).reduce((p, q) => p + q)}" w:type="dxa"/>${c.w > 1 ? `<w:gridSpan w:val="${c.w}"/>` : ""}${c.h > 1 ? `<w:vMerge w:val="${first ? "restart" : "continue"}"/>` : ""}<w:tcBorders>${edge("top", first ? c.b.top : null)}${edge("left", c.b.left)}${edge("bottom", j === c.row + c.h - 1 ? c.b.bottom : null)}${edge("right", c.b.right)}</w:tcBorders>${c.fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${c.fill.slice(1)}"/>` : ""}<w:tcMar><w:left w:w="${tw(padL)}" w:type="dxa"/><w:right w:w="${tw(padR)}" w:type="dxa"/></w:tcMar></w:tcPr>`;
        const blocks = first ? c.blocks || [] : [], res = blocks.length ? this.flow(blocks, a + padL, b - padR, c.r[1], { cell: true }).out : [];
        // Le texte ne doit pas agrandir la rangée : l'écart du haut suffit à le placer.
        if (!res.length || !res.at(-1).props) res.push({ props: { line: 1 }, body: "" });
        x += res.map((r) => this.xml(r)).join("") + "</w:tc>";
        i += c.w;
      }
      x += "</w:tr>";
    }
    return x + "</w:tbl>";
  }
  xml(b, sect = "") { return b.xml || `<w:p><w:pPr>${pPr(b.props)}${sect}</w:pPr>${b.body}</w:p>`; }
}

// ---------------------------------------------------------------- document

/** Lignes nettoyées, exposants rattachés. */
function tidy(pages, stats) {
  for (const p of pages) {
    p.lines = p.lines.map((l) => {
      const m = mk(l.chars); if (!m) return null;
      // Exposants et indices déjà rattachés à leur ligne.
      if (!l.turned) for (const c of m.chars) if (c.size <= m.size * 0.87 && Math.abs(c.b - m.b) > m.size * 0.08) { c.va = c.b < m.b ? "superscript" : "subscript"; c.size = m.size; } m.turned = l.turned; m.words = splitWords(l.chars); return m; }).filter(Boolean);
    if (p.lines.some((l) => l.turned)) { stats.turned += p.lines.filter((l) => l.turned).length; }
  }
}

/** Analyse seule, sans écriture : chaque page reçoit `bands` (blocs dans l'ordre de lecture). Sert aussi à Excel et PowerPoint. */
export function analyse(pages, { running = true } = {}) {
  const stats = { tables: 0, images: 0, turned: 0, paragraphs: 0 };
  tidy(pages, stats);
  const run = running ? runningLines(pages) : new Set();
  for (const p of pages) build(p, run, stats);
  return stats;
}

/**
 * pages : [{ w, h, lines:[{ chars, turned }], hs, vs, fills, dots, images, links }]
 * mode : "pages" (une page Word par page PDF) ou "flow" (texte continu).
 */
export function toDocx(pages, { mode = "pages", lang = "fr-FR", title = "", author = "", date = new Date() } = {}) {
  const stats = { tables: 0, images: 0, turned: 0, paragraphs: 0 };
  tidy(pages, stats);
  const every = pages.flatMap((p) => p.lines.flatMap((l) => l.chars.filter((c) => c.c.trim())));
  const size = common(every, (c) => c.size) || 11, font = common(every, (c) => c.font) || "Arial";
  // Titres : tailles nettement plus grandes que le texte courant, au plus trois niveaux.
  const heads = [...new Set(pages.flatMap((p) => p.lines).filter((l) => l.size >= size * 1.15).map((l) => l.size))].sort((a, b) => b - a), levels = [];
  for (const s of heads) if (!levels.length || levels.at(-1) - s > size * 0.12) levels.push(s); else levels[levels.length - 1] = s;
  const words = new Set();
  for (const p of pages) for (const l of p.lines) for (const w of textOf(l).toLowerCase().match(/\p{L}[\p{L}'\u2019]*(?:[-\u2010]\p{L}[\p{L}'\u2019]*)*/gu) || []) words.add(w.replace(/\u2010/g, "-"));
  const doc = new Doc({ font, half: Math.round(size * 2) }, { heads: levels.length > 3 ? [levels[0], levels[1], levels.at(-1)] : levels, words });

  // En-têtes et pieds de page
  const running = runningLines(pages), top = (l, p) => cy(l.r) < p.h / 2;
  const margins = [true, false].map((up) => {
    const have = pages.map((p) => p.lines.filter((l) => running.has(l) && top(l, p) === up)), rep = have.findIndex((x, i) => x.length && (i > 0 || pages.length < 3 || !have[1]?.length));
    if (rep < 0) return null;
    const other = have.findIndex((x, i) => i !== rep && x.length);
    return { up, page: rep, lines: have[rep], first: have[0].length > 0, other: other < 0 ? null : { page: other, lines: have[other] }, r: boxOf(have[rep]) };
  });
  const single = pages.length < 2;

  for (const p of pages) build(p, running, stats);
  if (mode === "flow") { // un paragraphe réuni peut vider une colonne : la bande garde alors sa disposition en colonnes
    for (const p of pages) for (const b of p.bands) { b.cols = b.cols.filter((c) => c.length); b.box = b.cols.map((c) => boxOf(c)); }
    joinPages(pages); for (const p of pages) { p.bands = p.bands.filter((b) => b.cols.some((c) => c.length)); } }

  // Marges communes à toutes les pages de même format
  const key = (p) => Math.round(p.w) + "x" + Math.round(p.h), frames = new Map();
  for (const p of pages) { const rs = p.items.filter((i) => !i.float).map((i) => i.r); if (!rs.length) continue; const b = rs.reduce(uni), f = frames.get(key(p)); frames.set(key(p), f ? uni(f, b) : b); }
  const frame = (p) => { const f = frames.get(key(p)) || [56, 56, p.w - 56, p.h - 56]; return [Math.max(0, f[0]), Math.max(0, f[1]), Math.min(p.w, f[2]), Math.min(p.h, f[3])]; };

  const sections = [];
  let y = 0;
  pages.forEach((p, i) => {
    const f = frame(p), last = sections.at(-1), sized = !last || key(last.page) !== key(p);
    p.bands.forEach((band, k) => {
      const prev = sections.at(-1), one = band.cols.length === 1, fresh = k === 0;
      if (fresh && (mode === "pages" || sized)) y = f[1];
      const cols = band.cols.map((c) => c.filter((b) => !b.float)), edges = band.cols.map((c, n) => boxOf(cols[n].length ? cols[n] : c.length ? c : [{ r: band.box?.[n] || f }]));
      const starts = cols.map((_, n) => (n ? edges[n][0] : f[0])), ends = cols.map((_, n) => (n === cols.length - 1 ? f[2] : edges[n][2]));
      const same = prev && !sized && prev.starts.length === starts.length && starts.every((v, n) => Math.abs(v - prev.starts[n]) < 4);
      let s = prev, brk = false;
      if (prev && !sized && same && one) brk = fresh && mode === "pages";
      else if (!(same && mode === "flow")) { s = { page: p, starts, ends, type: !prev ? "nextPage" : fresh && (mode === "pages" || sized) ? "nextPage" : "continuous", out: [] }; sections.push(s); }
      const y0 = y; let low = y;
      band.cols.forEach((blocks, n) => {
        const head = blocks.find((b) => !b.float), at = mode === "flow" && !sized && head && (fresh || n > 0) ? Math.max(0, topOf(head) - 6) : y0;
        const res = doc.flow(blocks, starts[n], ends[n], at, { breakBefore: brk && n === 0, slack: n < cols.length - 1 ? 0 : p.w - f[2] - 4 });
        // Saut de colonne dans un paragraphe minuscule : l'écart au-dessus du paragraphe suivant est ainsi respecté.
        if (n && mode === "pages") s.out.push({ props: { line: 1 }, body: '<w:r><w:br w:type="column"/></w:r>' });
        s.out.push(...res.out); low = Math.max(low, res.y);
      });
      y = low;
    });
  });

  // Bas de page : un peu de marge, pour qu'une police légèrement plus large ne pousse pas une ligne sur la page suivante.
  const [hd, ft] = margins, refs = [];
  let titlePg = false, start = null;
  for (const m of margins) if (m) {
    const kind = m.up ? "header" : "footer", p = pages[m.page], f = frame(p), box = f;
    const lines = numbered(m, pages.length, (s) => { start = s; });
    const rows = toRows(lines), blocks = paragraphs(rows.map((r) => r), []);
    const res = doc.flow(blocks, box[0], box[2], m.r[1], { margin: true });
    const name = `${kind}1.xml`; doc.parts.push({ name, kind, links: true, xml: `${HEAD}<w:${m.up ? "hdr" : "ftr"} ${NS}>${res.out.map((b) => doc.xml(b)).join("")}</w:${m.up ? "hdr" : "ftr"}>` });
    refs.push({ kind, id: doc.rel(kind, name), first: m.first });
    if (!m.first && !single) titlePg = true;
  }
  if (titlePg) for (const m of refs) if (!m.first) { const name = `${m.kind}2.xml`, tag = m.kind === "header" ? "hdr" : "ftr"; doc.parts.push({ name, kind: m.kind, xml: `${HEAD}<w:${tag} ${NS}><w:p/></w:${tag}>` }); m.firstId = doc.rel(m.kind, name); } else m.firstId = m.id;

  const sect = (s, i) => {
    const p = s.page, f = frame(p), low = ft ? Math.min(p.h - 4, ft.r[1]) : p.h - 14, bottom = Math.max(p.h - low, p.h - f[3] - 26);
    const head = refs.length ? refs.map((r) => `<w:${r.kind}Reference w:type="default" r:id="${r.id}"/>${i === 0 && r.firstId ? `<w:${r.kind}Reference w:type="first" r:id="${r.firstId}"/>` : ""}`).join("") : "";
    const cols = s.starts.length > 1 ? `<w:cols w:num="${s.starts.length}" w:equalWidth="0">${s.starts.map((x, n) => `<w:col w:w="${tw(s.ends[n] - x)}"${n < s.starts.length - 1 ? ` w:space="${tw(s.starts[n + 1] - s.ends[n])}"` : ""}/>`).join("")}</w:cols>` : '<w:cols w:space="720"/>';
    return `<w:sectPr>${head}<w:type w:val="${s.type}"/><w:pgSz w:w="${tw(p.w)}" w:h="${tw(p.h)}"${p.w > p.h ? ' w:orient="landscape"' : ""}/><w:pgMar w:top="${tw(f[1])}" w:right="${tw(p.w - f[2])}" w:bottom="${tw(bottom)}" w:left="${tw(f[0])}" w:header="${tw(hd ? Math.max(0, hd.r[1]) : 20)}" w:footer="${tw(ft ? Math.max(0, p.h - ft.r[3]) : 20)}" w:gutter="0"/>${i === 0 && start !== null && start !== 1 ? `<w:pgNumType w:start="${start}"/>` : ""}${cols}${i === 0 && titlePg ? "<w:titlePg/>" : ""}</w:sectPr>`;
  };
  if (!sections.length) sections.push({ page: pages[0], starts: [56], ends: [pages[0].w - 56], type: "nextPage", out: [] });
  let body = "";
  sections.forEach((s, i) => {
    if (!s.out.length || !s.out.at(-1).props) s.out.push({ props: { line: 1 }, body: "" });
    const end = i === sections.length - 1;
    body += s.out.map((b, k) => doc.xml(b, !end && k === s.out.length - 1 ? sect(s, i) : "")).join("") + (end ? sect(s, i) : "");
  });
  return { bytes: pack(doc, body, { font, size, lang, title, author, date }), stats };
}

function build(p, run, st) {
    p.lines = [...p.lines.filter((l) => run.has(l) || l.turned), ...unstretch(p.lines.filter((l) => !run.has(l) && !l.turned))];
    let lines = p.lines.filter((l) => !run.has(l) && !l.turned);
    const tables = ruledTables(p).filter((t) => t.cells.length > 1 || lines.some((l) => inside(t.r, cx(l.r), cy(l.r)))), used = new Set(tables.flatMap((t) => [...t.src]));
    for (const s of [...p.hs, ...p.vs]) if (used.has(s.src)) s.used = true;
    // Soulignés et barrés
    for (const h of p.hs) if (!h.used && h.t < 3) for (const l of [...p.lines]) {
      if (l.turned || h.x1 < l.r[0] - 1 || h.x0 > l.r[2] + 1) continue;
      const d = h.y - l.b, k = d > -0.05 * l.size && d < 0.32 * l.size ? "u" : d < -0.15 * l.size && d > -0.45 * l.size ? "s" : null;
      if (!k || h.x1 - h.x0 > l.r[2] - l.r[0] + 4) continue;
      for (const c of l.chars) if (cx(c.r) > h.x0 - 0.5 && cx(c.r) < h.x1 + 0.5) c[k] = true;
      h.used = true;
    }
    for (const l of p.lines) for (const k of p.links) if (hits(k.r, l.r)) for (const c of l.chars) if (inside(k.r, cx(c.r), cy(c.r), 0.5)) c.link = k.uri;
    for (const t of tables) lines = fillTable(t, lines);
    const shade = (t) => { for (const c of t.cells) { const f = p.fills.findLast((x) => inside(x.r, cx(c.r), cy(c.r)) && x.r[2] - x.r[0] > (c.r[2] - c.r[0]) * 0.7 && x.r[3] - x.r[1] > (c.r[3] - c.r[1]) * 0.6); if (f) { c.fill = f.color === "#ffffff" ? undefined : f.color; f.used = true; } } };
    const images = p.images.map((im) => ({ kind: "image", ...im }));
    const outer = tables.filter((t) => !tables.some((o) => o !== t && o.r[2] - o.r[0] > t.r[2] - t.r[0] + 6 && inside(o.r, cx(t.r), cy(t.r)))), nested = tables.filter((t) => !outer.includes(t));
    for (const t of tables) shade(t);
    // Encadrés de couleur sans filet
    for (const f of p.fills) if (!f.used && f.color !== "#ffffff" && !tables.some((t) => hits(t.r, f.r, -2))) {
      const own = lines.filter((l) => inside(f.r, cx(l.r), cy(l.r)));
      if (!own.length) continue;
      // Rangée ou case colorée d'un tableau sans filets : la couleur ira à la case.
      if (Math.max(...own.map((l) => l.b)) - Math.min(...own.map((l) => l.b)) < own[0].size * 0.5 && lines.filter((l) => Math.abs(l.b - own[0].b) < own[0].size * 0.5).length > 1) continue;
      const t = grid([f.r[0], f.r[2]], [f.r[1], f.r[3]], () => null, () => null, new Set()); lines = fillTable(t, lines); t.cells[0].fill = f.color; t.cells[0].b = {}; f.used = true; outer.push(t);
    }
    const inner = (ls, dots, extra = []) => {
      const rows = alignedRows(toRows(ls), p, shade);
      return paragraphs([...rows, ...extra].sort((a, b) => topOf(a) - topOf(b)), dots || p.dots);
    };
    for (const t of [...nested, ...outer]) for (const c of t.cells) {
      const sub = nested.filter((n) => n !== t && outer.includes(t) && inside(c.r, cx(n.r), cy(n.r))), im = images.filter((x) => !x.used && inside(c.r, cx(x.r), cy(x.r)) && x.r[2] - x.r[0] <= c.r[2] - c.r[0] + 2);
      for (const x of im) x.used = true;
      c.blocks = paragraphs([...toRows(c.lines), ...sub, ...im].sort((a, b) => topOf(a) - topOf(b)), p.dots);
      if (im.length) c.lines.push(...im.map((x) => ({ r: x.r })));
    }
    // Images à côté du texte ou dessous : ancrées à leur place exacte ; les autres dans le fil du texte.
    const free = images.filter((x) => !x.used);
    for (const im of free) {
      const beside = [...lines, ...outer].filter((l) => l.r[1] < im.r[3] - 2 && l.r[3] > im.r[1] + 2);
      if (beside.length || free.some((o) => o !== im && o.r[1] < im.r[3] - 2 && o.r[3] > im.r[1] + 2)) { im.float = true; im.behind = beside.some((l) => hits(l.r, im.r, -2)); }
    }
    const rules = p.hs.filter((h) => !h.used && h.x1 - h.x0 > 30).map((h) => ({ kind: "rule", ...h, r: [h.x0, h.y - 1, h.x1, h.y + 1] })).filter((h) => !free.some((im) => hits(im.r, h.r))).filter((h, i, all) => !all.slice(0, i).some((o) => Math.abs(o.y - h.y) < 3 && Math.abs(o.x0 - h.x0) < 5));
    const flowing = [...lines, ...outer, ...free.filter((x) => !x.float), ...rules];
    p.bands = (flowing.length ? layout(flowing) : [{ cols: [[]] }]).map((b) => ({ cols: b.cols.map((c) => inner(c.filter((x) => x.chars), p.dots, c.filter((x) => !x.chars))) }));
    for (const im of free.filter((x) => x.float)) {
      const b = p.bands.find((k) => k.cols.some((c) => c.some((x) => x.r[3] > im.r[1]))) || p.bands[0], c = b.cols.find((k) => k.some((x) => x.r[3] > im.r[1])) || b.cols[0], at = c.findIndex((x) => x.r[3] > im.r[1]);
      c.splice(at < 0 ? c.length : at, 0, im);
    }
    for (const l of p.lines.filter((x) => x.turned && !run.has(x))) { const m = { kind: "p", lines: [{ ...l, r: [flowing.length ? boxOf(flowing)[0] : 56, l.r[1], p.w - 56, l.r[3]] }], r: l.r }; p.bands.at(-1).cols.at(-1).push(m); }
    p.items = p.bands.flatMap((b) => b.cols.flat()).filter((x) => !(x.kind === "p" && x.lines[0].turned));
    st.tables += p.items.filter((x) => x.kind === "table").length; st.images += images.length; st.paragraphs += p.items.filter((x) => x.kind === "p").length;
  }

/** Texte continu : un paragraphe coupé par une fin de page ou de colonne est réuni. */
function joinPages(pages) {
  let last = null;
  for (const p of pages) for (const band of p.bands) band.cols.forEach((col, n) => {
    const i = col.findIndex((x) => !x.float), b = col[i], a = last?.block, moved = last && (last.page !== p || n > 0);
    if (moved && a?.kind === "p" && b?.kind === "p" && !b.head && Math.abs(a.lines.at(-1).size - b.lines[0].size) < 0.6 && !/[.!?:;»"”]$/.test(textOf(a.lines.at(-1))) && a.lines.at(-1).r[2] > (a.right || a.r[2]) - a.lines[0].size * 6 && !(b.lines.length > 1 && b.lines[0].r[0] > b.lines[1].r[0] + 8)) {
      const dx = (a.lines[1] || a.lines[0]).r[0] - (b.lines[1] || b.lines[0]).r[0];
      a.step ||= b.step; if (!a.align && a.lines.length < 2) a.align = b.align;
      a.lines.push(...b.lines.map((l) => ({ ...l, r: [l.r[0] + dx, l.r[1], l.r[2] + dx, l.r[3]] })));
      a.right = a.right ? Math.max(a.right, b.r[2] + dx) : b.right ? b.right + dx : null; a.r = [a.r[0], a.r[1], Math.max(a.r[2], b.r[2] + dx), a.r[3]];
      col.splice(i, 1);
      if (col.some((x) => !x.float)) last = { page: p, block: col.findLast((x) => !x.float) };
      return;
    }
    const end = col.findLast((x) => !x.float); if (end) last = { page: p, block: end };
  });
}

const topOf = (x) => (Array.isArray(x) ? Math.min(...x.map((l) => l.r[1])) : x.r[1]);

function alignedRows(rows, page, shade) {
  const out = alignedTables(rows, page);
  for (const t of out) if (t.kind === "table") { shade?.(t); for (const c of t.cells) c.blocks = paragraphs(toRows(c.lines), []); }
  return out;
}

/** Remplace le numéro de page et le nombre de pages par des champs Word. */
function numbered(m, total, setStart) {
  if (!m.other) return m.lines;
  const norm = (l) => textOf(l).replace(/\d+/g, "#").replace(/\s+/g, " ");
  return m.lines.map((l) => {
    const o = m.other.lines.find((x) => norm(x) === norm(l)); if (!o) return l;
    const nums = (x) => [...textOf(x).matchAll(/\d+/g)], a = nums(l), b = nums(o), chars = [...l.chars];
    for (let i = a.length - 1; i >= 0; i--) {
      const v = +a[i][0], step = +b[i][0] - v, diff = m.other.page - m.page;
      const code = step === diff ? "PAGE" : step === 0 && v === total ? "NUMPAGES" : null;
      if (!code) continue;
      if (code === "PAGE") setStart(v - m.page);
      chars.splice(a[i].index, a[i][0].length, { ...chars[a[i].index], c: a[i][0], x: code, r: uni(chars[a[i].index].r, chars[a[i].index + a[i][0].length - 1].r) });
    }
    return { ...l, chars };
  });
}

// ---------------------------------------------------------------- fichier

function pack(doc, body, { font, size, lang, title, author, date }) {
  const rp = (f, z) => `<w:rFonts w:ascii="${esc(f)}" w:hAnsi="${esc(f)}" w:eastAsia="${esc(f)}" w:cs="${esc(f)}"/><w:sz w:val="${z}"/><w:szCs w:val="${z}"/>`;
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"', R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", CT = "application/vnd.openxmlformats-officedocument.wordprocessingml.";
  const styles = `${HEAD}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr>${rp(font, Math.round(size * 2))}<w:lang w:val="${esc(lang)}"/></w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style><w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>${[1, 2, 3].map((n) => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/><w:pPr><w:keepNext/><w:outlineLvl w:val="${n - 1}"/></w:pPr></w:style>`).join("")}</w:styles>`;
  const bl = [...doc.bullets];
  const numbering = `${HEAD}<w:numbering ${W}>${bl.map(([g, id]) => `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="hybridMultilevel"/>${Array.from({ length: 9 }, (_, l) => `<w:lvl w:ilvl="${l}"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="${esc(g)}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${360 * (l + 1)}" w:hanging="360"/></w:pPr><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/></w:rPr></w:lvl>`).join("")}</w:abstractNum>`).join("")}${bl.map(([, id]) => `<w:num w:numId="${id}"><w:abstractNumId w:val="${id}"/></w:num>`).join("")}</w:numbering>`;
  const rel = (list) => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.join("")}</Relationships>`;
  const base = [["styles", "styles.xml"], ["settings", "settings.xml"], ...(bl.length ? [["numbering", "numbering.xml"]] : [])].map(([t, f], i) => `<Relationship Id="rId${i + 1}" Type="${R}/${t}" Target="${f}"/>`);
  const files = [
    ["[Content_Types].xml", `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="${CT}document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${CT}styles+xml"/><Override PartName="/word/settings.xml" ContentType="${CT}settings+xml"/>${bl.length ? `<Override PartName="/word/numbering.xml" ContentType="${CT}numbering+xml"/>` : ""}${doc.parts.map((p) => `<Override PartName="/word/${p.name}" ContentType="${CT}${p.kind}+xml"/>`).join("")}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`],
    ["_rels/.rels", rel([`<Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/>`, '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>'])],
    ["docProps/core.xml", `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(title)}</dc:title><dc:creator>${esc(author)}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${date.toISOString().slice(0, 19)}Z</dcterms:created></cp:coreProperties>`],
    ["word/document.xml", `${HEAD}<w:document ${NS}><w:body>${body}</w:body></w:document>`],
    ["word/styles.xml", styles],
    ["word/settings.xml", `${HEAD}<w:settings ${W}><w:defaultTabStop w:val="708"/><w:characterSpacingControl w:val="doNotCompress"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`],
    ...(bl.length ? [["word/numbering.xml", numbering]] : []),
    ["word/_rels/document.xml.rels", rel([...base, ...doc.rels])],
    ...doc.parts.flatMap((p) => { const ids = [...new Set(p.xml.match(/r:id="(\w+)"/g) || [])].map((x) => x.slice(6, -1)); return [["word/" + p.name, p.xml], ...(ids.length ? [[`word/_rels/${p.name}.rels`, rel(doc.rels.filter((r) => ids.some((i) => r.includes(`Id="${i}"`))))]] : [])]; }),
    ...doc.media.map((x) => ["word/media/" + x.name, x.data]),
  ];
  return zip(files, date);
}

export function zip(files, date = new Date()) {
  const out = [], dir = []; let at = 0;
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1), day = (Math.max(0, date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  for (const [name, content] of files) {
    const raw = Buffer.from(content), z = zlib.deflateRawSync(raw), n = Buffer.from(name), crc = zlib.crc32(raw);
    const f = Buffer.alloc(26); f.writeUInt16LE(20, 0); f.writeUInt16LE(0x800, 2); f.writeUInt16LE(8, 4); f.writeUInt16LE(time, 6); f.writeUInt16LE(day, 8); f.writeUInt32LE(crc, 10); f.writeUInt32LE(z.length, 14); f.writeUInt32LE(raw.length, 18); f.writeUInt16LE(n.length, 22);
    out.push(Buffer.from([80, 75, 3, 4]), f, n, z);
    const c = Buffer.alloc(16); c.writeUInt32LE(at, 12);
    dir.push(Buffer.from([80, 75, 1, 2, 20, 0]), f, c.subarray(2), n);
    at += 30 + n.length + z.length;
  }
  const d = Buffer.concat(dir), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(d.length, 12); e.writeUInt32LE(at, 16);
  return Buffer.concat([...out, d, e]);
}
