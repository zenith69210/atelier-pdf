import { fileURLToPath } from "node:url";
import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import api from "../src/engine.mjs";
const dir = process.env.ATELIER_OUT || fs.mkdtempSync(path.join(os.tmpdir(), "atelier-s-")); const F = (n) => path.join(dir, n);
const chrome = fileURLToPath(new URL("./fixtures/chrome.pdf", import.meta.url)).replaceAll("%20", " ");
const cert = F("a.p12"), cert2 = F("b.p12"), password = "test-only-1234", R = [300, 200, 520, 270];
api.createCert({ file: cert, name: "Élodie Dupont", org: "Société d'essai", email: "e@example.test", password }); api.createCert({ file: cert2, name: "Zoé Martin", password });
const sign = (id, n, o = {}) => api.sign({ id, file: F(n), cert, password, page: 0, rect: R, reason: "Accord", location: "Lyon", ...o });
const states = (id) => api.signatures({ id }).list.map((x) => [x.name, x.state, x.later]);
test("certificat", () => { const c = api.readCert({ cert, password }); assert.equal(c.name, "Élodie Dupont"); assert.equal(c.selfSigned, true); assert.throws(() => api.readCert({ cert, password: "x" }), /incorrect/); assert.throws(() => api.readCert({ cert: chrome, password }), /utilisable/); assert.throws(() => api.createCert({ file: cert, name: "a", password: "court" })); });
test("signer, vérifier, contresigner, enregistrer une copie", () => {
  const { id } = api.open({ file: chrome }); const l = api.lines({ id, page: 0 })[0]; api.editLine({ id, page: 0, index: 0, original: l.text, text: "Contrat n° 7" });
  const i = sign(id, "s1.pdf"); assert.equal(i.signed, 1); assert.equal(i.dirty, false); assert.deepEqual(states(id), [["Élodie Dupont", "ok", false]]); assert.match(api.text({ id }), /Contrat n° 7/);
  const one = fs.readFileSync(F("s1.pdf")); sign(id, "s2.pdf", { cert: cert2, page: 1 }); assert.ok(fs.readFileSync(F("s2.pdf")).subarray(0, one.length).equals(one)); assert.deepEqual(states(id), [["Élodie Dupont", "ok", true], ["Zoé Martin", "ok", false]]);
  api.save({ id, file: F("copie.pdf") }); assert.ok(fs.readFileSync(F("copie.pdf")).equals(fs.readFileSync(F("s2.pdf")))); const o = api.open({ file: F("s2.pdf") }); assert.equal(o.signed, 2); const s = api.signatures({ id: o.id }).list[0]; assert.equal(s.reason, "Accord"); assert.ok(Math.abs(s.date - Date.now()) < 60000);
});
test("fichier falsifié détecté", () => { const b = fs.readFileSync(F("s1.pdf")); const k = b.indexOf("MediaBox") + 12; b[k] = b[k] === 0x31 ? 0x32 : 0x31; fs.writeFileSync(F("faux.pdf"), b); const o = api.open({ file: F("faux.pdf") }); assert.equal(api.signatures({ id: o.id }).list[0].state, "bad"); });
test("modifier un document signé retire les signatures", () => {
  const { id } = api.open({ file: F("s2.pdf") }); api.rotate({ id, pages: [0], angle: 90 }); assert.equal(api.signatures({ id }).modified, true); assert.throws(() => sign(id, "x.pdf"), /déjà signé/); api.undo({ id }); assert.equal(states(id).length, 2);
  api.rotate({ id, pages: [0], angle: 90 }); const i = api.save({ id, file: F("mod.pdf") }); assert.equal(i.signed, 0); assert.equal(api.widgets({ id, page: 0 }).length, 0); assert.ok(!fs.readFileSync(F("mod.pdf")).includes("ByteRange"));
  const m = api.merge({ items: [{ file: F("s2.pdf") }, { file: chrome }] }); assert.equal(m.signed, 0); sign(m.id, "apres.pdf"); assert.deepEqual(states(m.id), [["Élodie Dupont", "ok", false]]);
});
test("formulaire rempli puis signé, page pivotée", () => { const { id } = api.create({}); api.rotate({ id, pages: [0], angle: 90 }); api.addField({ id, page: 0, kind: "text", rect: [50, 50, 250, 72], name: "Nom" }); api.fill({ id, page: 0, index: 0, value: "Été" }); sign(id, "form.pdf"); const w = api.widgets({ id, page: 0 }); assert.equal(w[0].value, "Été"); assert.equal(w[1].signed, true); R.forEach((v, i) => assert.ok(Math.abs(w[1].rect[i] - v) < 1.5)); });
test("refus : protégé, fichier changé, mauvais mot de passe", () => {
  const { id } = api.open({ file: chrome }); assert.throws(() => sign(id, "n.pdf", { password: "non" }), /incorrect/); assert.ok(!fs.existsSync(F("n.pdf"))); api.setSecurity({ id, user: "abc" }); assert.throws(() => sign(id, "n.pdf"), /protégé/);
  fs.copyFileSync(F("s1.pdf"), F("c.pdf")); const o = api.open({ file: F("c.pdf") }); fs.appendFileSync(F("c.pdf"), "\n"); assert.throws(() => sign(o.id, "n.pdf"), /changé/);
});
