import { fileURLToPath } from "node:url";
import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import * as m from "mupdf"; import api from "../src/engine.mjs"; import { recognize, stop } from "../src/ocr.mjs";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atelier-ocr-")); const F = (n) => path.join(dir, n);
const chrome = fileURLToPath(new URL("./fixtures/chrome.pdf", import.meta.url)).replaceAll("%20", " ");
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
// Faux scan : page rendue en image, inclinée de `deg`, avec du bruit.
function scan(name, deg = 0) {
  const p = new m.PDFDocument(fs.readFileSync(chrome)).loadPage(0), k = 200 / 72;
  const x = p.toPixmap(m.Matrix.concat(m.Matrix.scale(k, k), m.Matrix.rotate(deg)), m.ColorSpace.DeviceGray, false), a = x.getPixels();
  for (let i = 0; i < a.length; i++) a[i] = Math.max(0, Math.min(255, a[i] * 0.92 + rnd() * 25)); fs.writeFileSync(F(name), x.asJPEG(75)); return F(name);
}
async function ocr(id) { const { pages } = api.ocrPages({ id }); const results = []; for (const page of pages) results.push({ page, lines: await recognize(api.ocrImage({ id, page }), "fra") }); return api.ocrApply({ id, results }); }
test.after(stop);
for (const [n, deg, rot] of [["droit", 0, 0], ["incliné", 1.5, 0], ["pivoté", 0, 90]]) test("scan " + n, async () => {
  const { id } = api.open({ file: scan(n + ".jpg", deg) });
  if (rot) { api.rotate({ id, pages: [0], angle: rot }); const e = api.extract({ id, pages: [0] }); api.rotate({ id: e.id, pages: [0], angle: -rot }); }
  if (rot) api.rotate({ id, pages: [0], angle: -rot + 360 });
  const before = api.render({ id, page: 0, scale: 1 }); const r = await ocr(id); const t = api.text({ id });
  if (n !== "droit") console.log(n, JSON.stringify(t)); else console.log(t);
  assert.ok(r.words > 25); for (const w of ["Facture", "montant total", "euros payable à réception", "justifié", "qualité", "Chaise"]) assert.ok(t.includes(w), w);
  assert.deepEqual(api.render({ id, page: 0, scale: 1 }).data, before.data, "aspect inchangé");
  api.save({ id, file: F(n + ".pdf") }); const o = api.open({ file: F(n + ".pdf") }); assert.equal(api.search({ id: o.id, query: "montant total" }).length, 1); assert.equal(api.ocrPages({ id: o.id }).pages.length, 0);
  const l = api.lines({ id: o.id, page: 0 }); assert.ok(l.every((x) => x.scan)); assert.throws(() => api.editLine({ id: o.id, page: 0, index: 0, original: l[0].text, text: "x" }), /numérisée/);
  if (n === "droit") {
    const q = api.search({ id: o.id, query: "Facture" })[0]; const w = api.render({ id: o.id, page: 0, scale: 1 }); const [x0, y0, x1, , , y2] = q.quads[0];
    let dark = 0; for (let y = y0 | 0; y < y2; y++) for (let x = x0 | 0; x < x1; x++) if (w.data[(y * w.w + x) * 4] < 110) dark++; assert.ok(dark > (x1 - x0) * (y2 - y0) * 0.12, "texte posé sur le mot");
    api.addAnnot({ id: o.id, page: 0, type: "Redact", quads: q.quads }); api.applyRedactions({ id: o.id }); assert.doesNotMatch(api.text({ id: o.id }), /Facture/);
    const k = await recognize(api.ocrImage({ id: o.id, page: 0 }), "fra"); assert.ok(!JSON.stringify(k).includes("Facture"), "pixels supprimés");
  }
});
test("même police réécrite deux fois : tout reste copiable", () => {
  const { id } = api.open({ file: chrome });
  for (const [a, b] of [["Article", "Zébu"], ["Chaise", "Whisky"]]) { const l = api.lines({ id, page: 0 }).find((x) => x.text === a); api.editLine({ id, page: 0, index: l.index, original: a, text: b, fam: "Courier" }); }
  assert.match(api.text({ id }), /Zébu/); assert.match(api.text({ id }), /Whisky/);
});
test("page de peu de texte : pas de seconde reconnaissance", async () => {
  const c = api.open({ file: chrome }); const [f] = api.exportImages({ id: c.id, dir, range: "2", dpi: 200 }).files; const { id } = api.open({ file: f });
  await ocr(id); assert.match(api.text({ id }), /secret/); assert.deepEqual(api.ocrPages({ id }).pages, []);
  const k = api.open({ file: chrome }); assert.deepEqual(api.ocrPages({ id: k.id }).pages, [], "page numérique courte ignorée");
  const s = api.open({ file: f }); api.headerFooter({ id: s.id, text: "Page 7" }); assert.equal(api.ocrPages({ id: s.id }).pages.length, 1); await ocr(s.id); assert.equal(api.search({ id: s.id, query: "Page 7" }).length, 1); assert.match(api.text({ id: s.id }), /secret/);
});
