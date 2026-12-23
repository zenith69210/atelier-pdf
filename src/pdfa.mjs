// PDF/A (ISO 19005) : copie d'archivage autonome. Chaque page est redessinée avec ses polices intégrées et des couleurs définies ;
// le texte reste du texte. Niveaux 2b, et 3b quand des fichiers doivent rester joints (Factur-X).
import * as m from "mupdf";
import crypto from "node:crypto";
import { type1ToCff } from "./type1.mjs";

const GRAY = m.ColorSpace.DeviceGray, RGB = m.ColorSpace.DeviceRGB, I = m.Matrix.identity;
const esc = (s) => String(s ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** Profil de couleur sRGB (ICC 2.1), construit ici à partir des valeurs publiées de la norme. */
export function srgbProfile() {
  const pad = (b) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)]), s15 = (...v) => { const b = Buffer.alloc(4 * v.length); v.forEach((x, i) => b.writeInt32BE(Math.round(x * 65536), 4 * i)); return b; };
  const xyz = (...v) => Buffer.concat([Buffer.from("XYZ \0\0\0\0", "latin1"), s15(...v)]), text = (t) => Buffer.from("text\0\0\0\0" + t + "\0", "latin1");
  const desc = (t) => { const b = Buffer.alloc(12 + t.length + 1 + 78); b.write("desc", 0, "latin1"); b.writeUInt32BE(t.length + 1, 8); b.write(t, 12, "latin1"); return b; };
  const n = 1024, curve = Buffer.alloc(12 + 2 * n); curve.write("curv", 0, "latin1"); curve.writeUInt32BE(n, 8); for (let i = 0; i < n; i++) { const x = i / (n - 1); curve.writeUInt16BE(Math.round(65535 * (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)), 12 + 2 * i); }
  const tags = [["desc", desc("sRGB IEC61966-2.1")], ["cprt", text("Domaine public")], ["wtpt", xyz(0.9505, 1, 1.0891)], ["rXYZ", xyz(0.43607, 0.22249, 0.01392)], ["gXYZ", xyz(0.38515, 0.71687, 0.09708)], ["bXYZ", xyz(0.14307, 0.06061, 0.7141)], ["rTRC", curve], ["gTRC", null], ["bTRC", null]];
  const table = Buffer.alloc(4 + 12 * tags.length), data = []; let at = 128 + table.length, last; table.writeUInt32BE(tags.length, 0);
  tags.forEach(([k, b], i) => { if (b) { const p = pad(b); last = [at, b.length]; data.push(p); at += p.length; } table.write(k, 4 + 12 * i, "latin1"); table.writeUInt32BE(last[0], 8 + 12 * i); table.writeUInt32BE(last[1], 12 + 12 * i); });
  const h = Buffer.alloc(128); h.writeUInt32BE(at, 0); h.writeUInt32BE(0x02100000, 8); h.write("mntrRGB XYZ ", 12, "latin1"); [2026, 1, 1].forEach((v, i) => h.writeUInt16BE(v, 24 + 2 * i)); h.write("acsp", 36, "latin1"); s15(0.9642, 1, 0.82491).copy(h, 68);
  return Buffer.concat([h, table, ...data]);
}

const newStats = () => ({ recolored: 0, missing: 0, replaced: new Set(), draw: new Set(), glyphs: new Map() });
/** Périphérique qui convertit les couleurs, écarte les glyphes absents des polices et transmet le reste. */
export function filter(dev, limit, stats = newStats()) {
  const cache = new Map();
  const col = (cs, c) => {
    const t = cs.pointer ? cs.getType() : "Gray"; if (t === "Gray" && c.length === 1) return [GRAY, c]; if (t === "RGB") return [RGB, c];
    const key = cs.pointer + ":" + c.join(); if (!cache.has(key)) { let v = [0, 0, 0]; try { v = toRgb(cs, c); } catch {} cache.set(key, v); } return [RGB, cache.get(key)];
  };
  const img = (i) => { const cs = i.getColorSpace(), t = cs?.getType(); if (!cs || t === "Gray" || t === "RGB") return i; stats.recolored++; const p = i.toPixmap().convertToColorSpace(RGB, false), mask = i.getMask(); return mask ? new m.Image(p, mask) : new m.Image(p); };
  // Police utilisable telle quelle, à remplacer (absente du fichier : police libre intégrée, resserrée pour garder les largeurs annoncées) ou à dessiner (Type 3).
  const kinds = new Map(), kind = (f, gid) => {
    if (kinds.has(f.pointer)) return kinds.get(f.pointer); const k = { f, sub: null, draw: false };
    try { if (stats.draw.has(f.getName().replace(/^[A-Z]{6}\+/, ""))) throw new Error("à dessiner"); const w = new m.DocumentWriter(new m.Buffer(), "pdf", ""), v = w.beginPage([0, 0, 9, 9]), t = new m.Text(); t.showGlyph(f, [1, 0, 0, 1, 1, 1], gid, 65, 0); v.fillText(t, I, GRAY, [0], 1); w.endPage(); w.close(); }
    catch (e) { const b = f.isBold(), i = f.isItalic(), n = f.isMono() ? "Courier" : f.isSerif() ? "Times" : "Helvetica"; k.draw = !/substitute/.test(e.message); k.sub = new m.Font(n + (b || i ? "-" + (b ? "Bold" : "") + (i ? (n === "Times" ? "Italic" : "Oblique") : "") : n === "Times" ? "-Roman" : "")); if (!k.draw) stats.replaced.add(f.getName()); }
    kinds.set(f.pointer, k); return k;
  };
  const note = (f, gid, s) => { const n = f.getName(), e = { gid, s }; if (!stats.glyphs.has(n)) stats.glyphs.set(n, []); stats.glyphs.get(n).push(e); return e; };
  /** Rend le texte à écrire, le texte à cacher sous un dessin et le texte à dessiner. Le glyphe 0 (« caractère absent ») est interdit en PDF/A. */
  const sort = (t) => {
    const o = { text: new m.Text(), hidden: null, drawn: null, any: false }; let last = null;
    t.walk({ showGlyph: (f, trm, gid, uni, w) => {
      const s = uni > 0 && uni !== 0xfffd ? String.fromCodePoint(uni) : ""; w = w ? 1 : 0;
      if (gid < 0) { if (last) { last.e.s += s; last.to.showGlyph(last.f, trm, -1, uni, w); } return; }
      last = null; if (gid === 0) { if (uni > 32) stats.missing++; return; } const k = kind(f, gid);
      if (!k.sub) { o.any = true; o.text.showGlyph(f, trm, gid, uni, w); last = { e: note(f, gid, s), to: o.text, f }; return; }
      if (k.draw) (o.drawn ??= new m.Text()).showGlyph(f, trm, gid, uni, w);
      const g = uni > 0 ? k.sub.encodeCharacter(uni) : 0; if (!g) { if (uni > 32 && !k.draw) stats.missing++; return; }
      const z = Math.min(1, (f.advanceGlyph(gid, 0) || 1) / (k.sub.advanceGlyph(g, 0) || 1)) || 1, to = k.draw ? (o.hidden ??= new m.Text()) : o.text; if (!k.draw) o.any = true; to.showGlyph(k.sub, [trm[0] * z, trm[1] * z, trm[2], trm[3], trm[4], trm[5]], g, uni, w); note(k.sub, g, s);
    } });
    return o;
  };
  const drawn = (o, ctm, cs, c, a) => { // police Type 3 : dessinée finement, avec son texte invisible par-dessus
    if (!o.drawn) return; const b = o.drawn.getBounds(null, ctm), r = [Math.floor(b[0]) - 1, Math.floor(b[1]) - 1, Math.ceil(b[2]) + 1, Math.ceil(b[3]) + 1], W = r[2] - r[0], H = r[3] - r[1];
    if (W > 0 && H > 0 && W * H < 1e8) { const z = Math.min(600 / 72, Math.sqrt(16e6 / (W * H))), pw = Math.max(1, Math.round(W * z)), ph = Math.max(1, Math.round(H * z)), pix = new m.Pixmap(RGB, [0, 0, pw, ph], true); pix.clear(); const mt = m.Matrix.concat(m.Matrix.translate(-r[0], -r[1]), m.Matrix.scale(pw / W, ph / H)), dd = new m.DrawDevice(mt, pix); dd.fillText(o.drawn, ctm, ...col(cs, c), 1); dd.close(); dev.fillImage(new m.Image(pix), [W, 0, 0, H, r[0], r[1]], a); pix.destroy(); }
    if (o.hidden) dev.ignoreText(o.hidden, ctm);
  };
  const fill = (t, ctm, cs, c, a, draw) => { const o = sort(t); if (o.any) draw(o.text); drawn(o, ctm, cs, c, a); };
  // Ce que l'écriture PDF ne sait pas rendre (masques d'image, contours servant de découpe, motifs, dégradés d'imprimerie) est mis de côté puis recomposé.
  const Z = 300 / 72, clips = [], base = dev, tiles = []; let area = [-1e4, -1e4, 2e4, 2e4];
  const meet = (a, b) => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])], push = (b) => { clips.push({ area }); area = meet(area, b); };
  const aside = () => { const list = new m.DisplayList([-1e4, -1e4, 2e4, 2e4]), prev = dev; dev = new m.DisplayListDevice(list); return { list, done: () => { dev.close(); dev = prev; } }; };
  const paint = (b, draw, z = Z) => { b = meet(b, limit); const r = [Math.floor(b[0]), Math.floor(b[1]), Math.ceil(b[2]), Math.ceil(b[3])], W = r[2] - r[0], H = r[3] - r[1]; if (!(W > 0 && H > 0)) return; z = Math.min(z, Math.sqrt(16e6 / (W * H))); const w = Math.max(1, Math.round(W * z)), h = Math.max(1, Math.round(H * z)), pix = new m.Pixmap(RGB, [0, 0, w, h], true); pix.clear(); const dd = new m.DrawDevice(m.Matrix.concat(m.Matrix.translate(-r[0], -r[1]), m.Matrix.scale(w / W, h / H)), pix); draw(dd); dd.close(); dev.fillImage(new m.Image(pix), [W, 0, 0, H, r[0], r[1]], 1); pix.destroy(); };
  const unit = (ctm) => m.Rect.transform([0, 0, 1, 1], ctm);
  const masked = (b, clip, one) => { clips.push({ area, clip, b, one, n: 0, only: null, ...aside() }); area = meet(area, b); };
  const top = () => clips.at(-1), count = (x) => { const f = top(); if (f?.clip) { f.n++; f.only = x; } };
  const pop = () => {
    const f = clips.pop(); if (!f) return; if (!f.clip) { dev.popClip(); area = f.area; return; } f.done();
    if (f.one && f.n === 1 && f.only && f.only[1].every((v, i) => Math.abs(v - f.one[1][i]) < 1e-3)) { const [im, ctm, a] = f.only; dev.fillImage(withMask(im, f.one[0]), ctm, a); } else if (f.n) paint(area, (dd) => { f.clip(dd); f.list.run(dd, I); dd.popClip(); });
    area = f.area;
  };
  const withMask = (im, mask) => { const w = Math.min(4000, mask.getWidth()), h = Math.min(4000, mask.getHeight()), g = new m.Pixmap(GRAY, [0, 0, w, h], false); g.clear(0); const dd = new m.DrawDevice(I, g); dd.fillImageMask(mask, [w, 0, 0, h, 0, 0], GRAY, [1], 1); dd.close(); const p = im.toPixmap(), k = p.getNumberOfComponents() - p.getAlpha() === 1 && im.getColorSpace()?.getType() === "Gray", q = p.convertToColorSpace(k ? GRAY : RGB, false); return new m.Image(q.getWidth() * q.getHeight() > 4e5 ? q.asJPEG(92) : q, new m.Image(g)); };
  const shades = new Map(), printShade = (s) => { if (!shades.has(s.pointer)) { let bad = true; try { const b = new m.Buffer(), w = new m.DocumentWriter(b, "pdf", ""); w.beginPage([0, 0, 9, 9]).fillShade(s, I, 1); w.endPage(); w.close(); const d = new m.PDFDocument(b.asUint8Array().slice()); bad = pdfaProblems(d).length > 0; d.destroy(); } catch {} shades.set(s.pointer, { s, bad }); } return shades.get(s.pointer).bad; };
  return new m.Device({
    fillPath: (p, eo, ctm, cs, c, a) => { count(); dev.fillPath(p, eo, ctm, ...col(cs, c), a); }, strokePath: (p, s, ctm, cs, c, a) => { count(); dev.strokePath(p, s, ctm, ...col(cs, c), a); },
    clipPath: (p, eo, ctm) => { count(); push(p.getBounds(null, ctm)); dev.clipPath(p, eo, ctm); }, clipStrokePath: (p, s, ctm) => { count(); masked(p.getBounds(s, ctm), (dd) => dd.clipStrokePath(p, s, ctm)); },
    fillText: (t, ctm, cs, c, a) => { count(); fill(t, ctm, cs, c, a, (x) => dev.fillText(x, ctm, ...col(cs, c), a)); }, strokeText: (t, s, ctm, cs, c, a) => { count(); fill(t, ctm, cs, c, a, (x) => dev.strokeText(x, s, ctm, ...col(cs, c), a)); },
    clipText: (t, ctm) => { count(); const o = sort(t); if (o.drawn) masked(t.getBounds(null, ctm), (dd) => dd.clipText(t, ctm)); else { push(t.getBounds(null, ctm)); dev.clipText(o.text, ctm); } }, clipStrokeText: (t, s, ctm) => { count(); masked(t.getBounds(s, ctm), (dd) => dd.clipStrokeText(t, s, ctm)); }, ignoreText: (t, ctm) => { const o = sort(t); if (o.any) dev.ignoreText(o.text, ctm); if (o.hidden) dev.ignoreText(o.hidden, ctm); },
    fillShade: (s, ctm, a) => { count(); if (printShade(s)) paint(meet(area, s.getBounds?.(ctm) ?? area), (dd) => dd.fillShade(s, ctm, a), 2); else dev.fillShade(s, ctm, a); },
    fillImage: (i, ctm, a) => { const x = img(i); count([x, ctm, a]); dev.fillImage(x, ctm, a); }, fillImageMask: (i, ctm, cs, c, a) => { count(); dev.fillImageMask(i, ctm, ...col(cs, c), a); }, clipImageMask: (i, ctm) => { count(); masked(unit(ctm), (dd) => dd.clipImageMask(i, ctm), [i, ctm]); }, popClip: pop,
    beginMask: (r, l, cs, c) => { count(); dev.beginMask(r, l, ...col(cs, c)); }, endMask: () => { clips.push({ area }); dev.endMask(); }, beginGroup: (r, cs, i, k, b, a) => { count(); dev.beginGroup(r, RGB, i, k, b, a); }, endGroup: () => dev.endGroup(),
    beginTile: (r, _v, x, y, ctm) => { count(); clips.push({ area }); tiles.push({ r, x: Math.abs(x) || 1, y: Math.abs(y) || 1, ctm, ...aside() }); return 0; },
    endTile: () => {
      const t = tiles.pop(); if (!t) return; area = clips.pop().area; t.done(); const x0 = Math.floor(t.r[0] / t.x) - 1, x1 = Math.ceil(t.r[2] / t.x) + 1, y0 = Math.floor(t.r[1] / t.y) - 1, y1 = Math.ceil(t.r[3] / t.y) + 1, [a, b, c, d] = t.ctm;
      const all = (to) => { for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) t.list.run(to, m.Matrix.translate(i * t.x * a + j * t.y * c, i * t.x * b + j * t.y * d)); }; const n = (x1 - x0) * (y1 - y0); if (n <= 1500) all(dev); else if (n < 4e5) paint(area, all);
    },
    close: () => { while (clips.length) pop(); dev = base; },
  });
}
function toRgb(cs, c) {
  const pix = new m.Pixmap(cs, [0, 0, 1, 1], false), s = pix.getPixels(); c.forEach((v, i) => (s[i] = Math.round(Math.min(1, Math.max(0, v)) * 255))); const o = pix.convertToColorSpace(RGB, false).getPixels(); return [o[0] / 255, o[1] / 255, o[2] / 255];
}

const isDict = (o) => o.isDictionary() || o.isStream();
/** Dernières mises en règle sur les objets écrits par MuPDF. */
function repair(d) {
  const n = d.countObjects();
  for (let i = 1; i < n; i++) {
    let o; try { o = d.newIndirect(i); if (!isDict(o)) continue; } catch { continue; }
    const sub = o.get("Subtype").isName() ? o.get("Subtype").asName() : "";
    if (sub === "CIDFontType2" && o.get("CIDToGIDMap").isNull()) o.put("CIDToGIDMap", d.newName("Identity"));
    if (o.get("Type").asName() === "FontDescriptor" && o.get("FontFile").isStream()) { let c; try { c = type1ToCff(o.get("FontFile").readStream().asUint8Array()).cff; } catch (e) { throw Object.assign(e, { font: o.get("FontName").asName().replace(/^[A-Z]{6}\+/, "") }); } o.put("FontFile3", d.addStream(c, { Subtype: "CIDFontType0C" })); o.delete("FontFile"); }
    if (sub === "Image") {
      o.delete("Interpolate"); o.delete("Alternates"); o.delete("OPI"); const f = o.get("Filter"), jpx = (f.isName() ? f.asName() : f.isArray() && f.length ? f.get(f.length - 1).asName() : "") === "JPXDecode";
      if (jpx) { const p = d.loadImage(o).toPixmap(), g = p.getNumberOfComponents() - p.getAlpha() === 1, q = p.convertToColorSpace(g ? GRAY : RGB, false); o.writeRawStream(q.asJPEG(90)); o.put("Filter", d.newName("DCTDecode")); o.delete("DecodeParms"); o.put("ColorSpace", d.newName(g ? "DeviceGray" : "DeviceRGB")); o.put("BitsPerComponent", 8); o.delete("SMaskInData"); }
    }
    for (const k of ["ColorSpace", "CS"]) { const cs = o.get(k); if (cs.isArray()) o.put(k, plain(d, cs)); else if (cs.isDictionary()) { const list = []; cs.forEach((v, key) => list.push([String(key), v])); for (const [key, v] of list) if (v.isArray()) cs.put(key, plain(d, v)); } }
  }
}
/** Chaque dessin réutilisé doit nommer lui-même les ressources qu'il emploie. */
function ownResources(res, seen = new Set()) {
  const x = res.get("XObject"); if (!x.isDictionary()) return; const forms = []; x.forEach((f) => forms.push(f));
  for (const f of forms) { if (!f.isStream() || f.get("Subtype").asName() !== "Form" || seen.has(f.asIndirect())) continue; seen.add(f.asIndirect()); if (f.get("Resources").isNull()) f.put("Resources", res); else ownResources(f.get("Resources"), seen); }
}
/** Un profil ICC trop récent ou abîmé est remplacé par l'espace standard équivalent. */
function plain(d, cs) {
  const t = cs.get(0).isName() ? cs.get(0).asName() : ""; if (t === "Indexed") { const b = cs.get(1); if (b.isArray()) cs.put(1, plain(d, b)); return cs; }
  if (t !== "ICCBased") return cs; const n = cs.get(1, "N").asNumber(); if (n !== 1 && n !== 3) return cs; let ok = false;
  try { const h = Buffer.from(cs.get(1).readStream().asUint8Array().subarray(0, 128)); ok = h.length === 128 && h.toString("latin1", 36, 40) === "acsp" && (h[8] === 2 || (h[8] === 4 && h[9] >> 4 <= 3)) && ["mntr", "scnr", "prtr", "spac"].includes(h.toString("latin1", 12, 16)) && h.toString("latin1", 16, 20) === (n === 1 ? "GRAY" : "RGB "); } catch {}
  return ok ? cs : d.newName(n === 1 ? "DeviceGray" : "DeviceRGB");
}

const SAFE = { "\u00ad": "-", "\u00a0": " ", "\u037e": ";", "\u2010": "-" };
/** Table de copie du texte : reprend les caractères du document source plutôt que ceux que MuPDF déduit de la police. */
function unicode(d, glyphs) {
  const maps = new Map(); for (const [name, list] of glyphs) { const seen = new Map(); let clash = false; for (const { gid, s } of list) { const v = SAFE[s] ?? s; if (!v) continue; if (seen.has(gid) && seen.get(gid) !== v) { if (seen.get(gid).trim() && v.trim()) { clash = true; break; } if (!v.trim()) continue; } seen.set(gid, v); } maps.set(name.replace(/^[A-Z]{6}\+/, ""), maps.has(name.replace(/^[A-Z]{6}\+/, "")) || clash ? null : seen); }
  const h = (s) => Buffer.from(s, "utf16le").swap16().toString("hex");
  for (let i = 1; i < d.countObjects(); i++) {
    let o; try { o = d.newIndirect(i); if (!o.isDictionary() || o.get("Subtype").asName() !== "Type0") continue; } catch { continue; } const tu = o.get("ToUnicode"); if (!tu.isStream()) continue;
    const map = maps.get(o.get("DescendantFonts", 0, "BaseFont").asName().replace(/^[A-Z]{6}\+/, ""));
    if (!map?.size) { const t = Buffer.from(tu.readStream().asUint8Array()).toString("latin1"); tu.writeStream(Buffer.from(t.replace(/<00ad>(?=\s*(?:\n|$))/gi, "<002D>").replace(/<037e>(?=\s*(?:\n|$))/gi, "<003B>"), "latin1")); continue; }
    const L = [...map].sort((a, b) => a[0] - b[0]), out = ["/CIDInit /ProcSet findresource begin", "12 dict begin", "begincmap", "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def", "/CMapName /Adobe-Identity-UCS def", "/CMapType 2 def", "1 begincodespacerange", "<0000> <FFFF>", "endcodespacerange"];
    for (let k = 0; k < L.length; k += 100) { const c = L.slice(k, k + 100); out.push(`${c.length} beginbfchar`, ...c.map(([g, s]) => `<${g.toString(16).padStart(4, "0")}> <${h(s)}>`), "endbfchar"); }
    tu.writeStream(Buffer.from([...out, "endcmap", "CMapName currentdict /CMap defineresource pop", "end", "end"].join("\n"), "latin1"));
  }
}

/** Ce qui contredirait encore la norme ; liste vide si la copie est saine. */
export function pdfaProblems(d) {
  const out = new Set(), cmyk = (cs) => (cs.isName() ? cs.asName() === "DeviceCMYK" : cs.isArray() && (cs.get(0).asName() === "ICCBased" ? cs.get(1, "N").asNumber() === 4 : ["Indexed", "Separation", "DeviceN"].includes(cs.get(0).asName()) && cmyk(cs.get(cs.get(0).asName() === "Indexed" ? 1 : 2))));
  if (!d.getTrailer().get("Encrypt").isNull()) out.add("document chiffré");
  for (let i = 1; i < d.countObjects(); i++) {
    let o; try { o = d.newIndirect(i); if (!isDict(o)) continue; } catch { continue; }
    if (o.get("Type").isName() && o.get("Type").asName() === "FontDescriptor" && ["FontFile", "FontFile2", "FontFile3"].every((k) => o.get(k).isNull())) out.add("police non intégrée");
    for (const k of ["ColorSpace", "CS"]) if (cmyk(o.get(k))) out.add("couleurs d'imprimerie");
    if (o.get("S").isName() && ["JavaScript", "Launch", "SubmitForm", "ResetForm", "ImportData", "Sound", "Movie"].includes(o.get("S").asName())) out.add("action automatique");
  }
  return [...out];
}

const iso = (t) => new Date(t).toISOString().replace(/\.\d+Z$/, "+00:00"), pdfd = (t) => "D:" + new Date(t).toISOString().replace(/[-:T]/g, "").slice(0, 14) + "+00'00'";
const FX = "urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#";
/** Fiche XMP, avec la déclaration d'extension demandée pour Factur-X. */
export function xmp({ part, title, author, created, now, producer, facturx }) {
  const prop = (n, d) => `<rdf:li rdf:parseType="Resource"><pdfaProperty:name>${n}</pdfaProperty:name><pdfaProperty:valueType>Text</pdfaProperty:valueType><pdfaProperty:category>external</pdfaProperty:category><pdfaProperty:description>${d}</pdfaProperty:description></rdf:li>`;
  return `<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>\n<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/"><pdfaid:part>${part}</pdfaid:part><pdfaid:conformance>B</pdfaid:conformance></rdf:Description>
<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:format>application/pdf</dc:format><dc:title><rdf:Alt><rdf:li xml:lang="x-default">${esc(title)}</rdf:li></rdf:Alt></dc:title>${author ? `<dc:creator><rdf:Seq><rdf:li>${esc(author)}</rdf:li></rdf:Seq></dc:creator>` : ""}</rdf:Description>
<rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/"><xmp:CreateDate>${iso(created)}</xmp:CreateDate><xmp:ModifyDate>${iso(now)}</xmp:ModifyDate><xmp:MetadataDate>${iso(now)}</xmp:MetadataDate><xmp:CreatorTool>Atelier PDF</xmp:CreatorTool></rdf:Description>
<rdf:Description rdf:about="" xmlns:pdf="http://ns.adobe.com/pdf/1.3/"><pdf:Producer>${esc(producer)}</pdf:Producer></rdf:Description>${facturx ? `
<rdf:Description rdf:about="" xmlns:pdfaExtension="http://www.aiim.org/pdfa/ns/extension/" xmlns:pdfaSchema="http://www.aiim.org/pdfa/ns/schema#" xmlns:pdfaProperty="http://www.aiim.org/pdfa/ns/property#"><pdfaExtension:schemas><rdf:Bag><rdf:li rdf:parseType="Resource"><pdfaSchema:schema>Factur-X PDFA Extension Schema</pdfaSchema:schema><pdfaSchema:namespaceURI>${FX}</pdfaSchema:namespaceURI><pdfaSchema:prefix>fx</pdfaSchema:prefix><pdfaSchema:property><rdf:Seq>${prop("DocumentFileName", "The name of the embedded XML document")}${prop("DocumentType", "The type of the hybrid document in capital letters, e.g. INVOICE or ORDER")}${prop("Version", "The actual version of the standard applying to the embedded XML document")}${prop("ConformanceLevel", "The conformance level of the embedded XML document")}</rdf:Seq></pdfaSchema:property></rdf:li></rdf:Bag></pdfaExtension:schemas></rdf:Description>
<rdf:Description rdf:about="" xmlns:fx="${FX}"><fx:DocumentType>INVOICE</fx:DocumentType><fx:DocumentFileName>${esc(facturx.name)}</fx:DocumentFileName><fx:Version>1.0</fx:Version><fx:ConformanceLevel>${esc(facturx.level)}</fx:ConformanceLevel></rdf:Description>` : ""}
</rdf:RDF></x:xmpmeta>\n${(" ".repeat(99) + "\n").repeat(20)}<?xpacket end="w"?>`;
}

const readDate = (s) => { const x = /^D:(\d{4})(\d\d)?(\d\d)?(\d\d)?(\d\d)?(\d\d)?/.exec(s || ""); if (!x) return null; const t = Date.UTC(+x[1], (x[2] || 1) - 1, +(x[3] || 1), +(x[4] || 0), +(x[5] || 0), +(x[6] || 0)); return Number.isFinite(t) && x[1] > "1970" ? t : null; };
/**
 * Fabrique la copie. `src` : document source, non modifié. `files` : [{name, data, mime, relation, description, date}], niveau 3 seulement.
 * Rend {bytes, pages à relire, glyphes absents…}.
 */
export function toPdfa(src, { part = 2, title, files = [], facturx = null, now = Date.now(), draw = [] } = {}) {
  if (files.length && part !== 3) throw new Error("pièces jointes : niveau 3 nécessaire");
  const buf = new m.Buffer(), w = new m.DocumentWriter(buf, "pdf", ""), stats = { ...newStats(), draw: new Set(draw) }, n = src.countPages(), links = [];
  for (let i = 0; i < n; i++) {
    const p = src.loadPage(i), b = p.getBounds(), dev = w.beginPage([0, 0, b[2] - b[0], b[3] - b[1]]), f = filter(dev, [0, 0, b[2] - b[0], b[3] - b[1]], stats); p.run(f, m.Matrix.translate(-b[0], -b[1])); f.close(); w.endPage();
    for (const l of p.getLinks()) { const r = l.getBounds(), uri = l.getURI(); let ok = l.isExternal() && /^(https?|mailto|tel|ftp):/i.test(uri), to = null; if (!l.isExternal()) { try { to = src.resolveLink(uri); } catch {} } if (ok || to >= 0 && to !== null) links.push([i, [r[0] - b[0], r[1] - b[1], r[2] - b[0], r[3] - b[1]], ok ? uri : null, to]); }
    p.destroy();
  }
  w.close();
  const d = new m.PDFDocument(buf.asUint8Array().slice());
  try { d.subsetFonts(); } catch {}
  try { repair(d); } catch (e) { d.destroy(); if (e.font && !draw.includes(e.font)) return toPdfa(src, { part, title, files, facturx, now, draw: [...draw, e.font] }); throw e; } // police inutilisable : dessinée
  unicode(d, stats.glyphs);
  const goto = (page) => d.formatLinkURI(new m.LinkDestination(0, page, "Fit"));
  for (let i = 0; i < n; i++) ownResources(d.findPage(i).get("Resources"));
  for (const [i, r, uri, to] of links) { const p = d.loadPage(i); try { p.createLink(r, uri ?? goto(to)); } catch {} p.destroy(); }
  for (let i = 0; i < n; i++) { const a = d.findPage(i).get("Annots"); if (a.isArray()) a.forEach((x) => x.put("F", 4)); }
  const marks = (l) => (l || []).map((k) => ({ title: k.title || "", page: k.page, down: marks(k.down) })), tree = (() => { try { return marks(src.loadOutline()); } catch { return []; } })();
  if (tree.length) { const it = d.outlineIterator(), add = (l) => { for (const k of l) { it.insert({ title: k.title, uri: k.page >= 0 ? goto(k.page) : undefined, open: false }); if (k.down.length) { it.prev(); it.down(); add(k.down); it.up(); it.next(); } } }; add(tree); }

  const root = d.getTrailer().get("Root"), meta = (k) => { try { const v = src.getTrailer().get("Info", k); return v.isString() ? v.asString().replace(/[\u0000-\u001f]+/g, " ").trim() : ""; } catch { return ""; } };
  const created = readDate(meta("CreationDate")) ?? now, name = title || meta("Title") || "Document", author = facturx?.author ?? meta("Author"), producer = "Atelier PDF (MuPDF)";
  root.delete("Info"); root.put("Metadata", d.addRawStream(Buffer.from(xmp({ part, title: name, author, created, now, producer, facturx }), "utf8"), { Type: "Metadata", Subtype: "XML" }));
  const icc = d.addStream(srgbProfile(), { N: 3 });
  root.put("OutputIntents", d.newArray()); root.get("OutputIntents").push(d.addObject({ Type: "OutputIntent", S: "GTS_PDFA1", OutputConditionIdentifier: d.newString("sRGB IEC61966-2.1"), RegistryName: d.newString("http://www.color.org"), Info: d.newString("sRGB IEC61966-2.1"), DestOutputProfile: icc }));
  const info = { Title: d.newString(name), Creator: d.newString("Atelier PDF"), Producer: d.newString(producer), CreationDate: d.newString(pdfd(created)), ModDate: d.newString(pdfd(now)) }; if (author) info.Author = d.newString(author); d.getTrailer().put("Info", d.addObject(info));
  const id = () => d.newByteString(crypto.randomBytes(16)), ids = d.newArray(), first = id(); ids.push(first); ids.push(first); d.getTrailer().put("ID", ids);
  if (files.length) {
    const names = d.newArray(), af = d.newArray(), list = [...files].sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const f of list) {
      const st = d.addStream(f.data, { Type: "EmbeddedFile", Subtype: d.newName(f.mime || "application/octet-stream"), Params: { Size: f.data.length, ModDate: d.newString(pdfd(f.date ?? now)), CheckSum: d.newByteString(crypto.createHash("md5").update(f.data).digest()) } });
      const spec = d.addObject({ Type: "Filespec", F: d.newString(f.name), UF: d.newString(f.name), Desc: d.newString(f.description || f.name), AFRelationship: d.newName(f.relation || "Unspecified"), EF: { F: st, UF: st } }); names.push(d.newString(f.name)); names.push(spec); af.push(spec);
    }
    root.put("Names", d.newDictionary()); root.get("Names").put("EmbeddedFiles", d.newDictionary()); root.get("Names", "EmbeddedFiles").put("Names", names); root.put("AF", af); if (facturx) root.put("PageMode", d.newName("UseAttachments"));
  }
  const problems = pdfaProblems(d); if (problems.length) { d.destroy(); throw Object.assign(new Error(problems.join(", ")), { pdfa: true }); }
  const bytes = d.saveToBuffer("garbage=deduplicate,compress,compress-images=no,compress-fonts,encrypt=none").asUint8Array().slice(); d.destroy();
  return { bytes, pages: n, recolored: stats.recolored, missing: stats.missing, replaced: [...stats.replaced], differ: compare(src, bytes) };
}

/** Pages dont l'aspect a changé de façon visible pendant la conversion. */
function compare(src, bytes) {
  const d = new m.PDFDocument(bytes), out = [], S = 1, B = 6;
  // Encre moyenne par carreau : un décalage d'une fraction de pixel ne compte pas, un mot ou un trait manquant si.
  const pix = (doc, i) => { const p = doc.loadPage(i), b = p.getBounds(), x = p.toPixmap(m.Matrix.concat(m.Matrix.translate(-b[0], -b[1]), m.Matrix.scale(S, S)), GRAY, false, true), w = x.getWidth(), h = x.getHeight(), st = x.getStride(), a = x.getPixels(), W = Math.ceil(w / B), t = new Float64Array(W * Math.ceil(h / B)); for (let y = 0; y < h; y++) for (let k = 0; k < w; k++) t[Math.floor(y / B) * W + Math.floor(k / B)] += a[y * st + k] / (B * B); x.destroy(); p.destroy(); return { w, h, t, W }; };
  for (let i = 0; i < src.countPages(); i++) {
    const a = pix(src, i), b = pix(d, i); if (Math.abs(a.w - b.w) > 1 || Math.abs(a.h - b.h) > 1 || a.t.length !== b.t.length) { out.push(i); continue; } let bad = 0;
    for (let k = 0; k < a.t.length; k++) if (Math.abs(a.t[k] - b.t[k]) > 40) bad++; if (bad > 2) out.push(i);
  }
  d.destroy(); return out;
}

/** Niveau PDF/A annoncé par un document (« 2B »), ou null. */
export function pdfaLevel(d) {
  try { const x = d.getTrailer().get("Root", "Metadata"); if (!x.isStream()) return null; const t = Buffer.from(x.readStream().asUint8Array()).toString("utf8"), p = /pdfaid:part\s*(?:=\s*["']|>)\s*(\d)/.exec(t)?.[1], c = /pdfaid:conformance\s*(?:=\s*["']|>)\s*([A-Za-z])/.exec(t)?.[1]; return p ? p + (c || "").toUpperCase() : null; } catch { return null; }
}
/** Après une modification, le document n'a plus le droit de se dire PDF/A. */
export function dropPdfa(d) {
  const x = d.getTrailer().get("Root", "Metadata"), t = Buffer.from(x.readStream().asUint8Array()).toString("utf8").replace(/<pdfaid:(\w+)>[^<]*<\/pdfaid:\1>/g, "").replace(/\spdfaid:\w+\s*=\s*("[^"]*"|'[^']*')/g, ""); x.writeStream(Buffer.from(t, "utf8"));
}
