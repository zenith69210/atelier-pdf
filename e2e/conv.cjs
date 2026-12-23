// electron conv.cjs <dossier atelier-pdf> <dossier de sortie> fichiers… : convertit des fichiers Office en PDF, sans l'interface.
const { app, utilityProcess } = require("electron"), path = require("node:path"), fs = require("node:fs");
const [root, out, ...files] = process.argv.slice(2).filter((a) => !a.startsWith("--")); app.on("window-all-closed", () => {});
app.whenReady().then(async () => {
  const P = require(path.join(root, "src/print.js")), eng = utilityProcess.fork(path.join(root, "src/worker.mjs")), wait = new Map(); let n = 0;
  eng.on("message", (r) => { wait.get(r.n)(r); wait.delete(r.n); }); const call = (fn, args) => new Promise((d) => { wait.set(++n, d); eng.postMessage({ n, fn, args }); });
  fs.mkdirSync(out, { recursive: true });
  for (const f of files) { const t = Date.now(), o = path.join(out, path.basename(f) + ".pdf"); let r; try { r = /\.html?$/.test(f) ? await P.htmlToPdf(f, o) : await P.officeToPdf(f, o, call); } catch (e) { r = { ok: false, error: e.stack }; } console.log(path.basename(f), r.ok ? "ok" : "KO " + r.error, JSON.stringify(r.value || {}), Date.now() - t + " ms"); }
  app.exit(0);
});
