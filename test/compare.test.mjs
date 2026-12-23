import { fileURLToPath } from "node:url";
import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import * as m from "mupdf"; import api from "../src/engine.mjs"; import { order, align, keyOf } from "../src/compare.mjs";
const dir = process.env.ATELIER_OUT || fs.mkdtempSync(path.join(os.tmpdir(), "atelier-c-")); const F = (n) => path.join(dir, n);
const chrome = fileURLToPath(new URL("./fixtures/chrome.pdf", import.meta.url)).replaceAll("%20", " ");
const open = () => api.open({ file: chrome }).id;
const edit = (id, t, o) => { const l = api.lines({ id, page: 0 }).find((x) => x.text.includes(t)); return api.editLine({ id, page: 0, index: l.index, original: l.text, text: l.text, ...o }); };
const all = (a, b) => { const r = api.compare({ a, b }); r.rows.forEach((_, row) => r.changes.push(...api.compareImages({ row }))); return r; };
const brief = (r) => r.changes.map((c) => [c.type, c.note || c.before, c.note ? "" : c.after]);
// Document de texte simple : chaque page est une liste de paragraphes, coupés à `width` caractères.
const make = (pages, { width = 80, foot } = {}) => {
  const d = new m.PDFDocument(), f = d.addSimpleFont(new m.Font("Helvetica"), "Latin");
  pages.forEach((ps, n) => {
    let y = 780, s = "BT /F 11 Tf\n"; const put = (t, x, yy) => (s += `1 0 0 1 ${x} ${yy} Tm (${t.replace(/[()\\]/g, "\\$&")}) Tj\n`);
    for (const p of ps) { let line = ""; for (const w of p.split(" ")) { if ((line + " " + w).length > width) { put(line, 60, y); y -= 14; line = w; } else line = line ? line + " " + w : w; } put(line, 60, y); y -= 24; }
    if (foot) put(`Rapport annuel - page ${n + 1} / ${pages.length}`, 220, 30);
    d.insertPage(-1, d.addPage([0, 0, 595, 842], 0, { Font: { F: f } }, s + "ET"));
  });
  const file = F(`t${make.n = (make.n || 0) + 1}.pdf`); fs.writeFileSync(file, d.saveToBuffer("").asUint8Array()); return api.open({ file }).id;
};
const W = "ville marche table fenêtre rivière montagne contrat livraison client facture signature horizon lumière jardin musique voyage histoire science lecture papier".normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(" ");
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const para = (n) => Array.from({ length: n }, () => W[(rnd() * W.length) | 0] + ((rnd() * 90) | 0)).join(" ");

test("documents identiques : aucune différence", () => { assert.deepEqual(brief(all(open(), open())), []); });
test("mot modifié dans l'éditeur, même ligne", () => { const b = open(); edit(b, "Facture", { text: "Facture n° 2026-042" }); edit(b, "Chaise", { text: "Fauteuil" }); assert.deepEqual(brief(all(open(), b)), [["mod", "2026-041", "2026-042"], ["mod", "Chaise", "Fauteuil"]]); });
test("inverse : l'ordre des documents compte", () => { const b = open(); edit(b, "Chaise", { text: "" }); const r = all(open(), b), q = all(b, open()); assert.deepEqual([brief(r), brief(q)], [[["del", "Chaise", ""]], [["add", "", "Chaise"]]]); assert.equal(r.changes[0].at.b.page, 0); });
test("mise en forme seule", () => { const b = open(); edit(b, "Article", { color: "#ff0000", bold: true }); const r = brief(all(open(), b)); assert.equal(r.length, 1, JSON.stringify(r)); assert.equal(r[0][0], "style"); assert.match(r[0][1], /gras.*couleur #000000 → #ff0000/); });
test("dessin et image", () => {
  const b = open(); api.addAnnot({ id: b, page: 0, type: "Square", rect: [350, 500, 450, 560] }); api.addAnnot({ id: b, page: 1, type: "Line", line: [[100, 300], [300, 300]] });
  const r = all(open(), b); assert.deepEqual(brief(r), [["image", "élément ajouté", ""], ["image", "élément ajouté", ""]]); const q = r.changes[0].a[0].r; assert.ok(Math.abs(q[0] - 349) < 8 && Math.abs(q[3] - 561) < 8, q.join());
});
test("trait posé sur un mot inchangé", () => { const b = open(), l = api.lines({ id: b, page: 0 })[0].bbox; api.addAnnot({ id: b, page: 0, type: "Line", line: [[l[0], (l[1] + l[3]) / 2], [l[2], (l[1] + l[3]) / 2]], color: "#ff0000" }); assert.deepEqual(brief(all(open(), b)).map((x) => x[0]), ["image"]); });
test("pages ajoutée, supprimée, déplacée", () => {
  const p = [1, 2, 3, 4].map(() => [para(60), para(50)]), a = make(p);
  assert.deepEqual(brief(all(a, make([p[0], p[1], [para(70)], p[2], p[3]]))), [["add", "", "Page entière"]]);
  assert.deepEqual(brief(all(a, make([p[0], p[2], p[3]]))), [["del", "Page entière", ""]]);
  const r = all(a, make([p[0], p[2], p[3], p[1]])); assert.deepEqual(brief(r), [["move", "Page entière", "Page entière"]]); assert.deepEqual([r.changes[0].a[0].page, r.changes[0].b[0].page], [1, 3]);
});
test("texte décalé et recomposé : seule la vraie différence ressort", () => {
  const ps = Array.from({ length: 9 }, () => para(70)), pages = (x, n) => { const o = []; for (let i = 0; i < x.length; i += n) o.push(x.slice(i, i + n)); return o; };
  const add = para(12), two = [...ps.slice(0, 2), add, ...ps.slice(2)];
  const r = all(make(pages(ps, 4), { foot: true }), make(pages(two, 4), { width: 66, foot: true })); assert.deepEqual(brief(r), [["add", "", add]]);
});
test("paragraphe déplacé", () => { const ps = [para(30), para(30), para(30), para(30)]; const r = all(make([ps]), make([[ps[1], ps[2], ps[3], ps[0]]])); assert.deepEqual(r.changes.map((c) => c.type), ["move"]); });
test("colonnes, césure, apostrophes", () => {
  const L = (x, y, t, w = 200) => ({ r: [x, y, x + w, y + 10], t }); const c = [L(50, 10, "titre", 480), ...[0, 1, 2, 3].flatMap((i) => [L(320, 40 + i * 12, "d" + i), L(50, 40 + i * 12, "g" + i)])];
  assert.equal(order(c).map((l) => l.t).join(" "), "titre g0 g1 g2 g3 d0 d1 d2 d3"); const tab = [0, 1, 2].flatMap((i) => [L(50, i * 20, "a" + i, 40), L(200, i * 20, "b" + i, 40)]); assert.equal(order(tab).map((l) => l.t).join(" "), "a0 b0 a1 b1 a2 b2");
  assert.equal(keyOf("l\u2019eﬃcace"), keyOf("l'efficace")); assert.equal(keyOf("peut-être"), keyOf("peutêtre")); assert.notEqual(keyOf("-5"), keyOf("5"));
});
test("pages numérisées sans texte", () => {
  const scan = (id, page) => { const f = F(`s${page}.png`); fs.writeFileSync(f, new m.PDFDocument(fs.readFileSync(id)).loadPage(page).toPixmap([2, 0, 0, 2, 0, 0], m.ColorSpace.DeviceRGB, false).asPNG()); return f; };
  const b = open(); edit(b, "Chaise", { text: "Table" }); api.save({ id: b, file: F("v2.pdf") }); const one = scan(chrome, 0); fs.renameSync(one, F("o.png")); const r = all(api.fromImages({ files: [F("o.png")] }).id, api.fromImages({ files: [scan(F("v2.pdf"), 0)] }).id);
  assert.deepEqual(brief(r).map((x) => x[0]), ["image"]); assert.deepEqual(r.scans, [1, 1]);
});
test("contrat à deux colonnes, texte inséré : rien que les vrais changements", () => {
  const f = (n) => api.open({ file: fileURLToPath(new URL(`./fixtures/contrat-${n}.pdf`, import.meta.url)).replaceAll("%20", " ") }).id, r = all(f(1), f(2));
  assert.deepEqual(r.changes.map((c) => c.type), ["add", "mod", "mod"], JSON.stringify(brief(r))); assert.match(r.changes[0].after, /^SAUF ACCORD .* DE RÉ.?CEPTION$/); assert.deepEqual([r.changes[1].after, r.changes[2].before, r.changes[2].after], ["soixante jours", "000", "250"]);
});
test("cadre vraiment modifié, texte décalé autour", () => {
  const f = fileURLToPath(new URL("./fixtures/contrat-2.pdf", import.meta.url)).replaceAll("%20", " "), b = api.open({ file: f }).id; api.addAnnot({ id: b, page: 3, type: "Line", line: [[70, 605], [250, 605]], color: "#000000" });
  const r = all(api.open({ file: f.replace("-2.pdf", "-1.pdf") }).id, b); assert.ok(r.changes.some((c) => c.type === "image" && c.a[0].page === 3), JSON.stringify(brief(r)));
});
test("rapport PDF", () => {
  const a = open(), b = open(); edit(b, "Facture", { text: "Facture n° 2026-042" }); api.addAnnot({ id: b, page: 1, type: "Square", rect: [350, 500, 450, 560] }); const r = all(a, b), rep = api.compareReport({ changes: r.changes });
  assert.equal(rep.pages.length, 3); assert.equal(rep.dirty, true); const t = api.text({ id: rep.id }); assert.match(t, /2 différences/); assert.match(t, /– 2026-041/); assert.match(t, /\+ 2026-042/); api.save({ id: rep.id, file: F("rapport.pdf") });
  const none = all(open(), open()); assert.match(api.text({ id: api.compareReport({ changes: none.changes }).id }), /aucune différence/); api.compareEnd(); assert.throws(() => api.compareReport({ changes: [] }), /terminée/);
});
test("gros documents : rapide", () => {
  const p = Array.from({ length: 120 }, () => [para(130), para(130), para(130)]), q = structuredClone(p); q[40][1] = q[40][1].replace(/ \S+ /, " CHANGE "); q.splice(80, 1); const a = make(p), b = make(q), t = Date.now(), r = api.compare({ a, b }), ms = Date.now() - t;
  assert.deepEqual(r.changes.map((c) => c.type).sort(), ["del", "mod"]); console.log(`120 pages, 47 000 mots : ${ms} ms`); assert.ok(ms < 15000);
  const x = Array.from({ length: 30000 }, () => ({ k: String((rnd() * 500) | 0), parts: [{ line: 1 }] })), y = Array.from({ length: 30000 }, () => ({ k: String((rnd() * 500) | 0), parts: [{ line: 1 }] })), t2 = Date.now(); align(x, y); assert.ok(Date.now() - t2 < 5000, "sans rapport : " + (Date.now() - t2));
});
