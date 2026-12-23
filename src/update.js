// Mises à jour et surveillance des failles.
// Une mise à jour n'est acceptée que si sa fiche porte la signature Ed25519 de l'éditeur, si sa version est plus récente,
// et si le fichier reçu a exactement la taille et l'empreinte annoncées. Un serveur piraté ne peut donc rien faire installer.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const parse = (v) => { const m = /^(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/.exec(v || ""); return m && m.slice(1).map(Number); };
/** Positif si a est plus récente que b. */
const compare = (a, b) => { const x = parse(a), y = parse(b); if (!x || !y) throw new Error("numéro de version incorrect"); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };
const secure = (u) => { const x = new URL(u); if (x.protocol !== "https:" && x.hostname !== "127.0.0.1") throw new Error("adresse non sécurisée"); return x; };

function readManifest(bytes, signature, key, current, target) {
  const pub = crypto.createPublicKey({ key: Buffer.from(key, "base64"), format: "der", type: "spki" });
  if (pub.asymmetricKeyType !== "ed25519" || !crypto.verify(null, bytes, pub, Buffer.from(String(signature).trim(), "base64"))) throw new Error("signature incorrecte : mise à jour refusée");
  const m = JSON.parse(bytes.toString("utf8")); if (m.app !== "atelier-pdf") throw new Error("fiche destinée à une autre application");
  if (compare(m.version, current) <= 0) return null;
  const f = m.files?.[target]; if (!f) return null;
  if (!/^[\w.-]+$/.test(f.name) || !/^[0-9a-f]{64}$/.test(f.sha256) || !(f.size > 0 && f.size < 1e9)) throw new Error("fiche de mise à jour incorrecte");
  return { version: m.version, notes: String(m.notes || "").slice(0, 2000), security: !!m.security, date: m.date, file: f };
}

async function body(fetch, url, max, onProgress) {
  const r = await fetch(secure(url).href, { credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(onProgress ? 1800000 : 20000) }); if (!r.ok) throw new Error("réponse " + r.status);
  const list = []; let n = 0; for await (const c of r.body) { n += c.length; if (n > max) throw new Error("fichier plus grand qu'annoncé"); list.push(Buffer.from(c)); onProgress?.(n); } return Buffer.concat(list);
}
async function check({ feed, key, version, target, fetch }) {
  if (!feed) return null; const base = feed.replace(/\/?$/, "/"), [m, s] = await Promise.all([body(fetch, base + "maj.json", 1e5), body(fetch, base + "maj.json.sig", 1e3)]);
  return readManifest(m, s.toString("utf8"), key, version, target);
}
async function download({ feed, update, dir, fetch, onProgress }) {
  const { name, size, sha256 } = update.file, b = await body(fetch, feed.replace(/\/?$/, "/") + name, size, onProgress);
  if (b.length !== size || crypto.createHash("sha256").update(b).digest("hex") !== sha256) throw new Error("fichier reçu différent de l'original : mise à jour refusée");
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); const f = path.join(dir, name); fs.writeFileSync(f, b, { mode: 0o600 }); return f;
}

/** Remplace l'application sur Mac : l'ancienne n'est retirée qu'une fois la nouvelle en place. */
function swapMac({ zip, bundle, version, run }) {
  const parent = path.dirname(bundle);
  if (/^\/Volumes\/|\/AppTranslocation\//.test(bundle)) throw new Error("Placez d'abord Atelier PDF dans le dossier Applications, ouvrez-le depuis ce dossier, puis réessayez.");
  try { fs.accessSync(parent, fs.constants.W_OK); fs.accessSync(bundle, fs.constants.W_OK); } catch { throw new Error("Votre compte n'a pas le droit de remplacer l'application dans ce dossier."); }
  const tmp = fs.mkdtempSync(path.join(parent, ".atelier-maj-")), old = path.join(tmp, "ancienne.app");
  try {
    run("/usr/bin/ditto", ["-x", "-k", zip, tmp]); const next = fs.readdirSync(tmp).filter((f) => f.endsWith(".app")); if (next.length !== 1) throw new Error("archive inattendue");
    const app = path.join(tmp, next[0]), plist = fs.readFileSync(path.join(app, "Contents/Info.plist"), "utf8"), v = /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]*)</.exec(plist)?.[1], id = /<key>CFBundleIdentifier<\/key>\s*<string>([^<]*)</.exec(plist)?.[1];
    if (v !== version || id !== "local.atelier.pdf") throw new Error("contenu inattendu");
    fs.renameSync(bundle, old); try { fs.renameSync(app, bundle); } catch (e) { fs.renameSync(old, bundle); throw e; }
  } catch (e) { if (fs.existsSync(bundle)) fs.rmSync(tmp, { recursive: true, force: true }); throw e; }
  return tmp; // supprimé au prochain démarrage : l'ancienne version tourne encore
}
const leftovers = (bundle) => { try { const p = path.dirname(bundle); for (const f of fs.readdirSync(p)) if (/^\.atelier-maj-\w{6}$/.test(f)) fs.rmSync(path.join(p, f), { recursive: true, force: true }); } catch {} };

/** Compare les composants embarqués aux failles publiées. Seuls leurs noms et versions sont envoyés. */
async function audit({ components, fetch }) {
  const get = async (url, o) => { const r = await fetch(url, { credentials: "omit", signal: AbortSignal.timeout(20000), ...o }); if (!r.ok) throw new Error("réponse " + r.status); return r.json(); };
  const [osv, el, mu] = await Promise.all([get("https://api.osv.dev/v1/querybatch", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ queries: components.map((c) => ({ package: { name: c.name, ecosystem: "npm" }, version: c.version })) }) }),
    get("https://registry.npmjs.org/-/package/electron/dist-tags"), get("https://registry.npmjs.org/-/package/mupdf/dist-tags")]);
  if (!Array.isArray(osv.results) || osv.results.length !== components.length || !parse(el.latest)) throw new Error("réponse inattendue");
  return components.map((c, i) => {
    const ids = (osv.results[i].vulns || []).map((v) => v.id), out = { ...c, vulns: ids, state: ids.length ? "faille" : "ok" };
    if (c.name === "electron") { const major = parse(c.version)[0], patch = el[`${major}-x-y`]; if (parse(patch) && compare(patch, c.version) > 0) { out.newer = patch; if (!ids.length) out.state = "retard"; } if (parse(el.latest)[0] - major > 2) { out.newer = el.latest; out.state = "faille"; out.ended = true; } }
    if (c.name === "mupdf" && parse(mu.latest) && compare(mu.latest, c.version) > 0) { out.newer = mu.latest; if (!ids.length) out.state = "retard"; }
    return out;
  });
}
module.exports = { compare, readManifest, check, download, swapMac, leftovers, audit };
