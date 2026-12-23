// npm run maj : met à jour les composants, contrôle les failles, teste, fabrique les installateurs et signe la fiche de mise à jour.
//   --verifier   seulement mettre à jour, contrôler et tester (rien n'est fabriqué)
//   --signer     seulement signer les fichiers déjà présents dans dist/
//   --forcer     nouvelle version même si aucun composant n'a changé (garde nouveautes.txt)
//   --version x  impose le numéro de version
import { execFileSync } from "node:child_process"; import crypto from "node:crypto"; import fs from "node:fs"; import path from "node:path"; import { fileURLToPath } from "node:url"; import { createRequire } from "node:module";
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), ".."), arg = process.argv.slice(2), has = (a) => arg.includes(a), require = createRequire(import.meta.url), { compare, readManifest } = require("../src/update.js");
const known = ["--verifier", "--signer", "--forcer", "--version"], odd = arg.find((a, i) => !known.includes(a) && arg[i - 1] !== "--version"); if (odd) { console.error(`Option inconnue : ${odd}. Options : ${known.join(", ")}`); process.exit(1); }
process.chdir(root); const env = { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: "false" }, win = process.platform === "win32", run = (c, ...a) => { console.log("\n> " + [c, ...a].join(" ")); execFileSync(c, a, { stdio: "inherit", env, shell: win }); }, pkg = () => JSON.parse(fs.readFileSync("package.json", "utf8"));
const versions = () => { const l = JSON.parse(fs.readFileSync("package-lock.json", "utf8")).packages, live = Object.entries(l).filter(([k, v]) => k && (!v.dev || k === "node_modules/electron")); return Object.fromEntries(live.map(([k, v]) => [k.replace("node_modules/", ""), v.version])); };
const stop = (t) => { console.error("\n" + t); process.exit(1); };

if (!has("--signer")) {
  const before = versions(); run("npm", "install", "--save-dev", "electron@latest"); run("npm", "install", "mupdf@latest", "node-forge@latest", "tesseract.js@latest"); run("npm", "update");
  const after = versions(), changed = Object.keys(after).filter((k) => after[k] !== before[k]); console.log(changed.length ? "\nComposants mis à jour :\n" + changed.map((k) => `  ${k} ${before[k] || "(nouveau)"} → ${after[k]}`).join("\n") : "\nTous les composants étaient déjà à jour.");
  try { run("npm", "audit", "--omit=dev"); } catch { stop("Une faille connue touche un composant livré : publication arrêtée."); }
  try { run("npm", "test"); } catch { stop("Un test échoue avec les nouveaux composants : publication arrêtée."); }
  const force = has("--forcer"), i = arg.indexOf("--version"), p = pkg(); if (i >= 0) { compare(arg[i + 1], p.version); p.version = arg[i + 1]; } else if (changed.length || force) { const v = p.version.split(".").map(Number); v[2]++; p.version = v.join("."); }
  if (p.version !== pkg().version) { const w = (f, o) => fs.writeFileSync(f, JSON.stringify(o, null, 2) + "\n"); w("package.json", p); const l = JSON.parse(fs.readFileSync("package-lock.json", "utf8")); l.version = l.packages[""].version = p.version; w("package-lock.json", l); }
  const parts = changed.length ? "Composants mis à jour : " + changed.map((k) => `${k} ${after[k]}`).join(", ") + "." : "";
  if (parts || !force) fs.writeFileSync("nouveautes.txt", force ? fs.readFileSync("nouveautes.txt", "utf8").trim() + " " + parts : parts || "Améliorations de l'application.");
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `change=${changed.length > 0 || force}\nversion=${p.version}\n`);
  if (has("--verifier")) process.exit(0);
  fs.rmSync("dist", { recursive: true, force: true }); if (process.platform === "darwin") run("npx", "electron-builder", "--mac", "--publish", "never"); run("npx", "electron-builder", "--win", "--publish", "never");
}

// Fiche signée : la clé privée vient de cles/ ou, dans l'automatisation, de la variable CLE_MAJ.
const v = pkg().version, keyFile = "cles/maj-privee.pem", pem = process.env.CLE_MAJ || (fs.existsSync(keyFile) && fs.readFileSync(keyFile, "utf8")) || stop("Clé de signature introuvable (cles/maj-privee.pem)."), files = {};
for (const [t, name] of [["mac-arm64", `Atelier-PDF-${v}-mac-arm64.zip`], ["mac-x64", `Atelier-PDF-${v}-mac-x64.zip`], ["windows-x64", `Atelier-PDF-${v}-windows-x64.exe`]]) { const f = path.join("dist", name); if (!fs.existsSync(f)) { console.warn("Absent : " + name); continue; } const b = fs.readFileSync(f); files[t] = { name, size: b.length, sha256: crypto.createHash("sha256").update(b).digest("hex") }; }
if (!Object.keys(files).length) stop("Aucun fichier à signer dans dist/.");
const notes = fs.existsSync("nouveautes.txt") ? fs.readFileSync("nouveautes.txt", "utf8").trim() : "", m = Buffer.from(JSON.stringify({ app: "atelier-pdf", version: v, date: new Date().toISOString(), notes, security: /electron|mupdf|node-forge/.test(notes), files }, null, 2)), sig = crypto.sign(null, m, pem).toString("base64");
readManifest(m, sig, JSON.parse(fs.readFileSync("src/update.json", "utf8")).key, "0.0.0", Object.keys(files)[0]); // la clé publique livrée doit reconnaître cette signature
fs.writeFileSync("dist/maj.json", m); fs.writeFileSync("dist/maj.json.sig", sig); console.log(`\nVersion ${v} signée : ${Object.keys(files).join(", ")}. À publier : les fichiers du dossier dist/.`);
