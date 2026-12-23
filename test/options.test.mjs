import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { fileURLToPath } from "node:url";
import api from "../src/engine.mjs"; import * as m from "mupdf";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opt-")), fix = (f) => fileURLToPath(new URL("./fixtures/" + f, import.meta.url)), at = (f) => path.join(dir, f);
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const open = (f = "riche.pdf") => api.open({ file: fix(f) }).id;
const text = (id) => api.text({ id });

test("recadrer : taille réduite, sens respecté après rotation, retour à l'original", () => {
  const id = open(); const a = api.info({ id }).pages[0]; api.crop({ id, range: "1", left: 10, top: 20, right: 0, bottom: 0 }); let b = api.info({ id }).pages; assert.ok(Math.abs(a.w - b[0].w - 28.35) < 0.1 && Math.abs(a.h - b[0].h - 56.7) < 0.1); assert.equal(b[1].h, a.h);
  api.rotate({ id, pages: [1], angle: 90 }); api.crop({ id, range: "2", left: 10, top: 0, right: 0, bottom: 0 }); b = api.info({ id }).pages; assert.ok(Math.abs(b[1].w - (a.h - 28.35)) < 0.1 && Math.abs(b[1].h - a.w) < 0.1);
  assert.throws(() => api.crop({ id, left: 300 }), /ne laissent rien/); api.crop({ id, reset: true }); assert.ok(Math.abs(api.info({ id }).pages[0].w - a.w) < 0.1); api.undo({ id }); assert.ok(api.info({ id }).pages[0].w < a.w - 20);
});
test("signets : ajouter, renommer, supprimer, créer depuis les titres", () => {
  const id = api.create({ pages: 3 }).id; api.addBookmark({ id, title: "Un", page: 0 }); api.addBookmark({ id, title: "Trois", page: 2 }); let o = api.outline({ id }); assert.deepEqual(o.map((x) => [x.title, x.page]), [["Un", 0], ["Trois", 2]]);
  api.editBookmark({ id, path: [1], title: "Fin" }); api.deleteBookmark({ id, path: [0] }); assert.deepEqual(api.outline({ id }).map((x) => [x.title, x.page]), [["Fin", 2]]);
  const r = open(); api.autoBookmarks({ id: r }); o = JSON.stringify(api.outline({ id: r })); for (const t of ["Rapport d'activité 2026", "Objectifs", "Conditions"]) assert.ok(o.includes(t), t);
  const first = api.outline({ id: r })[0]; assert.ok(first.children.length >= 3); api.editBookmark({ id: r, path: first.children[1].path, title: "Modifié" }); assert.equal(api.outline({ id: r })[0].children[1].title, "Modifié"); api.undo({ id: r }); assert.notEqual(api.outline({ id: r })[0].children[1].title, "Modifié");
});
test("liens : adresse, courriel, page ; adresses dangereuses refusées", () => {
  const id = api.create({ pages: 2 }).id; api.addLink({ id, page: 0, rect: [10, 10, 60, 30], uri: "www.exemple.fr" }); api.addLink({ id, page: 0, rect: [10, 40, 60, 60], uri: "a@b.fr" }); api.addLink({ id, page: 0, rect: [10, 70, 60, 90], target: 1 });
  let l = api.links({ id, page: 0 }); assert.deepEqual(l.map((x) => x.uri ?? x.page), ["https://www.exemple.fr", "mailto:a@b.fr", 1]); assert.ok(Math.abs(l[0].rect[1] - 10) < 0.1); for (const u of ["javascript:alert(1)", "file:///etc/passwd"]) assert.throws(() => api.addLink({ id, page: 0, rect: [0, 0, 9, 9], uri: u }), /incorrecte/);
  api.deleteLink({ id, page: 0, index: 0 }); assert.equal(api.links({ id, page: 0 }).length, 2);
});
test("pièces jointes : ajoutées, relues à l'identique après enregistrement, supprimées", () => {
  const id = open(), f = at("données é.csv"); fs.writeFileSync(f, "a;b\n1;2"); api.attach({ id, files: [f, f] }); assert.equal(api.attachments({ id }).length, 2); api.save({ id, file: at("pj.pdf") }); const b = api.open({ file: at("pj.pdf") }).id, l = api.attachments({ id: b }); assert.equal(l[0].name, "données é.csv"); api.saveAttachment({ id: b, key: l[0].key, file: at("out.csv") }); assert.equal(fs.readFileSync(at("out.csv"), "utf8"), "a;b\n1;2"); api.detach({ id: b, key: l[0].key }); assert.equal(api.attachments({ id: b }).length, 1);
});
const page = (lines) => { const id = api.create({}).id; lines.forEach((t, i) => api.addAnnot({ id, page: 0, type: "FreeText", rect: [40, 40 + i * 30, 560, 60 + i * 30], text: t, size: 12 })); api.flatten({ id }); return id; };
test("rechercher et caviarder : données personnelles supprimées pour de bon, le reste intact", () => {
  const id = page(["Contact : jean.dupont@exemple.fr ou 06 12 34 56 78 merci", "IBAN FR14 2004 1010 0505 0001 3M02 606 ok", "Faux IBAN FR14 2004 1010 0505 0001 3M02 607 garde", "Carte 4539 1488 0343 6467 fin", "Commande 1234 5678 9012 3456 garde", "Monsieur Édouard habite ici"]);
  const r = api.markPrivate({ id, words: "edouard", kinds: ["email", "phone", "iban", "card"] }); assert.deepEqual(r.found, { mots: 1, email: 1, phone: 1, iban: 1, card: 1 }); api.applyRedactions({ id }); api.save({ id, file: at("cav.pdf") }); const t = text(api.open({ file: at("cav.pdf") }).id).replace(/\u00a0/g, " ");
  for (const x of ["jean", "06 12", "2606", "606 ok", "6467", "douard"]) assert.ok(!t.includes(x), x); for (const x of ["Contact :", "merci", "607 garde", "1234 5678 9012 3456", "habite ici", "fin"]) assert.ok(t.includes(x), x); assert.ok(!fs.readFileSync(at("cav.pdf")).includes("jean.dupont"));
  assert.throws(() => api.markPrivate({ id, words: "introuvablexyz" }), /Rien trouvé/); assert.throws(() => api.markPrivate({ id }), /Saisissez/);
});
test("informations cachées : listées puis retirées du fichier", () => {
  const src = new m.PDFDocument(fs.readFileSync(fix("riche.pdf"))), root = src.getTrailer().get("Root"); src.setMetaData("info:Author", "AUTEURSECRET"); root.put("OpenAction", src.addObject({ S: src.newName("JavaScript"), JS: src.newString("app.alert('SCRIPTSECRET')") })); src.findPage(0).put("AA", { O: { S: src.newName("JavaScript"), JS: src.newString("x") } });
  fs.writeFileSync(at("sale.pdf"), src.saveToBuffer("").asUint8Array()); fs.writeFileSync(at("pj.txt"), "PJSECRETE"); const id = api.open({ file: at("sale.pdf") }).id; api.attach({ id, files: [at("pj.txt")] }); api.addAnnot({ id, page: 0, type: "Text", rect: [50, 50, 70, 70], text: "NOTESECRETE" });
  const h = api.hiddenInfo({ id }); assert.ok(h.meta >= 1 && h.files === 1 && h.scripts === 2 && h.comments === 1, JSON.stringify(h)); const before = text(id); api.cleanHidden({ id, kinds: ["meta", "files", "scripts", "comments", "other"] }); const z = api.hiddenInfo({ id }); assert.deepEqual([z.meta, z.files, z.scripts, z.comments], [0, 0, 0, 0]);
  api.save({ id, file: at("propre.pdf") }); const d = new m.PDFDocument(fs.readFileSync(at("propre.pdf"))), raw = d.saveToBuffer("decompress").asString(); for (const x of ["AUTEURSECRET", "SCRIPTSECRET", "NOTESECRETE", "PJSECRETE"]) assert.ok(!raw.includes(x), x); assert.equal(text(id), before);
});
test("plusieurs pages par feuille et livret : texte conservé, ordre de pliage juste", () => {
  const id = open(), n = api.nup({ id, layout: "2", border: true }); assert.equal(n.pages.length, 2); assert.ok(n.pages[0].w > n.pages[0].h); assert.ok(text(n.id).includes("Objectifs") && text(n.id).includes("Fait à Lyon"));
  const p = api.create({ pages: 5 }).id; for (let i = 0; i < 5; i++) api.addAnnot({ id: p, page: i, type: "FreeText", rect: [100, 100, 300, 140], text: "P" + (i + 1), size: 20 }); const l = api.nup({ id: p, layout: "livret" }); assert.equal(l.pages.length, 4); const ts = text(l.id).split("\f").map((t) => (t.match(/P\d/g) || []).sort().join()); assert.deepEqual(ts, ["P1", "P2", "P3", "P4,P5"].map((x) => x)); assert.ok(api.info({ id: p }).pages.length === 5);
});
test("images extraites, données de formulaire en CSV sans formule active", () => {
  const id = open(), r = api.extractImages({ id, dir }); assert.ok(r.files.length >= 1); new m.Image(fs.readFileSync(r.files[0])); const f = api.create({}).id; api.addField({ id: f, page: 0, kind: "text", rect: [50, 50, 200, 70], name: "Nom" }); api.addField({ id: f, page: 0, kind: "text", rect: [50, 90, 200, 110], name: "Solde" }); api.widgets({ id: f, page: 0 }).forEach((w) => api.fill({ id: f, page: 0, index: w.index, value: w.name === "Nom" ? "=1+1" : "-12,5" })); api.exportForm({ id: f, file: at("f.csv") }); const c = fs.readFileSync(at("f.csv"), "utf8"); assert.ok(c.includes(`"Nom";"'=1+1"`) && c.includes(`"Solde";"-12,5"`), c); assert.throws(() => api.exportForm({ id, file: at("g.csv") }), /pas de champ/);
});
test("numérotation de pièces et traitement par lot", () => {
  const id = api.create({ pages: 2 }).id; api.headerFooter({ id, text: "PIECE-{page:6}", start: 41 }); assert.ok(text(id).includes("PIECE-000041") && text(id).includes("PIECE-000042")); for (const [to, e] of [["pdf", ".pdf"], ["word", ".docx"], ["excel", ".xlsx"], ["powerpoint", ".pptx"], ["text", ".txt"], ["jpg", ".jpg"]]) { const r = api.batchOne({ file: fix("contrat-1.pdf"), to, dir, mode: { word: "flow", excel: "one" }[to] }); assert.ok(r.files[0].endsWith(e) && fs.statSync(r.files[0]).size > 500, to); }
});
