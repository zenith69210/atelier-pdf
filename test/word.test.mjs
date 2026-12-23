import { fileURLToPath } from "node:url";
import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import zlib from "node:zlib";
import * as m from "mupdf"; import api from "../src/engine.mjs";
const dir = process.env.ATELIER_OUT || fs.mkdtempSync(path.join(os.tmpdir(), "atelier-w-")), F = (n) => path.join(dir, n), fix = (n) => fileURLToPath(new URL("./fixtures/" + n, import.meta.url)).replaceAll("%20", " ");
function unzip(file) { // lit le répertoire central
  const b = fs.readFileSync(file), out = {}, e = b.lastIndexOf(Buffer.from([80, 75, 5, 6])); let at = b.readUInt32LE(e + 16);
  for (let i = 0; i < b.readUInt16LE(e + 10); i++) { const n = b.readUInt16LE(at + 28), name = b.toString("utf8", at + 46, at + 46 + n), o = b.readUInt32LE(at + 42), z = b.readUInt32LE(at + 20), s = o + 30 + b.readUInt16LE(o + 26) + b.readUInt16LE(o + 28), raw = zlib.inflateRawSync(b.subarray(s, s + z)); assert.equal(zlib.crc32(raw), b.readUInt32LE(at + 16)); out[name] = /\.(xml|rels)$/.test(name) ? raw.toString() : raw; at += 46 + n + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32); }
  return out;
}
const un = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const paras = (x) => [...x.matchAll(/<w:p>(.*?)<\/w:p>/gs)].map((q) => ({ x: q[1], t: un(q[1].replace(/<w:tab\/>/g, "\t").replace(/<w:instrText.*?<\/w:instrText>/g, "").replace(/<[^>]+>/g, "")) }));
let n = 0; const conv = (id, o = {}) => { const file = F(`w${++n}.docx`), r = api.exportWord({ id, file, ...o }), z = unzip(file); return { r, z, doc: z["word/document.xml"], ps: paras(z["word/document.xml"]) }; };
const open = (f, password) => api.open({ file: fix(f), password }).id;
// Page faite de lignes [texte, x, y, taille] et de tracés bruts.
const make = (pages) => { const d = new m.PDFDocument(), f = d.addSimpleFont(new m.Font("Helvetica"), "Latin"); for (const [ls, raw = "", rot = 0] of pages) d.insertPage(-1, d.addPage([0, 0, 595, 842], rot, { Font: { F: f } }, raw + "\nBT " + ls.map(([t, x, y, s = 11]) => `/F ${s} Tf 1 0 0 1 ${x} ${y} Tm (${t.replace(/[()\\]/g, "\\$&")}) Tj`).join("\n") + " ET")); const file = F(`s${++n}.pdf`); fs.writeFileSync(file, d.saveToBuffer("").asUint8Array()); return api.open({ file }).id; };
const riche = conv(open("riche.pdf")), P = (t) => riche.ps.find((p) => p.t.includes(t));

test("titres, paragraphes justifiés et styles", () => {
  assert.match(P("Rapport d'activité").x, /Heading1.*w:val="0B5394"/i); assert.match(P("1. Objectifs").x, /Heading2/); assert.match(P("Document de synthèse").x, /w:jc w:val="center"/);
  const j = riche.ps.find((p) => p.t.startsWith("Le présent") && p.t.length > 500); assert.match(j.x, /w:jc w:val="both"/);
  const s = P("Un texte avec du").x, has = (t, tag) => assert.match(s, new RegExp(`<w:rPr>(?:(?!</w:rPr>).)*${tag}(?:(?!</w:rPr>).)*</w:rPr><w:t[^>]*>${t}<`));
  has("gras", "<w:b/>"); has("italique", "<w:i/>"); has("souligné", '<w:u w:val="single"/>'); has("barré", "<w:strike/>"); has("couleur", 'w:color w:val="CC0000"'.toLowerCase().replace("cc0000", "[cC]{2}0000")); assert.match(s, /superscript"\/><\/w:rPr><w:t[^>]*>2</); assert.match(s, /subscript"\/><\/w:rPr><w:t[^>]*>2</);
  assert.match(riche.z["word/_rels/document.xml.rels"], /Target="https:\/\/example.com\/a\?b=1&amp;c=2" TargetMode="External"/); assert.match(s, /<w:hyperlink r:id/);
});
test("listes, tableaux, images et colonnes", () => {
  assert.equal((riche.doc.match(/<w:numPr>/g) || []).length, 4); assert.match(P("Étape trois").x, /w:hanging/); assert.match(riche.z["word/numbering.xml"], /lvlText w:val="•"/);
  assert.equal(riche.r.tables, 5); assert.match(riche.doc, /w:gridSpan w:val="2"/); assert.match(riche.doc, /w:shd w:val="clear" w:color="auto" w:fill="0B5394"/i); assert.match(riche.doc, /w:fill="eeeeee"/i);
  assert.equal(Object.keys(riche.z).filter((k) => k.startsWith("word/media/")).length, 2); assert.equal(P("2022"), undefined, "légendes du graphique dans l'image");
  assert.match(riche.doc, /<w:cols w:num="2"/); assert.match(riche.doc, /w:br w:type="column"/); assert.ok(!riche.ps.some((p) => p.t.includes("\t") && p.t.includes("présent")));
});
test("en-tête et pied de page deviennent ceux de Word", () => {
  assert.match(riche.z["word/header1.xml"], /Rapport confidentiel/); assert.match(riche.z["word/footer1.xml"], / PAGE .* NUMPAGES /s); assert.equal(P("Rapport confidentiel"), undefined); assert.equal(P("Page 1"), undefined);
});
test("contrat en colonnes : aucun mot perdu, césures recollées", () => {
  for (const mode of ["pages", "flow"]) { const id = open("contrat-1.pdf"), { ps } = conv(id, { mode }), clean = (t) => t.replace(/\d+ ?\/ ?4\s/g, "").replace(/[\s\u2010\u00ad-]/g, ""), sort = (t) => [...clean(t)].sort().join("");
    const src = api.text({ id }), got = ps.map((p) => p.t).join(" "); assert.ok(Math.abs(sort(src).length - sort(got).length) <= 12, `${sort(src).length} ${sort(got).length}`); assert.ok(!/\p{L}- \p{L}/u.test(got)); assert.ok(got.includes("peut-être") && !/peutêtre|cidessous|\b(presta-taire|indéter-minée)/.test(got)); }
});
test("texte continu : pas de saut de page, paragraphe réuni", () => {
  const a = conv(open("riche.pdf"), { mode: "flow" }); assert.ok(!/pageBreakBefore|w:type="column"/.test(a.doc)); const b = conv(open("contrat-1.pdf")); assert.ok(a.ps.filter((p) => p.t.startsWith("facturation")).length === 0); assert.ok(b.ps.length > conv(open("contrat-1.pdf"), { mode: "flow" }).ps.length);
});
test("choix des pages", () => { const a = conv(open("contrat-1.pdf"), { range: "2" }); assert.equal(a.r.pages, 1); assert.ok(!a.ps.some((p) => p.t.includes("Contrat de prestation"))); assert.throws(() => conv(open("contrat-1.pdf"), { range: "99" })); });
test("caractères spéciaux et page vide", () => { const a = conv(make([[[["A < B & \"C\" > D", 60, 700]]], [[]]])); assert.ok(a.ps.some((p) => p.t === 'A < B & "C" > D')); assert.ok(!/[\u0000-\u0008]/.test(a.doc)); });
test("factures : libellé et montant à droite sur la même ligne", () => { const a = conv(make([[[["Texte courant sur toute la largeur de la page pour situer la marge de droite du document", 60, 760], ["Total", 60, 700], ["450,00", 480, 700]]]])); assert.ok(a.ps.some((p) => p.t === "Total\t450,00")); });
test("page tournée : texte à l'endroit", () => { const d = new m.PDFDocument(fs.readFileSync(fix("chrome.pdf"))); d.loadPage(0).getObject().put("Rotate", 90); const file = F("rot.pdf"); fs.writeFileSync(file, d.saveToBuffer("").asUint8Array()); const a = conv(api.open({ file }).id); assert.ok(a.ps.some((p) => p.t.includes("Facture"))); });
test("valeurs de formulaire et annotations reprises, document intact", () => {
  const id = make([[[["Nom", 60, 700]]]]); api.addAnnot({ id, page: 0, type: "FreeText", rect: [200, 300, 400, 330], text: "Remarque ajoutée" }); const before = api.text({ id }), a = conv(id); assert.ok(a.ps.some((p) => p.t.includes("Remarque ajoutée")), JSON.stringify(a.ps.map((p) => p.t))); assert.equal(api.text({ id }), before);
});
test("scan sans texte : page en image, signalée", () => {
  const d = new m.PDFDocument(), px = new m.Pixmap(m.ColorSpace.DeviceRGB, [0, 0, 300, 420], false); px.clear(200); const im = d.addImage(new m.Image(px)); d.insertPage(-1, d.addPage([0, 0, 595, 842], 0, { XObject: { I: im } }, "q 595 0 0 842 0 0 cm /I Do Q")); const file = F("scan.pdf"); fs.writeFileSync(file, d.saveToBuffer("").asUint8Array()); const id = api.open({ file }).id;
  assert.equal(api.scanPages({ id }), 1); const a = conv(id); assert.equal(a.r.scans, 1); assert.equal(a.r.images, 1);
});
test("extraction interdite : refus clair", () => {
  const d = new m.PDFDocument(fs.readFileSync(fix("chrome.pdf"))), file = F("verrou.pdf"); fs.writeFileSync(file, d.saveToBuffer("encrypt=aes-256,owner-password=x,permissions=-3904").asUint8Array()); const id = api.open({ file }).id; assert.throws(() => conv(id), /interdit/);
});
