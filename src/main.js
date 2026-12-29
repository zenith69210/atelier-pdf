const { app, BrowserWindow, Menu, dialog, ipcMain, net, session, shell, utilityProcess } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { execFile, execFileSync, spawn } = require("node:child_process");
const updater = require("./update.js"), UPDATE = require("./update.json");
const { OFFICE, LEGACY, HTML, officeToPdf, htmlToPdf, webToPdf } = require("./print.js");
const finder = require("./finder.js");

const mac = process.platform === "darwin";
const OPEN_EXT = ["pdf", "png", "jpg", "jpeg", "gif", "bmp", "tif", "tiff", "webp", "heic", "heif", ...OFFICE, ...(process.platform === "darwin" ? LEGACY : []), "epub", "xps", "cbz", "svg", "txt", ...HTML];
const IMG_EXT = ["png", "jpg", "jpeg", "gif", "bmp", "tif", "tiff", "webp", "heic", "heif"];
let win = null, ready = false, closing = false, engine = null, seq = 0;
const waiting = new Map(), pendingFiles = [];

if (process.env.ATELIER_USERDATA) app.setPath("userData", process.env.ATELIER_USERDATA);
// Clic droit > « Convertir en PDF » : `--convertir fichier…`, sans ouvrir de fenêtre. La liste est transmise si l'application tourne déjà.
const direct = (() => { const i = process.argv.indexOf("--convertir"); return i < 0 ? null : process.argv.slice(i + 1).filter((f) => path.isAbsolute(f)); })();
if (!app.requestSingleInstanceLock({ direct })) app.exit(0);

// ---- polices libres : téléchargées sur demande explicite
const fontDir = () => path.join(app.getPath("userData"), "polices");
let catalog = null;
const fontCatalog = () => (catalog ??= JSON.parse(fs.readFileSync(path.join(__dirname, "fonts-catalog.json"), "utf8")));
async function get(url, host) {
  if (new URL(url).origin !== "https://" + host) throw new Error("adresse inattendue");
  // Un agent neutre fait renvoyer des fichiers .ttf, les seuls intégrables ici.
  const r = await net.fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, credentials: "omit", signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error("réponse " + r.status);
  const b = Buffer.from(await r.arrayBuffer());
  if (b.length > 40e6) throw new Error("fichier trop volumineux");
  return b;
}
async function installFont({ name }) {
  const entry = fontCatalog().find((f) => f[0] === name);
  if (!entry || !/^[\w ]+$/.test(name)) return { ok: false, user: true, error: "Police inconnue du catalogue." };
  // Normal, gras, italique et gras italique, ou la graisse la plus proche si elle manque.
  const has = entry[2], near = (w, i) => has.filter((x) => x.endsWith("i") === i).sort((a, b) => Math.abs(parseInt(a) - w) - Math.abs(parseInt(b) - w))[0];
  const want = [...new Set([near(400, false), near(700, false), near(400, true), near(700, true)].filter(Boolean))];
  const axis = want.map((x) => [x.endsWith("i") ? 1 : 0, parseInt(x)]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const tmp = path.join(fontDir(), ".tmp-" + process.pid + "-" + Date.now()), dest = path.join(fontDir(), name);
  try {
    const css = (await get(`https://fonts.googleapis.com/css2?family=${encodeURIComponent(name).replaceAll("%20", "+")}:ital,wght@${axis.map((a) => a.join(",")).join(";")}`, "fonts.googleapis.com")).toString("utf8");
    const faces = [...css.matchAll(/font-style:\s*(\w+);\s*font-weight:\s*(\d+);[^}]*?url\((https:[^)]+\.ttf)\)/g)];
    if (!faces.length) throw new Error("aucun fichier utilisable");
    fs.mkdirSync(tmp, { recursive: true });
    await Promise.all(faces.map(async ([, style, weight, url]) => {
      const file = path.join(tmp, weight + (style === "italic" ? "i" : "") + ".ttf");
      fs.writeFileSync(file, await get(url, "fonts.gstatic.com"));
      const c = await call("checkFont", { file });
      if (!c.ok || !c.value) throw new Error("fichier de police illisible");
    }));
    fs.rmSync(dest, { recursive: true, force: true });
    fs.renameSync(tmp, dest);
    await call("fonts", { refresh: true });
    return { ok: true, value: name };
  } catch (e) {
    fs.rmSync(tmp, { recursive: true, force: true });
    const off = /ERR_INTERNET|ERR_NAME|ERR_NETWORK|ERR_PROXY|ERR_CONNECTION|fetch failed|timeout|abort/i.test(e.message);
    return { ok: false, user: true, error: off ? "Téléchargement impossible. Vérifiez votre connexion Internet et réessayez." : `La police « ${name} » n'a pas pu être téléchargée (${e.message}).` };
  }
}

// ---- moteur
function startEngine() {
  engine = utilityProcess.fork(path.join(__dirname, "worker.mjs"), [], { serviceName: "Moteur PDF", env: { ...process.env, ATELIER_FONTS: fontDir() } });
  engine.on("message", ({ n, ...r }) => { waiting.get(n)?.(r); waiting.delete(n); });
  engine.on("exit", () => {
    for (const done of waiting.values()) done({ ok: false, user: true, error: "Le moteur PDF s'est arrêté. Rouvrez vos documents." });
    waiting.clear();
    if (!closing) { startEngine(); win?.webContents.send("engine-restarted"); }
  });
}
const call = (fn, args) => new Promise((done) => { const n = ++seq; waiting.set(n, done); engine.postMessage({ n, fn, args }); });
ipcMain.handle("api", (_e, fn, args) => api(fn, args));

// ---- fichiers Office et HTML : convertis en PDF avant d'être ouverts, insérés ou assemblés
const extOf = (f) => path.extname(f).slice(1).toLowerCase();
const needsPrint = (f) => typeof f === "string" && [...OFFICE, ...LEGACY, ...HTML].includes(extOf(f));
const TEMP = () => fs.mkdtempSync(path.join(os.tmpdir(), "atelier-conv-"));
async function toPdf(file, out) {
  const ext = extOf(file); if (HTML.includes(ext)) return htmlToPdf(file, out);
  if (!LEGACY.includes(ext)) return officeToPdf(file, out, call);
  if (!mac) return { ok: false, user: true, error: `« ${path.basename(file)} » est dans un ancien format. Enregistrez-le en .docx, puis réessayez.` };
  const mid = path.join(path.dirname(out), "ancien.docx");
  try { await new Promise((ok, no) => execFile("/usr/bin/textutil", ["-convert", "docx", "-output", mid, "--", file], { timeout: 60000 }, (e) => (e ? no(e) : ok()))); } catch { return { ok: false, user: true, error: `« ${path.basename(file)} » n'a pas pu être lu.` }; }
  return officeToPdf(mid, out, call, file);
}
async function convertFirst(files) {
  const warn = {};
  for (const f of new Set(files.filter(needsPrint))) {
    const dir = TEMP(); let r;
    try { const out = path.join(dir, "out.pdf"); r = await toPdf(f, out); if (r.ok) { await call("useConverted", { file: f, pdf: out }); for (const k in r.value.warn) warn[k] = (warn[k] || 0) + r.value.warn[k]; } } catch (e) { r = { ok: false, user: true, error: e.code === "ENOENT" ? `« ${path.basename(f)} » est introuvable.` : `« ${path.basename(f)} » n'a pas pu être converti (${e.message}).` }; } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    if (!r.ok) return r;
  }
  return { ok: true, warn };
}
/** Photos d'iPhone : lues par le système, puis traitées comme un JPEG. */
const isHeic = (f) => typeof f === "string" && ["heic", "heif"].includes(extOf(f));
const WIC = `$ErrorActionPreference='Stop';Add-Type -AssemblyName PresentationCore;$i=[IO.File]::OpenRead($env:ATELIER_IN);$d=[Windows.Media.Imaging.BitmapDecoder]::Create($i,'None','OnLoad');$e=New-Object Windows.Media.Imaging.JpegBitmapEncoder;$e.QualityLevel=94;$e.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($d.Frames[0]));$o=[IO.File]::Create($env:ATELIER_OUT);$e.Save($o);$o.Close();$i.Close()`;
async function photo(file) {
  const dir = TEMP(), jpg = path.join(dir, "photo.jpg"), name = path.basename(file), run = (c, a, env) => new Promise((ok, no) => execFile(c, a, { timeout: 60000, windowsHide: true, env: { ...process.env, ...env } }, (e) => (e ? no(e) : ok())));
  try {
    fs.accessSync(file, fs.constants.R_OK);
    if (mac) await run("/usr/bin/sips", ["-s", "format", "jpeg", "-s", "formatOptions", "94", file, "--out", jpg]);
    else await run(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"), ["-NoProfile", "-NonInteractive", "-Command", WIC], { ATELIER_IN: file, ATELIER_OUT: jpg });
    if (!fs.existsSync(jpg)) throw new Error("vide"); return await call("usePhoto", { file, jpg });
  } catch (e) {
    return { ok: false, user: true, error: e.code === "ENOENT" ? `« ${name} » est introuvable.` : mac ? `« ${name} » n'a pas pu être lue.` : `« ${name} » n'a pas pu être lue. Pour les photos d'iPhone, installez « Extensions d'image HEIF » et « Extensions vidéo HEVC » depuis le Microsoft Store, ou enregistrez la photo en JPEG.` };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
async function api(fn, args) {
  const heic = [...new Set([args?.file, ...(Array.isArray(args?.files) ? args.files : []), ...(Array.isArray(args?.items) ? args.items.map((i) => i?.file) : [])].filter(isHeic))]; if (!heic.length) return convertAndCall(fn, args);
  try { for (const f of heic) { const r = await photo(f); if (!r.ok) return r; } return await convertAndCall(fn, args); } finally { for (const f of heic) await call("usePhoto", { file: f }); }
}
async function convertAndCall(fn, args) {
  const files = ["open", "probe", "insertFile", "batchOne"].includes(fn) ? [args?.file] : fn === "merge" ? (args?.items || []).map((i) => i.file) : [], list = files.filter(needsPrint);
  if (!list.length) return call(fn, args);
  const c = await convertFirst(list); if (!c.ok) return c;
  const r = await call(fn, args); for (const f of list) await call("useConverted", { file: f });
  if (r.ok && r.value && typeof r.value === "object" && Object.keys(c.warn).length) r.value.warn = c.warn;
  return r;
}

// ---- mises à jour et surveillance des failles : une fois par jour au plus, désactivable
const stateFile = () => path.join(app.getPath("userData"), "maj.json");
const state = () => { try { return { auto: true, ...JSON.parse(fs.readFileSync(stateFile(), "utf8")) }; } catch { return { auto: true }; } };
const setState = (o) => { const s = { ...state(), ...o }; fs.mkdirSync(app.getPath("userData"), { recursive: true }); fs.writeFileSync(stateFile(), JSON.stringify(s)); return s; };
const target = `${{ darwin: "mac", win32: "windows" }[process.platform] || process.platform}-${process.arch}`, fetchNet = (u, o) => net.fetch(u, o);
const bundle = () => { const m = /^(.*\.app)\/Contents\/MacOS\//.exec(app.getPath("exe")); return m?.[1]; };
/** Composants réellement livrés avec l'application, dépendances indirectes comprises. */
function components() {
  const root = path.join(__dirname, ".."), out = new Map(), read = (d) => JSON.parse(fs.readFileSync(path.join(d, "package.json"), "utf8"));
  const walk = (names, from) => { for (const n of names) { const dir = [path.join(from, "node_modules", n), path.join(root, "node_modules", n)].find((d) => fs.existsSync(path.join(d, "package.json"))); if (!dir) continue; const p = read(dir), k = p.name + "@" + p.version; if (out.has(k)) continue; out.set(k, { name: p.name, version: p.version }); walk(Object.keys(p.dependencies || {}), dir); } };
  walk(Object.keys(read(root).dependencies), root); return [{ name: "electron", version: process.versions.electron }, ...out.values()];
}
let found = null, checking = null;
const checkAll = () => (checking ??= (async () => {
  const errors = [], s = { last: Date.now() };
  try { found = await updater.check({ ...UPDATE, version: app.getVersion(), target, fetch: fetchNet }); if (UPDATE.feed) s.lastUpdate = Date.now(); } catch (e) { found = null; errors.push("Mise à jour : " + (/ERR_|fetch|abort|timeout/i.test(e.message) ? "serveur injoignable" : e.message)); }
  try { s.audit = await updater.audit({ components: components(), fetch: fetchNet }); s.lastAudit = Date.now(); s.auditOf = app.getVersion(); } catch (e) { errors.push("Contrôle des failles : " + (/ERR_|fetch|abort|timeout/i.test(e.message) ? "service injoignable" : e.message)); }
  setState(s); return status(errors);
})().finally(() => { checking = null; }));
function status(errors = []) {
  const s = state(); return { version: app.getVersion(), auto: s.auto, feed: !!UPDATE.feed, last: s.last, lastUpdate: s.lastUpdate, lastAudit: s.auditOf === app.getVersion() ? s.lastAudit : null, audit: s.auditOf === app.getVersion() ? s.audit : null, components: components(), update: found && { version: found.version, notes: found.notes, security: found.security, size: found.file.size }, errors };
}
function daily() {
  const go = async () => { const s = state(); if (!s.auto || Date.now() - (s.last || 0) < 20 * 3600e3) return; const r = await checkAll(); if (r.update || r.audit?.some((c) => c.state === "faille")) win?.webContents.send("security", r); };
  setTimeout(() => go().catch(() => {}), 6000); setInterval(() => go().catch(() => {}), 3600e3).unref();
}
async function installUpdate() {
  if (!found) return { ok: false, error: "Aucune mise à jour à installer." }; if (!app.isPackaged) return { ok: false, error: "L'application est lancée depuis ses sources." };
  try {
    const dir = path.join(app.getPath("userData"), "telechargement"), f = await updater.download({ ...UPDATE, update: found, dir, fetch: fetchNet, onProgress: (n) => win?.webContents.send("update-progress", n / found.file.size) });
    if (mac) { updater.swapMac({ zip: f, bundle: bundle(), version: found.version, run: (c, a) => execFileSync(c, a, { timeout: 300000 }) }); fs.rmSync(dir, { recursive: true, force: true }); app.relaunch(); }
    else spawn(f, ["/S", "--updated", "--force-run"], { detached: true, stdio: "ignore" }).unref();
    closing = true; setTimeout(() => { win?.destroy(); app.quit(); }, 300); return { ok: true };
  } catch (e) { return { ok: false, error: `La mise à jour n'a pas été installée : ${/ERR_|fetch failed|abort|timeout/i.test(e.message) ? "téléchargement interrompu" : e.message}` }; }
}

// ---- fichiers récents
const recentFile = () => path.join(app.getPath("userData"), "recents.json");
function recents() { try { return JSON.parse(fs.readFileSync(recentFile(), "utf8")).filter((f) => fs.existsSync(f)); } catch { return []; } }
function addRecent(f) {
  fs.mkdirSync(app.getPath("userData"), { recursive: true });
  fs.writeFileSync(recentFile(), JSON.stringify([f, ...recents().filter((x) => x !== f)].slice(0, 12)));
}

// ---- reconnaissance de texte : processus lancé à la demande, arrêté à la fin ou sur annulation
let ocr = null;
function ocrRun(msg) {
  ocr ??= utilityProcess.fork(path.join(__dirname, "ocr.mjs"), [], { serviceName: "Reconnaissance de texte" });
  const p = ocr;
  return new Promise((done) => {
    const end = (r) => { p.off("message", end); p.off("exit", dead); done(r); };
    const dead = () => { if (ocr === p) ocr = null; end({ ok: false, user: true, error: "La reconnaissance de texte s'est arrêtée." }); };
    p.on("message", end); p.on("exit", dead);
    p.postMessage(msg);
  });
}

const host = {
  async ocrPage({ id, page, langs }) {
    const r = await call("ocrImage", { id, page });
    return r.ok ? ocrRun({ png: r.value, langs }) : r;
  },
  ocrStop: () => { ocr?.kill(); ocr = null; },
  recents, addRecent, fontCatalog, installFont, checkUpdates: checkAll, installUpdate, updateStatus: () => status(), setAuto: ({ auto }) => { setState({ auto: !!auto }); },
  clearRecents: () => fs.rmSync(recentFile(), { force: true }),
  ready: () => { ready = true; flushFiles(); },
  async pickFiles({ images, certs, office, any, multi = true, title } = {}) {
    const r = await dialog.showOpenDialog(win, {
      title, properties: multi ? ["openFile", "multiSelections"] : ["openFile"],
      filters: any ? [] : office ? [{ name: "Documents et images", extensions: OPEN_EXT.filter((e) => e !== "pdf") }] : certs ? [{ name: "Certificats", extensions: ["p12", "pfx"] }] : images ? [{ name: "Images", extensions: IMG_EXT }] : [{ name: "Documents", extensions: OPEN_EXT }, { name: "PDF", extensions: ["pdf"] }],
    });
    return r.canceled ? [] : r.filePaths;
  },
  async pickDir({ title } = {}) {
    const r = await dialog.showOpenDialog(win, { title, properties: ["openDirectory", "createDirectory"] });
    return r.canceled ? null : r.filePaths[0];
  },
  async pickSave({ name, ext = "pdf" }) {
    const r = await dialog.showSaveDialog(win, { defaultPath: name, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    return r.canceled ? null : r.filePath;
  },
  async ask({ message, detail, buttons, type = "question" }) {
    return (await dialog.showMessageBox(win, { type, message, detail, buttons, defaultId: 0, cancelId: buttons.length - 1, noLink: true })).response;
  },
  /** Coordonnées du vendeur, gardées sur cet ordinateur pour les factures suivantes. */
  invoiceSeller({ save } = {}) { const f = path.join(app.getPath("userData"), "vendeur.json"); if (save) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(save), { mode: 0o600 }); return save; } try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } },
  async invoiceNew({ data, file }) {
    const dir = TEMP(); try { const h = await call("invoiceHtml", { data }); if (!h.ok) return h; const src = path.join(dir, "facture.html"), out = path.join(dir, "facture.pdf"); fs.writeFileSync(src, h.value); const r = await htmlToPdf(src, out); return r.ok ? await call("facturx", { src: out, data, file }) : r; } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  },
  async webToPdf({ url }) {
    const dir = TEMP(); try { const out = path.join(dir, "web.pdf"), r = await webToPdf(url, out); return r.ok ? await call("openNew", { file: out, name: r.value.title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").trim().slice(0, 80) + ".pdf" }) : r; } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  },
  reveal: (f) => shell.showItemInFolder(f),
  copy: (text) => require("electron").clipboard.writeText(text),
  title: ({ name, dirty, file }) => {
    win.setTitle(name ? `${name}${dirty && !mac ? " •" : ""} - Atelier PDF` : "Atelier PDF");
    if (mac) { win.setDocumentEdited(!!dirty); win.setRepresentedFilename(file || ""); }
  },
  quit: () => { closing = !quickCount; win.destroy(); if (!quickCount) app.quit(); },
  /** Imprimantes installées et ce qu'elles savent faire. */
  async printers() {
    const list = await win.webContents.getPrintersAsync().catch(() => []);
    if (!mac) return list.map((p) => ({ name: p.name, label: p.displayName || p.name }));
    const sys = (c, ...a) => new Promise((r) => execFile(c, a, { timeout: 8000 }, (e, out) => r(e ? "" : out))), def = (await sys("/usr/bin/lpstat", "-d")).trim().split(/[\s:]+/).pop();
    return Promise.all((await sys("/usr/bin/lpstat", "-e")).split("\n").map((x) => x.trim()).filter(Boolean).map(async (name) => {
      const opt = {}; for (const l of (await sys("/usr/bin/lpoptions", "-p", name, "-l")).split("\n")) { const x = /^([\w-]+)\/[^:]*:\s*(.*)$/.exec(l); if (x) opt[x[1]] = x[2].split(/\s+/).filter(Boolean); }
      const vals = (k) => (opt[k] || []).map((v) => v.replace(/^\*/, "")); return { name, label: list.find((p) => p.name === name)?.displayName || name.replace(/_/g, " "), isDefault: name === def, known: Object.keys(opt).length > 0, duplex: vals("Duplex").length > 1, color: vals("ColorModel").some((v) => /rgb|cmy|color/i.test(v)), papers: vals("PageSize"), trays: vals("InputSlot"), gray: vals("ColorModel").find((v) => /gray|mono|black/i.test(v)), high: vals("cupsPrintQuality").includes("High") };
    }));
  },
  printPrefs({ save } = {}) { const f = path.join(app.getPath("userData"), "impression.json"); if (save) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(save)); return save; } try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return {}; } },
  /** Envoi à l'imprimante. `system` ouvre en plus la fenêtre du système, avec les réglages propres à l'imprimante. */
  async print({ id, o = {}, printer, system }) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atelier-print-")), copies = Math.min(999, Math.max(1, parseInt(o.copies, 10) || 1)); let w;
    try {
      const direct = mac && !system, r = await call("printFiles", { id, o, dir, pdf: direct }); if (!r.ok) return r; const v = r.value, name = (await call("info", { id })).value.name;
      if (direct) {
        const p = (await host.printers()).find((x) => x.name === printer?.name) || null; if (!p) return { ok: false, user: true, error: "Cette imprimante n'est plus disponible." };
        const a = ["-d", p.name, "-n", String(copies), "-t", name, "-o", "print-scaling=none", "-o", "sides=" + ({ long: "two-sided-long-edge", court: "two-sided-short-edge" }[v.duplex] || "one-sided"), "-o", "collate=" + (o.collate !== false), "-o", "media=" + (p.papers.includes(o.paper) || !p.papers.length ? o.paper || "A4" : `Custom.${Math.round(v.w)}x${Math.round(v.h)}`)];
        if (o.gray && p.gray) a.push("-o", "ColorModel=" + p.gray, "-o", "print-color-mode=monochrome"); if (o.tray && p.trays.includes(o.tray)) a.push("-o", "InputSlot=" + o.tray); if (o.quality === "haute" && p.high) a.push("-o", "cupsPrintQuality=High");
        const err = await new Promise((done) => execFile((!app.isPackaged && process.env.ATELIER_LP) || "/usr/bin/lp", [...a, "--", ...v.files], { timeout: 60000 }, (e, _o, se) => done(e ? se.trim() || e.message : null))); return err ? { ok: false, user: true, error: "Impression impossible : " + err } : { ok: true, value: { papers: v.papers * copies, printer: p.label } };
      }
      const mm = (x) => (x / 72 * 25.4).toFixed(2); w = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } });
      fs.writeFileSync(path.join(dir, "p.html"), `<!doctype html><style>@page{margin:0;size:${mm(v.w)}mm ${mm(v.h)}mm}body{margin:0}img{display:block;width:100vw;height:100vh;break-after:page}img:last-child{break-after:auto}</style>` + v.files.map((f) => `<img src="${encodeURIComponent(path.basename(f))}">`).join(""));
      await w.loadFile(path.join(dir, "p.html"));
      const opt = { silent: !system, printBackground: true, landscape: false, margins: { marginType: "none" }, pageSize: { width: Math.round(v.w / 72 * 25400), height: Math.round(v.h / 72 * 25400) }, copies, collate: o.collate !== false, color: !o.gray, duplexMode: { long: "longEdge", court: "shortEdge" }[v.duplex] || "simplex", ...(printer?.name ? { deviceName: printer.name } : {}) };
      return await new Promise((done) => w.webContents.print(opt, (ok, why) => done(ok ? { ok: true, value: { papers: v.papers * copies, printer: system ? "" : printer?.label } } : /cancel/i.test(why) ? { ok: true, value: null } : { ok: false, user: true, error: "Impression impossible : " + why })));
    } finally { w?.destroy(); fs.rmSync(dir, { recursive: true, force: true }); }
  },
};
for (const k in host) ipcMain.handle("host:" + k, (_e, a) => host[k](a));

// ---- ouverture depuis le Finder / l'Explorateur
const fromArgs = (argv) => argv.slice(1).filter((a) => !a.startsWith("-") && OPEN_EXT.includes(path.extname(a).slice(1).toLowerCase()) && fs.existsSync(a)).map((a) => path.resolve(a));
function openFiles(files) { pendingFiles.push(...files); flushFiles(); }
function flushFiles() { if (ready && win && pendingFiles.length) win.webContents.send("open-files", pendingFiles.splice(0)); }
app.on("open-file", (e, f) => { e.preventDefault(); showWindow(); openFiles([f]); });
app.on("activate", () => showWindow());
const showWindow = () => { if (!win && !closing && app.isReady() && engine) createWindow(); };

// ---- conversion directe depuis le clic droit
let quick = Promise.resolve(), quickCount = 0;
function convertDirect(files) {
  quickCount++; quick = quick.then(() => runDirect(files)).catch(() => {}).finally(() => { if (!--quickCount && !win) { closing = true; app.quit(); } }); return quick;
}
async function runDirect(files) {
  const bad = []; let last = null;
  for (const f of files) {
    const name = path.basename(f), dir = path.dirname(f);
    if (extOf(f) === "pdf" || !OPEN_EXT.includes(extOf(f))) { bad.push(`« ${name} » : ${extOf(f) === "pdf" ? "c'est déjà un PDF" : "ce type de fichier n'est pas pris en charge"}.`); continue; }
    let r; try { fs.readFileSync(f).subarray(0, 1); fs.accessSync(dir, fs.constants.W_OK); r = await api("batchOne", { file: f, to: "pdf", dir }); } catch (e) { r = { ok: false, error: e.code === "ENOENT" ? "fichier introuvable" : /EACCES|EPERM|EROFS/.test(e.code) ? "EACCES" : e.message }; }
    if (r.ok) last = r.value.files[0]; else bad.push(/EACCES|EPERM|EROFS|permission/i.test(r.error) ? `« ${name} » : Atelier PDF n'a pas le droit d'écrire dans ce dossier.${mac ? " Autorisez-le dans Réglages Système > Confidentialité et sécurité > Fichiers et dossiers." : ""}` : r.error.includes(name) ? r.error : `« ${name} » : ${r.error}`);
  }
  if (last && path.dirname(last) !== app.getPath("desktop") && !process.env.ATELIER_HIDDEN) shell.showItemInFolder(last); // le bureau est déjà sous les yeux
  if (bad.length) { app.focus({ steal: true }); await dialog.showMessageBox({ type: "warning", message: bad.length > 1 ? "Certains fichiers n'ont pas été convertis" : "Ce fichier n'a pas été converti", detail: bad.join("\n"), buttons: ["OK"] }); }
}
app.on("second-instance", (_e, argv, _d, extra) => { if (Array.isArray(extra?.direct)) { convertDirect(extra.direct.map(String)); return; } showWindow(); if (win) { if (win.isMinimized()) win.restore(); win.focus(); } openFiles(fromArgs(argv)); });

// ---- menus
const cmd = (label, id, accelerator, extra) => ({ label, accelerator, click: () => win?.webContents.send("command", id), ...extra });
const sep = { type: "separator" };
function buildMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ label: "Atelier PDF", submenu: [{ role: "about", label: "À propos d'Atelier PDF" }, cmd("Mises à jour et sécurité…", "updates"), { label: "« Convertir en PDF » au clic droit dans le Finder", type: "checkbox", checked: state().finder !== false, enabled: app.isPackaged && finder.eligible(bundle()), click: (i) => { setState({ finder: i.checked }); if (i.checked) finder.add(bundle()); else finder.remove(); } }, sep, { role: "hide", label: "Masquer" }, { role: "hideOthers", label: "Masquer les autres" }, { role: "unhide", label: "Tout afficher" }, sep, { role: "quit", label: "Quitter" }] }] : []),
    { label: "Fichier", submenu: [
      cmd("Nouveau document vierge", "new", "CmdOrCtrl+N"), cmd("Ouvrir…", "open", "CmdOrCtrl+O"), { label: "Créer un PDF", submenu: [cmd("Depuis Word, Excel, PowerPoint…", "to-pdf"), cmd("Depuis des images (un seul PDF)…", "from-images"), cmd("Depuis une page web…", "from-web"), sep, cmd("Facture électronique Factur-X…", "facturx-new")] }, { label: "Convertir le PDF", submenu: [cmd("En Word…", "export-word"), cmd("En Excel…", "export-excel"), cmd("En PowerPoint…", "export-ppt"), cmd("En images…", "export-images"), cmd("En texte…", "export-text"), sep, cmd("En PDF/A pour l'archivage…", "pdfa"), cmd("En facture électronique Factur-X…", "facturx"), sep, cmd("Extraire les images…", "extract-images"), cmd("Exporter les données du formulaire…", "export-form")] }, cmd("Convertir plusieurs fichiers…", "batch"), cmd("Assembler des fichiers…", "merge", "CmdOrCtrl+Shift+M"), sep,
      cmd("Enregistrer", "save", "CmdOrCtrl+S"), cmd("Enregistrer sous…", "save-as", "CmdOrCtrl+Shift+S"), cmd("Enregistrer une copie allégée…", "compress"), sep,
      cmd("Plusieurs pages par feuille, livret…", "nup"), cmd("Imprimer…", "print", "CmdOrCtrl+P"), sep, cmd("Fermer le document", "close", "CmdOrCtrl+W"),
      ...(mac ? [] : [sep, { role: "quit", label: "Quitter" }]) ] },
    { label: "Édition", submenu: [
      cmd("Annuler", "undo", "CmdOrCtrl+Z"), cmd("Rétablir", "redo", mac ? "Cmd+Shift+Z" : "Ctrl+Y"), sep,
      { role: "cut", label: "Couper" }, cmd("Copier", "copy", "CmdOrCtrl+C"), { role: "paste", label: "Coller" }, cmd("Tout sélectionner", "select-all", "CmdOrCtrl+A"), sep, cmd("Rechercher…", "find", "CmdOrCtrl+F") ] },
    { label: "Pages", submenu: [
      cmd("Organiser les pages", "organize", "CmdOrCtrl+Shift+O"), cmd("Supprimer les pages sélectionnées", "delete-pages", "CmdOrCtrl+Shift+D"), sep,
      cmd("Insérer une page vierge", "insert-blank"), cmd("Insérer un fichier…", "insert-file"), cmd("Dupliquer", "duplicate"), cmd("Extraire…", "extract"), cmd("Diviser le document…", "split"), sep,
      cmd("Pivoter à droite", "rotate-right", "CmdOrCtrl+R"), cmd("Pivoter à gauche", "rotate-left", "CmdOrCtrl+Shift+R"), sep, cmd("Recadrer à la souris", "crop"), cmd("Recadrer selon des marges…", "crop-margins"), cmd("Annuler tous les recadrages", "crop-reset") ] },
    { label: "Document", submenu: [
      cmd("Reconnaître le texte (OCR)…", "ocr"), cmd("Comparer deux documents…", "compare"), sep, cmd("Numéros de page, en-tête, pied de page…", "header-footer"), cmd("Filigrane…", "watermark"), cmd("Tampon", "stamp"), cmd("Lien", "link"), cmd("Ajouter un signet…", "add-bookmark"), cmd("Créer les signets d'après les titres", "auto-bookmarks"), cmd("Pièces jointes…", "attachments"), sep, cmd("Rechercher et caviarder…", "find-redact"), cmd("Appliquer le caviardage…", "apply-redact"), cmd("Aplatir annotations et formulaires…", "flatten"), sep,
      cmd("Signer avec un certificat…", "cert"), cmd("Vérifier les signatures…", "signatures"), cmd("Créer un certificat personnel…", "create-cert"), sep, cmd("Protéger par mot de passe…", "security"), cmd("Déverrouiller…", "unlock"), cmd("Supprimer les informations cachées…", "clean"), cmd("Propriétés…", "meta") ] },
    { label: "Affichage", submenu: [cmd("Zoom avant", "zoom-in", "CmdOrCtrl+Plus"), cmd("Zoom arrière", "zoom-out", "CmdOrCtrl+-"), cmd("Taille réelle", "zoom-100", "CmdOrCtrl+1"), cmd("Ajuster à la largeur", "zoom-fit", "CmdOrCtrl+0"), sep, { role: "togglefullscreen", label: "Plein écran" }] },
    ...(mac ? [{ role: "windowMenu", label: "Fenêtre" }] : [{ label: "Aide", submenu: [cmd("Mises à jour et sécurité…", "updates"), { role: "about", label: "À propos d'Atelier PDF" }] }]),
  ]));
}

let watching = false;
function createWindow() {
  if (!watching) { watching = true; daily(); }
  ready = false;
  win = new BrowserWindow({
    width: 1360, height: 900, minWidth: 900, minHeight: 600, title: "Atelier PDF", backgroundColor: "#eceef1", show: !process.env.ATELIER_HIDDEN,
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.on("close", (e) => { if (!closing) { e.preventDefault(); win.webContents.send("command", "quit"); } });
  win.on("closed", () => { win = null; });
  win.loadFile(path.join(__dirname, "ui", "index.html"));
}

app.whenReady().then(() => { session.defaultSession.setPermissionRequestHandler((_w, _p, done) => done(false)); session.defaultSession.setPermissionCheckHandler(() => false); if (mac && app.isPackaged) updater.leftovers(bundle()); startEngine(); buildMenu();
  if (mac && app.isPackaged && !process.env.ATELIER_USERDATA && finder.eligible(bundle()) && state().finder !== false) try { finder.add(bundle()); } catch {}
  if (direct) { convertDirect(direct); return; }
  pendingFiles.push(...fromArgs(process.argv)); createWindow(); });
app.on("window-all-closed", () => { if (quickCount) return; closing = true; app.quit(); });
