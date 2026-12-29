import { fileURLToPath } from "node:url";
import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import * as m from "mupdf"; import api, { parseRange } from "../src/engine.mjs";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atelier-")); const F = (n) => path.join(dir, n);
const chrome = fileURLToPath(new URL("./fixtures/chrome.pdf", import.meta.url)).replaceAll("%20", " ");
const txt = (id) => api.text({ id });
const px = (id, page = 0, scale = 1) => api.render({ id, page, scale });
const diffPx = (a, b) => { let n = 0; for (let i = 0; i < a.data.length; i += 4) if (Math.abs(a.data[i] - b.data[i]) > 60) n++; return n; };
// Relecture indépendante du fichier enregistré.
const reopen = (id, name) => { api.save({ id, file: F(name) }); return api.open({ file: F(name) }); };
function png(name, w = 300, h = 200, col = 120) { const p = new m.Pixmap(m.ColorSpace.DeviceRGB, [0, 0, w, h], false); p.clear(col); fs.writeFileSync(F(name), p.asPNG()); return F(name); }
function formPdf(name) {
  const d = new m.PDFDocument(); const f = d.addSimpleFont(new m.Font("Helvetica"));
  for (let i = 0; i < 2; i++) d.insertPage(-1, d.addPage([0, 0, 400, 400], 0, { Font: { F: f } }, `BT /F 20 Tf 50 350 Td (Formulaire ${i + 1}) Tj ET`));
  const mk = (t, y, extra) => d.addObject({ Type: "Annot", Subtype: "Widget", Rect: [50, y, 250, y + 25], F: 4, T: d.newString(t), DA: d.newString("/Helv 12 Tf 0 g"), P: d.findPage(0), ...extra });
  const nom = mk("nom", 300, { FT: "Tx" });
  const on = d.addStream("0 0 25 25 re f", { Type: "XObject", Subtype: "Form", BBox: [0, 0, 25, 25] }), off = d.addStream("", { Type: "XObject", Subtype: "Form", BBox: [0, 0, 25, 25] });
  const cb = mk("ok", 250, { FT: "Btn", Rect: [50, 250, 75, 275], AS: "Off", V: "Off", AP: { N: { Yes: on, Off: off } } });
  const ch = mk("pays", 200, { FT: "Ch", Ff: 131072, Opt: [d.newString("France"), d.newString("Italie")] });
  d.findPage(0).put("Annots", [nom, cb, ch]);
  d.getTrailer().get("Root").put("AcroForm", d.addObject({ Fields: [nom, cb, ch], DR: { Font: { Helv: f } }, DA: d.newString("/Helv 12 Tf 0 g") }));
  fs.writeFileSync(F(name), d.saveToBuffer("").asUint8Array()); return F(name);
}

test("plages", () => { assert.deepEqual(parseRange("1-3, 5,8-", 9), [0, 1, 2, 4, 7, 8]); assert.throws(() => parseRange("4-2", 9)); assert.throws(() => parseRange("10", 9)); assert.throws(() => parseRange("x", 9)); });

test("modifier du texte : police conservée, voisin intact, ancien texte absent du fichier", () => {
  const { id } = api.open({ file: chrome });
  const l = api.lines({ id, page: 0 }).find((x) => x.text.includes("montant")); const a = px(id, 0, 2);
  const r = api.editLine({ id, page: 0, index: l.index, original: l.text, text: l.text.replace("250", "520") });
  assert.equal(r.fallback, false); assert.match(txt(id), /1.520 euros payable/); assert.ok(diffPx(a, px(id, 0, 2)) < 600);
  api.undo({ id }); assert.equal(diffPx(a, px(id, 0, 2)), 0); assert.equal(api.info({ id }).dirty, false); api.redo({ id }); assert.equal(api.info({ id }).dirty, true);
  const j = api.lines({ id, page: 0 }).find((x) => x.text.startsWith("Un paragraphe")); api.editLine({ id, page: 0, index: j.index, original: j.text, text: "Zut " + j.text + " Жё €" });
  const o = reopen(id, "t.pdf"); const t = txt(o.id); assert.match(t, /1.520 euros/); assert.doesNotMatch(t, /250/); assert.match(t, /Zut Un paragraphe/); assert.match(t, /Жё/); assert.match(t, /Facture n° 2026-041/);
  const h = api.lines({ id: o.id, page: 0 }).find((x) => x.text.startsWith("Facture"));
  api.editLine({ id: o.id, page: 0, index: h.index, original: h.text, text: "Devis", size: 40, color: "#ff0000", dx: 20, dy: 5 });
  const h2 = api.lines({ id: o.id, page: 0 }).find((x) => x.text === "Devis"); assert.equal(h2.size, 40); assert.equal(h2.color, "#ff0000");
  api.editLine({ id: o.id, page: 0, index: h2.index, original: "Devis", text: "" }); assert.doesNotMatch(txt(o.id), /Devis/);
});
test("modifier du texte sur page pivotée", () => { const { id } = api.open({ file: chrome }); api.rotate({ id, pages: [0], angle: 90 }); const l = api.lines({ id, page: 0 }).find((x) => x.text === "Chaise"); api.editLine({ id, page: 0, index: l.index, original: l.text, text: "Chaises" }); const n = api.lines({ id, page: 0 }).find((x) => x.text === "Chaises"); assert.ok(n); assert.ok(Math.abs(n.bbox[0] - l.bbox[0]) < 2 && Math.abs(n.bbox[1] - l.bbox[1]) < 2); });
test("pages : ordre, rotation, suppression, copie, vierge, annulation", () => {
  const { id } = api.open({ file: chrome }); const t0 = txt(id);
  api.duplicate({ id, pages: [0] }); api.insertBlank({ id, at: 1 }); assert.equal(api.info({ id }).pages.length, 4);
  const l = api.lines({ id, page: 2 }).find((x) => x.text === "Chaise"); api.editLine({ id, page: 2, index: l.index, original: l.text, text: "Table" });
  assert.ok(api.lines({ id, page: 0 }).some((x) => x.text === "Chaise"), "original intact");
  api.reorder({ id, order: [3, 0, 1, 2] }); assert.match(txt(id), /^Deuxième/); api.deletePages({ id, pages: [0, 2] }); assert.equal(api.info({ id }).pages.length, 2);
  assert.throws(() => api.deletePages({ id, pages: [0, 1] }));
  while (api.info({ id }).canUndo) api.undo({ id }); assert.equal(txt(id), t0); assert.equal(api.info({ id }).dirty, false);
});
test("assembler : formulaires, annotations, liens, signets, images", () => {
  const f = formPdf("f.pdf"); const c = api.open({ file: chrome }); api.addAnnot({ id: c.id, page: 0, type: "FreeText", rect: [50, 600, 250, 640], text: "Note libre" }); api.save({ id: c.id, file: F("c.pdf") });
  const r = api.merge({ items: [{ file: f }, { file: f }, { file: F("c.pdf") }, { file: png("i.png") }, { file: chrome, range: "2" }] });
  assert.equal(r.pages.length, 8);
  api.fill({ id: r.id, page: 0, index: 0, value: "Durand" }); api.fill({ id: r.id, page: 0, index: 1 }); api.fill({ id: r.id, page: 0, index: 2, value: "Italie" });
  const o = reopen(r.id, "m.pdf"); const w = api.widgets({ id: o.id, page: 0 }), w2 = api.widgets({ id: o.id, page: 2 });
  assert.equal(w[0].value, "Durand"); assert.equal(w[1].value, "Yes"); assert.equal(w[2].value, "Italie"); assert.equal(w2[0].value, ""); assert.notEqual(w2[0].name, w[0].name);
  assert.equal(api.annots({ id: o.id, page: 4 })[0].contents, "Note libre"); assert.deepEqual(api.outline({ id: o.id }).map((x) => x.page), [0, 2, 4, 6, 7]);
  const d = new m.PDFDocument(fs.readFileSync(F("m.pdf"))); const L = d.loadPage(4).getLinks(); assert.equal(L.length, 2); assert.ok(L.some((l) => l.getURI() === "https://example.com/")); assert.ok(L.some((l) => !l.isExternal() && d.resolveLink(l) === 5));
  api.insertFile({ id: o.id, at: 1, file: chrome, range: "2" }); assert.equal(api.info({ id: o.id }).pages.length, 9); api.undo({ id: o.id }); assert.equal(api.info({ id: o.id }).pages.length, 8);
  const x = api.extract({ id: o.id, pages: [4, 5] }); assert.equal(x.pages.length, 2);
  assert.equal(api.split({ id: o.id, dir, every: 3 }).files.length, 3); assert.equal(api.split({ id: o.id, dir, ranges: "1-2;5" }).files.length, 2);
});
test("caviardage : données réellement supprimées", () => {
  const { id } = api.open({ file: chrome }); const q = api.search({ id, query: "ABC123" }); assert.equal(q.length, 1);
  api.addAnnot({ id, page: 1, type: "Redact", quads: q[0].quads }); assert.equal(api.redactCount({ id }), 1);
  api.addAnnot({ id, page: 1, type: "FreeText", rect: [0, 0, 300, 100], text: "ABC123 bis" }); assert.equal(api.applyRedactions({ id }), 1);
  const o = reopen(id, "r.pdf"); assert.doesNotMatch(txt(o.id), /ABC123/); assert.match(txt(o.id), /secret/);
  const raw = new m.PDFDocument(fs.readFileSync(F("r.pdf"))).saveToBuffer("decompress,ascii").asString(); assert.ok(!raw.includes("ABC123"));
  assert.throws(() => api.applyRedactions({ id }));
});
test("annotations : ajout, déplacement, suppression, aplatissement", () => {
  const { id } = api.create({}); const P = { id, page: 0 }; const base = px(id);
  api.addAnnot({ ...P, type: "Square", rect: [50, 50, 100, 100] }); api.addAnnot({ ...P, type: "Circle", rect: [150, 50, 200, 100] }); api.addAnnot({ ...P, type: "Line", line: [[50, 150], [200, 150]], arrow: true });
  api.addAnnot({ ...P, type: "Ink", ink: [[[50, 200], [90, 240], [120, 200]]] }); api.addAnnot({ ...P, type: "Stamp", file: png("s.png"), rect: [300, 300, 400, 400] }); api.addAnnot({ ...P, type: "Text", rect: [10, 10], text: "commentaire" }); api.addAnnot({ ...P, type: "FreeText", rect: [50, 400, 300, 440], text: "Été à Noël €", size: 20 });
  const a = api.annots(P); assert.equal(a.length, 7); assert.ok(a.every((x) => x.movable));
  for (const x of a) api.updateAnnot({ ...P, index: x.index, dx: 10, dy: 5 }); const b = api.annots(P); a.forEach((x, i) => assert.ok(Math.abs(b[i].rect[0] - x.rect[0] - 10) < 1.5, x.type + x.rect + "/" + b[i].rect));
  api.updateAnnot({ ...P, index: 6, text: "Changé", size: 30, color: "#00ff00" }); assert.equal(api.annots(P)[6].size, 30); assert.ok(diffPx(base, px(id)) > 500);
  api.deleteAnnot({ ...P, index: 5 }); assert.equal(api.annots(P).length, 6); const v = px(id); api.flatten({ id }); assert.equal(api.annots(P).length, 0); assert.ok(diffPx(v, px(id)) < 50);
});
test("mots de passe et droits", () => {
  let { id } = api.open({ file: chrome }); api.setSecurity({ id, user: "lire", owner: "maitre", copy: false, edit: false }); assert.equal(api.info({ id }).dirty, true); api.save({ id, file: F("p.pdf") });
  assert.equal(api.open({ file: F("p.pdf") }).needsPassword, true); assert.equal(api.open({ file: F("p.pdf"), password: "non" }).wrong, true);
  const u = api.open({ file: F("p.pdf"), password: "lire" }); assert.equal(u.readOnly, true); assert.throws(() => txt(u.id)); assert.throws(() => api.rotate({ id: u.id, pages: [0], angle: 90 })); assert.throws(() => api.unlock({ id: u.id, password: "lire" }));
  assert.equal(api.unlock({ id: u.id, password: "maitre" }).readOnly, false); api.rotate({ id: u.id, pages: [0], angle: 90 }); api.save({ id: u.id, file: F("p.pdf") }); assert.equal(api.open({ file: F("p.pdf") }).needsPassword, true); assert.equal(api.open({ file: F("p.pdf"), password: "lire" }).readOnly, true);
  api.setSecurity({ id: u.id, remove: true }); api.save({ id: u.id, file: F("p2.pdf") }); assert.ok(api.open({ file: F("p2.pdf") }).id);
  const z = api.open({ file: chrome }); api.setSecurity({ id: z.id, owner: "maitre", print: false }); api.save({ id: z.id, file: F("p3.pdf") }); const y = api.open({ file: F("p3.pdf") }); assert.ok(y.id);
});
test("habillage, propriétés, exports, compression", () => {
  const { id } = api.open({ file: chrome }); api.headerFooter({ id, text: "Page {page} / {total}" }); assert.match(txt(id), /Page 2 \/ 2/); api.watermark({ id, text: "CONFIDENTIEL" }); assert.match(txt(id), /CONFIDENTIEL/);
  api.setMeta({ id, meta: { title: "Été", author: "Moi" } }); const o = reopen(id, "h.pdf"); assert.equal(api.getMeta({ id: o.id }).title, "Été");
  assert.equal(api.exportImages({ id, dir }).files.length, 2); api.exportText({ id, file: F("x.txt") }); assert.match(fs.readFileSync(F("x.txt"), "utf8"), /Chaise/);
  const p = new m.Pixmap(m.ColorSpace.DeviceRGB, [0, 0, 2400, 1800], false); const a = p.getPixels(); for (let i = 0; i < a.length; i++) a[i] = ((i / 7200 / 8) | 0) % 200 + Math.random() * 40; fs.writeFileSync(F("big.png"), p.asPNG());
  const g = api.fromImages({ files: [F("big.png")] }); const v = px(g.id); const r = api.compress({ id: g.id, file: F("small.pdf") }); assert.ok(r.after < r.before / 4, JSON.stringify(r)); const s = api.open({ file: F("small.pdf") }); assert.ok(diffPx(v, px(s.id)) < 5000);
});
test("images existantes : suppression, remplacement", () => {
  const { id } = api.fromImages({ files: [png("k.png")] }); assert.equal(api.images({ id, page: 0 }).length, 1);
  api.editImage({ id, page: 0, index: 0, file: png("k2.png", 100, 100, 10) }); assert.equal(api.annots({ id, page: 0 }).length, 1); assert.equal(px(id, 0).data[4 * 20], 255); api.undo({ id }); api.editImage({ id, page: 0, index: 0 }); assert.equal(api.images({ id, page: 0 }).length, 0);
});
test("fichiers invalides", () => { fs.writeFileSync(F("bad.pdf"), "rien"); assert.throws(() => api.open({ file: F("bad.pdf") })); assert.throws(() => api.open({ file: F("bad.xyz") })); });

const riche = fileURLToPath(new URL("./fixtures/riche.pdf", import.meta.url));
const moves = (bs, o) => bs.flatMap((b) => b.lines.map((l) => ({ index: l.index, original: l.text, ...o })));
const blk = (P, s) => api.blocks(P).find((b) => b.text.includes(s));
test("blocs : regroupement comme dans Acrobat", () => {
  const { id } = api.open({ file: riche }), P = { id, page: 0 };
  assert.equal(blk(P, "Client Martin").text, "Client Martin\n4 avenue Foch\n75016 Paris"); // adresse : retours conservés, colonnes séparées
  const j = blk(P, "Le présent document décrit"); assert.equal(j.lines.length, 8); assert.equal(j.align, "justify"); assert.ok(!j.text.includes("\n"));
  assert.equal(blk(P, "Audit complet").text, "Audit complet"); // cellule de tableau
  assert.equal(blk(P, "À noter").bold, false);
});
test("blocs : déplacer garde le dessin, déplace le lien, s'annule en une fois", () => {
  const { id } = api.open({ file: riche }), P = { id, page: 0 }, base = px(id);
  api.arrange({ ...P, lines: moves(api.blocks(P), {}) }); assert.ok(diffPx(base, px(id)) < 40); api.undo({ id });
  const b = blk(P, "lien vers le site"), l0 = api.links(P).find((l) => l.rect ? l.rect[1] > b.bbox[1] - 2 && l.rect[3] < b.bbox[3] + 2 : false);
  api.arrange({ ...P, lines: moves([b], { dx: 5, dy: 30 }) }); const c = blk(P, "lien vers le site");
  assert.ok(Math.abs(c.bbox[3] - b.bbox[3] - 30) < 0.5 && Math.abs(c.bbox[0] - b.bbox[0] - 5) < 0.5);
  if (l0) assert.ok(api.links(P).some((l) => Math.abs(l.rect[1] - l0.rect[1] - 30) < 1)); else assert.fail("lien introuvable");
  api.undo({ id }); assert.equal(diffPx(base, px(id)), 0);
  api.arrange({ ...P, lines: moves([b], { dy: 30 }) }); const o = reopen(id, "lien.pdf"); assert.ok(Math.abs(api.links({ id: o.id, page: 0 })[0].rect[1] - l0.rect[1] - 30) < 1); // aussi dans le fichier relu
  api.arrange({ ...P, lines: moves([blk(P, "lien vers le site")], { remove: true }) }); assert.equal(api.links(P).length, 0); assert.ok(!txt(id).includes("lien vers le site")); assert.ok(txt(id).includes("Objectifs"));
  assert.throws(() => api.arrange({ ...P, lines: [{ index: 0, original: "autre" }] }), /changé/);
});
test("blocs : réécrire, élargir, aligner", () => {
  const { id } = api.open({ file: riche }), P = { id, page: 0 }, n = blk(P, "À noter"), g = (o) => { const b = blk(P, "À noter"); return api.editBlock({ ...P, index: b.index, original: b.text, ...o }); };
  assert.equal(g({ width: (n.bbox[2] - n.bbox[0]) * 0.7 }).rows > 3, true); assert.equal(blk(P, "À noter").text, n.text); api.undo({ id });
  g({ align: "right" }); const r = blk(P, "À noter"); assert.ok(r.lines.every((l) => Math.abs(l.bbox[2] - n.bbox[2]) < 1.5)); api.undo({ id });
  g({ text: n.text.replace("facturation", "paiement échelonné ") }); const o = reopen(id, "bloc.pdf"); assert.match(txt(o.id), /paiement échelonné/); assert.match(txt(o.id), /À noter/);
});
test("blocs : page pivotée et image déplacée", () => {
  const a = api.open({ file: riche }); api.rotate({ id: a.id, pages: [0], angle: 90 }); const v = px(a.id);
  api.arrange({ id: a.id, page: 0, lines: moves(api.blocks({ id: a.id, page: 0 }), {}) }); assert.ok(diffPx(v, px(a.id)) < 40);
  const P = { id: api.open({ file: riche }).id, page: 1 }, w = px(P.id, 1), [im] = api.images(P);
  api.arrange({ ...P, images: [{ index: 0, rect: im }] }); assert.ok(diffPx(w, px(P.id, 1)) < 60); api.undo({ id: P.id });
  const to = [im[0] + 20, im[1] + 10, im[0] + 20 + (im[2] - im[0]) / 2, im[1] + 10 + (im[3] - im[1]) / 2]; api.arrange({ ...P, images: [{ index: 0, rect: to }] });
  const got = api.images(P); assert.equal(got.length, 1); assert.ok(got[0].every((x, k) => Math.abs(x - to[k]) < 1), String(got[0]));
  const o = reopen(P.id, "im.pdf"); assert.equal(api.images({ id: o.id, page: 1 }).length, 1);
});
test("image ajoutée, annulée puis ajoutée à nouveau : visible", () => {
  const { id } = api.open({ file: chrome }), base = px(id), f = png("re.png", 80, 80, 10), add = () => api.addAnnot({ id, page: 0, type: "Stamp", rect: [300, 20, 380, 100], file: f });
  add(); const first = px(id); assert.ok(diffPx(base, first) > 1000); api.undo({ id }); assert.equal(diffPx(base, px(id)), 0); add(); assert.ok(diffPx(first, px(id)) < 20);
  const o = reopen(id, "re.pdf"); assert.ok(diffPx(first, px(o.id)) < 20);
});
test("blocs : poser un texte sur un autre puis le retirer n'abîme rien", () => {
  const { id } = api.open({ file: riche }), P = { id, page: 0 }, base = px(id), a = blk(P, "Un texte avec du"), u = blk(P, "Le présent document décrit"), dy = u.bbox[1] - a.bbox[1] + 3;
  api.arrange({ ...P, lines: moves([a], { dy }) });
  const now = api.lines(P).filter((l) => a.lines.some((x) => x.text === l.text)); assert.equal(now.length, a.lines.length);
  api.arrange({ ...P, lines: now.map((l) => ({ index: l.index, original: l.text, dy: -dy })) });
  assert.ok(diffPx(base, px(id)) < 40, String(diffPx(base, px(id)))); assert.equal(blk(P, "Le présent document décrit").text, u.text);
});
