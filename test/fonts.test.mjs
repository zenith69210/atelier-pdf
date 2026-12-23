import { fileURLToPath } from "node:url";
import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import * as m from "mupdf"; import api from "../src/engine.mjs";
const dir = process.env.ATELIER_OUT || fs.mkdtempSync(path.join(os.tmpdir(), "atelier-p-")); const F = (n) => path.join(dir, n);
const chrome = fileURLToPath(new URL("./fixtures/chrome.pdf", import.meta.url)).replaceAll("%20", " ");
const list = api.fonts(), names = list.map((x) => x.name), mac = process.platform === "darwin";
const line = (id, t) => api.lines({ id, page: 0 }).find((x) => x.text.includes(t));
const edit = (id, t, o) => { const l = line(id, t); return api.editLine({ id, page: 0, index: l.index, original: l.text, ...o }); };
test("inventaire", () => { assert.ok(names.length > 20, names.length + " familles"); assert.ok(!names.some((n) => n.startsWith("."))); assert.equal(new Set(names).size, names.length); });
test("la police d'origine installée complète le PDF", { skip: !names.includes("Georgia") }, () => { const { id } = api.open({ file: chrome }); const l = line(id, "montant"); assert.equal(l.installed, "Georgia"); const r = edit(id, "montant", { text: l.text.replace("1 250", "1 987") }); assert.equal(r.fallback, false); assert.match(api.text({ id }), /987 euros/); });
test("changer de police : intégrée, réduite, copiable", () => {
  const { id } = api.open({ file: chrome }); const pick = ["Impact", "Futura", "Arial", "Verdana"].filter((n) => names.includes(n)).slice(0, 2);
  assert.ok(pick.length); pick.forEach((n, i) => { const t = ["Article", "Prix"][i]; const r = edit(id, t, { text: t + " éà", fam: "sys:" + n }); assert.equal(r.fallback, false, n); });
  const s = fs.statSync(chrome).size; api.save({ id, file: F("fam.pdf") }); assert.ok(fs.statSync(F("fam.pdf")).size < s + 60000, "police réduite : " + fs.statSync(F("fam.pdf")).size); const o = api.open({ file: F("fam.pdf") }); assert.match(api.text({ id: o.id }), /Article éà/);
  const l = line(o.id, "Article"); assert.match(l.font, new RegExp(pick[0].slice(0, 4), "i")); assert.equal(edit(o.id, "Article", { text: "Article Zébu" }).fallback, false, "réédition dans la même police");
  assert.throws(() => edit(o.id, "Chaise", { text: "x", fam: "sys:Inexistante" }), /plus disponible/);
});
for (const rot of [0, 90]) test("texte ajouté, police libre, page pivotée de " + rot, () => {
  const { id } = api.create({}); if (rot) api.rotate({ id, pages: [0], angle: rot }); const P = { id, page: 0 }, fam = "sys:" + (names.includes("Futura") ? "Futura" : names.find((n) => /Arial|DejaVu/.test(n)));
  api.addAnnot({ ...P, type: "FreeText", rect: [50, 50, 200, 70], text: "Un texte assez long pour passer à la ligne\nÉté", size: 18, fam, color: "#0000ff" }); let a = api.annots(P)[0]; assert.equal(a.fam, fam); assert.ok(a.rect[3] - a.rect[1] > 60, "cadre agrandi");
  api.updateAnnot({ ...P, index: 0, dx: 30, dy: 40 }); api.updateAnnot({ ...P, index: 0, bold: true, size: 20 }); a = api.annots(P)[0]; assert.deepEqual([a.fam, a.bold, a.size, Math.round(a.rect[0])], [fam, true, 20, 80]);
  const f = F(`ft${rot}.pdf`); api.save({ id, file: f }); const o = api.open({ file: f }); assert.equal(api.annots({ id: o.id, page: 0 })[0].fam, fam); api.flatten({ id: o.id }); assert.match(api.text({ id: o.id }), /Un texte/); assert.match(api.text({ id: o.id }), /Été/); const l = api.lines({ id: o.id, page: 0 })[0]; assert.ok(Math.abs(l.bbox[0] - 82) < 3 && l.bbox[1] > 85 && l.bbox[1] < 105, l.bbox.join());
  if (process.env.ATELIER_OUT) { api.updateAnnot; fs.writeFileSync(F(`ft${rot}.png`), new m.PDFDocument(fs.readFileSync(f)).loadPage(0).toPixmap([1, 0, 0, 1, 0, 0], m.ColorSpace.DeviceRGB, false).asPNG()); }
});
test("toutes les polices installées sont utilisables ou signalées", () => {
  const { id } = api.create({}); const bad = []; let n = 0; const t0 = Date.now();
  for (const f of list) { if (Date.now() - t0 > (process.env.ATELIER_FULL ? 45000 : 3000)) break; n++; try { api.addAnnot({ id, page: 0, type: "FreeText", rect: [10, 10, 300, 40], text: "Aé1", fam: "sys:" + f.name }); } catch (e) { bad.push(f.name + ": " + e.message); } }
  console.log(`${n} familles essayées sur ${list.length}, refusées : ${bad.join(" | ") || "aucune"}`); assert.ok(bad.length <= Math.max(2, n * 0.05));
});
