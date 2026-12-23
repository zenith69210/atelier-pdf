// Inventaire des polices installées ou téléchargées (lecture directe des fichiers).
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

export const userDir = process.env.ATELIER_FONTS || "";
function folders() {
  const h = os.homedir();
  if (process.platform === "win32") return [path.join(process.env.WINDIR || "C:\\Windows", "Fonts"), path.join(process.env.LOCALAPPDATA || path.join(h, "AppData", "Local"), "Microsoft", "Windows", "Fonts")];
  if (process.platform === "darwin") return ["/System/Library/Fonts", "/Library/Fonts", path.join(h, "Library", "Fonts")];
  return ["/usr/share/fonts", path.join(h, ".local", "share", "fonts")];
}

function read(fd, at, len) { const b = Buffer.alloc(len); return fs.readSync(fd, b, 0, len, at) === len ? b : null; }

function names(t) {
  const n = t.readUInt16BE(2), base = t.readUInt16BE(4), best = {};
  for (let i = 0; i < n; i++) {
    const r = 6 + i * 12, pf = t.readUInt16BE(r), lang = t.readUInt16BE(r + 4), id = t.readUInt16BE(r + 6), len = t.readUInt16BE(r + 8), off = base + t.readUInt16BE(r + 10);
    if (![1, 2, 6, 16, 17].includes(id) || off + len > t.length) continue;
    // Noms anglais Windows d'abord, puis Mac romain, puis le reste.
    const rank = pf === 3 && lang === 0x409 ? 3 : pf === 1 && lang === 0 ? 2 : 1;
    if (best[id]?.rank >= rank) continue;
    const raw = t.subarray(off, off + len);
    best[id] = { rank, v: pf === 1 ? raw.toString("latin1") : Buffer.from(raw.subarray(0, len & ~1)).swap16().toString("utf16le") };
  }
  return { family: best[16]?.v || best[1]?.v, sub: best[17]?.v || best[2]?.v || "", ps: best[6]?.v || "" };
}

/** La police contient-elle ce caractère ? (tables cmap de formats 4 et 12) */
function covers(fd, [at, len], code) {
  const t = read(fd, at, Math.min(len, 1 << 21));
  if (!t) return false;
  for (let i = 0, n = t.readUInt16BE(2); i < n; i++) {
    const pf = t.readUInt16BE(4 + i * 8), enc = t.readUInt16BE(6 + i * 8), o = t.readUInt32BE(8 + i * 8);
    if (!(pf === 0 || (pf === 3 && (enc === 1 || enc === 10))) || o + 16 > t.length) continue;
    const fmt = t.readUInt16BE(o);
    if (fmt === 12) { for (let k = 0, g = t.readUInt32BE(o + 12); k < g; k++) { const q = o + 16 + k * 12; if (code >= t.readUInt32BE(q) && code <= t.readUInt32BE(q + 4)) return true; } }
    else if (fmt === 4) {
      const x2 = t.readUInt16BE(o + 6), end = o + 14, start = end + x2 + 2, delta = start + x2, range = delta + x2;
      for (let k = 0; k < x2; k += 2) if (code <= t.readUInt16BE(end + k)) {
        const st = t.readUInt16BE(start + k); if (code < st) break;
        const ro = t.readUInt16BE(range + k), g = ro ? t.readUInt16BE(range + k + ro + (code - st) * 2) : code;
        if (g && (ro || (code + t.readUInt16BE(delta + k)) & 0xffff)) return true;
        break;
      }
    }
  }
  return false;
}

function face(fd, at, file, index) {
  const h = read(fd, at, 12);
  if (!h || ![0x00010000, 0x4f54544f, 0x74727565].includes(h.readUInt32BE(0))) return null;
  const n = h.readUInt16BE(4), dir = read(fd, at + 12, n * 16), tab = {};
  if (!dir) return null;
  for (let i = 0; i < n; i++) tab[dir.toString("latin1", i * 16, i * 16 + 4)] = [dir.readUInt32BE(i * 16 + 8), dir.readUInt32BE(i * 16 + 12)];
  if (!tab.name || !tab.cmap || !(tab.glyf || tab["CFF "])) return null;
  // Polices sans lettres latines (arabe, braille, symboles) : inutilisables ici.
  if (!covers(fd, tab.cmap, 65) || !covers(fd, tab.cmap, 97)) return null;
  const t = read(fd, tab.name[0], Math.min(tab.name[1], 1 << 20)), nm = t && names(t);
  if (!nm?.family || nm.family.startsWith(".") || /LastResort|^System Font$/i.test(nm.family)) return null;
  const os2 = tab["OS/2"] && read(fd, tab["OS/2"][0], 64);
  // Licence interdisant toute intégration dans un document : police écartée.
  if (os2 && (os2.readUInt16BE(8) & 0x000f) === 2) return null;
  const sel = os2 ? os2.readUInt16BE(62) : 0;
  return { family: nm.family.trim(), sub: nm.sub, ps: nm.ps, weight: os2 ? os2.readUInt16BE(4) : /bold/i.test(nm.sub) ? 700 : 400, width: os2 ? os2.readUInt16BE(6) : 5, italic: !!(sel & 0x201) || /ital|obli/i.test(nm.sub), variable: !!tab.fvar, file, index };
}

export function facesIn(file) {
  const out = [];
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const h = read(fd, 0, 12);
    if (h?.toString("latin1", 0, 4) === "ttcf") {
      const n = Math.min(h.readUInt32BE(8), 100), o = read(fd, 12, n * 4);
      for (let i = 0; i < n; i++) { const f = face(fd, o.readUInt32BE(i * 4), file, i); if (f) out.push(f); }
    } else { const f = face(fd, 0, file, 0); if (f) out.push(f); }
  } catch { /* fichier illisible : ignoré */ } finally { if (fd !== undefined) fs.closeSync(fd); }
  return out;
}

let cache = null;
const found = new Map();
export function rescan() { cache = null; found.clear(); }
/** Familles disponibles : nom → { faces, own } (own : téléchargée depuis l'application). */
export function families() {
  if (cache) return cache;
  cache = new Map();
  const visit = (dir, depth) => {
    let list; try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (depth < 4) visit(p, depth + 1); continue; }
      if (!/\.(ttf|otf|ttc|otc)$/i.test(e.name)) continue;
      for (const f of facesIn(p)) { if (!cache.has(f.family)) cache.set(f.family, { faces: [], own: false }); if (!cache.get(f.family).own) cache.get(f.family).faces.push(f); }
    }
  };
  // Polices téléchargées : un dossier par famille, un fichier par style (« 700i.ttf »).
  let own = []; try { own = userDir ? fs.readdirSync(userDir) : []; } catch {}
  for (const family of own) {
    const dir = path.join(userDir, family), faces = [];
    let files = []; try { files = fs.readdirSync(dir); } catch {}
    for (const n of files) { const k = /^(\d+)(i?)\.ttf$/.exec(n), f = k && facesIn(path.join(dir, n))[0]; if (f) faces.push({ ...f, family, weight: +k[1], italic: !!k[2], variable: false }); }
    if (faces.length) cache.set(family, { faces, own: true });
  }
  for (const d of folders()) visit(d, 0);
  return cache;
}

/** Variante la plus proche du style demandé. */
export function bestFace(faces, bold, italic) {
  const want = bold ? 700 : 400;
  const cost = (f) => (f.italic === italic ? 0 : 1000) + Math.abs(f.weight - want) + Math.abs(f.width - 5) * 150 + (f.variable && want !== 400 ? 50 : 0);
  return faces.reduce((a, b) => (cost(b) < cost(a) ? b : a));
}

const key = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
/** Retrouve une police d'après le nom inscrit dans un PDF. */
export function findByPdfName(name) {
  if (!found.has(name)) found.set(name, search(name));
  return found.get(name);
}
function search(name) {
  const clean = name.replace(/^[A-Z]{6}\+/, ""), all = families();
  for (const fam of all.values()) for (const f of fam.faces) if (f.ps && key(f.ps) === key(clean)) return f;
  const b = key(baseName(clean));
  for (const [n, fam] of all) if (key(n) === b) return bestFace(fam.faces, /bold|black|heavy|gras/i.test(clean), /ital|obli/i.test(clean));
  return null;
}
/** « Calibri-BoldItalic », « ArialMT » → nom de famille probable. */
export const baseName = (n) => n.replace(/^[A-Z]{6}\+/, "").replace(/[-,](?=[^-,]*$).*$/, "").replace(/(PS)?MT$|PS$/, "").replace(/([a-z])([A-Z])/g, "$1 $2").trim();
export const sameName = (a, b) => key(a) === key(b);
