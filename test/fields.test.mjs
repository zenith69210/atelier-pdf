import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import * as m from "mupdf"; import api from "../src/engine.mjs";
const dir = process.env.ATELIER_OUT || fs.mkdtempSync(path.join(os.tmpdir(), "atelier-f-")); const F = (n) => path.join(dir, n);
const raw = (f) => new m.PDFDocument(fs.readFileSync(f)).saveToBuffer("decompress,ascii").asString();
const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 1.5);
const R = { text: [50, 50, 250, 72], multiline: [50, 90, 250, 150], checkbox: [50, 170, 66, 186], combo: [50, 200, 250, 222] };
function make(rot = 0) {
  const { id } = api.create({ pages: 2 }); if (rot) api.rotate({ id, pages: [0], angle: rot });
  for (const kind in R) api.addField({ id, page: 0, kind, rect: R[kind], ...(kind === "combo" ? { options: ["France", "Côte d'Ivoire"] } : {}) });
  for (const [i, v] of ["Oui", "Peut-être"].entries()) api.addField({ id, page: 0, kind: "radio", name: "Accord", value: v, rect: [50 + i * 40, 240, 66 + i * 40, 256] });
  return id;
}
for (const rot of [0, 90, 180, 270]) test("créer, remplir, enregistrer, relire, page pivotée de " + rot, () => {
  const id = make(rot), f = api.fields({ id, page: 0 });
  assert.deepEqual(f.map((x) => x.kind), ["text", "multiline", "checkbox", "combo", "radio", "radio"]); assert.deepEqual(f.map((x) => x.name), ["Texte1", "Zone1", "Case1", "Liste1", "Accord", "Accord"]);
  Object.values(R).forEach((r, i) => assert.ok(near(f[i].rect, r), f[i].kind + f[i].rect));
  const P = { id, page: 0 }; api.fill({ ...P, index: 0, value: "Été à Noël €" }); api.fill({ ...P, index: 1, value: "ligne 1\nligne 2" }); api.fill({ ...P, index: 2 }); api.fill({ ...P, index: 3, value: "Côte d'Ivoire" }); api.fill({ ...P, index: 4 }); api.fill({ ...P, index: 5 });
  api.save({ id, file: F(`f${rot}.pdf`) }); const o = api.open({ file: F(`f${rot}.pdf`) }); const w = api.widgets({ id: o.id, page: 0 });
  assert.deepEqual(w.slice(0, 5).map((x) => x.value).slice(0, 4), ["Été à Noël €", "ligne 1\nligne 2", "Oui", "Côte d'Ivoire"]); assert.equal(w[5].value, "Peut-etre"); assert.equal(w[4].value, "Peut-etre", "groupe exclusif");
  const img = api.render({ id: o.id, page: 0, scale: 2 });
  const dark = (r) => { let n = 0; for (let y = r[1] * 2 + 5; y < r[3] * 2 - 5; y++) for (let x = r[0] * 2 + 5; x < r[2] * 2 - 5; x++) if (img.data[((y | 0) * img.w + (x | 0)) * 4] < 120) n++; return n; };
  for (const k in R) assert.ok(dark(R[k]) > 20, "visible " + k); assert.ok(dark([50, 240, 66, 256]) < 10); assert.ok(dark([90, 240, 106, 256]) > 20);
  if (process.env.ATELIER_OUT) { const d = new m.PDFDocument(fs.readFileSync(F(`f${rot}.pdf`))); fs.writeFileSync(F(`f${rot}.png`), d.loadPage(0).toPixmap([1.2, 0, 0, 1.2, 0, 0], m.ColorSpace.DeviceRGB, false).asPNG()); }
});
test("propriétés, déplacement, noms, annulation", () => {
  const id = make(), P = { id, page: 0 };
  api.fill({ ...P, index: 2 }); api.updateField({ ...P, index: 0, rect: [100, 300, 300, 330], name: "Nom", label: "Votre nom", required: true, size: 18, maxLen: 20 }); const f = api.fields(P)[0];
  assert.ok(near(f.rect, [100, 300, 300, 330])); assert.deepEqual([f.name, f.label, f.required, f.size, f.maxLen], ["Nom", "Votre nom", true, 18, 20]);
  api.updateField({ ...P, index: 2, rect: [100, 400, 130, 430] }); assert.equal(api.widgets(P)[2].value, "Oui", "reste cochée"); api.updateField({ ...P, index: 3, options: ["A", " B ", "", "A"] }); assert.deepEqual(api.fields(P)[3].options, ["A", "B"]);
  api.updateField({ ...P, index: 4, name: "Choix", value: "Non" }); assert.deepEqual(api.fields(P).slice(4).map((x) => [x.name, x.value]), [["Choix", "Non"], ["Choix", "Peut-etre"]]);
  for (const bad of [{ index: 0, name: "Zone1" }, { index: 0, name: " " }, { index: 0, name: "a.b" }, { index: 3, options: [] }, { index: 5, value: "Non" }, { index: 0, rect: [0, 0, 1, 1] }]) assert.throws(() => api.updateField({ ...P, ...bad }), JSON.stringify(bad));
  assert.throws(() => api.addField({ ...P, kind: "text", name: "Nom", rect: R.text })); assert.throws(() => api.addField({ ...P, kind: "radio", name: "Nom", rect: R.text }));
  while (api.info({ id }).canUndo) api.undo({ id }); assert.equal(api.fields(P).length, 0); while (api.info({ id }).canRedo) api.redo({ id }); assert.equal(api.fields(P).length, 6); assert.equal(api.fields(P)[0].name, "Nom");
});
test("supprimer un champ, sa page ou le caviarder efface sa valeur", () => {
  const fill = () => { const id = make(); api.fill({ id, page: 0, index: 0, value: "SECRET42" }); return id; };
  const gone = (id, n) => { api.save({ id, file: F(n) }); assert.ok(!raw(F(n)).includes("SECRET42"), n); };
  let id = fill(); api.save({ id, file: F("t.pdf") }); assert.ok(raw(F("t.pdf")).includes("SECRET42"), "témoin");
  id = fill(); api.deleteField({ id, page: 0, index: 0 }); assert.equal(api.fields({ id, page: 0 }).length, 5); gone(id, "d1.pdf");
  id = fill(); api.deletePages({ id, pages: [0] }); gone(id, "d2.pdf"); id = fill(); gone(api.extract({ id, pages: [1] }).id, "d3.pdf");
  id = fill(); api.addAnnot({ id, page: 0, type: "Redact", rect: R.text }); api.applyRedactions({ id }); gone(id, "d4.pdf");
  id = make(); api.fill({ id, page: 0, index: 5 }); api.deleteField({ id, page: 0, index: 5 }); assert.equal(api.fields({ id, page: 0 }).length, 5); api.fill({ id, page: 0, index: 4 }); assert.equal(api.widgets({ id, page: 0 })[4].value, "Oui");
});
test("assembler deux formulaires créés ici", () => { const id = make(); api.fill({ id, page: 0, index: 0, value: "un" }); api.save({ id, file: F("m.pdf") }); const r = api.merge({ items: [{ file: F("m.pdf") }, { file: F("m.pdf") }] }); api.fill({ id: r.id, page: 2, index: 0, value: "deux" }); assert.equal(api.widgets({ id: r.id, page: 0 })[0].value, "un"); assert.equal(api.widgets({ id: r.id, page: 2 })[0].value, "deux"); });
