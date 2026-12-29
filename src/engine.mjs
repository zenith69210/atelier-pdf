// Moteur PDF : toutes les opérations sur les documents, sans interface.
// Coordonnées : points PDF, origine en haut à gauche de la page affichée.
import { toPdfa, filter, pdfaLevel, dropPdfa } from "./pdfa.mjs";
import * as inv from "./facture.mjs";
import { plan } from "./sheets.mjs";
import * as m from "mupdf";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { families, bestFace, findByPdfName, baseName, rescan, facesIn } from "./fonts.mjs";
import * as cmpr from "./compare.mjs";
import { toDocx } from "./word.mjs";
import { toXlsx, tablesOf } from "./excel.mjs";
import { toPptx } from "./slides.mjs";
import { officeHtml, pullAnchors } from "./office.mjs";
import { openP12, signCms, verifyCms, describeCert, createP12 } from "./sign.mjs";

const { Matrix } = m;
m.setLog({ error() {}, warning() {} });

const docs = new Map();
let nextId = 1;

export class UserError extends Error {}
const fail = (msg) => { throw new UserError(msg); };

const IMAGE_EXT = [".png", ".jpg", ".jpeg", ".gif", ".bmp", ".tif", ".tiff", ".webp", ".heic", ".heif"];
const CONVERT_EXT = [".epub", ".xps", ".cbz", ".svg", ".txt", ".docx", ".pptx", ".html", ".htm", ".xhtml"];
export const OPEN_EXT = [".pdf", ...IMAGE_EXT, ...CONVERT_EXT];

// ---------------------------------------------------------------- utilitaires

function entry(id) { return docs.get(id) || fail("Ce document n'est plus ouvert."); }

function editable(id) {
  const e = entry(id);
  if (e.readOnly) fail("Ce document est protégé contre la modification. Déverrouillez-le avec le mot de passe propriétaire (menu Document > Déverrouiller).");
  return e;
}

// Chaque état du journal reçoit un numéro unique : sert à savoir si le document
// diffère du fichier enregistré, y compris après annulation puis autre modification.
let counter = 0;
function mark(e) {
  const pos = e.doc.getJournal().position;
  if (pos === e.pos) return; // opération sans effet
  e.states.length = pos;
  e.states[pos] = ++counter;
  e.pos = pos;
}
const revOf = (e) => e.states[e.pos] ?? 0;
function needs(e, what, msg) { if (e.readOnly && !e.doc.hasPermission(what)) fail(msg); }

/** Exécute une modification annulable en une seule étape ; annule tout en cas d'erreur. */
function op(id, label, fn) {
  const e = editable(id);
  e.doc.beginOperation(label);
  let result;
  try { result = fn(e.doc, e); } catch (err) {
    e.doc.abandonOperation();
    throw err;
  }
  e.doc.endOperation();
  mark(e);
  return result;
}

function register(doc, { name, file = null, password = "", dirty = false, readOnly = false, encrypted = false }) {
  track(doc).enableJournal();
  const id = nextId++;
  docs.set(id, { doc, name, file, password, readOnly, encrypted, states: [++counter], pos: 0, savedRev: dirty ? -1 : counter, security: null });
  return id;
}

const pdfFrom = (bytes) => new m.PDFDocument(bytes);
/** Copie indépendante, déchiffrée, sans toucher au document ouvert. */
const clone = (doc) => pdfFrom(doc.saveToBuffer("encrypt=none").asUint8Array().slice());

function writeAtomic(file, bytes) {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
  try {
    fs.writeFileSync(tmp, bytes);
    fs.renameSync(tmp, file);
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch {}
    if (["EACCES", "EPERM", "EBUSY", "EROFS"].includes(err.code)) fail(`Impossible d'écrire « ${path.basename(file)} » : le fichier est ouvert ailleurs ou le dossier est protégé.`);
    throw err;
  }
}

/** « 1-3, 5, 8- » → indices de pages (base 0). */
export function parseRange(text, count) {
  const s = String(text ?? "").trim();
  if (!s) return Array.from({ length: count }, (_, i) => i);
  const out = [];
  for (const part of s.split(/[,;]/).map((x) => x.trim()).filter(Boolean)) {
    const mt = part.match(/^(\d+)?\s*(-)?\s*(\d+)?$/);
    if (!mt || (!mt[1] && !mt[3])) fail(`Plage de pages incorrecte : « ${part} ». Exemple : 1-3, 5, 8-`);
    const a = mt[1] ? +mt[1] : 1;
    const b = mt[2] ? (mt[3] ? +mt[3] : count) : a;
    if (a < 1 || b > count || a > b) fail(`Plage « ${part} » hors limites : le document a ${count} page(s).`);
    for (let i = a; i <= b; i++) out.push(i - 1);
  }
  return out;
}

// ---------------------------------------------------------------- ouverture

function imagesToPdf(files) {
  const doc = new m.PDFDocument();
  for (const f of files) addImagePage(doc, f);
  return doc;
}

const photos = new Map(); // photos d'iPhone déjà traduites en JPEG par le processus principal
/** Rotation notée par l'appareil photo dans un JPEG : 1 (droite) à 8. */
function orientation(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) return 1;
  for (let i = 2; i + 10 < b.length && b[i] === 0xff && b[i + 1] !== 0xda; i += 2 + b.readUInt16BE(i + 2)) {
    if (b[i + 1] !== 0xe1 || b.toString("latin1", i + 4, i + 10) !== "Exif\0\0") continue;
    try {
      const t = i + 10, le = b.toString("latin1", t, t + 2) === "II", u16 = (o) => (le ? b.readUInt16LE(o) : b.readUInt16BE(o)), d = t + (le ? b.readUInt32LE(t + 4) : b.readUInt32BE(t + 4));
      for (let k = 0; k < u16(d); k++) if (u16(d + 2 + k * 12) === 0x0112) { const o = u16(d + 2 + k * 12 + 8); return o >= 1 && o <= 8 ? o : 1; }
    } catch {} return 1;
  }
  return 1;
}
/** Image prête à poser, remise droite si l'appareil était tourné. */
function readImage(file, data) {
  const b = data ? Buffer.from(data, "base64") : photos.get(file) ?? fs.readFileSync(file), img = new m.Image(b), o = orientation(b); if (o === 1) return img;
  const w = img.getWidth(), h = img.getHeight(), [W, H] = o > 4 ? [h, w] : [w, h], pix = new m.Pixmap(m.ColorSpace.DeviceRGB, [0, 0, W, H], false); pix.clear(255);
  const dev = new m.DrawDevice(Matrix.identity, pix);
  dev.fillImage(img, { 2: [-w, 0, 0, h, w, 0], 3: [-w, 0, 0, -h, w, h], 4: [w, 0, 0, -h, 0, h], 5: [0, w, h, 0, 0, 0], 6: [0, w, -h, 0, h, 0], 7: [0, -w, -h, 0, h, w], 8: [0, -w, h, 0, 0, w] }[o], 1); dev.close();
  const out = new m.Image(pix.asJPEG(94)); pix.destroy(); dev.destroy(); img.destroy(); return out;
}

/**
 * Enregistre une image dans le document. MuPDF rend la même référence pour une image déjà vue,
 * même si son ajout a été annulé depuis : l'image serait invisible. On en dépose alors une copie.
 */
function imageRef(doc, img) {
  const ref = doc.addImage(img);
  if (ref.isStream()) return ref;
  const tmp = new m.PDFDocument();
  return doc.graftObject(tmp.addImage(img));
}
function addImagePage(doc, file) {
  let img;
  try { img = readImage(file); } catch { fail(`Image illisible : ${path.basename(file)}`); }
  const w = img.getWidth(), h = img.getHeight();
  // Tient dans un A4 (portrait ou paysage) avec sa proportion d'origine.
  const [mw, mh] = w > h ? [842, 595] : [595, 842];
  const k = Math.min(mw / w, mh / h);
  const W = w * k, H = h * k;
  const ref = doc.addImage(img);
  doc.insertPage(-1, doc.addPage([0, 0, W, H], 0, { XObject: { Im0: ref } }, `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`));
}

function convertToPdf(file) {
  const ext = path.extname(file).toLowerCase();
  let src;
  try { src = m.Document.openDocument(fs.readFileSync(file), ext === ".htm" ? ".html" : ext); } catch { fail(`Conversion impossible : ${path.basename(file)}`); }
  if (src.isReflowable()) src.layout(595, 842, 11);
  const n = src.countPages();
  if (!n) fail(`Aucune page dans ${path.basename(file)}.`);
  const buf = new m.Buffer();
  const w = new m.DocumentWriter(buf, "pdf", "compress");
  for (let i = 0; i < n; i++) {
    const pg = src.loadPage(i);
    const dev = w.beginPage(pg.getBounds());
    pg.run(dev, Matrix.identity);
    w.endPage();
  }
  w.close();
  return pdfFrom(buf.asUint8Array().slice());
}

/** Charge un fichier de n'importe quel type accepté sous forme de PDFDocument. */
const converted = new Map(); // fichiers Office et HTML déjà convertis par le processus principal
function load(file, password = "") {
  if (converted.has(file)) return { doc: pdfFrom(converted.get(file)), converted: true, readOnly: false, encrypted: false };
  const ext = path.extname(file).toLowerCase();
  if (IMAGE_EXT.includes(ext)) return { doc: imagesToPdf([file]), converted: true, readOnly: false, encrypted: false };
  if (CONVERT_EXT.includes(ext)) return { doc: convertToPdf(file), converted: true, readOnly: false, encrypted: false };
  if (ext !== ".pdf") fail(`Format non pris en charge : ${path.basename(file)}`);
  let doc, bytes;
  try { bytes = fs.readFileSync(file); doc = pdfFrom(bytes); } catch (err) {
    if (err.code) throw err;
    fail(`« ${path.basename(file)} » n'est pas un PDF lisible.`);
  }
  if (doc.needsPassword()) {
    if (!password) return { needsPassword: true };
    if (!doc.authenticatePassword(password)) return { needsPassword: true, wrong: true };
  }
  if (!doc.countPages()) fail(`« ${path.basename(file)} » ne contient aucune page.`);
  const encrypted = !doc.getTrailer().get("Encrypt").isNull();
  return { doc, bytes, converted: false, encrypted, readOnly: encrypted && !doc.hasPermission("edit") };
}

const api = {};

// ---------------------------------------------------------------- fichiers Office vers PDF (mise en page faite par print.js)

api.officeHtml = ({ file, name }) => {
  const label = path.basename(name || file); let d;
  try { d = officeHtml(fs.readFileSync(file), path.extname(file).slice(1).toLowerCase()); } catch (e) {
    if (e.ole === "mdp") fail(`« ${label} » est protégé par un mot de passe. Retirez-le dans l'application d'origine, puis réessayez.`);
    if (e.ole) fail(`« ${label} » est dans un ancien format. Enregistrez-le en .docx, .xlsx ou .pptx, puis réessayez.`);
    fail(`« ${label} » n'a pas pu être converti (${e.message}).`);
  }
  d.anchors = []; for (const p of d.parts) p.body = pullAnchors(p.body, d.anchors);
  return d;
};
const ANCHOR = /^https:\/\/ancre\.invalid\/(\d+)/;
api.officePages = ({ files }) => files.map((f) => {
  const d = track(pdfFrom(fs.readFileSync(f))), anchors = {}, n = d.countPages();
  for (let i = 0; i < n; i++) for (const l of d.loadPage(i).getLinks()) { const k = ANCHOR.exec(l.getURI()); if (k) (anchors[i] ??= []).push(+k[1]); }
  for (const i in anchors) anchors[i] = [...new Set(anchors[i])];
  releasePages(); d.destroy(); return { pages: n, anchors };
});
api.officeCompose = ({ parts, out, title, author, lang }) => {
  const docs = parts.map((p) => {
    const d = track(pdfFrom(fs.readFileSync(p.body))), n = d.countPages();
    for (let i = 0; i < n; i++) { const pg = d.loadPage(i); for (const l of pg.getLinks()) if (ANCHOR.test(l.getURI())) pg.deleteLink(l); }
    if (p.under) {
      const u = pdfFrom(fs.readFileSync(p.under)), map = d.newGraftMap();
      for (let i = 0; i < Math.min(n, u.countPages()); i++) {
        const src = u.findPage(i), res = map.graftObject(src.getInheritable("Resources")), box = src.getInheritable("MediaBox"), c = src.get("Contents");
        const bytes = c.isArray() ? Buffer.concat(Array.from({ length: c.length }, (_, k) => Buffer.concat([Buffer.from(c.get(k).readStream().asUint8Array()), Buffer.from("\n")]))) : Buffer.from(c.readStream().asUint8Array());
        const x = d.addStream(bytes, { Type: "XObject", Subtype: "Form", BBox: d.newArray(), Resources: res }); for (let k = 0; k < 4; k++) x.get("BBox").push(box.get(k).asNumber());
        const page = d.findPage(i); let r = page.getInheritable("Resources"); if (!r?.isDictionary()) { r = d.newDictionary(); } page.put("Resources", r); r = page.get("Resources"); if (!r.get("XObject").isDictionary()) r.put("XObject", d.newDictionary()); r.get("XObject").put("Fond0", x);
        const old = page.get("Contents"), arr = d.newArray(); arr.push(d.addStream("q /Artifact BMC /Fond0 Do EMC Q\n", {})); if (old.isArray()) old.forEach((o) => arr.push(o)); else arr.push(old); page.put("Contents", arr);
        const from = u.loadPage(i), to = d.loadPage(i); for (const l of from.getLinks()) if (l.isExternal()) to.createLink(l.getBounds(), l.getURI()); from.destroy();
      }
      u.destroy();
    }
    return d;
  });
  const dst = docs[0];
  if (docs.length > 1) {
    const marks = []; const it = (items, off) => (items || []).map((i) => ({ title: i.title, page: (i.page ?? 0) + off, down: it(i.down, off) }));
    marks.push(...it(dst.loadOutline(), 0)); for (const s of docs.slice(1)) { const at = dst.countPages(); marks.push(...it(s.loadOutline(), at)); importPages(dst, s, Array.from({ length: s.countPages() }, (_, i) => i), at); }
    dst.getTrailer().get("Root").delete("Outlines"); dst.getTrailer().get("Root").delete("StructTreeRoot"); dst.getTrailer().get("Root").delete("MarkInfo");
    const o = dst.outlineIterator(), add = (l) => { for (const k of l) { o.insert({ title: k.title, uri: dst.formatLinkURI(new m.LinkDestination(0, k.page, "Fit")), open: false }); if (k.down.length) { o.prev(); o.down(); add(k.down); o.up(); o.next(); } } }; add(marks);
  }
  dst.setMetaData("info:Title", title || ""); dst.setMetaData("info:Author", author || ""); dst.setMetaData("info:Creator", "Atelier PDF"); if (lang) dst.getTrailer().get("Root").put("Lang", dst.newString(lang));
  writeAtomic(out, dst.saveToBuffer("garbage=compact,compress").asUint8Array().slice());
  const pages = dst.countPages(); releasePages(); for (const d of docs) d.destroy(); return { pages };
};
/** Le processus principal confie ici le PDF obtenu ; le fichier d'origine peut ensuite être ouvert, inséré ou assemblé comme un autre. */
api.useConverted = ({ file, pdf }) => { if (pdf) converted.set(file, fs.readFileSync(pdf)); else converted.delete(file); };
api.usePhoto = ({ file, jpg }) => { if (jpg) photos.set(file, fs.readFileSync(jpg)); else photos.delete(file); };

// Les pages chargées sont libérées après chaque appel : le moteur garde sinon
// en cache une version périmée après un aplatissement ou une réorganisation.
const opened = [];
function track(doc) {
  const load = doc.loadPage.bind(doc);
  doc.loadPage = (i) => { const p = load(i); opened.push(p); return p; };
  return doc;
}

api.open = ({ file, password }) => {
  const r = load(file, password);
  if (r.needsPassword) return r;
  const base = path.basename(file);
  const id = register(r.doc, {
    name: r.converted ? base.replace(/\.[^.]+$/, "") + ".pdf" : base,
    file: r.converted ? null : file, password, dirty: r.converted, readOnly: r.readOnly, encrypted: r.encrypted,
  });
  if (r.bytes) docs.get(id).hash = hashOf(r.bytes);
  return { id, ...api.info({ id }) };
};

api.unlock = ({ id, password }) => {
  const e = entry(id);
  // Bit 4 : authentifié comme propriétaire.
  if (!(e.doc.authenticatePassword(password) & 4)) fail("Mot de passe propriétaire incorrect.");
  e.password = password; e.readOnly = false;
  return api.info({ id });
};

api.create = ({ width = 595, height = 842, pages = 1 } = {}) => {
  const doc = new m.PDFDocument();
  for (let i = 0; i < pages; i++) doc.insertPage(-1, doc.addPage([0, 0, width, height], 0, {}, "q Q\n"));
  const id = register(doc, { name: "Sans titre.pdf", dirty: true });
  return { id, ...api.info({ id }) };
};

api.fromImages = ({ files }) => {
  const id = register(imagesToPdf(files), { name: "Images.pdf", dirty: true });
  return { id, ...api.info({ id }) };
};

api.close = ({ id }) => { const e = docs.get(id); docs.delete(id); releasePages(); e?.doc.destroy(); };

api.info = ({ id }) => {
  const e = entry(id), d = e.doc;
  const pages = [];
  for (let i = 0; i < d.countPages(); i++) {
    const b = d.loadPage(i).getBounds();
    pages.push({ w: b[2] - b[0], h: b[3] - b[1] });
  }
  return {
    id, name: e.name, file: e.file, pages, dirty: revOf(e) !== e.savedRev || !!e.security, rev: revOf(e),
    canUndo: d.canUndo(), canRedo: d.canRedo(), readOnly: e.readOnly, signed: sigFields(d).length,
    encrypted: e.security ? !e.security.remove : e.encrypted, pdfa: pdfaLevel(d), invoice: !!invoiceFile(d),
  };
};

// ---------------------------------------------------------------- affichage

api.render = ({ id, page, scale }) => {
  const p = entry(id).doc.loadPage(page);
  const b = p.getBounds();
  const mtx = Matrix.concat(Matrix.translate(-b[0], -b[1]), Matrix.scale(scale, scale));
  const pix = p.toPixmap(mtx, m.ColorSpace.DeviceRGB, false, true);
  const w = pix.getWidth(), h = pix.getHeight(), stride = pix.getStride(), src = pix.getPixels();
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0, o = 0; y < h; y++) for (let x = 0, s = y * stride; x < w; x++, s += 3) {
    data[o++] = src[s]; data[o++] = src[s + 1]; data[o++] = src[s + 2]; data[o++] = 255;
  }
  pix.destroy();
  return { w, h, data };
};

api.outline = ({ id }) => {
  const conv = (items, at = []) => (items || []).map((i, k) => ({ title: i.title || "(sans titre)", page: i.page ?? null, path: [...at, k], children: conv(i.down, [...at, k]) }));
  return conv(entry(id).doc.loadOutline());
};

api.search = ({ id, query }) => {
  const d = entry(id).doc, out = [];
  if (!query.trim()) return out;
  for (let i = 0; i < d.countPages() && out.length < 1000; i++)
    for (const quads of d.loadPage(i).search(query, "ignore-case")) out.push({ page: i, quads });
  return out;
};

api.select = ({ id, page, from, to }) => {
  const e = entry(id);
  needs(e, "copy", "L'auteur de ce document interdit la copie du texte.");
  const st = e.doc.loadPage(page).toStructuredText("preserve-whitespace");
  return { quads: st.highlight(from, to, 2000), text: st.copy(from, to) };
};

api.text = ({ id, range }) => {
  const e = entry(id), d = e.doc, out = [];
  needs(e, "copy", "L'auteur de ce document interdit la copie du texte.");
  for (const i of parseRange(range, d.countPages())) out.push(d.loadPage(i).toStructuredText("preserve-whitespace").asText());
  return out.join("\n\f\n");
};

// ---------------------------------------------------------------- pages

const checkPages = (d, pages) => {
  if (!pages.length) fail("Aucune page sélectionnée.");
  const n = d.countPages();
  if (pages.some((p) => p < 0 || p >= n)) fail("Page inexistante.");
};

api.rotate = ({ id, pages, angle }) => op(id, "Rotation", (d) => {
  checkPages(d, pages);
  for (const i of pages) {
    const obj = d.findPage(i);
    const cur = obj.getInheritable("Rotate");
    obj.put("Rotate", ((((cur.isNull() ? 0 : cur.asNumber()) + angle) % 360) + 360) % 360);
  }
});

api.deletePages = ({ id, pages }) => op(id, "Suppression de pages", (d) => {
  checkPages(d, pages);
  const drop = new Set(pages), keep = [];
  for (let i = 0; i < d.countPages(); i++) if (!drop.has(i)) keep.push(i);
  if (!keep.length) fail("Un PDF doit garder au moins une page.");
  d.rearrangePages(keep);
  pruneFields(d);
});

api.reorder = ({ id, order }) => op(id, "Déplacement de pages", (d) => {
  const n = d.countPages();
  if (order.length !== n || new Set(order).size !== n || order.some((i) => i < 0 || i >= n)) fail("Ordre de pages incorrect.");
  d.rearrangePages(order);
});

api.insertBlank = ({ id, at }) => op(id, "Page vierge", (d) => {
  const b = d.loadPage(Math.min(Math.max(at - 1, 0), d.countPages() - 1)).getBounds();
  d.insertPage(at, d.addPage([0, 0, b[2] - b[0], b[3] - b[1]], 0, {}, "q Q\n"));
});

/**
 * Importe des pages d'un autre PDF en conservant annotations, champs de
 * formulaire et liens (graftPage seul ne copie que le contenu de la page).
 * `src` est une copie jetable : elle est modifiée.
 */
function importPages(dst, src, pages, at) {
  const srcCount = src.countPages();
  const links = [], roots = new Map();
  const wanted = [...new Set(pages)];
  // Les références vers les pages (P) feraient copier tout le document source.
  for (let i = 0; i < srcCount; i++) {
    const obj = src.findPage(i);
    const pg = src.loadPage(i);
    if (wanted.includes(i)) for (const l of pg.getLinks()) {
      const uri = l.getURI();
      links.push({ from: i, rect: l.getBounds(), uri, target: l.isExternal() ? null : src.resolveLink(uri) });
    }
    const annots = obj.get("Annots");
    if (!annots.isArray()) continue;
    const kept = [];
    for (let k = 0; k < annots.length; k++) {
      let a = annots.get(k);
      if (!a.isDictionary()) continue;
      const type = a.get("Subtype").asName();
      if (type === "Link" || type === "Popup") continue;
      if (!a.isIndirect()) a = src.addObject(a);
      a.delete("P"); a.delete("Popup");
      kept.push(a);
      if (type === "Widget") {
        let root = a;
        for (let g = 0; g < 50 && root.get("Parent").isDictionary(); g++) root = root.get("Parent");
        if (wanted.includes(i) && root.isIndirect()) roots.set(root.asIndirect(), root);
      }
    }
    const arr = src.newArray();
    kept.forEach((a) => arr.push(a));
    obj.put("Annots", arr);
  }

  const root = dst.getTrailer().get("Root");
  if (roots.size) {
    let form = root.get("AcroForm");
    if (!form.isDictionary()) { root.put("AcroForm", dst.addObject({ Fields: [] })); form = root.get("AcroForm"); }
    if (!form.get("Fields").isArray()) form.put("Fields", dst.newArray());
    const used = new Set();
    form.get("Fields").forEach((f) => { const t = f.get("T"); if (t.isString()) used.add(t.asString()); });
    for (const r of roots.values()) {
      const t = r.get("T");
      if (!t.isString()) continue;
      let name = t.asString(), k = 2;
      while (used.has(name)) name = `${t.asString()}_${k++}`;
      used.add(name);
      if (name !== t.asString()) r.put("T", src.newString(name));
    }
  }

  const map = dst.newGraftMap();
  const where = new Map();
  pages.forEach((sp, k) => {
    const to = at + k;
    map.graftPage(to, src, sp);
    if (!where.has(sp)) where.set(sp, to);
    const annots = src.findPage(sp).get("Annots");
    if (annots.isArray() && annots.length) {
      const arr = dst.newArray();
      annots.forEach((a) => arr.push(map.graftObject(a)));
      dst.findPage(to).put("Annots", arr);
    }
  });

  if (roots.size) {
    const form = root.get("AcroForm"), fields = form.get("Fields");
    for (const r of roots.values()) fields.push(map.graftObject(r));
    const sform = src.getTrailer().get("Root", "AcroForm");
    if (sform.isDictionary()) {
      if (form.get("DA").isNull() && !sform.get("DA").isNull()) form.put("DA", map.graftObject(sform.get("DA")));
      const sf = sform.get("DR", "Font");
      if (sf.isDictionary()) {
        if (!form.get("DR").isDictionary()) form.put("DR", dst.newDictionary());
        if (!form.get("DR", "Font").isDictionary()) form.get("DR").put("Font", dst.newDictionary());
        const df = form.get("DR", "Font");
        sf.forEach((v, key) => { if (df.get(key).isNull()) df.put(key, map.graftObject(v)); });
      }
    }
  }
  for (const l of links) {
    const pg = dst.loadPage(where.get(l.from));
    if (l.target === null) pg.createLink(l.rect, l.uri);
    else if (where.has(l.target)) pg.createLink(l.rect, dst.formatLinkURI(new m.LinkDestination(0, where.get(l.target), "Fit")));
  }
}

api.duplicate = ({ id, pages }) => op(id, "Duplication", (d) => {
  checkPages(d, pages);
  // Copie profonde : modifier le double ne doit pas toucher l'original.
  const sorted = [...pages].sort((a, b) => a - b);
  const copy = clone(d);
  stripSignatures(copy);
  importPages(d, copy, sorted, sorted.at(-1) + 1);
});

function loadForImport(file, password) {
  const r = load(file, password);
  if (r.needsPassword) return r;
  if (r.encrypted && !r.doc.hasPermission("assemble") && !r.doc.hasPermission("edit")) fail(`« ${path.basename(file)} » est protégé contre l'assemblage.`);
  const doc = clone(r.doc);
  stripSignatures(doc);
  return { doc };
}

/** Informations sur un fichier avant assemblage. */
api.probe = ({ file, password }) => {
  const r = load(file, password);
  if (r.needsPassword) return r;
  const pages = r.doc.countPages();
  r.doc.destroy();
  return { pages };
};

api.insertFile = ({ id, at, file, password, range }) => {
  editable(id);
  const r = loadForImport(file, password);
  if (r.needsPassword) return r;
  const pages = parseRange(range, r.doc.countPages());
  op(id, "Insertion de pages", (d) => importPages(d, r.doc, pages, at));
  return { count: pages.length };
};

api.merge = ({ items }) => {
  if (!items.length) fail("Ajoutez au moins un fichier.");
  const dst = new m.PDFDocument();
  const marks = [];
  for (const it of items) {
    const r = loadForImport(it.file, it.password);
    if (r.needsPassword) fail(`Mot de passe manquant pour « ${path.basename(it.file)} ».`);
    const at = dst.countPages();
    importPages(dst, r.doc, parseRange(it.range, r.doc.countPages()), at);
    marks.push({ title: path.basename(it.file).replace(/\.[^.]+$/, ""), page: at });
    r.doc.destroy();
  }
  const iter = dst.outlineIterator();
  for (const k of marks) iter.insert({ title: k.title, uri: dst.formatLinkURI(new m.LinkDestination(0, k.page, "Fit")), open: true });
  const id = register(dst, { name: "Assemblage.pdf", dirty: true });
  return { id, ...api.info({ id }) };
};

function subset(doc, pages) {
  const c = clone(doc);
  stripSignatures(c);
  c.rearrangePages(pages);
  pruneFields(c);
  return c;
}

api.extract = ({ id, pages }) => {
  const e = editable(id);
  checkPages(e.doc, pages);
  const nid = register(subset(e.doc, pages), { name: e.name.replace(/\.pdf$/i, "") + " - extrait.pdf", dirty: true });
  return { id: nid, ...api.info({ id: nid }) };
};

api.split = ({ id, dir, every, ranges }) => {
  const e = editable(id), n = e.doc.countPages(), groups = [];
  if (ranges) for (const r of ranges.split(";").filter((x) => x.trim())) groups.push(parseRange(r, n));
  else {
    if (!(every >= 1)) fail("Indiquez un nombre de pages supérieur à zéro.");
    for (let i = 0; i < n; i += every) groups.push(Array.from({ length: Math.min(every, n - i) }, (_, k) => i + k));
  }
  if (!groups.length) fail("Indiquez au moins une plage.");
  const base = e.name.replace(/\.pdf$/i, "");
  const files = groups.map((g, i) => freeName(dir, `${base} - partie ${String(i + 1).padStart(String(groups.length).length, "0")}`, ".pdf"));
  groups.forEach((g, i) => writeAtomic(files[i], subset(e.doc, g).saveToBuffer("garbage=deduplicate,compress").asUint8Array()));
  return { files };
};

function freeName(dir, base, ext) {
  let f = path.join(dir, base + ext), k = 2;
  while (fs.existsSync(f)) f = path.join(dir, `${base} (${k++})${ext}`);
  return f;
}

// ---------------------------------------------------------------- texte existant

const near = (a, b, t) => Math.abs(a[0] - b[0]) < t && Math.abs(a[1] - b[1]) < t;

/** Glyphes dessinés sur la page (police réelle, matrice, numéro de glyphe). */
function pageGlyphs(page) {
  const out = [];
  const grab = (alpha) => (text, ctm) => text.walk({
    showGlyph(font, trm, gid, uni) {
      const t = Matrix.concat(trm, ctm);
      out.push({ font, gid, uni, trm: t, o: [t[4], t[5]] });
    },
  });
  page.runPageContents(new m.Device({ fillText: grab(), strokeText: (t, s, c) => grab()(t, c) }), Matrix.identity);
  return out;
}

function pageLines(page) {
  const lines = [];
  let cur = null;
  page.toStructuredText("preserve-whitespace,preserve-ligatures").walk({
    beginLine(bbox, wmode, dir) { cur = { bbox, wmode, dir, chars: [] }; },
    onChar(c, o, font, size, quad, color) { cur.chars.push({ c, o, font, size, quad, color }); },
    endLine() { if (cur.chars.some((x) => x.c.trim())) lines.push(cur); cur = null; },
  });
  // Coupe une ligne là où un grand blanc sépare des colonnes ou cellules.
  const out = [];
  for (const l of lines) {
    let part = [];
    const flush = () => {
      while (part.length && !part[0].c.trim()) part.shift();
      while (part.length && !part.at(-1).c.trim()) part.pop();
      if (part.length) out.push({ dir: l.dir, wmode: l.wmode, chars: part, bbox: quadsBox(part.map((x) => x.quad)) });
      part = [];
    };
    for (const ch of l.chars) {
      const prev = part.findLast((x) => x.c.trim());
      if (prev && ch.c.trim()) {
        const gap = (ch.quad[0] - prev.quad[2]) * l.dir[0] + (ch.quad[1] - prev.quad[3]) * l.dir[1];
        if (gap > prev.size * 1.8) flush();
      }
      part.push(ch);
    }
    flush();
  }
  return joinFragments(out);
}

/** Réunit les fragments consécutifs d'une même ligne (fréquents dans les PDF). */
function joinFragments(lines) {
  for (let i = 0; i < lines.length; i++) for (let j = 0; j < lines.length; j++) {
    const a = lines[i], b = lines[j];
    if (i === j || a.wmode || b.wmode || a.dir[0] * b.dir[0] + a.dir[1] * b.dir[1] < 0.999) continue;
    const e = a.chars.at(-1), s = b.chars[0], [ux, uy] = a.dir;
    const vx = s.o[0] - e.quad[2], vy = s.o[1] - e.quad[3];
    const gap = vx * ux + vy * uy;
    const off = Math.abs(-(s.o[0] - e.o[0]) * uy + (s.o[1] - e.o[1]) * ux);
    if (off > 0.1 * e.size || Math.abs(e.size - s.size) > 0.35 * e.size || gap < -0.15 * e.size || gap > 0.8 * e.size) continue;
    if (gap > 0.15 * e.size) {
      const o = [s.o[0] - gap * ux, s.o[1] - gap * uy];
      a.chars.push({ c: " ", o, font: e.font, size: e.size, color: e.color, quad: [e.quad[2], e.quad[3], s.quad[0], s.quad[1], e.quad[6], e.quad[7], s.quad[4], s.quad[5]] });
    }
    a.chars.push(...b.chars);
    a.bbox = quadsBox(a.chars.map((x) => x.quad));
    lines.splice(j, 1);
    if (j < i) i--;
    j = -1;
  }
  return lines;
}

function quadsBox(quads) {
  const xs = quads.flatMap((q) => [q[0], q[2], q[4], q[6]]), ys = quads.flatMap((q) => [q[1], q[3], q[5], q[7]]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

const hex = (c) => "#" + (c.length === 1 ? [c[0], c[0], c[0]] : c.length === 4 ? c.slice(0, 3).map((v) => (1 - v) * (1 - c[3])) : c)
  .map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, "0")).join("");
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);

function family(font) {
  const n = font.getName();
  if (font.isMono() || /courier|mono|consol/i.test(n)) return "Courier";
  if (/arial|helvet|sans|calibri|verdana|roboto/i.test(n)) return "Helvetica";
  if (font.isSerif() || /times|serif|georgia|garamond|roman/i.test(n)) return "Times";
  return "Helvetica";
}
const isBold = (f) => f.isBold() || /bold|black|heavy|semibold/i.test(f.getName());
const isItalic = (f) => f.isItalic() || /ital|obli/i.test(f.getName());

/** Ligne sans glyphe visible : texte posé sur une image par une reconnaissance. */
const isScan = (l, seen) => !l.chars.some((ch) => ch.c.trim() && seen.some((g) => near(g.o, ch.o, 0.05 + ch.size * 0.01)));

api.lines = ({ id, page }) => {
  const p = entry(id).doc.loadPage(page), seen = pageGlyphs(p);
  return pageLines(p).map((l, index) => {
    const c = l.chars[0];
    return {
      index, bbox: l.bbox, text: l.chars.map((x) => x.c).join(""), size: Math.round(c.size * 10) / 10, color: hex(c.color),
      font: c.font.getName().replace(/^[A-Z]{6}\+/, ""), base: baseName(c.font.getName()), installed: findByPdfName(c.font.getName())?.family || null, family: family(c.font), bold: isBold(c.font), italic: isItalic(c.font),
      scan: isScan(l, seen),
    };
  });
};

const STD = {
  Helvetica: ["Helvetica", "Helvetica-Bold", "Helvetica-Oblique", "Helvetica-BoldOblique"],
  Times: ["Times-Roman", "Times-Bold", "Times-Italic", "Times-BoldItalic"],
  Courier: ["Courier", "Courier-Bold", "Courier-Oblique", "Courier-BoldOblique"],
};
const stdCache = new Map();
function stdFont(fam, bold, italic) {
  const name = STD[fam][(bold ? 1 : 0) + (italic ? 2 : 0)];
  if (!stdCache.has(name)) stdCache.set(name, new m.Font(name));
  return stdCache.get(name);
}

const faceCache = new Map();
function loadFace(f) {
  const k = f.file + "#" + f.index;
  if (!faceCache.has(k)) {
    if (faceCache.size > 40) faceCache.clear();
    let font = null;
    try { font = new m.Font((f.ps || f.family).replace(/[^\x21-\x7e]|[()<>[\]{}/%#]/g, "") || "Police", fs.readFileSync(f.file), f.index); } catch {}
    faceCache.set(k, font);
  }
  return faceCache.get(k);
}
/** Police choisie : une des trois standard ou « sys:Nom de famille ». */
function chosenFont(fam, bold, italic) {
  if (!fam.startsWith("sys:")) return stdFont(STD[fam] ? fam : "Helvetica", bold, italic);
  const f = families().get(fam.slice(4)), font = f && loadFace(bestFace(f.faces, bold, italic));
  return font || fail(`La police « ${fam.slice(4)} » n'est plus disponible sur cet ordinateur.`);
}

/** Familles utilisables, pour le choix de police. */
api.fonts = ({ refresh } = {}) => {
  if (refresh) { rescan(); faceCache.clear(); }
  return [...families()].map(([name, f]) => ({ name, own: f.own, bold: f.faces.some((x) => x.weight >= 600), italic: f.faces.some((x) => x.italic) })).sort((a, b) => a.name.localeCompare(b.name, "fr"));
};
/** Vérifie qu'une police s'intègre correctement avant de la proposer dans un document. */
api.tryFont = ({ name }) => {
  const font = chosenFont("sys:" + name, false, false), gids = [..."AaéÉ1€"].map((c) => font.encodeCharacter(c.codePointAt(0))).filter((g) => g > 0);
  if (!gids.length) fail(`La police « ${name} » ne contient pas de lettres latines.`);
  if (!reusable(font, [...new Set(gids)], new Map())) fail(`La police « ${name} » ne peut pas être intégrée correctement dans un PDF. Choisissez-en une autre.`);
  return true;
};
api.checkFont = ({ file }) => facesIn(file).length > 0;
/** Fichiers d'une police téléchargée, pour l'aperçu à l'écran. */
api.fontFiles = ({ name }) => { const f = families().get(name); return f?.own ? f.faces.map((x) => ({ bold: x.weight >= 600, italic: x.italic, data: new Uint8Array(fs.readFileSync(x.file)) })) : []; };

/**
 * Intègre une police réduite aux seuls glyphes utilisés. La réduction se fait
 * dans un document à part, pour ne jamais toucher aux polices du PDF d'origine.
 */
function embedFont(doc, font, glyphs) {
  const t = new m.PDFDocument(), ref = t.addFont(font), hex = [...new Set(glyphs.map((g) => g.gid))].map((g) => g.toString(16).padStart(4, "0")).join("");
  t.insertPage(-1, t.addPage([0, 0, 100, 100], 0, { Font: { F: ref } }, `BT /F 1 Tf <${hex}> Tj ET`));
  try { t.subsetFonts(); } catch {}
  const out = doc.graftObject(t.findPage(0).get("Resources", "Font", "F"));
  out.put("ToUnicode", doc.addStream(toUnicode(glyphs), {}));
  return out;
}

// Polices système couvrant les alphabets absents des polices standard.
let wideFonts = null;
function systemFonts() {
  if (wideFonts) return wideFonts;
  const win = path.join(process.env.WINDIR || "C:\\Windows", "Fonts");
  const files = process.platform === "win32"
    ? ["arial.ttf", "segoeui.ttf", "seguisym.ttf"].map((f) => path.join(win, f))
    : ["/System/Library/Fonts/Supplemental/Arial Unicode.ttf", "/System/Library/Fonts/Supplemental/Arial.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"];
  wideFonts = [];
  for (const f of files) try { wideFonts.push(new m.Font(path.parse(f).name.replace(/ /g, ""), fs.readFileSync(f))); } catch {}
  return wideFonts;
}

function drawTest(run) {
  const pix = new m.Pixmap(m.ColorSpace.DeviceGray, [0, 0, 60, 60], false);
  pix.clear(255);
  const dev = new m.DrawDevice(Matrix.identity, pix);
  run(dev);
  dev.close();
  return pix.getPixels().slice();
}

/** Vrai si la police extraite du PDF, réintégrée, redessine bien les mêmes glyphes. */
function reusable(font, gids, cache) {
  const key = font.pointer;
  if (!cache.has(key)) cache.set(key, new Map());
  const known = cache.get(key);
  for (const gid of gids) {
    if (known.has(gid)) { if (!known.get(gid)) return false; continue; }
    let ok = false;
    try {
      const direct = drawTest((dev) => {
        const t = new m.Text();
        t.showGlyph(font, [40, 0, 0, -40, 10, 45], gid, 65);
        dev.fillText(t, Matrix.identity, m.ColorSpace.DeviceGray, [0], 1);
      });
      const d = new m.PDFDocument();
      const ref = embedFont(d, font, [{ gid, uni: 65 }]);
      const g = gid.toString(16).padStart(4, "0");
      d.insertPage(-1, d.addPage([0, 0, 60, 60], 0, { Font: { F: ref } }, `BT /F 40 Tf 10 15 Td <${g}> Tj ET`));
      const re = pdfFrom(d.saveToBuffer("").asUint8Array().slice());
      const again = drawTest((dev) => re.loadPage(0).run(dev, Matrix.identity));
      let diff = 0;
      for (let i = 0; i < direct.length; i++) diff += Math.abs(direct[i] - again[i]);
      ok = diff / 255 < 25;
    } catch {}
    known.set(gid, ok);
    if (!ok) return false;
  }
  return true;
}

/** Instructions PDF dessinant des glyphes ; ajoute leurs polices au dictionnaire `fonts`. */
function glyphStream(doc, fonts, glyphs, inv, invisible = false) {
  const names = new Map();
  const nameOf = (f) => {
    if (!names.has(f.pointer)) {
      let k = 1;
      while (!fonts.get(`Atl${k}`).isNull()) k++;
      const ref = embedFont(doc, f, glyphs.filter((g) => g.font.pointer === f.pointer));
      fonts.put(`Atl${k}`, ref);
      names.set(f.pointer, `Atl${k}`);
    }
    return names.get(f.pointer);
  };
  const n = (v) => (Math.abs(v) < 1e-6 ? "0" : String(+v.toFixed(5)));
  let out = invisible ? "q BT 3 Tr\n" : "q BT\n";
  for (const g of glyphs) {
    const t = Matrix.concat(g.trm, inv);
    out += `/${nameOf(g.font)} 1 Tf ${g.color.map(n).join(" ")} rg ${t.map(n).join(" ")} Tm <${g.gid.toString(16).padStart(4, "0")}> Tj\n`;
  }
  return out + "ET Q\n";
}

/** Ajoute des glyphes {font, gid, uni, trm, color} au contenu de la page. */
function writeGlyphs(doc, page, glyphs, invisible = false) {
  if (!glyphs.length) return;
  const pobj = page.getObject();
  let res = pobj.getInheritable("Resources");
  if (!res.isDictionary()) { pobj.put("Resources", doc.newDictionary()); res = pobj.get("Resources"); }
  else if (pobj.get("Resources").isNull()) { pobj.put("Resources", res); res = pobj.get("Resources"); }
  if (!res.get("Font").isDictionary()) res.put("Font", doc.newDictionary());
  appendContent(doc, pobj, glyphStream(doc, res.get("Font"), glyphs, Matrix.invert(page.getTransform()), invisible));
}

/** Table glyphe → caractère : sans elle, le texte s'affiche mais ne se copie ni ne se cherche. */
function toUnicode(glyphs) {
  const map = new Map();
  for (const g of glyphs) map.set(g.gid, g.uni);
  const h4 = (v) => v.toString(16).padStart(4, "0");
  const u16 = (u) => [...String.fromCodePoint(u)].flatMap((c) => c.split("")).map((c) => h4(c.charCodeAt(0))).join("");
  const rows = [...map].map(([g, u]) => `<${h4(g)}> <${u16(u)}>`);
  let out = "/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <ffff>\nendcodespacerange\n";
  for (let i = 0; i < rows.length; i += 100) { const c = rows.slice(i, i + 100); out += `${c.length} beginbfchar\n${c.join("\n")}\nendbfchar\n`; }
  return out + "endcmap\nend\nend\n";
}

function appendContent(doc, pobj, text, under = false) {
  const old = pobj.get("Contents"), arr = doc.newArray();
  const add = (s) => arr.push(doc.addStream(s, {}));
  if (under) add(text);
  add("q\n");
  if (old.isArray()) old.forEach((s) => arr.push(s)); else if (!old.isNull()) arr.push(old);
  add("\nQ\n");
  if (!under) add(text);
  pobj.put("Contents", arr);
}

const toRgb = (c) => rgb(hex(c));

/** Glyphes de la page et, par police, ceux déjà employés : la police d'un PDF est souvent incomplète. */
function textContext(p) {
  const all = pageGlyphs(p), used = new Map(); // police → (caractère → glyphe)
  for (const g of all) {
    if (g.uni <= 32 || g.gid < 0) continue;
    if (!used.has(g.font.pointer)) used.set(g.font.pointer, new Map());
    used.get(g.font.pointer).set(g.uni, g.gid);
  }
  return { all, used, cache: new Map(), fallback: false };
}
/** Associe chaque caractère au glyphe réellement dessiné. */
function glyphsOf(ctx, chars) {
  const r = chars.map((ch) => ctx.all.find((g) => near(g.o, ch.o, 0.05 + ch.size * 0.01) && (g.uni === ch.c.codePointAt(0) || g.font.getName() === ch.font.getName())));
  if (!r.some(Boolean)) fail("Ce texte vient d'une image numérisée : il peut être cherché et copié, mais pas modifié sur place.");
  return r;
}
/** Choisit, pour un caractère, la police d'origine si elle le permet, sinon la plus proche. */
function picker(ctx, { fam, bold, italic }) {
  const { used, cache } = ctx;
  return (ref, refGlyph, c) => {
    const uni = c.codePointAt(0);
    if (!fam && bold === undefined && italic === undefined && refGlyph) {
      const gid = used.get(refGlyph.font.pointer)?.get(uni) ?? refGlyph.font.encodeCharacter(uni);
      if (gid > 0 && reusable(refGlyph.font, [gid], cache)) return { font: refGlyph.font, gid };
    }
    const B = bold ?? isBold(ref.font), I = italic ?? isItalic(ref.font);
    let f = fam && chosenFont(fam, B, I);
    if (!f) {
      // Même police installée sur l'ordinateur : le PDF n'en contenait qu'une partie.
      let same = findByPdfName(ref.font.getName());
      if (same && (bold !== undefined || italic !== undefined)) same = bestFace(families().get(same.family).faces, B, I);
      const own = same && loadFace(same), gid = own ? own.encodeCharacter(uni) : 0;
      if (gid > 0 && reusable(own, [gid], cache)) return { font: own, gid };
      if (c.trim()) ctx.fallback = true;
      f = stdFont(family(ref.font), B, I);
    }
    let gid = f.encodeCharacter(uni);
    if (gid > 0 && (!fam?.startsWith("sys:") || reusable(f, [gid], cache))) return { font: f, gid };
    if (c.trim()) ctx.fallback = true;
    for (const w of systemFonts()) { gid = w.encodeCharacter(uni); if (gid > 0) return { font: w, gid }; }
    fail(`Le caractère « ${c} » n'est disponible dans aucune police installée.`);
  };
}
/** Bandes fines au centre des lettres : les lignes voisines ne sont pas touchées. */
function centers(chars, glyphOf) {
  const mid = (q, t) => [(q[0] + q[2]) / 2 * (1 - t) + (q[4] + q[6]) / 2 * t, (q[1] + q[3]) / 2 * (1 - t) + (q[5] + q[7]) / 2 * t];
  return chars.flatMap((ch, k) => {
    if (!ch.c.trim() && !glyphOf[k]) return [];
    const c = mid(ch.quad, 0.55), e = ch.size * 0.02;
    return [[c[0] - e, c[1] - e, c[0] + e, c[1] - e, c[0] - e, c[1] + e, c[0] + e, c[1] + e]];
  });
}
/**
 * Efface des lettres. Celles d'un autre texte posé au même endroit disparaîtraient avec elles :
 * elles sont rendues en résultat, à redessiner telles quelles.
 */
function eraseText(p, quads, ctx, lines, gone) {
  if (!quads.length) return [];
  // Ligne entière : redessiner quelques lettres seulement couperait les mots pour la recherche.
  const back = [], left = [];
  for (const l of lines) {
    const chars = l.chars.filter((ch) => ch.c.trim() && !gone.has(ch));
    if (chars.length) left.push({ chars, boxes: chars.map((ch) => quadsBox([ch.quad])) });
  }
  for (let k = 0; k < quads.length; k++) {
    const e = quads[k];
    for (let i = left.length - 1; i >= 0; i--) {
      const { chars, boxes } = left[i];
      if (!boxes.some((r) => e[6] >= r[0] && e[0] <= r[2] && e[7] >= r[1] && e[1] <= r[3])) continue;
      left.splice(i, 1);
      for (const ch of chars) {
        const at = ctx.all.filter((g) => g.gid >= 0 && near(g.o, ch.o, 0.05 + ch.size * 0.01)), g = at.find((g) => g.uni === ch.c.codePointAt(0)) || at.find((g) => g.font.getName() === ch.font.getName());
        if (!g) continue;
        const own = reusable(g.font, [g.gid], ctx.cache) ? g : picker(ctx, {})(ch, g, ch.c);
        back.push({ font: own.font, gid: own.gid, uni: ch.c.codePointAt(0), color: toRgb(ch.color), trm: [...g.trm.slice(0, 4), ch.o[0], ch.o[1]] });
        quads.push(...centers([ch], [g])); // effacée à coup sûr, donc jamais dessinée deux fois
      }
    }
  }
  const a = p.createAnnotation("Redact");
  a.setQuadPoints(quads);
  a.applyRedaction(0, 0, 0, 0);
  return back;
}

/**
 * Modifie une ligne de texte. Le texte d'origine est réellement retiré du PDF.
 * La police d'origine est conservée quand elle le permet.
 */
api.editLine = ({ id, page, index, original, text, size, color, fam, bold, italic, dx = 0, dy = 0 }) => op(id, "Modification du texte", (d) => {
  const p = d.loadPage(page);
  const all = pageLines(p), line = all[index];
  const before = line?.chars.map((x) => x.c).join("");
  if (!line || before !== original) fail("La page a changé, sélectionnez à nouveau le texte.");
  if (line.wmode !== 0) fail("Le texte vertical n'est pas modifiable.");
  text = text.replace(/[\r\n\t]+/g, " ");
  const chars = line.chars;
  const restyle = size || color || fam || bold !== undefined || italic !== undefined || dx || dy;

  const olds = chars.map((x) => x.c), news = [...text];
  let pre = 0, suf = 0;
  while (pre < olds.length && pre < news.length && olds[pre] === news[pre]) pre++;
  while (suf < olds.length - pre && suf < news.length - pre && olds[olds.length - 1 - suf] === news[news.length - 1 - suf]) suf++;
  if (!restyle && pre === olds.length && pre === news.length) return { fallback: false };

  const ctx = textContext(p), { cache } = ctx, glyphOf = glyphsOf(ctx, chars), pick = picker(ctx, { fam, bold, italic });
  const [ux, uy] = line.dir;
  // Ligne entière réécrite si ses polices le permettent, sinon seulement à partir du changement.
  const whole = restyle || chars.slice(0, pre).every((ch, k) => !ch.c.trim() || (glyphOf[k] && reusable(glyphOf[k].font, [glyphOf[k].gid], cache)));
  const start = whole ? 0 : pre;

  // Position : avance d'origine pour les caractères conservés, sinon métrique de la police.
  const out = [];
  const at = (k) => (chars[k].o[0] - chars[0].o[0]) * ux + (chars[k].o[1] - chars[0].o[1]) * uy;
  const quadEnd = (k) => ((chars[k].quad[2] - chars[0].o[0]) * ux + (chars[k].quad[3] - chars[0].o[1]) * uy);
  const adv = (k) => (k + 1 < chars.length ? at(k + 1) : quadEnd(k)) - at(k);
  let pen = start < chars.length ? at(start) : quadEnd(chars.length - 1);
  for (let k = start; k < news.length; k++) {
    const keep = k < pre ? k : k >= news.length - suf ? olds.length - (news.length - k) : -1;
    const refI = keep >= 0 ? keep : Math.max(0, Math.min(pre > 0 ? pre - 1 : 0, chars.length - 1));
    const ref = chars[refI];
    const rg = glyphOf[refI] || glyphOf.find(Boolean);
    const sz = size || ref.size;
    const g = pick(ref, rg, news[k]);
    // Reprend la matrice d'origine (étirement, inclinaison) quand la police est conservée.
    let mt = rg && g.font === rg.font ? rg.trm.slice(0, 4).map((v) => v * (sz / ref.size)) : [sz * ux, sz * uy, sz * uy, -sz * ux];
    const hx = Math.hypot(mt[0], mt[1]);
    if (news[k].trim()) out.push({
      font: g.font, gid: g.gid, uni: news[k].codePointAt(0), color: color ? rgb(color) : toRgb(ref.color),
      trm: [...mt, chars[0].o[0] + pen * ux + dx, chars[0].o[1] + pen * uy + dy],
    });
    const same = keep >= 0 && (!rg || g.font === rg.font || !news[k].trim());
    pen += same ? adv(keep) * (sz / ref.size) : g.font.advanceGlyph(g.gid) * hx;
  }

  out.unshift(...eraseText(p, centers(chars.slice(start), glyphOf.slice(start)), ctx, all, new Set(chars)));
  writeGlyphs(d, d.loadPage(page), out);
  return { fallback: ctx.fallback };
});

// ---------------------------------------------------------------- images existantes

function pageImages(page) {
  const out = [];
  page.toStructuredText("preserve-images").walk({ onImageBlock(bbox, trm, image) { out.push(Object.assign([...bbox], { trm, image })); } });
  return out;
}

api.images = ({ id, page }) => pageImages(entry(id).doc.loadPage(page)).map((b) => [...b]);

/** Retire une image de la page sans toucher à ses voisines. */
function eraseImage(p, all, index) {
  const box = all[index];
  let pt = null;
  for (let i = 1; i < 20 && !pt; i++) for (let j = 1; j < 20 && !pt; j++) {
    const x = box[0] + ((box[2] - box[0]) * i) / 20, y = box[1] + ((box[3] - box[1]) * j) / 20;
    if (!all.some((b, k) => k !== index && x > b[0] - 1 && x < b[2] + 1 && y > b[1] - 1 && y < b[3] + 1)) pt = [x, y];
  }
  if (!pt) fail("Cette image est entièrement superposée à une autre et ne peut pas être isolée.");
  const a = p.createAnnotation("Redact"), e = 0.2;
  a.setRect([pt[0] - e, pt[1] - e, pt[0] + e, pt[1] + e]);
  a.applyRedaction(0, 1, 0, 1);
}

api.editImage = ({ id, page, index, file }) => op(id, file ? "Remplacement d'image" : "Suppression d'image", (d) => {
  const p = d.loadPage(page), all = pageImages(p), box = all[index];
  if (!box) fail("Image introuvable.");
  const cx = (box[0] + box[2]) / 2, cy = (box[1] + box[3]) / 2;
  eraseImage(p, all, index);
  if (file) stamp(d, d.loadPage(page), file, null, cx, cy, box[2] - box[0], box[3] - box[1]);
});

// ---------------------------------------------------------------- blocs de texte

const textOf = (l) => l.chars.map((x) => x.c).join("");
const flat = (l) => !l.wmode && l.dir[0] > 0.999;
const mean = (l) => l.chars.reduce((s, x) => s + x.size, 0) / l.chars.length;
const baseline = (l) => l.chars[0].o[1];
const median = (v) => [...v].sort((a, b) => a - b)[v.length >> 1];
const mostly = (l, f) => l.chars.filter((x) => x.c.trim() && f(x.font)).length > l.chars.filter((x) => x.c.trim()).length * 0.8;
/** Largeur du premier mot : s'il tenait au bout de la ligne précédente, le retour à la ligne était voulu. */
const firstWord = (l) => { const k = l.chars.findIndex((x) => !x.c.trim()); return l.chars[k < 0 ? l.chars.length - 1 : k - 1].quad[2] - l.bbox[0]; };

/** Fin de ligne coupée dans un mot : trait d'union, ou tiret de césure ajouté par le logiciel d'origine. */
const GLUED = /\p{L}[-\u2010\u00ad]$/u;

/** Regroupe les lignes en blocs, comme les cadres de texte d'Acrobat. */
function pageBlocks(p) {
  const seen = pageGlyphs(p), all = pageLines(p), lines = all.map((l, index) => Object.assign(l, { index })).filter((l) => !l.wmode && !isScan(l, seen));
  const beside = (l) => lines.filter((o) => o !== l && Math.abs(baseline(o) - baseline(l)) < mean(l) * 0.4 && (o.bbox[0] >= l.bbox[2] || o.bbox[2] <= l.bbox[0])).length;
  const blocks = [];
  for (const l of [...lines].sort((a, b) => baseline(a) - baseline(b) || a.bbox[0] - b.bbox[0])) {
    let best = null;
    if (flat(l)) for (const b of blocks) {
      const a = b.lines.at(-1), size = mean(a), gap = baseline(l) - baseline(a), t = size * 0.35;
      if (!flat(a) || Math.abs(size - mean(l)) > size * 0.12 || gap < size * 0.8 || gap > size * 1.75 || (b.gap && Math.abs(gap - b.gap) > size * 0.12)) continue;
      if (mostly(a, isBold) !== mostly(l, isBold)) continue;
      const same = [0, 1, 2].map((k) => { const v = (x) => (k === 1 ? (x[0] + x[2]) / 2 : x[k]); return Math.abs(v(l.bbox) - v(a.bbox)) < t; });
      const over = Math.min(a.bbox[2], l.bbox[2]) - Math.max(a.bbox[0], l.bbox[0]), wide = Math.min(a.bbox[2] - a.bbox[0], l.bbox[2] - l.bbox[0]);
      // Un retrait de première ligne ou de puce ne sépare pas un paragraphe.
      const indent = b.lines.length === 1 && Math.abs(l.bbox[0] - a.bbox[0]) < size * 3 && over > wide * 0.6 && a.bbox[2] - a.bbox[0] > size * 12;
      if (over <= 0 || !(same.some(Boolean) || indent)) continue;
      const soft = Math.max(...b.lines.map((x) => x.bbox[2]), l.bbox[2]) - a.bbox[2] < firstWord(l) + size * 0.3;
      // Cellules d'un tableau : au moins trois colonnes, ou deux avec des lignes espacées. Deux adresses côte à côte restent des blocs.
      const cols = Math.min(beside(a), beside(l));
      if (cols && (cols > 1 || gap > size * 1.5) && !(soft && wide > size * 8)) continue;
      if (!best || gap < best.d) best = { b, d: gap };
    }
    if (best) { best.b.gap ??= best.d; best.b.lines.push(l); } else blocks.push({ lines: [l] });
  }
  return Object.assign(blocks.map((b) => {
    const L = b.lines, box = [0, 1, 2, 3].map((k) => Math[k < 2 ? "min" : "max"](...L.map((l) => l.bbox[k]))), size = median(L.map(mean)), t = size * 0.3;
    const near1 = (k, list) => list.every((l) => Math.abs((k === 1 ? (l.bbox[0] + l.bbox[2]) / 2 : l.bbox[k]) - (k === 1 ? (list[0].bbox[0] + list[0].bbox[2]) / 2 : list[0].bbox[k])) < t);
    // Bloc étroit (adresse, coordonnées) : ses retours à la ligne sont voulus.
    const soft = L.map((l, i) => i + 1 < L.length && box[2] - box[0] > size * 14 && box[2] - box[0] - (l.bbox[2] - l.bbox[0]) - (l.bbox[0] - box[0]) * (near1(0, L) ? 0 : 0.5) < firstWord(L[i + 1]) + size * 0.3);
    const full = L.filter((_, i) => soft[i]);
    const align = L.length < 2 ? "left" : near1(0, L.slice(1)) ? (full.length > 1 && near1(2, full) ? "justify" : "left") : near1(1, L) ? "center" : near1(2, L) ? "right" : "left";
    let text = "";
    L.forEach((l, i) => { const s = textOf(l); text += s + (i + 1 === L.length ? "" : soft[i] ? (GLUED.test(s) ? "" : " ") : "\n"); });
    return { lines: L, bbox: box, size, align, soft, gap: b.gap || size * 1.2, text, flat: L.every(flat) };
  }), { all });
}

api.blocks = ({ id, page }) => pageBlocks(entry(id).doc.loadPage(page)).map((b, index) => {
  // Style le plus présent : un premier mot en gras ne fait pas un bloc en gras.
  const seen = new Map(); let c = null;
  for (const l of b.lines) for (const x of l.chars) if (x.c.trim()) { const k = x.font.getName() + hex(x.color), e = seen.get(k) || { x, n: 0 }; e.n++; seen.set(k, e); }
  for (const e of seen.values()) if (!c || e.n > c.n) c = e;
  c = c.x; const name = c.font.getName();
  return {
    index, bbox: b.bbox, text: b.text, align: b.align, gap: b.gap, flat: b.flat, size: Math.round(b.size * 10) / 10, color: hex(c.color),
    lines: b.lines.map((l) => ({ index: l.index, text: textOf(l), bbox: l.bbox })),
    font: name.replace(/^[A-Z]{6}\+/, ""), base: baseName(name), installed: findByPdfName(name)?.family || null, family: family(c.font), bold: isBold(c.font), italic: isItalic(c.font),
  };
});

const MOVED = "La page a changé, sélectionnez à nouveau le texte.";
/** Déplace ou supprime des lignes et des images, en une seule étape annulable. Le dessin des lettres ne change pas. */
api.arrange = ({ id, page, lines = [], images = [] }) => op(id, lines.concat(images).every((x) => x.remove) ? "Suppression" : "Déplacement", (d) => {
  const p = d.loadPage(page), all = pageLines(p), pics = pageImages(p), ctx = textContext(p), out = [], quads = [], draw = [];
  for (const { index, original, dx = 0, dy = 0, remove } of lines) {
    const l = all[index]; if (!l || textOf(l) !== original) fail(MOVED);
    if (l.wmode) fail("Le texte vertical n'est pas modifiable.");
    const g = glyphsOf(ctx, l.chars), pick = picker(ctx, {});
    quads.push(...centers(l.chars, g));
    if (!remove) l.chars.forEach((ch, k) => {
      if (!ch.c.trim()) return;
      const o = g[k], q = o && o.gid > 0 && reusable(o.font, [o.gid], ctx.cache) ? o : pick(ch, o || g.find(Boolean), ch.c), s = ch.size, [ux, uy] = l.dir;
      out.push({ font: q.font, gid: q.gid, uni: ch.c.codePointAt(0), color: toRgb(ch.color), trm: [...(o && q.font === o.font ? o.trm.slice(0, 4) : [s * ux, s * uy, s * uy, -s * ux]), ch.o[0] + dx, ch.o[1] + dy] });
    });
  }
  for (const { index, rect, remove } of images) {
    const b = pics[index] || fail("Image introuvable."), r = rect && norm(rect);
    if (!remove) {
      const fit = Matrix.concat(Matrix.concat(Matrix.translate(-b[0], -b[1]), Matrix.scale((r[2] - r[0]) / (b[2] - b[0]), (r[3] - r[1]) / (b[3] - b[1]))), Matrix.translate(r[0], r[1]));
      draw.push({ ref: imageRef(d, b.image), trm: Matrix.concat(Matrix.concat([1, 0, 0, -1, 0, 1], b.trm), fit), under: all.some((l) => l.bbox[0] < b[2] && l.bbox[2] > b[0] && l.bbox[1] < b[3] && l.bbox[3] > b[1]) });
    }
  }
  // Les zones cliquables suivent leur texte.
  const inside = (b, r) => (b[0] + b[2]) / 2 > r[0] && (b[0] + b[2]) / 2 < r[2] && (b[1] + b[3]) / 2 > r[1] && (b[1] + b[3]) / 2 < r[3];
  for (const k of p.getLinks()) {
    const b = k.getBounds(); if (lines.some((l) => l.remove && inside(b, all[l.index].bbox))) p.deleteLink(k);
  }
  // Écrit dans l'objet lui-même : Link.setBounds de MuPDF y inscrit une position non convertie.
  const annots = p.getObject().get("Annots"), M = p.getTransform(), I = Matrix.invert(M);
  if (annots.isArray()) for (let k = 0; k < annots.length; k++) {
    const o = annots.get(k); if (o.get("Subtype").asName() !== "Link") continue;
    const at = (n) => o.get("Rect").get(n).asNumber(), b = m.Rect.transform([at(0), at(1), at(2), at(3)], M), mv = lines.find((l) => !l.remove && inside(b, all[l.index].bbox));
    if (mv) { const x = mv.dx || 0, y = mv.dy || 0; o.put("Rect", m.Rect.transform([b[0] + x, b[1] + y, b[2] + x, b[3] + y], I)); o.delete("QuadPoints"); }
  }
  for (const { index } of images) eraseImage(p, pics, index);
  out.unshift(...eraseText(p, quads, ctx, all, new Set(lines.flatMap((l) => all[l.index].chars))));
  const q = d.loadPage(page);
  for (const i of draw) drawImage(d, q, i);
  writeGlyphs(d, q, out);
  return { fallback: ctx.fallback };
});

/** Dessine une image dans le contenu de la page ; sous le texte si elle en portait déjà. */
function drawImage(doc, page, { ref, trm, under }) {
  const pobj = page.getObject();
  let res = pobj.getInheritable("Resources");
  if (!res.isDictionary()) { pobj.put("Resources", doc.newDictionary()); res = pobj.get("Resources"); }
  else if (pobj.get("Resources").isNull()) { pobj.put("Resources", res); res = pobj.get("Resources"); }
  if (!res.get("XObject").isDictionary()) res.put("XObject", doc.newDictionary());
  const x = res.get("XObject"); let k = 1; while (!x.get(`AtlI${k}`).isNull()) k++;
  x.put(`AtlI${k}`, ref);
  appendContent(doc, pobj, `q ${Matrix.concat(trm, Matrix.invert(page.getTransform())).map((v) => +v.toFixed(5)).join(" ")} cm /AtlI${k} Do Q\n`, under);
}

/**
 * Réécrit un bloc : texte, largeur, alignement ou style. Les mots se replacent dans le cadre
 * comme dans un traitement de texte ; chaque lettre conservée garde sa police et sa couleur.
 */
api.editBlock = ({ id, page, index, original, text = original, left, width, align, size, color, fam, bold, italic, dy = 0 }) => op(id, "Modification du texte", (d) => {
  const p = d.loadPage(page), blocks = pageBlocks(p), b = blocks[index];
  if (!b || b.text !== original) fail(MOVED);
  if (!b.flat) fail("Ce texte est incliné : il se modifie ligne par ligne.");
  text = text.replace(/\r\n?/g, "\n").replace(/\t/g, " ").trimEnd();
  const ctx = textContext(p), pick = picker(ctx, { fam, bold, italic }), L = b.lines, x0 = b.bbox[0], was = b.align, quads = [];
  align ||= was; left ??= x0; width ??= b.bbox[2] - x0;
  // Suite de caractères du bloc, avec le glyphe, l'avance d'origine et les retraits de chaque paragraphe.
  const old = [];
  let fresh = true;
  L.forEach((l, i) => {
    const g = glyphsOf(ctx, l.chars); quads.push(...centers(l.chars, g));
    l.chars.forEach((ch, k) => {
      const next = l.chars[k + 1], o = { c: ch.c, ch, g: g[k] || g.find(Boolean), adv: (next ? next.o[0] : ch.quad[2]) - ch.o[0], exact: !!g[k] };
      if (!k && fresh && was !== "center" && was !== "right") o.indent = [l.bbox[0] - x0, (b.soft[i] ? L[i + 1].bbox[0] : l.bbox[0]) - x0];
      old.push(o);
    });
    fresh = !b.soft[i];
    const last = old.at(-1);
    if (b.soft[i] && GLUED.test(textOf(l)) && last.c !== "-") last.cut = true;
    if (i + 1 < L.length && !(b.soft[i] && GLUED.test(textOf(l)))) old.push({ c: b.soft[i] ? " " : "\n", ch: last.ch, g: last.g });
  });
  const news = [...text], n = news.length, m0 = old.length;
  let pre = 0, suf = 0;
  while (pre < m0 && pre < n && old[pre].c === news[pre]) pre++;
  while (suf < m0 - pre && suf < n - pre && old[m0 - 1 - suf].c === news[n - 1 - suf]) suf++;
  const items = news.map((c, k) => {
    const keep = k < pre ? old[k] : k >= n - suf ? old[m0 - (n - k)] : null, ref = keep || old[Math.max(0, Math.min(pre ? pre - 1 : 0, m0 - 1))];
    if (c === "\n") return { c, ch: ref.ch };
    const sz = size || ref.ch.size, ratio = sz / ref.ch.size;
    const own = keep?.exact && !fam && bold === undefined && italic === undefined && keep.g.gid > 0 && reusable(keep.g.font, [keep.g.gid], ctx.cache);
    const f = own ? keep.g : pick(ref.ch, ref.g, c), mt = f.font === ref.g.font ? ref.g.trm.slice(0, 4).map((v) => v * ratio) : [sz, 0, 0, -sz];
    const natural = f.font.advanceGlyph(f.gid) * Math.hypot(mt[0], mt[1]), space = !c.trim();
    // Dans un texte justifié, les espaces étirées reprennent leur largeur normale.
    const adv = keep?.adv != null && (f.font === ref.g.font || space) && !(space && was === "justify" && keep.adv * ratio < sz * 1.2) ? keep.adv * ratio : natural || sz * 0.25;
    return { c, space, adv, font: f.font, gid: f.gid, mt, sz, color: color ? rgb(color) : toRgb(ref.ch.color), cut: keep?.cut, indent: keep?.indent?.map((v) => v * ratio) };
  });
  // Mise en lignes.
  const rows = [], limit = width + Math.max(0.6, width * 0.004), wide = (r) => r.reduce((s, x) => s + (x.cut ? 0 : x.adv), 0);
  // Un tiret de césure ne reste qu'en fin de ligne.
  const strip = (r) => { while (r.length && r.at(-1).space) r.pop(); return r.filter((x, i) => !x.cut || i === r.length - 1).map((x) => (x.cut ? { ...x, cut: false } : x)); };
  for (let k = 0; k <= n;) {
    const end = items.findIndex((x, i) => i >= k && x.c === "\n"), stop = end < 0 ? n : end, par = items.slice(k, stop), [i1, i2] = par[0]?.indent || [0, 0];
    let row = [], used = 0, lead = i1, cut = 0;
    const push = (r, more) => { rows.push({ row: strip(r), lead, soft: more }); lead = i2; };
    for (let j = 0; j < par.length; j++) {
      const x = par[j];
      row.push(x); if (!x.cut) used += x.adv;
      if (x.space || (x.cut && used + x.adv <= limit - lead) || (x.c === "-" && used <= limit - lead && row.length > 2 && !row.at(-2).space)) cut = row.length;
      if (!x.space && used > limit - lead && row.length > 1) {
        const at = cut && cut < row.length ? cut : row.length - 1, rest = row.slice(at);
        push(row.slice(0, at), true); row = rest; used = wide(row); cut = 0;
      }
    }
    push(row, false);
    k = stop + 1;
    if (end < 0) break;
  }
  const out = [], gap = size ? b.gap * (size / b.size) : b.gap, y0 = baseline(L[0]);
  rows.forEach(({ row, lead, soft }, i) => {
    if (align === "center" || align === "right") lead = 0;
    const free = width - lead - wide(row), gaps = row.filter((x) => x.space).length, more = align === "justify" && soft && gaps ? free / gaps : 0;
    let x = left + lead + (align === "center" ? free / 2 : align === "right" ? free : 0);
    const y = (!size && i < L.length ? baseline(L[i]) : !size && rows.length > L.length && i >= L.length ? baseline(L.at(-1)) + gap * (i - L.length + 1) : y0 + gap * i) + dy;
    for (const g of row) { if (!g.space) out.push({ font: g.font, gid: g.gid, uni: g.c.codePointAt(0), color: g.color, trm: [...g.mt, x, y] }); x += g.adv + (g.space ? more : 0); }
  });
  out.unshift(...eraseText(p, quads, ctx, blocks.all, new Set(L.flatMap((l) => l.chars))));
  writeGlyphs(d, d.loadPage(page), out);
  return { fallback: ctx.fallback, rows: rows.length };
});

// ---------------------------------------------------------------- annotations

function describe(a, index) {
  const type = a.getType();
  const o = { index, type, rect: a.getBounds(), contents: a.getContents(), opacity: a.getOpacity() };
  if (a.hasRect()) o.rect = a.getRect();
  if (type === "FreeText") {
    const da = a.getDefaultAppearance();
    o.size = da.size; o.color = hex(da.color.length ? da.color : [0]); Object.assign(o, ftStyle(a));
  } else { const c = a.getColor(); o.color = c.length ? hex(c) : null; }
  if (a.hasBorder()) o.width = a.getBorderWidth();
  o.movable = ["FreeText", "Stamp", "Square", "Circle", "Line", "Ink", "Text", "Redact"].includes(type) && !(type === "Redact" && a.hasQuadPoints() && a.getQuadPoints().length);
  o.resizable = ["FreeText", "Stamp", "Square", "Circle"].includes(type) || (type === "Redact" && o.movable);
  return o;
}

api.annots = ({ id, page }) => entry(id).doc.loadPage(page).getAnnotations().map(describe).filter((a) => a.type !== "Popup" && a.type !== "Link");

/** Coupe un texte en lignes tenant dans `width`. */
function wrapText(text, font, size, width) {
  const w = (t) => textRun(t, font, size, 0, 0, []).width, out = [];
  for (const para of text.replace(/\r\n?/g, "\n").split("\n")) {
    let line = "";
    for (const word of para.split(/(?<= )/)) {
      if (line && w((line + word).trimEnd()) > width) { out.push(line.trimEnd()); line = ""; }
      let rest = word;
      while (w(rest.trimEnd()) > width && rest.trimEnd().length > 1) { let n = rest.length - 1; while (n > 1 && w(rest.slice(0, n)) > width) n--; out.push(rest.slice(0, n)); rest = rest.slice(n); }
      line += rest;
    }
    out.push(line.trimEnd());
  }
  return out;
}

const ftStyle = (a) => {
  const o = a.getObject().get("AtelierFont");
  return o.isDictionary() ? { fam: o.get("F").asString(), bold: o.get("B").valueOf() === true, italic: o.get("I").valueOf() === true } : { fam: { TiRo: "Times", Cour: "Courier" }[a.getDefaultAppearance().font] || "Helvetica", bold: false, italic: false };
};
const FT_LINE = 1.2;
/** Dessine un texte ajouté dans la police choisie, et ajuste la hauteur du cadre. */
function drawFreeText(d, page, a, st) {
  const o = a.getObject(), style = d.newDictionary();
  style.put("F", d.newString(st.fam)); style.put("B", !!st.bold); style.put("I", !!st.italic);
  o.put("AtelierFont", style);
  const da = a.getDefaultAppearance(), font = chosenFont(st.fam, st.bold, st.italic), color = toRgb(da.color.length ? da.color : [0]);
  const r = a.getRect(), W = r[2] - r[0], lines = wrapText(a.getContents(), font, da.size, Math.max(4, W - 4));
  const H = Math.max(r[3] - r[1], lines.length * da.size * FT_LINE + 4);
  if (H > r[3] - r[1]) a.setRect([r[0], r[1], r[2], r[1] + H]);
  a.update();
  const seen = new Map();
  const glyphs = lines.flatMap((t, i) => textRun(t, font, da.size, 2, 2 + da.size * (0.95 + i * FT_LINE), color).glyphs);
  if (st.fam.startsWith("sys:") && !reusable(font, [...new Set(glyphs.filter((g) => g.font === font).map((g) => g.gid))], seen)) fail(`La police « ${st.fam.slice(4)} » ne peut pas être intégrée correctement dans un PDF. Choisissez-en une autre.`);
  const rot = page.getObject().getInheritable("Rotate"), ang = ((rot.isNull() ? 0 : rot.asNumber()) * Math.PI) / 180, fonts = d.newDictionary();
  const body = glyphs.length ? glyphStream(d, fonts, glyphs, [1, 0, 0, -1, 0, H]) : "";
  o.put("AP", { N: d.addStream(body, { Type: "XObject", Subtype: "Form", BBox: [0, 0, W, H], Matrix: [Math.round(Math.cos(ang)), Math.round(Math.sin(ang)), -Math.round(Math.sin(ang)), Math.round(Math.cos(ang)), 0, 0], Resources: { Font: fonts } }) });
}

const FT_FONT = { Helvetica: "Helv", Times: "TiRo", Courier: "Cour" };

function stamp(doc, page, file, data, cx, cy, maxW, maxH) {
  let img;
  try { img = readImage(file, data); } catch { fail("Image illisible."); }
  const k = Math.min(maxW / img.getWidth(), maxH / img.getHeight());
  const w = img.getWidth() * k, h = img.getHeight() * k;
  const a = page.createAnnotation("Stamp");
  a.setRect([cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2]);
  a.setStampImage(img);
  const xo = a.getObject().get("AP").get("N").get("Resources").get("XObject");
  if (xo.isDictionary()) { const dead = []; xo.forEach((v, k) => { if (!v.isStream()) dead.push(k); }); for (const k of dead) xo.put(k, imageRef(doc, img)); }
  a.setRect([cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2]);
  a.update();
  return a;
}

const norm = (r) => [Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[0], r[2]), Math.max(r[1], r[3])];

api.addAnnot = ({ id, page, type, rect, quads, line, ink, text, color = "#d92d20", width = 2, opacity = 1, size = 14, fam = "Helvetica", arrow, file, data, bold = false, italic = false }) => op(id, "Ajout", (d) => {
  const p = d.loadPage(page);
  if (type === "Stamp") {
    const r = norm(rect);
    stamp(d, p, file, data, (r[0] + r[2]) / 2, (r[1] + r[3]) / 2, r[2] - r[0], r[3] - r[1]);
    return p.getAnnotations().length - 1;
  }
  const a = p.createAnnotation(type);
  if (type === "FreeText") {
    a.setRect(norm(rect));
    a.setDefaultAppearance(FT_FONT[fam] || "Helv", size, rgb(color));
    a.setBorderWidth(0);
    a.setContents(text);
  } else if (["Highlight", "Underline", "StrikeOut"].includes(type)) {
    if (!quads?.length) fail("Sélectionnez d'abord du texte.");
    a.setQuadPoints(quads); a.setColor(rgb(color));
  } else if (type === "Line") {
    a.setLine(line[0], line[1]); a.setColor(rgb(color)); a.setBorderWidth(width);
    if (arrow) a.setLineEndingStyles("None", "ClosedArrow"), a.setInteriorColor(rgb(color));
  } else if (type === "Ink") {
    a.setInkList(ink); a.setColor(rgb(color)); a.setBorderWidth(width);
  } else if (type === "Text") {
    a.setRect([rect[0], rect[1], rect[0] + 20, rect[1] + 20]); a.setContents(text); a.setColor(rgb(color));
  } else if (type === "Redact") {
    if (quads) a.setQuadPoints(quads); else a.setRect(norm(rect));
  } else if (type === "Square" || type === "Circle") {
    a.setRect(norm(rect)); a.setColor(rgb(color)); a.setBorderWidth(width);
  } else fail("Annotation inconnue.");
  if (opacity < 1) a.setOpacity(opacity);
  a.update();
  if (type === "FreeText") drawFreeText(d, p, a, { fam, bold, italic });
  return p.getAnnotations().length - 1;
});

api.updateAnnot = ({ id, page, index, rect, dx, dy, text, color, size, width, fam, bold, italic }) => op(id, "Modification", (d) => {
  const p = d.loadPage(page), a = p.getAnnotations()[index] || fail("Annotation introuvable.");
  const type = a.getType(), ours = type === "FreeText" && !a.getObject().get("AtelierFont").isNull(), st = type === "FreeText" ? ftStyle(a) : null;
  if (dx || dy) {
    const mv = ([x, y]) => [x + (dx || 0), y + (dy || 0)];
    if (type === "Line") a.setLine(...a.getLine().map(mv));
    else if (type === "Ink") a.setInkList(a.getInkList().map((s) => s.map(mv)));
    else { const r = a.getRect(); a.setRect([...mv(r), ...mv(r.slice(2))]); }
  }
  if (rect) a.setRect(norm(rect));
  if (text !== undefined) a.setContents(text);
  if (type === "FreeText" && (color || size)) {
    const da = a.getDefaultAppearance();
    a.setDefaultAppearance(da.font || "Helv", size || da.size, color ? rgb(color) : da.color);
  } else if (color) { a.setColor(rgb(color)); if (type === "Line") a.setInteriorColor(rgb(color)); }
  if (width && a.hasBorder() && type !== "FreeText") a.setBorderWidth(width);
  a.update();
  if (ours || (st && (fam || bold !== undefined || italic !== undefined))) drawFreeText(d, p, a, { fam: fam || st.fam, bold: bold ?? st.bold, italic: italic ?? st.italic });
});

api.deleteAnnot = ({ id, page, index }) => op(id, "Suppression", (d) => {
  const p = d.loadPage(page);
  p.deleteAnnotation(p.getAnnotations()[index] || fail("Annotation introuvable."));
});

api.redactCount = ({ id }) => {
  const d = entry(id).doc;
  let n = 0;
  for (let i = 0; i < d.countPages(); i++) n += d.loadPage(i).getAnnotations().filter((a) => a.getType() === "Redact").length;
  return n;
};

api.applyRedactions = ({ id }) => op(id, "Caviardage", (d) => {
  let n = 0;
  for (let i = 0; i < d.countPages(); i++) {
    const p = d.loadPage(i);
    const marks = p.getAnnotations().filter((a) => a.getType() === "Redact");
    if (!marks.length) continue;
    n += marks.length;
    // Les commentaires, liens et tampons sous la zone partent aussi.
    const zones = marks.map((a) => a.getBounds());
    const hit = (r) => zones.some((z) => r[0] < z[2] && r[2] > z[0] && r[1] < z[3] && r[3] > z[1]);
    for (const a of p.getAnnotations()) if (a.getType() !== "Redact" && hit(a.getBounds())) p.deleteAnnotation(a);
    for (const w of p.getWidgets()) if (hit(w.getBounds())) p.deleteAnnotation(w);
    for (const l of p.getLinks()) if (hit(l.getBounds())) p.deleteLink(l);
    p.applyRedactions(true, 2, 1, 0);
  }
  pruneFields(d);
  if (!n) fail("Aucune zone à caviarder. Tracez d'abord des zones avec l'outil Caviarder.");
  return n;
});

api.flatten = ({ id }) => op(id, "Aplatissement", (d) => { d.bake(true, true); });

// ---------------------------------------------------------------- formulaires

api.widgets = ({ id, page }) => entry(id).doc.loadPage(page).getWidgets().map((w, index) => ({
  index, rect: w.getBounds(), name: w.getName(), label: w.getLabel(), type: w.getFieldType(), value: w.getFieldType() === "signature" ? "" : w.getValue(),
  signed: w.getFieldType() === "signature" && fieldOf(w.getObject()).get("V").isDictionary(),
  multiline: w.isText() && w.isMultiline(), readOnly: w.isReadOnly(), maxLen: w.isText() ? w.getMaxLen() : 0,
  options: w.isChoice() ? w.getOptions() : [],
}));

api.fill = ({ id, page, index, value }) => op(id, "Formulaire", (d) => {
  const p = d.loadPage(page), w = p.getWidgets()[index] || fail("Champ introuvable.");
  if (w.isReadOnly()) fail("Ce champ est en lecture seule.");
  if (w.isText()) w.setTextValue(value);
  else if (w.isChoice()) w.setChoiceValue(value);
  else if (w.isCheckbox() || w.isRadioButton()) w.toggle();
  p.update();
});

// ---------------------------------------------------------------- création de champs

const FF = { readOnly: 1, required: 2, multiline: 1 << 12, noToggleOff: 1 << 14, radio: 1 << 15, combo: 1 << 17 };
const FIELD_NAME = { text: "Texte", multiline: "Zone", checkbox: "Case", radio: "Groupe", combo: "Liste" };

function acroForm(d) {
  const root = d.getTrailer().get("Root");
  if (!root.get("AcroForm").isDictionary()) root.put("AcroForm", d.addObject({}));
  const form = root.get("AcroForm");
  if (!form.get("Fields").isArray()) form.put("Fields", d.newArray());
  if (!form.get("DR").isDictionary()) form.put("DR", d.newDictionary());
  if (!form.get("DR", "Font").isDictionary()) form.get("DR").put("Font", d.newDictionary());
  if (form.get("DR", "Font", "Helv").isNull()) form.get("DR", "Font").put("Helv", d.addSimpleFont(stdFont("Helvetica"), "Latin"));
  if (form.get("DA").isNull()) form.put("DA", d.newString("/Helv 12 Tf 0 g"));
  return form;
}

/** Objet portant le nom et la valeur : le widget lui-même ou son parent. */
const fieldOf = (w) => (w.get("T").isNull() && w.get("Parent").isDictionary() ? w.get("Parent") : w);
const topFields = (form) => { const o = new Map(); form.get("Fields").forEach((f) => { if (f.get("T").isString()) o.set(f.get("T").asString(), f); }); return o; };
const isRadio = (f) => f.getInheritable("FT").asName() === "Btn" && !!(f.getInheritable("Ff").valueOf() & FF.radio);

/** Retire du formulaire les champs qui ne sont plus sur aucune page, valeurs comprises. */
function pruneFields(d) {
  const form = d.getTrailer().get("Root", "AcroForm");
  if (!form.isDictionary() || !form.get("Fields").isArray()) return;
  const live = new Set();
  for (let i = 0; i < d.countPages(); i++) { const a = d.findPage(i).get("Annots"); if (a.isArray()) a.forEach((x) => { if (x.isIndirect()) live.add(x.asIndirect()); }); }
  const keep = (f, depth) => {
    const kids = f.get("Kids");
    if (depth > 50 || !kids.isArray()) return !f.isIndirect() || live.has(f.asIndirect()) || f.get("Subtype").isNull();
    filter(kids, depth + 1);
    return kids.length > 0;
  };
  const filter = (arr, depth) => { for (let i = arr.length - 1; i >= 0; i--) if (!keep(arr.get(i), depth)) arr.delete(i); };
  filter(form.get("Fields"), 0);
  if (form.get("CO").isArray()) form.delete("CO");
}

function freePage(p) { const i = opened.indexOf(p); if (i >= 0) opened.splice(i, 1); p.destroy(); }

function pageGeometry(d, page) {
  const p = d.loadPage(page), inv = Matrix.invert(p.getTransform()), b = p.getBounds();
  const rot = d.findPage(page).getInheritable("Rotate");
  freePage(p); // les champs sont écrits directement : la page doit être relue ensuite
  return { inv, bounds: b, rot: (((rot.isNull() ? 0 : rot.asNumber()) % 360) + 360) % 360 };
}

/** Apparence dessinée des cases et boutons radio. */
function buttonLook(d, w, h, rot, radio, on) {
  const n = (v) => +v.toFixed(3), a = (rot * Math.PI) / 180;
  let c = "q 1 g 0.35 G 1 w ";
  const oval = (cx, cy, rx, ry) => { const k = 0.5523; return [[cx + rx, cy, "m"], [cx + rx, cy + k * ry, cx + k * rx, cy + ry, cx, cy + ry, "c"], [cx - k * rx, cy + ry, cx - rx, cy + k * ry, cx - rx, cy, "c"], [cx - rx, cy - k * ry, cx - k * rx, cy - ry, cx, cy - ry, "c"], [cx + k * rx, cy - ry, cx + rx, cy - k * ry, cx + rx, cy, "c"]].map((x) => x.map((v) => (typeof v === "number" ? n(v) : v)).join(" ")).join(" "); };
  const m1 = Math.min(w, h);
  if (radio) { c += oval(w / 2, h / 2, m1 / 2 - 0.5, m1 / 2 - 0.5) + " b "; if (on) c += "0 g " + oval(w / 2, h / 2, m1 / 4, m1 / 4) + " f "; }
  else {
    c += `0.5 0.5 ${n(w - 1)} ${n(h - 1)} re b `;
    if (on) { const x = (w - m1) / 2, y = (h - m1) / 2; c += `0 G ${n(m1 * 0.11)} w 1 J 1 j ${n(x + m1 * 0.22)} ${n(y + m1 * 0.5)} m ${n(x + m1 * 0.42)} ${n(y + m1 * 0.28)} l ${n(x + m1 * 0.78)} ${n(y + m1 * 0.75)} l S `; }
  }
  return d.addStream(c + "Q", { Type: "XObject", Subtype: "Form", BBox: [0, 0, w, h], Matrix: [Math.round(Math.cos(a)), Math.round(Math.sin(a)), -Math.round(Math.sin(a)), Math.round(Math.cos(a)), 0, 0], Resources: {} });
}

const checkName = (s) => {
  const v = String(s ?? "").trim();
  if (!v) fail("Donnez un nom au champ.");
  if (v.includes(".")) fail("Le nom d'un champ ne peut pas contenir de point.");
  return v;
};
const stateName = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().replace(/[^A-Za-z0-9_-]+/g, "_");
const onState = (w) => { let k = null; const n = w.get("AP", "N"); if (n.isDictionary()) n.forEach((_, key) => { if (String(key) !== "Off") k = String(key); }); return k; };

function setRectPdf(w, geo, rect) { const q = m.Rect.transform(norm(rect), geo.inv); w.put("Rect", norm(q)); }

function drawButton(d, w, geo, rect, radio, state) {
  const q = norm(rect), W = q[2] - q[0], H = q[3] - q[1];
  w.put("AP", { N: { [state]: buttonLook(d, W, H, geo.rot, radio, true), Off: buttonLook(d, W, H, geo.rot, radio, false) } });
}

function setFlag(f, bit, on) { const v = f.get("Ff").isNull() ? 0 : f.get("Ff").asNumber(); f.put("Ff", on ? v | bit : v & ~bit); }

/** Applique libellé, caractère obligatoire, taille, longueur et choix. */
function applyFieldProps(d, f, w, kind, { label, required, size, maxLen, options }) {
  if (label !== undefined) { if (label.trim()) f.put("TU", d.newString(label.trim())); else f.delete("TU"); }
  if (required !== undefined) setFlag(f, FF.required, required);
  if (size !== undefined && kind !== "checkbox" && kind !== "radio") { if (!(size >= 4 && size <= 200)) fail("La taille doit être comprise entre 4 et 200."); w.put("DA", d.newString(`/Helv ${size} Tf 0 g`)); }
  if (maxLen !== undefined && (kind === "text" || kind === "multiline")) {
    if (maxLen > 0) { if (f.get("V").isString() && f.get("V").asString().length > maxLen) fail("La valeur déjà saisie dépasse cette longueur."); f.put("MaxLen", Math.round(maxLen)); } else f.delete("MaxLen");
  }
  if (options !== undefined && kind === "combo") {
    const list = [...new Set(options.map((o) => o.trim()).filter(Boolean))];
    if (!list.length) fail("Indiquez au moins un choix, un par ligne.");
    const arr = d.newArray(); list.forEach((o) => arr.push(d.newString(o))); f.put("Opt", arr);
    if (f.get("V").isString() && !list.includes(f.get("V").asString())) f.delete("V");
  }
}

/** Fait redessiner texte et listes par le moteur. */
function redrawField(d, page, num) {
  const p = d.loadPage(page);
  const ws = p.getWidgets(), i = ws.findIndex((x) => x.getObject().asIndirect() === num);
  if (i >= 0 && (ws[i].isText() || ws[i].isChoice())) { ws[i].getObject().delete("AP"); ws[i].update(); }
  p.update();
  return i;
}

const clampRect = (rect, b) => {
  const q = norm(rect), W = Math.min(q[2] - q[0], b[2] - b[0]), H = Math.min(q[3] - q[1], b[3] - b[1]);
  if (W < 4 || H < 4) fail("Le champ est trop petit.");
  const x = Math.max(b[0], Math.min(b[2] - W, q[0])), y = Math.max(b[1], Math.min(b[3] - H, q[1]));
  return [x, y, x + W, y + H];
};

api.addField = ({ id, page, kind, rect, name, value, ...props }) => op(id, "Champ de formulaire", (d) => {
  if (!FIELD_NAME[kind]) fail("Type de champ inconnu.");
  const geo = pageGeometry(d, page), form = acroForm(d), top = topFields(form), radio = kind === "radio";
  rect = clampRect(rect, geo.bounds);
  if (name === undefined) { let k = 1; while (top.has(FIELD_NAME[kind] + k)) k++; name = FIELD_NAME[kind] + k; }
  name = checkName(name);
  const group = top.get(name);
  if (group && !(radio && isRadio(group))) fail(`Le nom « ${name} » est déjà pris par un autre champ.`);
  const w = d.addObject({ Type: "Annot", Subtype: "Widget", F: 4, P: d.findPage(page), MK: { BC: [0.35], R: geo.rot }, BS: { W: 1, S: "Solid" } });
  setRectPdf(w, geo, rect);
  let f = w;
  if (radio) {
    f = group || d.addObject({ FT: "Btn", Ff: FF.radio | FF.noToggleOff, T: d.newString(name), V: d.newName("Off"), Kids: [] });
    if (!group) form.get("Fields").push(f);
    const used = new Set(); f.get("Kids").forEach((k) => used.add(onState(k)));
    let st = stateName(value), k = 1;
    if (st && used.has(st)) fail(`Le choix « ${st} » existe déjà dans ce groupe.`);
    if (!st || st === "Off") { while (used.has("Choix" + k)) k++; st = "Choix" + k; }
    w.put("Parent", f); f.get("Kids").push(w);
    w.put("AS", d.newName("Off")); w.get("MK").put("CA", d.newString("l"));
    drawButton(d, w, geo, rect, true, st);
  } else {
    w.put("T", d.newString(name));
    form.get("Fields").push(w);
    if (kind === "checkbox") {
      w.put("FT", d.newName("Btn")); w.put("V", d.newName("Off")); w.put("AS", d.newName("Off")); w.get("MK").put("CA", d.newString("4"));
      drawButton(d, w, geo, rect, false, "Oui");
    } else {
      w.put("FT", d.newName(kind === "combo" ? "Ch" : "Tx"));
      w.put("Ff", kind === "combo" ? FF.combo : kind === "multiline" ? FF.multiline : 0);
      if (kind === "combo" && !props.options) props.options = ["Choix 1", "Choix 2"];
      if (props.size === undefined) props.size = 12;
    }
  }
  applyFieldProps(d, f, w, kind, props);
  const pobj = d.findPage(page);
  if (!pobj.get("Annots").isArray()) pobj.put("Annots", d.newArray());
  pobj.get("Annots").push(w);
  return redrawField(d, page, w.asIndirect());
});

const kindOf = (w) => (w.isText() ? (w.isMultiline() ? "multiline" : "text") : w.isCheckbox() ? "checkbox" : w.isRadioButton() ? "radio" : w.isComboBox() ? "combo" : "other");

api.fields = ({ id, page }) => entry(id).doc.loadPage(page).getWidgets().map((w, index) => {
  const o = w.getObject(), f = fieldOf(o), kind = kindOf(w), da = o.getInheritable("DA");
  const size = da.isString() ? parseFloat(da.asString().match(/([\d.]+)\s+Tf/)?.[1]) : NaN;
  return {
    index, kind, rect: w.getBounds(), name: f.get("T").isString() ? f.get("T").asString() : w.getName(), label: f.get("TU").isString() ? f.get("TU").asString() : "",
    required: !!(w.getFieldFlags() & FF.required), size: size || 12, maxLen: w.isText() ? w.getMaxLen() : 0, options: w.isChoice() ? w.getOptions() : [], value: kind === "radio" ? onState(o) : "",
  };
});

api.updateField = ({ id, page, index, rect, name, value, ...props }) => op(id, "Champ de formulaire", (d) => {
  let p = d.loadPage(page), wd = p.getWidgets()[index] || fail("Champ introuvable.");
  const w = wd.getObject(), kind = kindOf(wd), radio = kind === "radio", num = w.asIndirect(), f = fieldOf(w);
  let box = wd.getBounds();
  wd = null;
  const geo = pageGeometry(d, page);
  if (name !== undefined && name.trim() !== f.get("T").asString()) {
    const v = checkName(name);
    if (topFields(acroForm(d)).has(v)) fail(`Le nom « ${v} » est déjà pris par un autre champ.`);
    f.put("T", d.newString(v));
  }
  let state = onState(w);
  const before = state;
  if (radio && value !== undefined && stateName(value) !== state) {
    const st = stateName(value);
    if (!st || st === "Off") fail("Donnez une valeur à ce choix.");
    f.get("Kids").forEach((k) => { if (k.asIndirect() !== num && onState(k) === st) fail(`Le choix « ${st} » existe déjà dans ce groupe.`); });
    state = st;
    if (w.get("AS").asName() === before) { w.put("AS", d.newName(st)); f.put("V", d.newName(st)); }
  }
  if (rect) { box = clampRect(rect, geo.bounds); setRectPdf(w, geo, box); }
  if ((radio || kind === "checkbox") && (rect || state !== before)) drawButton(d, w, geo, box, radio, state || "Oui");
  applyFieldProps(d, f, w, kind, props);
  redrawField(d, page, num);
});

api.deleteField = ({ id, page, index }) => op(id, "Suppression de champ", (d) => {
  const p = d.loadPage(page), w = p.getWidgets()[index] || fail("Champ introuvable.");
  const o = w.getObject(), f = fieldOf(o);
  // Si le choix supprimé était coché, le groupe redevient vide.
  if (kindOf(w) === "radio" && f.get("V").isName() && f.get("V").asName() === onState(o)) f.put("V", d.newName("Off"));
  p.deleteAnnotation(w);
  pruneFields(d);
});

// ---------------------------------------------------------------- signatures électroniques

const hashOf = (b) => crypto.createHash("sha256").update(b).digest("hex");

function sigFields(d) {
  const out = [], form = d.getTrailer().get("Root", "AcroForm");
  if (!form.isDictionary() || !form.get("Fields").isArray()) return out;
  const walk = (f, depth) => {
    if (!f.isDictionary() || depth > 50) return;
    if (f.getInheritable("FT").asName() === "Sig") { if (f.get("V").isDictionary()) out.push(f); }
    if (f.get("Kids").isArray()) f.get("Kids").forEach((k) => walk(k, depth + 1));
  };
  form.get("Fields").forEach((f) => walk(f, 0));
  return out;
}

/** Une copie modifiée ne peut plus porter les signatures : elles sont retirées, avec leur cadre. */
function stripSignatures(d) {
  const signed = sigFields(d);
  if (!signed.length) return 0;
  const nums = new Set();
  for (const f of signed) { if (f.isIndirect()) nums.add(f.asIndirect()); if (f.get("Kids").isArray()) f.get("Kids").forEach((k) => nums.add(k.asIndirect())); }
  for (let i = 0; i < d.countPages(); i++) {
    const a = d.findPage(i).get("Annots");
    if (a.isArray()) for (let k = a.length - 1; k >= 0; k--) if (a.get(k).isIndirect() && nums.has(a.get(k).asIndirect())) a.delete(k);
  }
  const root = d.getTrailer().get("Root");
  const fields = root.get("AcroForm", "Fields");
  for (let k = fields.length - 1; k >= 0; k--) if (fields.get(k).isIndirect() && nums.has(fields.get(k).asIndirect())) fields.delete(k);
  root.get("AcroForm").delete("SigFlags"); root.delete("Perms"); root.delete("DSS");
  pruneFields(d);
  return signed.length;
}

/** Octets du fichier d'origine, s'il n'a pas changé depuis son ouverture. */
function originalBytes(e) {
  const b = e.file && fs.existsSync(e.file) ? fs.readFileSync(e.file) : null;
  if (!b || hashOf(b) !== e.hash) fail("Le fichier a changé ou a été déplacé depuis son ouverture. Rouvrez-le.");
  return b;
}
const isDirty = (e) => revOf(e) !== e.savedRev || !!e.security;

function unlockP12(cert, password) {
  let bytes;
  try { bytes = fs.readFileSync(cert); } catch { fail("Fichier de certificat introuvable."); }
  try { return openP12(bytes, password); } catch (x) {
    if (x.code === "PASSWORD") fail("Mot de passe du certificat incorrect.");
    fail("Ce fichier ne contient pas de certificat de signature utilisable. Choisissez un fichier .p12 ou .pfx avec sa clé privée.");
  }
}

const frDate = (t) => new Date(t).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" });
function pdfDate(t) {
  const p = (v) => String(v).padStart(2, "0"), z = -t.getTimezoneOffset(), a = Math.abs(z);
  return `D:${t.getFullYear()}${p(t.getMonth() + 1)}${p(t.getDate())}${p(t.getHours())}${p(t.getMinutes())}${p(t.getSeconds())}${z < 0 ? "-" : "+"}${p(Math.floor(a / 60))}'${p(a % 60)}'`;
}

/** Cadre visible : nom, date, motif et lieu, ajustés à la taille tracée. */
function signatureLook(d, w, h, rot, lines) {
  const font = stdFont("Helvetica"), bold = stdFont("Helvetica", true), pad = Math.min(6, h * 0.1);
  const rel = lines.map((_, i) => (i === 1 ? 1.35 : 1)), total = rel.reduce((a, b) => a + b * 1.25, 0);
  const unit = lines.map((t, i) => textRun(t, i === 1 ? bold : font, rel[i], 0, 0, []).width);
  const size = Math.min(12, (h - 2 * pad) / total, (w - 2 * pad - 4) / Math.max(...unit));
  let y = (h - total * size) / 2;
  const glyphs = lines.flatMap((t, i) => { const s = size * rel[i]; y += s * 1.25; return textRun(t, i === 1 ? bold : font, s, pad + 4, y - s * 0.32, i === 1 ? [0.04, 0.2, 0.3] : [0.25, 0.25, 0.25]).glyphs; });
  const fonts = d.newDictionary(), n = (v) => +v.toFixed(3), a = (rot * Math.PI) / 180;
  const body = `q 0.96 0.98 0.98 rg 0 0 ${n(w)} ${n(h)} re f 0.04 0.43 0.43 rg 0 0 3 ${n(h)} re f Q\n` + glyphStream(d, fonts, glyphs, [1, 0, 0, -1, 0, h]);
  return d.addStream(body, { Type: "XObject", Subtype: "Form", BBox: [0, 0, w, h], Matrix: [Math.round(Math.cos(a)), Math.round(Math.sin(a)), -Math.round(Math.sin(a)), Math.round(Math.cos(a)), 0, 0], Resources: { Font: fonts } });
}

api.readCert = ({ cert, password }) => { const k = unlockP12(cert, password); return describeCert(k.cert); };

api.createCert = ({ file, name, org = "", email = "", password }) => {
  if (!name?.trim()) fail("Saisissez votre nom.");
  if (!password || password.length < 8) fail("Choisissez un mot de passe d'au moins 8 caractères.");
  if (!/^[\x20-\x7e]+$/.test(password)) fail("Pour rester lisible par les autres logiciels, ce mot de passe ne doit pas contenir d'accent.");
  if (email && !/^[\x21-\x7e]+@[\x21-\x7e]+$/.test(email)) fail("Adresse e-mail incorrecte.");
  writeAtomic(file, createP12({ name: name.trim(), org: org.trim(), email: email.trim(), password }));
};

/**
 * Signe le document et l'écrit dans `file`. Un document déjà signé est complété
 * sans toucher un seul octet existant, pour garder valides les signatures présentes.
 */
api.sign = ({ id, file, cert, password, page, rect, index, reason = "", location = "" }) => {
  const e = editable(id);
  if (e.encrypted || (e.security && !e.security.remove)) fail("Un document protégé par mot de passe ne peut pas être signé. Retirez d'abord la protection et enregistrez.");
  const k = unlockP12(cert, password), who = describeCert(k.cert), now = new Date();
  if (+now > who.to) fail(`Ce certificat a expiré le ${new Date(who.to).toLocaleDateString("fr-FR")}.`);
  if (+now < who.from) fail("Ce certificat n'est pas encore valable. Vérifiez la date de l'ordinateur.");
  if (!k.usage) fail("Ce certificat n'est pas prévu pour signer des documents.");
  const signed = sigFields(e.doc).length;
  let base;
  if (signed) {
    if (isDirty(e)) fail("Ce document déjà signé a été modifié. Annulez les modifications, ou enregistrez-les (ce qui retire les signatures) avant de signer.");
    const lock = e.doc.getTrailer().get("Root", "Perms", "DocMDP", "Reference");
    if (lock.isArray()) for (let i = 0; i < lock.length; i++) if (lock.get(i, "TransformParams", "P").valueOf() === 1) fail("Le premier signataire a interdit toute modification, y compris une autre signature.");
    base = originalBytes(e);
  } else base = Buffer.from(clone(e.doc).saveToBuffer("garbage=compact,compress").asUint8Array());

  const d = track(pdfFrom(new Uint8Array(base)));
  let widget;
  if (index !== undefined) {
    const ws = d.loadPage(page).getWidgets();
    widget = ws[index]?.getObject();
    if (!widget || ws[index].getFieldType() !== "signature" || fieldOf(widget).get("V").isDictionary()) fail("Cet emplacement de signature n'est plus disponible.");
    rect = ws[index].getBounds();
  }
  const geo = pageGeometry(d, page);
  if (widget === undefined) rect = clampRect(rect, geo.bounds);
  const root = d.getTrailer().get("Root");
  if (!root.get("AcroForm").isDictionary()) root.put("AcroForm", d.addObject({ Fields: [] }));
  const form = root.get("AcroForm");
  if (!form.get("Fields").isArray()) form.put("Fields", d.newArray());
  form.put("SigFlags", 3);

  const room = 4000 + k.chain.reduce((a, c) => a + c.raw.length, 0);
  const sig = d.addObject({ Type: "Sig", Filter: "Adobe.PPKLite", SubFilter: "ETSI.CAdES.detached", ByteRange: [0, 1111111111, 1222222222, 1333333333] });
  sig.put("Contents", d.newByteString(new Uint8Array(room).fill(0xff)));
  sig.put("M", d.newString(pdfDate(now)));
  sig.put("Name", d.newString(who.name));
  if (reason.trim()) sig.put("Reason", d.newString(reason.trim()));
  if (location.trim()) sig.put("Location", d.newString(location.trim()));

  if (!widget) {
    const top = topFields(form);
    let n = 1; while (top.has("Signature" + n)) n++;
    widget = d.addObject({ Type: "Annot", Subtype: "Widget", FT: "Sig", F: 132, P: d.findPage(page) });
    widget.put("T", d.newString("Signature" + n));
    setRectPdf(widget, geo, rect);
    form.get("Fields").push(widget);
    const pobj = d.findPage(page);
    if (!pobj.get("Annots").isArray()) pobj.put("Annots", d.newArray());
    pobj.get("Annots").push(widget);
  }
  fieldOf(widget).put("V", sig);
  const W = rect[2] - rect[0], H = rect[3] - rect[1];
  if (W > 4 && H > 4) widget.put("AP", { N: signatureLook(d, W, H, geo.rot, ["Signé électroniquement par", who.name, "Le " + frDate(now), ...(reason.trim() ? ["Motif : " + reason.trim()] : []), ...(location.trim() ? ["Lieu : " + location.trim()] : [])]) });

  const out = Buffer.from(d.saveToBuffer("incremental").asUint8Array());
  releasePages(); d.destroy();
  if (out.length <= base.length || !out.subarray(0, base.length).equals(base)) fail("Ce PDF a une structure qui ne permet pas d'ajouter une signature sans altérer le document.");
  const tail = out.subarray(base.length).toString("latin1");
  const hexed = new RegExp(`<[fF]{${room * 2}}>`).exec(tail), range = /\[\s*0 1111111111 1222222222 1333333333\s*\]/.exec(tail);
  if (!hexed || !range) throw new Error("emplacement de signature introuvable");
  const a = base.length + hexed.index, b = a + hexed[0].length;
  out.write(`[0 ${a} ${b} ${out.length - b}]`.padEnd(range[0].length), base.length + range.index, "latin1");
  const data = Buffer.concat([out.subarray(0, a), out.subarray(b)]);
  const cms = signCms(data, k);
  if (cms.length > room) throw new Error("certificat trop volumineux");
  out.write(cms.toString("hex").padEnd(room * 2, "0"), a + 1, "latin1");
  // Relecture complète avant d'écrire quoi que ce soit.
  if (verifyCms(cms, data).state !== "ok") fail("La vérification de la signature a échoué. Rien n'a été enregistré.");
  replaceDoc(e, out, file, "");
  return api.info({ id });
};

function replaceDoc(e, bytes, file, pass) {
  const again = pdfFrom(new Uint8Array(bytes));
  if (again.needsPassword() || !again.getTrailer().get("Encrypt").isNull()) if (pass) again.authenticatePassword(pass);
  if (again.countPages() !== e.doc.countPages()) fail("La vérification du fichier enregistré a échoué, l'original n'a pas été modifié.");
  writeAtomic(file, bytes);
  track(again).enableJournal();
  releasePages();
  e.doc.destroy();
  e.doc = again; e.file = file; e.name = path.basename(file); e.hash = hashOf(bytes);
  e.states = [++counter]; e.pos = 0; e.savedRev = counter;
}

/** État de chaque signature du fichier ouvert. */
api.signatures = ({ id }) => {
  const e = entry(id), fields = sigFields(e.doc);
  if (!fields.length) return { list: [], modified: false };
  const bytes = originalBytes(e);
  const list = fields.map((f) => {
    const v = f.get("V"), str = (k) => (v.get(k).isString() ? v.get(k).asString() : "");
    const o = { reason: str("Reason"), location: str("Location"), name: str("Name"), date: null, state: "unknown" };
    const t = str("M").match(/^D:(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?(?:([+-])(\d\d)'?(\d\d)?|Z)?/);
    if (t) o.date = Date.UTC(+t[1], t[2] - 1, +t[3], +t[4], +t[5], +(t[6] || 0)) - (t[7] ? (t[7] === "-" ? -1 : 1) * (+t[8] * 60 + +(t[9] || 0)) * 60000 : 0);
    const r = v.get("ByteRange");
    if (!r.isArray() || r.length !== 4) return o;
    const [s, a, b, n] = [0, 1, 2, 3].map((i) => r.get(i).asNumber());
    // L'intervalle non signé doit contenir exactement la signature, rien d'autre.
    const gap = bytes.subarray(a, b).toString("latin1");
    if (s !== 0 || a <= 0 || b <= a || b + n > bytes.length || !/^<[0-9a-fA-F\s]*>$/.test(gap)) return { ...o, state: "bad" };
    const x = verifyCms(Buffer.from(gap.replace(/[<>\s]/g, ""), "hex"), Buffer.concat([bytes.subarray(0, a), bytes.subarray(b, b + n)]));
    if (x.time) o.date = x.time;
    return { ...o, ...x, name: x.name || o.name, end: b + n, later: b + n < bytes.length, expired: !!(x.to && o.date && (o.date > x.to || o.date < x.from)) };
  });
  return { list, modified: isDirty(e) };
};

// ---------------------------------------------------------------- conversion en Word

/** Nom de police utilisable dans Word. */
function wordFont(f) {
  const raw = f.getName(), found = findByPdfName(raw)?.family;
  if (found) return found;
  const n = baseName(raw);
  if (!n || /^(CIDFont|Type3|T3|F\d|TT\d|unnamed|inconnue)/i.test(n) || !/[A-Za-z]{3}/.test(n)) return { Times: "Times New Roman", Courier: "Courier New", Helvetica: "Arial" }[family(f)];
  return { Helvetica: "Arial", Times: "Times New Roman", Courier: "Courier New", "Times New Roman PS": "Times New Roman", "Nimbus Sans L": "Arial", "Nimbus Roman No9L": "Times New Roman" }[n] || n;
}

/** Tracés d'une page : filets, aplats, dessins et images, avec leur partie visible. */
function pageArt(p, b) {
  const hs = [], vs = [], fills = [], art = [], pics = [], page = [0, 0, b[2] - b[0], b[3] - b[1]], clips = [page];
  const cut = (a, c) => [Math.max(a[0], c[0]), Math.max(a[1], c[1]), Math.min(a[2], c[2]), Math.min(a[3], c[3])], push = (r) => clips.push(cut(r, clips.at(-1)));
  const read = (path, ctm) => {
    const subs = []; let cur = null, curved = false;
    const at = (x, y) => [x * ctm[0] + y * ctm[2] + ctm[4] - b[0], x * ctm[1] + y * ctm[3] + ctm[5] - b[1]];
    path.walk({ moveTo(x, y) { cur = [at(x, y)]; subs.push(cur); }, lineTo(x, y) { cur?.push(at(x, y)); }, curveTo(x1, y1, x2, y2, x3, y3) { curved = true; cur?.push(at(x1, y1), at(x2, y2), at(x3, y3)); }, closePath() { if (cur?.length) { cur.push(cur[0]); cur.closed = true; } } });
    return { subs: subs.filter((q) => q.length > 1), curved };
  };
  const bounds = (pts) => [Math.min(...pts.map((q) => q[0])), Math.min(...pts.map((q) => q[1])), Math.max(...pts.map((q) => q[0])), Math.max(...pts.map((q) => q[1]))];
  let src = 0;
  const seg = (x0, y0, x1, y1, t, color, id) => {
    const r = cut([x0, y0, x1, y1], clips.at(-1)); if (r[2] < r[0] || r[3] < r[1]) return;
    if (x1 - x0 >= y1 - y0) hs.push({ x0: r[0], x1: r[2], y: (y0 + y1) / 2, t, color, src: id }); else vs.push({ x: (x0 + x1) / 2, y0: r[1], y1: r[3], t, color, src: id });
  };
  const straight = (q) => q.every((v, i) => !i || Math.abs(v[0] - q[i - 1][0]) < 0.3 || Math.abs(v[1] - q[i - 1][1]) < 0.3);
  const paint = (path, ctm, cs, color, alpha, stroke) => {
    if (alpha < 0.05) return;
    const { subs, curved } = read(path, ctm), col = hex(color.length ? toRgb(color) : [0]);
    for (const q of subs) {
      const id = ++src, r = bounds(q), w = r[2] - r[0], h = r[3] - r[1];
      if (!curved && straight(q)) {
        if (stroke !== null) { for (let i = 1; i < q.length; i++) { const e = bounds([q[i - 1], q[i]]); if (e[2] - e[0] + e[3] - e[1] > 1) seg(...e, stroke, col, `${id}/${i}`); } continue; }
        if (Math.min(w, h) < 2.6 && Math.max(w, h) > 3 && Math.max(w, h) > 1.5 * Math.min(w, h)) { if (col !== "#ffffff") seg(...r, Math.min(w, h), col, id); continue; }
        const v = cut(r, clips.at(-1)); const whole = v[2] - v[0] > page[2] * 0.95 && v[3] - v[1] > page[3] * 0.9; if (whole) hs.bg = col; else if (v[2] - v[0] > 1 && v[3] - v[1] > 1) fills.push({ r: v, color: col });
        continue;
      }
      const v = cut(r, clips.at(-1)); if (v[2] - v[0] <= 0 || v[3] - v[1] <= 0 || (col === "#ffffff" && stroke === null)) continue;
      art.push({ r: v, simple: subs.length === 1 && q.length <= 22, stroke, color: col });
    }
  };
  const pic = (image, ctm, alpha, color) => {
    const r = bounds([[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) => [x * ctm[0] + y * ctm[2] + ctm[4] - b[0], x * ctm[1] + y * ctm[3] + ctm[5] - b[1]])), v = cut(r, clips.at(-1));
    if (v[2] - v[0] > 2 && v[3] - v[1] > 2 && alpha > 0.03) pics.push({ r: v, draw: [{ image, ctm: [...ctm], alpha, color }], dpi: (image.getWidth() / Math.max(1, Math.hypot(ctm[0], ctm[1]))) * 72 });
  };
  const all = () => clips.push(clips.at(-1));
  p.runPageContents(new m.Device({
    fillPath: (path, _e, ctm, cs, color, alpha) => paint(path, ctm, cs, color, alpha, null),
    strokePath: (path, st, ctm, cs, color, alpha) => paint(path, ctm, cs, color, alpha, Math.max(0.25, st.getLineWidth() * Math.sqrt(Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2])))),
    clipPath: (path, _e, ctm) => { const { subs } = read(path, ctm); push(subs.length ? bounds(subs.flat()) : [0, 0, 0, 0]); },
    clipStrokePath: all, clipText: all, clipStrokeText: all, clipImageMask: all, popClip: () => { if (clips.length > 1) clips.pop(); },
    fillShade: () => { const r = clips.at(-1); if (r[2] - r[0] < page[2] * 0.95 || r[3] - r[1] < page[3] * 0.9) art.push({ r, simple: false, stroke: null, color: "#888888" }); },
    fillImage: (image, ctm, alpha) => pic(image, ctm, alpha, null),
    fillImageMask: (image, ctm, cs, color, alpha) => pic(image, ctm, alpha, toRgb(color)),
  }), Matrix.identity);
  return { hs, vs, fills, art, pics };
}

/** Image visible, éventuellement en plusieurs morceaux, avec sa transparence. */
function drawPics(pic, b) {
  const dpi = Math.max(72, Math.min(220, pic.dpi)), k = dpi / 72, r = pic.r;
  const draw = (alpha) => {
    const x = new m.Pixmap(m.ColorSpace.DeviceRGB, [0, 0, Math.max(1, Math.round((r[2] - r[0]) * k)), Math.max(1, Math.round((r[3] - r[1]) * k))], alpha);
    if (alpha) x.clear(); else x.clear(255);
    const dev = new m.DrawDevice(Matrix.concat(Matrix.translate(-b[0] - r[0], -b[1] - r[1]), Matrix.scale(k, k)), x);
    for (const d of pic.draw) if (d.color) dev.fillImageMask(d.image, d.ctm, m.ColorSpace.DeviceRGB, d.color, d.alpha); else dev.fillImage(d.image, d.ctm, d.alpha);
    dev.close();
    return x;
  };
  const pix = draw(true);
  const px = pix.getPixels(), n = pix.getNumberOfComponents(); let solid = true, ink = false;
  for (let i = 3; i < px.length; i += n) { if (px[i] < 250) solid = false; if (px[i] > 3) ink = true; if (!solid && ink) break; }
  if (!ink) { pix.destroy(); return null; }
  let data = pix.asPNG().slice(), ext = "png";
  if (solid) { const rgbPix = draw(false), j = rgbPix.asJPEG(88).slice(); if (j.length * 1.4 < data.length) { data = j; ext = "jpeg"; } rgbPix.destroy(); }
  pix.destroy();
  return { r, data, ext };
}

function cropPage(p, b, r) {
  const k = 200 / 72, box = [Math.floor(r[0] * k), Math.floor(r[1] * k), Math.ceil(r[2] * k), Math.ceil(r[3] * k)], pix = new m.Pixmap(m.ColorSpace.DeviceRGB, box, false);
  pix.clear(255);
  const dev = new m.DrawDevice(Matrix.concat(Matrix.translate(-b[0], -b[1]), Matrix.scale(k, k)), pix);
  p.runPageContents(dev, Matrix.identity); dev.close();
  const data = pix.asPNG().slice(); pix.destroy();
  return { r: box.map((v) => v / k), data, ext: "png" };
}

function wordPage(d, i) {
  const p = d.loadPage(i), b = p.getBounds(), looks = new Map(), seen = pageGlyphs(p), W = b[2] - b[0], H = b[3] - b[1], size = (v) => Math.round(v * 2) / 2;
  const look = (f) => { let v = looks.get(f.pointer); if (!v) looks.set(f.pointer, (v = { bold: isBold(f), italic: isItalic(f), font: wordFont(f) })); return v; };
  let ocr = 0;
  let lines = pageLines(p).map((l) => {
    const scan = isScan(l, seen); if (scan) ocr++;
    return { scan, turned: Math.abs(l.dir[1]) > 0.05 || l.dir[0] < 0, chars: l.chars.map((ch) => { const q = quadsBox([ch.quad]); return { c: ch.c, r: [q[0] - b[0], q[1] - b[1], q[2] - b[0], q[3] - b[1]], b: ch.o[1] - b[1], size: size(ch.size), ...look(ch.font), color: scan ? "#000000" : hex(ch.color) }; }) };
  });
  if (ocr) { // Tailles estimées par l'OCR : lissées pour ne pas changer à chaque ligne.
    const own = lines.filter((l) => l.scan), mid = own.map((l) => l.chars[0].size).sort((x, y) => x - y)[own.length >> 1];
    for (const l of own) { const z = l.chars[0].size, v = Math.abs(z - mid) < mid * 0.28 ? mid : Math.round(z); for (const c of l.chars) c.size = Math.round(v); }
  }
  const boxes = lines.map((l) => quadsBoxOf(l.chars)), a = pageArt(p, b), area = (r) => (r[2] - r[0]) * (r[3] - r[1]);
  const within = (r, q, e = 0) => { const x = (q[0] + q[2]) / 2, y = (q[1] + q[3]) / 2; return x > r[0] - e && x < r[2] + e && y > r[1] - e && y < r[3] + e; }, touch = (x, y, g) => x[0] < y[2] + g && y[0] < x[2] + g && x[1] < y[3] + g && y[1] < x[3] + g, join = (x, y) => [Math.min(x[0], y[0]), Math.min(x[1], y[1]), Math.max(x[2], y[2]), Math.max(x[3], y[3])];
  const bg = a.hs.bg;
  // Page numérisée puis reconnue : seul le texte est repris, pas l'image de la page.
  let pics = a.pics.filter((x) => !(ocr && area(x.r) > W * H * 0.5));

  // Dessins : puces, cadres arrondis, ou figures reprises en image avec leurs légendes intérieures.
  const dots = [], art = [];
  for (const x of a.art) {
    const w = x.r[2] - x.r[0], h = x.r[3] - x.r[1], holds = boxes.some((q) => within(x.r, q));
    if (w < 9 && h < 9 && !holds && boxes.some((q) => q[0] > x.r[2] && q[0] - x.r[2] < 30 && Math.abs((q[1] + q[3]) / 2 - (x.r[1] + x.r[3]) / 2) < (q[3] - q[1]) * 0.35)) { dots.push({ r: x.r, mark: x.stroke === null ? "\u2022" : "\u25e6" }); continue; }
    if (x.simple && holds) { if (x.stroke === null) a.fills.push({ r: x.r, color: x.color }); else { const id = "c" + art.length + dots.length + a.hs.length, t = x.stroke, c = x.color; a.hs.push({ x0: x.r[0], x1: x.r[2], y: x.r[1], t, color: c, src: id }, { x0: x.r[0], x1: x.r[2], y: x.r[3], t, color: c, src: id }); a.vs.push({ x: x.r[0], y0: x.r[1], y1: x.r[3], t, color: c, src: id }, { x: x.r[2], y0: x.r[1], y1: x.r[3], t, color: c, src: id }); } continue; }
    if (area(x.r) < W * H * 0.9) art.push(x.r);
  }
  // Aplats sans texte (barres d'un graphique, pavés de couleur), hors fonds de tableau.
  const ruled = (r) => a.vs.filter((v) => v.x > r[0] - 4 && v.x < r[2] + 4 && v.y0 < r[3] && v.y1 > r[1]).length > 1;
  for (const f of a.fills) if (f.color !== "#ffffff" && !boxes.some((q) => touch(f.r, q, 0)) && !ruled(f.r) && !a.fills.some((o) => o !== f && area(o.r) > area(f.r) && within(o.r, f.r) && boxes.some((q) => within(o.r, q)))) { art.push(f.r); f.r = [0, 0, 0, 0]; }
  a.fills = a.fills.filter((f) => f.r[2] > f.r[0]);
  let figs = [];
  for (let r of art) { for (let k = 0; k < figs.length; ) if (touch(figs[k], r, 8)) { r = join(r, figs[k]); figs.splice(k, 1); k = 0; } else k++; figs.push(r); }
  const body = lines.flatMap((l) => l.chars.map((c) => c.size)).sort((x, y) => x - y), text = body[body.length >> 1] || 11;
  figs = figs.filter((r) => r[2] - r[0] > 7 && r[3] - r[1] > 7).map((r) => {
    // Axes et légendes accolés à la figure.
    for (const s of [...a.hs.map((h) => [h.x0, h.y, h.x1, h.y]), ...a.vs.map((v) => [v.x, v.y0, v.x, v.y1])]) if (touch(s, r, 4) && s[2] - s[0] < (r[2] - r[0]) * 2.5 && s[3] - s[1] < (r[3] - r[1]) * 2.5) r = join(r, s);
    lines.forEach((l, k) => { if (l.chars[0].size < text * 0.95 && within(r, boxes[k], 14) && boxes[k][2] - boxes[k][0] < (r[2] - r[0]) * 0.5) r = join(r, boxes[k]); });
    return [Math.max(0, r[0] - 1), Math.max(0, r[1] - 1), Math.min(W, r[2] + 1), Math.min(H, r[3] + 1)];
  });
  const images = [];
  for (const r of figs) {
    images.push(cropPage(p, b, r));
    lines = lines.filter((l) => !within(r, quadsBoxOf(l.chars))); pics = pics.filter((x) => !within(r, x.r));
    a.hs = a.hs.filter((h) => !within(r, [h.x0, h.y, h.x1, h.y], 1)); a.vs = a.vs.filter((v) => !within(r, [v.x, v.y0, v.x, v.y1], 1)); a.fills = a.fills.filter((f) => !within(r, f.r));
  }
  // Image livrée en bandes ou en tuiles : recollée.
  const whole = [];
  for (let x of pics) { for (let k = 0; k < whole.length; ) { const o = whole[k], flush = (Math.abs(o.r[0] - x.r[0]) < 1 && Math.abs(o.r[2] - x.r[2]) < 1 && touch(o.r, x.r, 0.8)) || (Math.abs(o.r[1] - x.r[1]) < 1 && Math.abs(o.r[3] - x.r[3]) < 1 && touch(o.r, x.r, 0.8)); if (flush) { x = { r: join(o.r, x.r), draw: [...o.draw, ...x.draw], dpi: Math.max(o.dpi, x.dpi) }; whole.splice(k, 1); k = 0; } else k++; } whole.push(x); }
  for (const x of whole) { const im = drawPics(x, b); if (im) images.push(im); }
  const links = p.getLinks().filter((l) => l.isExternal() && /^(https?|mailto|tel|ftp):/i.test(l.getURI())).map((l) => { const r = l.getBounds(); return { r: [r[0] - b[0], r[1] - b[1], r[2] - b[0], r[3] - b[1]], uri: l.getURI() }; });
  return { w: W, h: H, lines, bg, hs: a.hs, vs: a.vs, fills: a.fills, dots, images, links, ocr: ocr > 0, scan: !lines.length && whole.some((x) => area(x.r) > W * H * 0.3) };
}
const quadsBoxOf = (chars) => chars.map((c) => c.r).reduce((x, y) => [Math.min(x[0], y[0]), Math.min(x[1], y[1]), Math.max(x[2], y[2]), Math.max(x[3], y[3])]);

/** Pages qui n'ont pas de texte : à passer à l'OCR avant une conversion. */
api.scanPages = ({ id }) => {
  const d = entry(id).doc; let n = 0;
  for (let i = 0; i < d.countPages(); i++) { const p = d.loadPage(i); if (!p.toStructuredText("").asText().trim() && pageImages(p).length) n++; releasePages(); }
  return n;
};

const EXPORTS = { word: (p, o) => toDocx(p, o), excel: (p, o) => toXlsx(p, o), powerpoint: (p, o) => toPptx(p, o) };
/** Conversion d'un PDF en Word, Excel ou PowerPoint. */
api.exportOffice = ({ id, file, to = "word", mode, range }) => {
  const e = entry(id);
  needs(e, "copy", "L'auteur de ce document interdit l'extraction du contenu.");
  const d = track(clone(e.doc));
  try {
    // Champs remplis, tampons et annotations deviennent du contenu ordinaire ; les liens restent.
    d.bake(true, true);
    const list = parseRange(range, d.countPages()), pages = list.map((i) => { const x = wordPage(d, i); x.no = i + 1; releasePages(); return x; });
    const lang = d.getTrailer().get("Root", "Lang"), tag = lang.isString() && /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(lang.asString()) ? lang.asString() : "fr-FR";
    const scans = pages.filter((p) => p.scan).length, ocr = pages.filter((p) => p.ocr).length;
    const { bytes, stats } = EXPORTS[to](pages, { mode, lang: tag, title: d.getMetaData("info:Title") || "", author: d.getMetaData("info:Author") || "" });
    writeAtomic(file, bytes);
    return { file, pages: pages.length, scans, ocr, ...stats };
  } finally { releasePages(); d.destroy(); }
};
api.exportWord = (o) => api.exportOffice({ ...o, to: "word" });

// ---------------------------------------------------------------- comparaison

let cmp = null;
const CMP_SCALE = 1.5;

/** Lignes et mots d'une page, en coordonnées de la page affichée. */
function pageWords(d, i) {
  const p = d.loadPage(i), b = p.getBounds(), looks = new Map();
  const look = (f) => { let v = looks.get(f.pointer); if (!v) looks.set(f.pointer, (v = { bold: isBold(f), italic: isItalic(f), font: baseName(f.getName()) || "inconnue" })); return v; };
  const lines = pageLines(p).map((l) => {
    const words = cmpr.splitWords(l.chars.map((ch) => { const q = quadsBox([ch.quad]); return { c: ch.c, r: [q[0] - b[0], q[1] - b[1], q[2] - b[0], q[3] - b[1]], size: ch.size, color: hex(ch.color), ...look(ch.font) }; }));
    return { words, r: [l.bbox[0] - b[0], l.bbox[1] - b[1], l.bbox[2] - b[0], l.bbox[3] - b[1]], turned: Math.abs(l.dir[1]) > 0.05 || l.dir[0] < 0 };
  }).filter((l) => l.words.length);
  return { w: b[2] - b[0], h: b[3] - b[1], lines };
}

function pagePixels(d, i, scale, w, h) {
  const p = d.loadPage(i), b = p.getBounds();
  const pix = p.toPixmap(Matrix.concat(Matrix.translate(-b[0], -b[1]), Matrix.scale(scale, scale)), m.ColorSpace.DeviceRGB, false, true);
  const W = pix.getWidth(), H = pix.getHeight(), stride = pix.getStride(), src = pix.getPixels(), out = new Uint8Array(w * h * 3).fill(255);
  for (let y = 0; y < Math.min(h, H); y++) out.set(src.subarray(y * stride, y * stride + Math.min(w, W) * 3), y * w * 3);
  pix.destroy();
  return out;
}

/** Compare le texte et la mise en forme de deux documents ouverts ; les images viennent ensuite, page par page. */
api.compare = ({ a, b }) => {
  const D = [entry(a).doc, entry(b).doc];
  const P = D.map((d) => Array.from({ length: d.countPages() }, (_, i) => { const w = pageWords(d, i); releasePages(); return w; }));
  const [A, B] = P.map((p) => cmpr.tokens(p, cmpr.runningLines(p)));
  const mb = cmpr.align(A.body, B.body), mm = cmpr.align(A.margin, B.margin);

  // Pages appariées d'après leurs mots communs, ou leur aspect quand elles n'ont pas de texte.
  const n = P.map((p) => p.length), counts = [A.body, B.body].map((ts, s) => { const c = new Array(n[s]).fill(0); for (const t of ts) c[t.page]++; return c; });
  const common = new Map(), used = [new Array(n[0]).fill(0), new Array(n[1]).fill(0)];
  mb.forEach((j, i) => { if (j < 0) return; const x = A.body[i].page, y = B.body[j].page, k = x * n[1] + y; common.set(k, (common.get(k) || 0) + 1); used[0][x]++; used[1][y]++; });
  const thumbs = [new Map(), new Map()];
  const thumb = (s, i) => {
    if (!thumbs[s].has(i)) { const { w, h } = P[s][i], px = pagePixels(D[s], i, 32 / Math.max(w, h), 32, 32), g = new Float32Array(1024); for (let k = 0; k < 1024; k++) g[k] = (px[k * 3] + px[k * 3 + 1] + px[k * 3 + 2]) / 765; thumbs[s].set(i, g); releasePages(); }
    return thumbs[s].get(i);
  };
  const alike = (i, j) => { const x = thumb(0, i), y = thumb(1, j); let d = 0; for (let k = 0; k < 1024; k++) d += Math.abs(x[k] - y[k]); return Math.max(0, 1 - (d / 1024) * 4); };
  const rows = cmpr.pairPages(n[0], n[1], (i, j) => (counts[0][i] < 5 || counts[1][j] < 5 ? alike(i, j) * (Math.abs(counts[0][i] - counts[1][j]) > 20 ? 0.4 : 1) : (common.get(i * n[1] + j) || 0) / Math.max(counts[0][i], counts[1][j])));

  // Pages ajoutées, supprimées ou déplacées : signalées d'un bloc.
  const skip = [new Set(), new Set()], changes = [];
  const whole = (s, i) => ({ page: i, r: [0, 0, P[s][i].w, P[s][i].h] });
  const lone = (s) => rows.map((r) => (s ? (r.a === null ? r.b : null) : r.b === null ? r.a : null)).filter((i) => i !== null && (counts[s][i] < 5 || used[s][i] / counts[s][i] < 0.3));
  const [la, lb] = [lone(0), lone(1)], keys = (T, i) => T.body.filter((t) => t.page === i).map((t) => t.k).join(" ");
  for (const i of la) {
    const k = keys(A, i), j = lb.find((x) => !skip[1].has(x) && (counts[0][i] >= 5 ? keys(B, x) === k : counts[1][x] < 5 && keys(B, x) === k && alike(i, x) > 0.97));
    skip[0].add(i);
    if (j !== undefined) { skip[1].add(j); changes.push({ type: "move", page: true, before: "Page entière", after: "Page entière", a: [whole(0, i)], b: [whole(1, j)] }); }
    else changes.push({ type: "del", page: true, before: "Page entière", after: "", a: [whole(0, i)], b: [] });
  }
  for (const j of lb) if (!skip[1].has(j)) { skip[1].add(j); changes.push({ type: "add", page: true, before: "", after: "Page entière", a: [], b: [whole(1, j)] }); }
  for (const r of rows) if (r.a !== null && r.b !== null) {
    const x = P[0][r.a], y = P[1][r.b];
    if (Math.abs(x.w - y.w) > 1.5 || Math.abs(x.h - y.h) > 1.5) { const mmOf = (p) => `${Math.round(p.w / 2.8346)} × ${Math.round(p.h / 2.8346)} mm`; changes.push({ type: "style", page: true, note: `format de page ${mmOf(x)} → ${mmOf(y)}`, before: "", after: "", a: [whole(0, r.a)], b: [whole(1, r.b)] }); r.resized = true; }
  }
  for (const [x, y, mt] of [[A.body, B.body, mb], [A.margin, B.margin, mm]]) changes.push(...cmpr.textChanges(x, y, mt, skip[0], skip[1]), ...cmpr.styleChanges(x, y, mt));

  // Mots inchangés et au même endroit : gardés dans la comparaison d'image, qui verra par exemple un trait ajouté dessus.
  const shifts = new Map(), changed = [Array.from({ length: n[0] }, () => []), Array.from({ length: n[1] }, () => [])];
  const masks = [Array.from({ length: n[0] }, () => []), Array.from({ length: n[1] }, () => [])], mate = new Map(rows.filter((r) => r.a !== null).map((r) => [r.a, r.b]));
  for (const [x, y, mt] of [[A.body, B.body, mb], [A.margin, B.margin, mm]]) {
    const still = new Set(), same = new Set();
    mt.forEach((j, i) => { if (j < 0) return; const t = x[i], u = y[j]; if (t.t !== u.t || cmpr.styleDiff(t, u) || t.parts.length !== u.parts.length) return; same.add(t); same.add(u); if (mate.get(t.page) !== u.page) return; const p = t.parts[0].r, q = u.parts[0].r; if (!shifts.has(t.page)) shifts.set(t.page, []); shifts.get(t.page).push({ p, q, d: [q[0] - p[0], q[1] - p[1]] }); });
    [x, y].forEach((ts, s) => { for (const t of ts) if (!same.has(t)) for (const p of t.parts) changed[s][p.page].push(p.r); });
    mt.forEach((j, i) => { if (j < 0) return; const t = x[i], u = y[j]; if (mate.get(t.page) === u.page && t.t === u.t && t.parts.length === u.parts.length && !cmpr.styleDiff(t, u) && t.parts.every((p, k) => p.r.every((v, z) => Math.abs(v - u.parts[k].r[z]) < 0.6))) { still.add(t); still.add(u); } });
    [x, y].forEach((ts, s) => { for (const t of ts) if (!still.has(t)) for (const p of t.parts) masks[s][p.page].push(p.r); });
  }
  cmp = { a, b, rows, masks, changed, shifts, sizes: P.map((p) => p.map(({ w, h }) => ({ w, h }))) };
  const scans = [0, 1].map((s) => counts[s].filter((c, i) => !c && thumb(s, i).some((v) => v < 0.97)).length);
  return { rows, sizes: cmp.sizes, changes, scans };
};

/** Différences d'image d'une rangée de pages. */
api.compareImages = ({ row }) => {
  if (!cmp) fail("La comparaison est terminée.");
  const r = cmp.rows[row];
  if (r.a === null || r.b === null || r.resized) return [];
  const { w, h } = cmp.sizes[0][r.a], W = Math.ceil(w * CMP_SCALE), H = Math.ceil(h * CMP_SCALE);
  const p = pagePixels(entry(cmp.a).doc, r.a, CMP_SCALE, W, H), q = pagePixels(entry(cmp.b).doc, r.b, CMP_SCALE, W, H);
  const grow = (x) => [(x[0] - 1.5) * CMP_SCALE, (x[1] - 1.5) * CMP_SCALE, (x[2] + 1.5) * CMP_SCALE, (x[3] + 1.5) * CMP_SCALE];
  const masks = [...cmp.masks[0][r.a], ...cmp.masks[1][r.b]].map((x) => grow(x));
  // Filets, cadres et images qui ont suivi le texte autour d'eux ne sont pas des différences.
  const words = cmp.shifts.get(r.a) || [], moved = cmpr.maskOf(W, H, [...cmp.changed[0][r.a], ...cmp.changed[1][r.b]].map(grow)), tally = (ws) => { const c = new Map(); for (const { d } of ws) { const k = d.map((v) => Math.round(v * CMP_SCALE)).join(); if (k !== "0,0") c.set(k, (c.get(k) || 0) + 1); } return [...c].sort((x, y) => y[1] - x[1]).slice(0, 5).map(([k]) => k.split(",").map(Number)); };
  const usual = tally(words), touch = (a, z) => a[0] * CMP_SCALE < z[2] + 30 && a[2] * CMP_SCALE > z[0] - 30 && a[1] * CMP_SCALE < z[3] + 30 && a[3] * CMP_SCALE > z[1] - 30;
  const zones = cmpr.imageDiff(p, q, W, H, masks).filter(({ r: z }) => { const sh = [...tally(words.filter((v) => touch(v.p, z) || touch(v.q, z))), ...usual]; return !sh.length || !cmpr.onlyMoved(p, q, W, H, z, moved, sh); }), NOTE = { add: "élément ajouté", del: "élément supprimé", mod: "aspect modifié" };
  // Au-delà, la page a changé dans son ensemble : une seule zone, plus lisible.
  const list = zones.length > 40 ? [{ was: "mod", r: [0, 0, W, H] }] : zones;
  return list.map((z) => { const x = z.r.map((v) => v / CMP_SCALE); return { type: "image", note: NOTE[z.was], before: "", after: "", a: [{ page: r.a, r: x }], b: [{ page: r.b, r: x }] }; });
};

api.compareEnd = () => { cmp = null; };

const CMP_LOOK = { add: ["Ajouté", "#16803c"], del: ["Supprimé", "#c62828"], mod: ["Modifié", "#b45309"], move: ["Déplacé", "#52606d"], style: ["Mise en forme", "#7c3aed"], image: ["Image", "#1d63d8"] };

/** Rapport PDF : liste des différences, puis pages concernées côte à côte. */
api.compareReport = ({ changes }) => {
  if (!cmp) fail("La comparaison est terminée.");
  const D = [entry(cmp.a), entry(cmp.b)], d = track(new m.PDFDocument()), font = stdFont("Helvetica"), bold = stdFont("Helvetica", true);
  const W = 842, H = 595, M = 36, ok = new Map();
  for (const e of D) needs(e, "copy", `L'auteur de « ${e.name} » interdit l'extraction du contenu : le rapport ne peut pas être créé.`);
  // Un caractère absent de toutes les polices ne doit pas empêcher le rapport.
  const safe = (s) => [...s].map((c) => { if (!ok.has(c)) ok.set(c, !c.trim() || [font, ...systemFonts()].some((f) => f.encodeCharacter(c) > 0)); return ok.get(c) ? c : "?"; }).join("");
  const short = (s, f, size, max) => { let t = safe(s); if (textRun(t, f, size, 0, 0, []).width <= max) return t; while (t && textRun(t + "…", f, size, 0, 0, []).width > max) t = t.slice(0, -1); return t + "…"; };
  let page, glyphs = [], y = 0, count = 0;
  const flush = () => { if (page) writeGlyphs(d, page, glyphs); glyphs = []; };
  const next = () => { flush(); d.insertPage(-1, d.addPage([0, 0, W, H], 0, {}, "q Q\n")); page = d.loadPage(count++); y = M; };
  const put = (s, f, size, x, base, color = "#1c2430") => { glyphs.push(...textRun(s, f, size, x, base, rgb(color)).glyphs); };
  const line = (s, f, size, x, color) => { if (y + size * 1.45 > H - M) next(); put(s, f, size, x, y + size, color); y += size * 1.45; };

  next();
  line("Comparaison de documents", bold, 18, M); y += 6;
  line(short("Original : " + D[0].name, font, 11, W - 2 * M), font, 11, M);
  line(short("Nouvelle version : " + D[1].name, font, 11, W - 2 * M), font, 11, M);
  line(`Le ${frDate(Date.now())} · ` + (changes.length ? `${changes.length} différence${changes.length > 1 ? "s" : ""}` : "aucune différence"), font, 11, M, "#616c7a"); y += 10;
  const shown = changes.slice(0, 1000);
  shown.forEach((c, i) => {
    const [label, color] = CMP_LOOK[c.type], pa = c.a[0]?.page, pb = c.b[0]?.page;
    const where = pa === undefined ? `page ${pb + 1} (nouvelle version)` : pb === undefined ? `page ${pa + 1} (original)` : pa === pb ? `page ${pa + 1}` : `page ${pa + 1} → ${pb + 1}`;
    if (y + 34 > H - M) next();
    put(`${i + 1}.`, bold, 10, M, y + 10); put(label, bold, 10, M + 30, y + 10, color); line(where, font, 10, M + 120, "#616c7a");
    const say = (s, col) => { for (const t of wrapText(safe(s), font, 10, W - 2 * M - 30)) line(t, font, 10, M + 30, col); };
    if (c.note) say(c.note[0].toUpperCase() + c.note.slice(1) + (c.before ? ` : « ${c.before} »` : ""));
    else if (c.type === "move") say(c.page ? "Page entière déplacée" : `« ${c.before} »`);
    else { if (c.before) say(c.page ? "Page entière supprimée" : "– " + c.before, "#c62828"); if (c.after) say(c.page ? "Page entière ajoutée" : "+ " + c.after, "#16803c"); }
    y += 5;
  });
  if (shown.length < changes.length) line(`… et ${changes.length - shown.length} autres différences, visibles dans les pages suivantes.`, font, 10, M);
  const last = count;

  for (const r of cmp.rows) {
    const mine = [r.a, r.b].map((p, s) => changes.flatMap((c, i) => (p === null ? [] : (s ? c.b : c.a).filter((z) => z.page === p).map((z) => ({ r: z.r, n: i + 1, type: c.type })))));
    if (!mine[0].length && !mine[1].length) continue;
    next();
    const pobj = page.getObject(), xo = d.newDictionary(), gs = d.newDictionary(); let body = "";
    gs.put("Soft", { Type: "ExtGState", ca: 0.22 });
    const cw = (W - 2 * M - 20) / 2, top = 58, hh = H - top - 24, n = (v) => +v.toFixed(2);
    [r.a, r.b].forEach((p, s) => {
      const x0 = M + s * (cw + 20);
      put(short((s ? "Nouvelle version" : "Original") + (p === null ? " : page absente" : `, page ${p + 1}`), bold, 11, cw), bold, 11, x0, 34);
      put(short(D[s].name, font, 8.5, cw), font, 8.5, x0, 47, "#616c7a");
      if (p === null) { body += `q 0.93 0.94 0.95 rg ${n(x0)} ${n(H - top - 120)} ${n(cw)} 120 re f Q\n`; return; }
      const size = cmp.sizes[s][p], k = Math.min(cw / size.w, hh / size.h), x = x0 + (cw - size.w * k) / 2, res = Math.min(2.2, 2400 / Math.max(size.w, size.h));
      const src = D[s].doc.loadPage(p), b = src.getBounds();
      const pix = src.toPixmap(Matrix.concat(Matrix.translate(-b[0], -b[1]), Matrix.scale(res, res)), m.ColorSpace.DeviceRGB, false, true);
      xo.put("P" + s, d.addImage(new m.Image(pix.asJPEG(82)))); pix.destroy();
      body += `q ${n(size.w * k)} 0 0 ${n(size.h * k)} ${n(x)} ${n(H - top - size.h * k)} cm /P${s} Do Q\nq 0.8 0.82 0.85 RG 0.5 w ${n(x)} ${n(H - top - size.h * k)} ${n(size.w * k)} ${n(size.h * k)} re S Q\n`;
      const told = new Set();
      for (const z of mine[s]) {
        const col = rgb(CMP_LOOK[z.type][1]).map(n).join(" "), q = [x + z.r[0] * k, top + z.r[1] * k, x + z.r[2] * k, top + z.r[3] * k];
        const box = `${n(q[0])} ${n(H - q[3])} ${n(q[2] - q[0])} ${n(q[3] - q[1])} re`;
        body += `q /Soft gs ${col} rg ${box} f Q\nq ${col} RG 0.6 w ${box} S Q\n`;
        if (!told.has(z.n)) { told.add(z.n); put(String(z.n), bold, 6.5, Math.max(x0 - 12, q[0] - 1 - String(z.n).length * 3.7), q[1] + 5.5, CMP_LOOK[z.type][1]); }
      }
    });
    pobj.put("Resources", d.newDictionary()); pobj.get("Resources").put("XObject", xo); pobj.get("Resources").put("ExtGState", gs);
    appendContent(d, pobj, body);
  }
  flush();
  releasePages();
  const id = register(d, { name: `Comparaison - ${D[1].name.replace(/\.pdf$/i, "")}.pdf`, dirty: true });
  return { id, ...api.info({ id }), listPages: last };
};

// ---------------------------------------------------------------- reconnaissance de texte

/** Pages sans vrai texte parmi celles demandées. */
api.ocrPages = ({ id, range }) => {
  const e = editable(id);
  const asked = [...new Set(parseRange(range, e.doc.countPages()))];
  return { asked: asked.length, pages: asked.filter((i) => {
    const p = e.doc.loadPage(i);
    const n = p.toStructuredText("").asText().replace(/\s/g, "").length;
    if (n >= 50 || (n && !pageImages(p).length)) return false;
    const seen = pageGlyphs(p); // un texte invisible signale une page déjà reconnue
    return !pageLines(p).some((l) => isScan(l, seen));
  }) };
};

const ocrScale = (b) => Math.min(300 / 72, Math.sqrt(25e6 / ((b[2] - b[0]) * (b[3] - b[1]))));
api.ocrImage = ({ id, page }) => {
  const p = editable(id).doc.loadPage(page), b = p.getBounds(), k = ocrScale(b);
  const pix = p.toPixmap(Matrix.concat(Matrix.translate(-b[0], -b[1]), Matrix.scale(k, k)), m.ColorSpace.DeviceGray, false, false);
  const png = pix.asPNG().slice();
  pix.destroy();
  return png;
};

/** Pose le texte reconnu, invisible, exactement sur les mots de l'image. */
api.ocrApply = ({ id, results }) => op(id, "Reconnaissance de texte", (d) => {
  const font = stdFont("Helvetica");
  let words = 0;
  for (const { page, lines } of results) {
    const p = d.loadPage(page), b = p.getBounds(), k = 1 / ocrScale(b), out = [], real = pageLines(p).map((l) => l.bbox);
    const known = (w) => { const x = b[0] + ((w.bbox[0] + w.bbox[2]) / 2) * k, y = b[1] + ((w.bbox[1] + w.bbox[3]) / 2) * k; return real.some((r) => x > r[0] && x < r[2] && y > r[1] && y < r[3]); };
    for (const l of lines) {
      const [x0, y0, x1, y1] = l.base, slope = x1 > x0 ? (y1 - y0) / (x1 - x0) : 0;
      const size = Math.max(1, l.height * k * 0.85), n = Math.hypot(1, slope), ux = 1 / n, uy = slope / n;
      l.words.forEach((w, i) => {
        if (known(w)) return;
        const put = (text, from, to) => {
          const gl = [];
          let width = 0;
          for (const ch of text) for (const f of [font, ...systemFonts()]) {
            const gid = f.encodeCharacter(ch);
            if (gid > 0) { gl.push([f, gid, ch.codePointAt(0), width]); width += f.advanceGlyph(gid); break; }
          }
          if (!width || to <= from) return;
          const sx = ((to - from) * k) / (width * ux);
          for (const [f, gid, uni, pen] of gl) out.push({ font: f, gid, uni, color: [0, 0, 0], trm: [sx * ux, sx * uy, size * uy, -size * ux, b[0] + from * k + pen * sx * ux, b[1] + (y0 + (from - x0) * slope) * k + pen * sx * uy] });
        };
        put(w.text, w.bbox[0], w.bbox[2]);
        if (l.words[i + 1]) put(" ", w.bbox[2], l.words[i + 1].bbox[0]);
        words++;
      });
    }
    writeGlyphs(d, p, out, true);
  }
  return { words };
});

// ---------------------------------------------------------------- habillage

const POS = { left: (w) => 36, center: (w, tw) => (w - tw) / 2, right: (w, tw) => w - tw - 36 };

function textRun(str, font, size, x, y, color, angle = 0) {
  const a = (angle * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), out = [];
  let pen = 0;
  for (const ch of str) {
    let f = font, gid = f.encodeCharacter(ch);
    if (gid <= 0) for (const w of systemFonts()) { gid = w.encodeCharacter(ch); if (gid > 0) { f = w; break; } }
    if (gid <= 0) fail(`Le caractère « ${ch} » n'est disponible dans aucune police installée.`);
    if (ch.trim()) out.push({ font: f, gid, uni: ch.codePointAt(0), color, trm: [size * c, -size * s, -size * s, -size * c, x + pen * c, y - pen * s] });
    pen += f.advanceGlyph(gid) * size;
  }
  return { glyphs: out, width: pen };
}

api.headerFooter = ({ id, range, text, position = "center", place = "bottom", size = 10, start = 1 }) => op(id, "En-tête et pied de page", (d) => {
  if (!text.trim()) fail("Saisissez un texte.");
  const pages = parseRange(range, d.countPages()), font = stdFont("Helvetica");
  pages.forEach((i, k) => {
    const p = d.loadPage(i), b = p.getBounds();
    const str = text.replaceAll("{page}", String(start + k)).replace(/\{page:(\d\d?)\}/g, (_, n) => String(start + k).padStart(Math.min(20, +n), "0")).replaceAll("{total}", String(start + pages.length - 1)).replaceAll("{date}", new Date().toLocaleDateString("fr-FR"));
    const { width } = textRun(str, font, size, 0, 0, [0, 0, 0]);
    const y = place === "top" ? b[1] + 24 + size * 0.7 : b[3] - 24;
    writeGlyphs(d, p, textRun(str, font, size, b[0] + POS[position](b[2] - b[0], width), y, [0.2, 0.2, 0.2]).glyphs);
  });
});

api.watermark = ({ id, range, text, color = "#b42318", opacity = 0.2 }) => op(id, "Filigrane", (d) => {
  if (!text.trim()) fail("Saisissez un texte.");
  const font = stdFont("Helvetica", true);
  const [r, g, bl] = rgb(color).map((v) => 1 - (1 - v) * opacity);
  for (const i of parseRange(range, d.countPages())) {
    const p = d.loadPage(i), b = p.getBounds(), W = b[2] - b[0], H = b[3] - b[1];
    const unit = textRun(text, font, 1, 0, 0, []).width;
    const ang = Math.atan2(H, W), size = Math.min((Math.hypot(W, H) * 0.7) / unit, H * 0.2);
    const len = unit * size;
    const x = b[0] + W / 2 - (len / 2) * Math.cos(ang) + size * 0.35 * Math.sin(ang), y = b[1] + H / 2 + (len / 2) * Math.sin(ang) + size * 0.35 * Math.cos(ang);
    const before = p.getObject().get("Contents");
    writeGlyphs(d, p, textRun(text, font, size, x, y, [r, g, bl], (ang * 180) / Math.PI).glyphs);
    // Fusion « Multiply » : le texte de la page reste lisible sous le filigrane.
    const pobj = d.findPage(i), arr = pobj.get("Contents"), last = arr.get(arr.length - 1);
    const res = pobj.get("Resources");
    if (!res.get("ExtGState").isDictionary()) res.put("ExtGState", d.newDictionary());
    res.get("ExtGState").put("AtlMul", d.addObject({ Type: "ExtGState", BM: "Multiply" }));
    last.writeStream("/AtlMul gs\n" + last.readStream().asString());
    last.writeStream("q " + last.readStream().asString() + " Q");
  }
});

// ---------------------------------------------------------------- recadrage, signets, liens, pièces jointes

const MM = 72 / 25.4;
api.crop = ({ id, range, left = 0, top = 0, right = 0, bottom = 0, reset }) => op(id, "Recadrage", (d) => {
  for (const i of parseRange(range, d.countPages())) {
    const o = d.findPage(i); if (reset) { o.delete("CropBox"); continue; }
    const p = d.loadPage(i), b = p.getBounds(), r = [b[0] + left * MM, b[1] + top * MM, b[2] - right * MM, b[3] - bottom * MM];
    if ([left, top, right, bottom].some((v) => !(v >= 0)) || r[2] - r[0] < 20 || r[3] - r[1] < 20) fail(`Ces marges ne laissent rien de la page ${i + 1}.`);
    const q = m.Rect.transform(r, Matrix.invert(p.getTransform())), a = d.newArray(); for (const v of q) a.push(Math.round(v * 100) / 100); o.put("CropBox", a);
  }
});

/** Place l'itérateur sur le signet désigné par son chemin d'indices. */
function atMark(d, path) {
  const it = d.outlineIterator();
  path.forEach((n, k) => { if (k) it.down(); for (let i = 0; i < n; i++) it.next(); });
  if (!it.item()) fail("Signet introuvable."); return it;
}
const pageURI = (d, page) => d.formatLinkURI(new m.LinkDestination(0, page, "Fit"));
api.addBookmark = ({ id, title, page }) => op(id, "Signet", (d) => {
  if (!title.trim()) fail("Saisissez un titre."); checkPages(d, [page]);
  const it = d.outlineIterator(); while (it.item()) if (it.next() !== 0) break; // à la fin du premier niveau
  it.insert({ title: title.trim(), uri: pageURI(d, page), open: true });
});
api.editBookmark = ({ id, path: at, title, page }) => op(id, "Signet", (d) => { const it = atMark(d, at), o = it.item(); it.update({ title: title?.trim() || o.title, uri: page == null ? o.uri : pageURI(d, page), open: o.open }); });
api.deleteBookmark = ({ id, path: at }) => op(id, "Suppression de signet", (d) => { atMark(d, at).delete(); });
/** Signets créés d'après les titres : lignes nettement plus grandes que le texte courant. */
api.autoBookmarks = ({ id }) => op(id, "Signets automatiques", (d) => {
  const lines = [], count = new Map();
  for (let i = 0; i < d.countPages(); i++) { for (const l of pageLines(d.loadPage(i))) { const t = l.chars.map((c) => c.c).join("").trim(), s = Math.round(Math.max(...l.chars.map((c) => c.size)) * 2) / 2; if (!t) continue; count.set(s, (count.get(s) || 0) + t.length); lines.push({ t, s, page: i, y: l.bbox[1] }); } releasePages(); }
  if (!lines.length) fail("Ce document ne contient pas de texte. Lancez d'abord la reconnaissance de texte (OCR).");
  const normal = [...count].sort((a, b) => b[1] - a[1])[0][0], heads = [];
  for (const l of lines) if (l.s >= normal * 1.12 && /\p{L}/u.test(l.t) && l.t.length < 160) { const p = heads.at(-1); if (p && p.page === l.page && p.s === l.s && l.y > p.y && l.y - p.y < l.s * 1.6) { p.t += " " + l.t; p.y = l.y; } else heads.push({ ...l }); }
  if (!heads.length) fail("Aucun titre reconnu : tout le texte a la même taille.");
  if (heads.length > 2000) fail("Trop de titres reconnus pour en faire des signets.");
  const sizes = [...new Set(heads.map((h) => h.s))].sort((a, b) => b - a).slice(0, 4), root = { down: [] }, stack = [root];
  for (const h of heads) { const lv = Math.max(0, sizes.indexOf(h.s) < 0 ? sizes.length - 1 : sizes.indexOf(h.s)); while (stack.length > lv + 1) stack.pop(); const n = { title: h.t, page: h.page, down: [] }; stack.at(-1).down.push(n); stack.push(n); }
  d.getTrailer().get("Root").delete("Outlines"); const it = d.outlineIterator();
  const add = (l) => { for (const n of l) { it.insert({ title: n.title, uri: pageURI(d, n.page), open: true }); if (n.down.length) { it.prev(); it.down(); add(n.down); it.up(); it.next(); } } }; add(root.down); return { count: heads.length };
});

const WEB = /^(https?:\/\/|mailto:|tel:)[^\s<>"]+$/i;
api.links = ({ id, page }) => { const d = entry(id).doc, p = d.loadPage(page), b = p.getBounds(); return p.getLinks().map((l, index) => { const r = l.getBounds(), ext = l.isExternal(); return { index, rect: [r[0] - b[0], r[1] - b[1], r[2] - b[0], r[3] - b[1]], uri: ext ? l.getURI() : null, page: ext ? null : d.resolveLink(l.getURI()) }; }); };
api.addLink = ({ id, page, rect, uri, target }) => op(id, "Lien", (d) => {
  const p = d.loadPage(page); let u;
  if (uri) { u = uri.trim(); if (/^[^\s@:/]+@[^\s@]+\.\w+$/.test(u)) u = "mailto:" + u; else if (!/^[a-z]+:/i.test(u)) u = "https://" + u; if (!WEB.test(u)) fail("Adresse incorrecte. Exemples : www.exemple.fr, nom@exemple.fr"); }
  else { checkPages(d, [target]); u = pageURI(d, target); }
  p.createLink(norm(rect), u);
});
api.deleteLink = ({ id, page, index }) => op(id, "Suppression de lien", (d) => { const p = d.loadPage(page); p.deleteLink(p.getLinks()[index] || fail("Lien introuvable.")); });

const attached = (d) => Object.entries(d.getEmbeddedFiles());
api.attachments = ({ id }) => { const d = entry(id).doc; return attached(d).map(([key, ref]) => { const p = d.getFilespecParams(ref); return { key, name: p.filename || key, size: d.getEmbeddedFileContents(ref)?.length ?? 0 }; }); };
api.attach = ({ id, files }) => op(id, "Pièce jointe", (d) => {
  for (const f of files) {
    const b = fs.readFileSync(f); if (b.length > 100e6) fail(`« ${path.basename(f)} » dépasse 100 Mo.`);
    const used = new Set(attached(d).map((a) => a[0])), n = path.basename(f); let key = n, k = 2; while (used.has(key)) key = `${k++} - ${n}`;
    // Fiche écrite à la main : addEmbeddedFile de MuPDF laisse une opération ouverte et casse l'annulation.
    const day = d.newString("D:" + fs.statSync(f).mtime.toISOString().replace(/[-:T]/g, "").slice(0, 14) + "Z"), st = d.addStream(b, { Type: "EmbeddedFile", Params: { Size: b.length, ModDate: day } });
    d.insertEmbeddedFile(key, d.addObject({ Type: "Filespec", F: d.newString(n), UF: d.newString(n), EF: { F: st, UF: st } }));
  }
});
api.detach = ({ id, key }) => op(id, "Suppression de pièce jointe", (d) => { d.deleteEmbeddedFile(key); });
api.saveAttachment = ({ id, key, file }) => { const d = entry(id).doc, ref = d.getEmbeddedFiles()[key] || fail("Pièce jointe introuvable."); writeAtomic(file, Buffer.from(d.getEmbeddedFileContents(ref)?.asUint8Array() || [])); };

// ---------------------------------------------------------------- PDF/A et factures électroniques
const INVOICE = /^(factur-x|zugferd-invoice|xrechnung)\.xml$/i;
const invoiceFile = (d) => { try { return attached(d).find(([k, ref]) => INVOICE.test(d.getFilespecParams(ref).filename || k))?.[1] || null; } catch { return null; } };
const others = (d) => attached(d).flatMap(([k, ref]) => { const p = d.getFilespecParams(ref), b = d.getEmbeddedFileContents(ref); return b && !INVOICE.test(p.filename || k) ? [{ name: p.filename || k, data: Buffer.from(b.asUint8Array().slice()), mime: /^[\w.+-]+\/[\w.+-]+$/.test(p.mimetype || "") ? p.mimetype : undefined }] : []; });
const unique = (l) => { const s = new Set(); return l.map((f) => { let n = f.name, k = 2; while (s.has(n)) n = `${k++} - ${f.name}`; s.add(n); return { ...f, name: n }; }); };
/** Copie PDF/A : 2b, ou 3b pour garder les pièces jointes. */
api.toPdfa = ({ id, file, keep }) => {
  const e = entry(id); needs(e, "copy", "L'auteur de ce document interdit l'extraction du contenu."); if (file === e.file) fail("Choisissez un autre nom : la copie PDF/A ne remplace pas l'original.");
  const d = clone(e.doc); try { const files = keep ? unique(others(d)) : [], x = invoiceFile(d), dropped = attached(d).length - files.length; if (x) fail("Cette facture électronique est déjà au format PDF/A-3. Une nouvelle copie perdrait ses données : gardez l'original."); const r = toPdfa(d, { part: files.length ? 3 : 2, files, title: d.getMetaData("info:Title") || e.name.replace(/\.pdf$/i, "") }); writeAtomic(file, r.bytes); return { file, level: files.length ? "3b" : "2b", pages: r.pages, differ: r.differ, replaced: r.replaced, missing: r.missing, dropped, signed: sigFields(d).length > 0 }; }
  catch (x) { if (x instanceof UserError) throw x; fail(`Conversion en PDF/A impossible : ${x.message}.`); } finally { d.destroy(); }
};
const invoiceCall = (fn) => { try { return fn(); } catch (x) { if (x instanceof inv.InvoiceError) fail(x.message); throw x; } };
api.invoiceTotals = ({ lines, paid }) => invoiceCall(() => inv.totals(lines, paid));
api.invoiceCheck = ({ data }) => invoiceCall(() => { inv.prepare(data); return true; });
api.invoiceHtml = ({ data }) => invoiceCall(() => inv.toHtml(inv.prepare(data)));
/** Préremplit la saisie d'après le texte et les tableaux de la facture ouverte. */
api.guessInvoice = ({ id }) => {
  const e = entry(id); if (e.readOnly && !e.doc.hasPermission("copy")) return { lines: [] }; const d = track(clone(e.doc)); try { d.bake(true, true); const n = Math.min(d.countPages(), 20), text = Array.from({ length: n }, (_, i) => d.loadPage(i).toStructuredText("").asText()).join("\n"); let t = []; try { t = tablesOf(Array.from({ length: n }, (_, i) => { const x = wordPage(d, i); x.no = i + 1; return x; })); } catch {} return { ...inv.guess(text, t), text: !!text.trim() }; } finally { releasePages(); d.destroy(); }
};
/** Crée la facture Factur-X. `id` : facture ouverte ; `src` : page fabriquée d'après la saisie. */
api.facturx = ({ id, src, data, file, sure }) => {
  const v = invoiceCall(() => inv.prepare(data)), e = id ? entry(id) : null; if (e) needs(e, "copy", "L'auteur de ce document interdit l'extraction du contenu."); if (e && file === e.file) fail("Choisissez un autre nom : la facture électronique ne remplace pas l'original.");
  const d = e ? clone(e.doc) : pdfFrom(fs.readFileSync(src)); try {
    if (e && !sure) { // les montants lisibles et les données doivent concorder
      const text = Array.from({ length: d.countPages() }, (_, i) => { const p = d.loadPage(i), t = p.toStructuredText("").asText(); p.destroy(); return t; }).join("\n").replace(/[\s\u00a0\u202f']/g, ""), [a, b] = inv.totals(data.lines).ttc.split("."), sum = [`${a},${b}`, `${a}.${b}`, ...(a.length > 3 ? [`${a.slice(0, -3)}.${a.slice(-3)},${b}`, `${a.slice(0, -3)},${a.slice(-3)}.${b}`] : []), ...(b === "00" ? [a + "€", a + "EUR"] : [])], miss = []; if (!text) return { ask: "Ce PDF ne contient pas de texte : impossible de vérifier que les montants saisis correspondent à l'image. Relisez-les avant de continuer." };
      if (!sum.some((x) => text.includes(x))) miss.push(`le total TTC de ${a},${b} €`); if (!text.toLowerCase().includes(v.number.toLowerCase())) miss.push(`le numéro ${v.number}`); if (miss.length) return { ask: `Introuvable dans le PDF : ${miss.join(" et ")}. Les données d'une facture électronique doivent être identiques à ce qui est écrit sur la page.` };
    }
    const r = toPdfa(d, { part: 3, title: `${v.type === "381" ? "Avoir" : "Facture"} ${v.number}`, files: [{ name: "factur-x.xml", data: Buffer.from(inv.toXml(v), "utf8"), mime: "text/xml", relation: "Alternative", description: "Données de la facture au format Factur-X" }, ...unique(others(d)).map((f) => ({ ...f, relation: "Supplement" }))], facturx: { name: "factur-x.xml", level: "EN 16931", author: v.seller.name } }); writeAtomic(file, r.bytes); return { file, differ: r.differ, replaced: r.replaced };
  } catch (x) { if (x instanceof UserError) throw x; fail(`Création impossible : ${x.message}.`); } finally { d.destroy(); }
};
api.saveInvoiceXml = ({ id, file }) => { const d = entry(id).doc, x = invoiceFile(d) || fail("Ce document ne contient pas de facture électronique."); writeAtomic(file, d.getEmbeddedFileContents(x).asUint8Array().slice()); return true; };
api.readInvoice = ({ id }) => { const d = entry(id).doc, x = invoiceFile(d) || fail("Ce document ne contient pas de facture électronique."); return invoiceCall(() => inv.readXml(d.getEmbeddedFileContents(x).asUint8Array().slice())); };

// ---------------------------------------------------------------- confidentialité

const luhn = (s) => { let n = 0; [...s.replace(/\D/g, "")].reverse().forEach((c, i) => { let v = +c; if (i % 2) v = v > 4 ? v * 2 - 9 : v * 2; n += v; }); return n % 10 === 0; };
const iban = (s) => { const t = s.replace(/\s/g, "").toUpperCase(); let r = 0; for (const c of t.slice(4) + t.slice(0, 4)) for (const x of String(parseInt(c, 36))) r = (r * 10 + +x) % 97; return r === 1; };
const PRIVATE = {
  email: [/[\p{L}\d._%+-]+@[\p{L}\d.-]+\.\p{L}{2,}/giu],
  phone: [/(?<![\d.,])(?:\+33[\s\u00a0.-]?(?:\(0\)[\s\u00a0]?)?|0033[\s\u00a0.-]?|0)[1-9](?:[\s\u00a0.-]?\d{2}){4}(?!\d)/g],
  iban: [/\b[A-Z]{2}\d{2}(?:[\s\u00a0]?[A-Z\d]{4}){2,7}(?:[\s\u00a0]?[A-Z\d]{1,4})?\b/g, iban],
  card: [/(?<!\d)\d{4}([\s\u00a0-]?)\d{4}\1\d{4}\1\d{1,7}(?!\d)/g, luhn],
  ssn: [/(?<!\d)[12][\s\u00a0]?\d{2}[\s\u00a0]?(?:0[1-9]|1[0-2]|[2-9]\d)[\s\u00a0]?(?:\d{2}|2[AB])[\s\u00a0]?\d{3}[\s\u00a0]?\d{3}(?:[\s\u00a0]?\d{2})?(?!\d)/g],
};
/** Marque pour caviardage les textes cherchés. Rien n'est supprimé avant « Appliquer ». */
api.markPrivate = ({ id, words = "", kinds = [], range }) => op(id, "Zones à caviarder", (d) => {
  const list = words.split(/[\n;]/).map((s) => s.trim()).filter(Boolean); if (!list.length && !kinds.length) fail("Saisissez un texte ou cochez au moins un type de donnée.");
  const fold = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase(), found = {}; let n = 0;
  for (const i of parseRange(range, d.countPages())) {
    const p = d.loadPage(i), marks = [];
    // Texte suivi de la page : un mot coupé en fin de ligne ou une donnée sur deux lignes est aussi trouvé.
    const all = []; for (const l of pageLines(p)) { for (const c of l.chars) all.push(c); const e = all.at(-1); if (e?.c === "-" && l.chars.length > 1) all.splice(-1, 1, { ...e, c: "", hy: true }); else all.push({ c: " ", gap: true }); }
    const map = []; let text = ""; all.forEach((c, k) => { for (const x of c.c) { text += x; for (let z = 0; z < x.length; z++) map.push(k); } });
    const take = (kind, from, to) => { const cs = all.slice(map[from], map[to - 1] + 1).filter((c) => c.quad); if (!cs.length) return; found[kind] = (found[kind] || 0) + 1; n++; let run = [cs[0]]; const out = () => marks.push(quadsBox(run.map((c) => c.quad))); for (const c of cs.slice(1)) { const a = quadsBox([run.at(-1).quad]), b = quadsBox([c.quad]); if (Math.abs((a[1] + a[3]) / 2 - (b[1] + b[3]) / 2) > (a[3] - a[1]) * 0.6 || b[0] < a[0] - 2) { out(); run = [c]; } else run.push(c); } out(); };
    let low = "", at = []; [...text].reduce((o, x) => { const f = fold(x); low += f; for (let z = 0; z < f.length; z++) at.push(o); return o + x.length; }, 0);
    for (const w of list) { const re = new RegExp(fold(w).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+"), "g"); for (const h of low.matchAll(re)) take("mots", at[h.index], at[h.index + h[0].length - 1] + 1); }
    for (const k of kinds) { const [re, ok] = PRIVATE[k] || fail("Type inconnu."); for (const h of text.matchAll(re)) if (!ok || ok(h[0])) take(k, h.index, h.index + h[0].length); }
    for (const r of marks) { const a = p.createAnnotation("Redact"); a.setRect(r); a.update(); }
    releasePages();
  }
  if (!n) fail("Rien trouvé. Si le document est scanné, lancez d'abord la reconnaissance de texte (OCR).");
  return { count: n, found };
});

const HIDDEN_ANNOTS = ["Text", "Popup", "FileAttachment", "Highlight", "Underline", "StrikeOut", "Squiggly", "Ink", "FreeText", "Square", "Circle", "Line", "Polygon", "PolyLine", "Caret", "Redact"];
/** Parcourt le document à la recherche d'informations non visibles. `kill` : catégories à supprimer. */
function hiddenInfo(d, kill = new Set()) {
  const root = d.getTrailer().get("Root"), info = d.getTrailer().get("Info"), out = { meta: 0, files: 0, scripts: 0, comments: 0, layers: 0, other: 0 };
  if (info.isDictionary()) info.forEach((v, k) => { if (!["Producer", "CreationDate", "ModDate"].includes(String(k)) && v.isString() && v.asString()) out.meta++; }); if (!root.get("Metadata").isNull()) out.meta++;
  out.files = attached(d).length;
  const names = root.get("Names"), js = names.isDictionary() && !names.get("JavaScript").isNull(), act = (o) => o.isDictionary() && ["JavaScript", "Launch", "SubmitForm", "ImportData"].includes(o.get("S").isName() ? o.get("S").asName() : "");
  if (js) out.scripts++; if (act(root.get("OpenAction"))) out.scripts++; if (!root.get("AA").isNull()) out.scripts++;
  if (root.get("OCProperties").isDictionary()) { const off = root.get("OCProperties", "D", "OFF"); out.layers = off.isArray() ? off.length : 0; }
  if (kill.has("meta")) { d.getTrailer().delete("Info"); root.delete("Metadata"); }
  if (kill.has("files")) for (const [k] of attached(d)) d.deleteEmbeddedFile(k);
  if (kill.has("scripts")) { if (js) names.delete("JavaScript"); if (act(root.get("OpenAction"))) root.delete("OpenAction"); root.delete("AA"); }
  if (kill.has("other")) root.delete("PieceInfo");
  for (let i = 1; i < d.countObjects(); i++) { // actions attachées aux pages, champs et liens
    let o; try { o = d.newIndirect(i); if (!o.isDictionary()) continue; } catch { continue; }
    if (o.get("AA").isDictionary() && i !== root.asIndirect()) { out.scripts++; if (kill.has("scripts")) o.delete("AA"); }
    if (act(o.get("A"))) { out.scripts++; if (kill.has("scripts")) o.delete("A"); }
    for (const k of ["PieceInfo", "Thumb"]) if (!o.get(k).isNull()) { out.other++; if (kill.has("other")) o.delete(k); }
    if (o.isStream() && !o.get("Metadata").isNull()) { out.meta++; if (kill.has("meta")) o.delete("Metadata"); }
  }
  for (let i = 0; i < d.countPages(); i++) { const p = d.loadPage(i); if (!d.findPage(i).get("Metadata").isNull()) { out.meta++; if (kill.has("meta")) d.findPage(i).delete("Metadata"); } for (const a of p.getAnnotations()) if (HIDDEN_ANNOTS.includes(a.getType())) { if (a.getType() !== "Popup") out.comments++; if (kill.has("comments")) p.deleteAnnotation(a); } releasePages(); }
  return out;
}
api.hiddenInfo = ({ id }) => { const d = track(clone(entry(id).doc)); try { return hiddenInfo(d); } finally { releasePages(); d.destroy(); } };
api.cleanHidden = ({ id, kinds }) => op(id, "Nettoyage", (d) => { hiddenInfo(d, new Set(kinds)); });

// ---------------------------------------------------------------- impression de plusieurs pages par feuille, images, données

/** Plusieurs pages par feuille A4, ou livret à plier. Le texte reste du texte. */
api.nup = ({ id, layout = "2", range, border }) => {
  const e = entry(id); needs(e, "print", "L'auteur de ce document interdit l'impression.");
  const d = track(clone(e.doc)); d.bake(true, true); let list = parseRange(range, d.countPages());
  const [cols, rows, W, H] = { 2: [2, 1, 842, 595], 4: [2, 2, 595, 842], 6: [2, 3, 595, 842], 9: [3, 3, 595, 842], livret: [2, 1, 842, 595] }[layout] || fail("Disposition inconnue.");
  if (layout === "livret") { while (list.length % 4) list.push(null); const n = list.length, o = []; for (let i = 0; i < n / 2; i += 2) o.push(list[n - 1 - i], list[i], list[i + 1], list[n - 2 - i]); list = o; }
  const buf = new m.Buffer(), w = new m.DocumentWriter(buf, "pdf", "compress"), per = cols * rows, pad = layout === "livret" ? 0 : 14, cw = (W - pad * (cols + 1)) / cols, ch = (H - pad * (rows + 1)) / rows;
  for (let s = 0; s < list.length; s += per) {
    const dev = w.beginPage([0, 0, W, H]);
    list.slice(s, s + per).forEach((i, k) => {
      if (i == null) return; const p = d.loadPage(i), b = p.getBounds(), z = Math.min(cw / (b[2] - b[0]), ch / (b[3] - b[1])), pw = (b[2] - b[0]) * z, ph = (b[3] - b[1]) * z, x = pad + (k % cols) * (cw + pad) + (layout === "livret" ? (k % 2 ? 0 : cw - pw) : (cw - pw) / 2), y = pad + Math.floor(k / cols) * (ch + pad) + (ch - ph) / 2;
      const mt = Matrix.concat(Matrix.concat(Matrix.translate(-b[0], -b[1]), Matrix.scale(z, z)), Matrix.translate(x, y)), clip = new m.Path(); clip.rect(x, y, x + pw, y + ph); dev.clipPath(clip, false, Matrix.identity); const f = filter(dev, clip.getBounds(null, Matrix.identity)); p.run(f, mt); f.close(); dev.popClip();
      if (border) dev.strokePath(clip, new m.StrokeState({ lineWidth: 0.5, lineCap: "Butt", lineJoin: "Miter", miterLimit: 10 }), Matrix.identity, m.ColorSpace.DeviceGray, [0.5], 1);
    });
    w.endPage(); releasePages();
  }
  w.close(); d.destroy(); const nid = register(pdfFrom(buf.asUint8Array().slice()), { name: e.name.replace(/\.pdf$/i, "") + (layout === "livret" ? " - livret.pdf" : ` - ${per} par feuille.pdf`), dirty: true }); return { id: nid, ...api.info({ id: nid }) };
};

/** Enregistre chaque image du document dans son format d'origine quand c'est possible. */
api.extractImages = ({ id, dir, range }) => {
  const e = entry(id), d = e.doc, seen = new Set(), files = []; needs(e, "copy", "L'auteur de ce document interdit l'extraction du contenu."); const stemN = e.name.replace(/\.pdf$/i, "");
  const visit = (res, page, depth) => {
    const xs = res?.isDictionary() ? res.get("XObject") : null; if (!xs?.isDictionary() || depth > 6) return; const refs = []; xs.forEach((v) => refs.push(v));
    for (const o of refs) {
      const key = o.isIndirect() ? o.asIndirect() : null; if (key) { if (seen.has(key)) continue; seen.add(key); } const t = o.get("Subtype"); if (!t.isName()) continue;
      if (t.asName() === "Form") { visit(o.get("Resources"), page, depth + 1); continue; } if (t.asName() !== "Image" || o.get("Width").asNumber() < 16 || o.get("Height").asNumber() < 16) continue;
      try {
        const f = o.get("Filter"), jpg = f.isName() && f.asName() === "DCTDecode" && o.get("SMask").isNull() && o.get("Decode").isNull() && ["DeviceRGB", "DeviceGray", "ICCBased"].includes(o.get("ColorSpace").isArray() ? o.get("ColorSpace").get(0).asName() : o.get("ColorSpace").asName());
        const out = freeName(dir, `${stemN} - image ${files.length + 1} (page ${page + 1})`, jpg ? ".jpg" : ".png"); let bytes;
        if (jpg) bytes = o.readRawStream().asUint8Array(); else { let pix = d.loadImage(o).toPixmap(); if (pix.getColorSpace() && ![1, 3].includes(pix.getColorSpace().getNumberOfComponents())) pix = pix.convertToColorSpace(m.ColorSpace.DeviceRGB); bytes = pix.asPNG(); pix.destroy(); }
        writeAtomic(out, Buffer.from(bytes)); files.push(out);
      } catch { /* image illisible : ignorée */ }
    }
  };
  for (const i of parseRange(range, d.countPages())) visit(d.findPage(i).getInheritable("Resources"), i, 0);
  if (!files.length) fail("Aucune image dans ces pages."); return { files };
};

/** Données du formulaire en CSV (point-virgule, lisible par Excel en français). */
api.exportForm = ({ id, file }) => {
  const d = entry(id).doc, rows = new Map();
  for (let i = 0; i < d.countPages(); i++) { for (const w of d.loadPage(i).getWidgets()) { if (["button", "signature"].includes(w.getFieldType())) continue; const n = w.getName(), v = w.getValue(); if (!rows.has(n) || (v && v !== "Off")) rows.set(n, v === "Off" ? "" : v); } releasePages(); }
  if (!rows.size) fail("Ce document ne contient pas de champ de formulaire.");
  // Une valeur commençant par = + - @ serait exécutée comme une formule par un tableur.
  const c = (s) => { s = String(s ?? ""); if (/^[=@\t\r]/.test(s) || (/^[+-]/.test(s) && !/^[+-]?[\d\s.,]+$/.test(s))) s = "'" + s; return `"${s.replaceAll('"', '""')}"`; };
  writeAtomic(file, Buffer.from("\ufeff" + ["Champ;Valeur", ...[...rows].map((r) => r.map(c).join(";"))].join("\r\n") + "\r\n", "utf8")); return { count: rows.size };
};

/** Un fichier d'un traitement par lot : ouvert, converti, refermé. */
api.batchOne = ({ file, to, dir, mode }) => {
  const r = api.open({ file }); if (r.needsPassword) fail("protégé par un mot de passe");
  const stemN = path.basename(file).replace(/\.[^.]+$/, ""), id = r.id, ext = { pdf: ".pdf", word: ".docx", excel: ".xlsx", powerpoint: ".pptx", text: ".txt" }[to];
  try {
    if (to === "png" || to === "jpg") return api.exportImages({ id, dir, format: to, dpi: 150, base: stemN });
    const out = freeName(dir, stemN, ext || fail("Format inconnu."));
    if (to === "pdf") api.save({ id, file: out }); else if (to === "text") api.exportText({ id, file: out }); else api.exportOffice({ id, file: out, to, mode });
    return { files: [out] };
  } finally { api.close({ id }); }
};
/** Document tout juste créé (page web…), pas encore enregistré. */
api.openNew = ({ file, name }) => { const id = register(pdfFrom(fs.readFileSync(file)), { name, dirty: true }); return { id, ...api.info({ id }) }; };

// ---------------------------------------------------------------- document

const META = { title: "info:Title", author: "info:Author", subject: "info:Subject", keywords: "info:Keywords" };
api.getMeta = ({ id }) => {
  const e = entry(id), o = {};
  for (const k in META) o[k] = e.doc.getMetaData(META[k]) || "";
  return o;
};
api.setMeta = ({ id, meta }) => op(id, "Propriétés", (d) => { for (const k in META) if (meta[k] !== undefined) d.setMetaData(META[k], meta[k]); });

api.setSecurity = ({ id, user = "", owner = "", print = true, copy = true, edit = true, remove = false }) => {
  const e = editable(id);
  if (!remove) {
    if (!user && !owner) fail("Saisissez au moins un mot de passe.");
    for (const p of [user, owner]) if (/[,\r\n]/.test(p)) fail("Le mot de passe ne peut pas contenir de virgule.");
    if (!owner && !(print && copy && edit)) fail("Pour restreindre l'usage, saisissez aussi un mot de passe propriétaire.");
    if (owner && owner === user) fail("Les deux mots de passe doivent être différents.");
  }
  e.security = { user, owner, print, copy, edit, remove };
};

function saveOptions(e) {
  const s = e.security, base = "garbage=compact,compress";
  if (s?.remove) return base + ",encrypt=none";
  if (s) {
    let perm = -1; // bits : 4 impression, 8 modification, 16 copie, 32 annotation, 256 formulaire, 1024 assemblage, 2048 impression HQ
    if (!s.print) perm &= ~(4 | 2048);
    if (!s.edit) perm &= ~(8 | 32 | 256 | 1024);
    if (!s.copy) perm &= ~16;
    return `${base},encrypt=aes-256,user-password=${s.user},owner-password=${s.owner || s.user},permissions=${perm}`;
  }
  return base + (e.encrypted ? ",encrypt=keep" : "");
}

api.save = ({ id, file }) => {
  const e = entry(id);
  if (e.readOnly && file === e.file) fail("Ce document est protégé contre la modification.");
  const pass = e.security && !e.security.remove ? e.security.owner || e.security.user : e.password;
  if (sigFields(e.doc).length) {
    // Document signé intact : copie à l'octet près. Modifié : ses signatures n'ont plus de sens.
    if (!isDirty(e)) { replaceDoc(e, originalBytes(e), file, pass); return api.info({ id }); }
    op(id, "Retrait des signatures", (d) => { stripSignatures(d); });
  }
  // Modifié ou chiffré, le document n'a plus le droit de s'annoncer PDF/A.
  let lost = false; if (pdfaLevel(e.doc) && (isDirty(e) || e.encrypted)) { op(id, "Retrait de la mention PDF/A", (d) => dropPdfa(d)); lost = true; }
  replaceDoc(e, e.doc.saveToBuffer(saveOptions(e)).asUint8Array().slice(), file, pass);
  if (e.security) { e.encrypted = !e.security.remove; e.password = pass; e.security = null; }
  return { ...api.info({ id }), lostPdfa: lost };
};

api.undo = ({ id }) => { const e = editable(id); if (e.doc.canUndo()) { e.doc.undo(); e.pos = e.doc.getJournal().position; } };
api.redo = ({ id }) => { const e = editable(id); if (e.doc.canRedo()) { e.doc.redo(); e.pos = e.doc.getJournal().position; } };

/** Copie allégée : rééchantillonne les grandes images et compresse le tout. */
api.compress = ({ id, file, maxSide = 1600, quality = 70 }) => {
  const e = editable(id), d = clone(e.doc);
  stripSignatures(d);
  const before = e.doc.saveToBuffer("garbage=compact,compress,encrypt=none").length;
  for (let i = 1; i < d.countObjects(); i++) {
    const ref = d.newIndirect(i);
    try {
      if (!ref.isStream() || ref.get("Subtype").asName() !== "Image" || ref.get("ImageMask").valueOf() === true) continue;
      if (!ref.get("Mask").isNull() || !ref.get("Decode").isNull() || ref.get("BitsPerComponent").asNumber() !== 8) continue;
      const raw = ref.readRawStream().length;
      if (raw < 40000) continue;
      const img = d.loadImage(ref), comps = img.getColorSpace()?.getNumberOfComponents();
      if (!comps) continue;
      const w = img.getWidth(), h = img.getHeight(), k = Math.min(1, maxSide / Math.max(w, h));
      const nw = Math.max(1, Math.round(w * k)), nh = Math.max(1, Math.round(h * k));
      const gray = comps === 1 && !img.getColorSpace().isIndexed();
      let pix = img.toPixmap().convertToColorSpace(gray ? m.ColorSpace.DeviceGray : m.ColorSpace.DeviceRGB);
      if (k < 1) pix = shrink(pix, nw, nh);
      const jpg = pix.asJPEG(quality);
      if (jpg.length > raw * 0.9) continue;
      const smask = ref.get("SMask");
      const dict = { Type: "XObject", Subtype: "Image", Width: nw, Height: nh, BitsPerComponent: 8, ColorSpace: d.newName(gray ? "DeviceGray" : "DeviceRGB") };
      ref.writeRawStream(jpg);
      ref.delete("DecodeParms");
      for (const key in dict) ref.put(key, dict[key]);
      ref.put("Filter", d.newName("DCTDecode"));
      if (!smask.isNull()) ref.put("SMask", smask);
    } catch { /* image exotique : laissée telle quelle */ }
  }
  try { d.subsetFonts(); } catch {}
  const bytes = d.saveToBuffer("garbage=deduplicate,compress,compress-images,compress-fonts,objstms").asUint8Array().slice();
  if (file === e.file) fail("Choisissez un autre nom : la copie allégée ne remplace pas l'original.");
  writeAtomic(file, bytes);
  return { before, after: bytes.length };
};

/** Réduction par moyenne de zone (nette, sans crénelage). */
function shrink(pix, nw, nh) {
  const w = pix.getWidth(), h = pix.getHeight(), nc = pix.getNumberOfComponents(), st = pix.getStride(), src = pix.getPixels();
  const out = new m.Pixmap(pix.getColorSpace(), [0, 0, nw, nh], false);
  const acc = new Uint8ClampedArray(nw * nh * nc);
  for (let y = 0; y < nh; y++) {
    const y0 = Math.floor((y * h) / nh), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * h) / nh));
    for (let x = 0; x < nw; x++) {
      const x0 = Math.floor((x * w) / nw), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * w) / nw));
      const cnt = (y1 - y0) * (x1 - x0);
      for (let c = 0; c < nc; c++) {
        let s = 0;
        for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) s += src[yy * st + xx * nc + c];
        acc[(y * nw + x) * nc + c] = s / cnt;
      }
    }
  }
  const dst = out.getPixels(), ds = out.getStride();
  for (let y = 0; y < nh; y++) dst.set(acc.subarray(y * nw * nc, (y + 1) * nw * nc), y * ds);
  return out;
}

/** Feuilles à imprimer, selon les réglages de la fenêtre d'impression. */
function printPlan(id, o) {
  const e = entry(id); needs(e, "print", "L'auteur de ce document interdit l'impression."); const d = e.doc, n = d.countPages(), pages = Array.from({ length: n }, (_, i) => { const p = d.loadPage(i), b = p.getBounds(); p.destroy(); return { w: b[2] - b[0], h: b[3] - b[1] }; });
  const list = o.which === "active" ? [Math.min(n - 1, o.page | 0)] : o.which === "choisies" ? (o.pages || []).filter((i) => i >= 0 && i < n) : o.which === "plage" ? (String(o.range || "").trim() ? parseRange(o.range, n) : fail("Indiquez les pages à imprimer. Exemple : 1-3, 5, 8-")) : parseRange("", n);
  let r; try { r = plan(pages, list, o); } catch (x) { fail(x.message); } if (!r.sides.length) fail("Aucune page à imprimer avec ces réglages."); return { ...r, d };
}
function drawSide(d, side, dev, base, o, vector) {
  for (const it of side.items) {
    const p = d.loadPage(it.page), b = p.getBounds(), mt = Matrix.concat(Matrix.concat(Matrix.concat(Matrix.translate(-b[0], -b[1]), Matrix.scale(it.z, it.z)), Matrix.translate(it.x, it.y)), base), [x0, y0, x1, y1] = it.box, clip = new m.Path(); clip.rect(x0, y0, x1, y1); dev.clipPath(clip, false, base);
    const f = vector ? filter(dev, clip.getBounds(null, base)) : dev;
    if (o.what === "document") { p.runPageContents(f, mt); p.runPageWidgets(f, mt); } else if (o.what === "tampons") { p.runPageContents(f, mt); for (const a of p.getAnnotations()) if (a.getType() === "Stamp") a.run(f, mt); p.runPageWidgets(f, mt); } else if (o.what === "champs") p.runPageWidgets(f, mt); else p.run(f, mt);
    if (vector) f.close(); dev.popClip();
    const pen = (path, w) => dev.strokePath(path, new m.StrokeState({ lineWidth: w, lineCap: "Butt", lineJoin: "Miter", miterLimit: 10 }), base, m.ColorSpace.DeviceGray, [0.4], 1);
    if (it.border) pen(clip, 0.5); if (it.marks) { const q = new m.Path(); for (const [x, y] of [[x0, y0], [x1, y0], [x0, y1], [x1, y1]]) { const h = x === x0 ? -1 : 1, v = y === y0 ? -1 : 1; q.moveTo(x + 2 * h, y); q.lineTo(x + 10 * h, y); q.moveTo(x, y + 2 * v); q.lineTo(x, y + 10 * v); } pen(q, 0.5); }
    releasePages();
  }
}
/** Aperçu d'une feuille, dans le sens de la lecture. */
api.printPreview = ({ id, o = {}, side = 0, width = 300 }) => {
  const r = printPlan(id, o), i = Math.max(0, Math.min(side, r.sides.length - 1)), s = r.sides[i], [w, h] = s.land ? [r.H, r.W] : [r.W, r.H], z = width / Math.max(w, h), pix = new m.Pixmap(o.gray ? m.ColorSpace.DeviceGray : m.ColorSpace.DeviceRGB, [0, 0, Math.round(w * z), Math.round(h * z)], false); pix.clear(255);
  const dev = new m.DrawDevice(Matrix.identity, pix); drawSide(r.d, s, dev, Matrix.scale(z, z), o); dev.close(); const png = Buffer.from(pix.asPNG()); pix.destroy();
  return { png: "data:image/png;base64," + png.toString("base64"), w, h, side: i, sides: r.sides.length, papers: r.papers, duplex: r.duplex, zoom: s.items[0]?.z ?? null };
};
/** Fichiers à envoyer à l'imprimante. Le papier est toujours en hauteur : le contenu couché est tourné, le recto verso reste donc prévisible. */
api.printFiles = ({ id, o = {}, dir, pdf }) => {
  const r = printPlan(id, o), { W, H, d } = r, turn = (s) => (s.land ? [0, 1, -1, 0, W, 0] : Matrix.identity), out = { duplex: r.duplex, papers: r.papers, w: W, h: H };
  if (pdf && !o.image && !o.gray) {
    const buf = new m.Buffer(), w = new m.DocumentWriter(buf, "pdf", "compress"); for (const s of r.sides) { const dev = w.beginPage([0, 0, W, H]); drawSide(d, s, dev, turn(s), o, true); w.endPage(); } w.close(); const f = path.join(dir, "impression.pdf"); fs.writeFileSync(f, buf.asUint8Array()); return { ...out, files: [f] };
  }
  const dpi = o.quality === "haute" ? 600 : 300, z = dpi / 72, files = [], buf = pdf ? new m.Buffer() : null, w = pdf ? new m.DocumentWriter(buf, "pdf", "compress") : null;
  r.sides.forEach((s, i) => {
    const pix = new m.Pixmap(o.gray ? m.ColorSpace.DeviceGray : m.ColorSpace.DeviceRGB, [0, 0, Math.round(W * z), Math.round(H * z)], false); pix.clear(255); const dev = new m.DrawDevice(Matrix.identity, pix); drawSide(d, s, dev, Matrix.concat(turn(s), Matrix.scale(z, z)), o); dev.close(); const jpg = pix.asJPEG(92); pix.destroy();
    if (pdf) { const im = new m.Image(jpg), pd = w.beginPage([0, 0, W, H]); pd.fillImage(im, [W, 0, 0, H, 0, 0], 1); w.endPage(); im.destroy(); } else { const f = path.join(dir, `p${String(i + 1).padStart(5, "0")}.jpg`); fs.writeFileSync(f, jpg); files.push(f); }
  });
  if (pdf) { w.close(); const f = path.join(dir, "impression.pdf"); fs.writeFileSync(f, buf.asUint8Array()); files.push(f); }
  return { ...out, files };
};

api.exportImages = ({ id, dir, format = "png", dpi = 150, range, base, printing }) => {
  const e = entry(id), files = [];
  if (printing) needs(e, "print", "L'auteur de ce document interdit l'impression.");
  else needs(e, "copy", "L'auteur de ce document interdit l'extraction du contenu.");
  for (const i of parseRange(range, e.doc.countPages())) {
    const pix = e.doc.loadPage(i).toPixmap(Matrix.scale(dpi / 72, dpi / 72), m.ColorSpace.DeviceRGB, false, true);
    const f = freeName(dir, `${base || e.name.replace(/\.pdf$/i, "")} - page ${i + 1}`, format === "jpg" ? ".jpg" : ".png");
    writeAtomic(f, format === "jpg" ? pix.asJPEG(90) : pix.asPNG());
    pix.destroy();
    files.push(f);
  }
  return { files };
};

api.exportText = ({ id, file, range }) => { writeAtomic(file, Buffer.from(api.text({ id, range }).replace(/\n\f\n/g, "\n\n"), "utf8")); };

function releasePages() { for (const p of opened.splice(0)) p.destroy(); }

export default Object.fromEntries(Object.entries(api).map(([k, fn]) => [k, (args) => {
  try { return fn(args); } finally { releasePages(); }
}]));
