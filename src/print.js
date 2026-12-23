// Conversion en PDF des fichiers Office et des pages HTML, par le moteur d'affichage intégré.
// Les fenêtres sont invisibles, isolées, sans accès à Internet (sauf pour une adresse demandée par l'utilisateur).
const { BrowserWindow, session } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { fileURLToPath } = require("node:url");

const OFFICE = ["docx", "docm", "dotx", "xlsx", "xlsm", "xltx", "csv", "tsv", "pptx", "pptm", "ppsx", "potx"];
const LEGACY = ["doc", "rtf", "odt"]; // repris par l'outil de conversion fourni avec macOS
const HTML = ["html", "htm", "xhtml"];
const CSP = `<meta http-equiv="Content-Security-Policy" content="default-src 'none';img-src data:;style-src 'unsafe-inline'">`;
const BASE = `html,body{margin:0;padding:0;background:none}body{print-color-adjust:exact;-webkit-print-color-adjust:exact;orphans:2;widows:2;font-kerning:none}h1,h2,h3,h4,h5,h6{font-weight:normal}i{font-style:inherit}a{color:inherit;text-decoration:none}table{border-collapse:collapse;table-layout:fixed;border-spacing:0}td{overflow-wrap:break-word}thead{display:table-header-group}.p{position:relative;overflow-wrap:break-word}.lb,.tb{display:inline-block;text-indent:0;white-space:pre}.s{display:flow-root}.pb{break-after:page;height:0}.cb{break-after:column;height:0}.s:not([style]) .cb{break-after:page}.x td{overflow:hidden;white-space:nowrap;vertical-align:bottom;padding:0 1.5pt;line-height:1.2}.x tr{break-inside:avoid}`;

let seq = 0;
/** L'adresse désigne-t-elle un fichier de ce dossier ? Compare les chemins : l'écriture d'une adresse varie (« ~ », majuscules). */
const inside = (dir) => (u) => { if (!u.startsWith("file:")) return false; try { const r = path.relative(dir, fileURLToPath(u)); return !!r && !/^\.\.([\\/]|$)/.test(r) && !path.isAbsolute(r); } catch { return false; } };
function isolated(allow, web) {
  const s = session.fromPartition("conversion-" + ++seq); // en mémoire seulement
  s.setPermissionRequestHandler((_w, _p, done) => done(false)); s.setPermissionCheckHandler(() => false);
  s.on("will-download", (e) => e.preventDefault());
  s.webRequest.onBeforeRequest((d, done) => done({ cancel: !allow(d.url) }));
  const w = new BrowserWindow({ show: false, width: 1100, height: 1400, webPreferences: { session: s, sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: web !== "file", webSecurity: true, spellcheck: false, backgroundThrottling: false } });
  w.webContents.setWindowOpenHandler(() => ({ action: "deny" })); w.webContents.setAudioMuted(true);
  return w;
}
const pdf = (w, o) => w.webContents.printToPDF({ preferCSSPageSize: true, printBackground: true, margins: { top: 0, bottom: 0, left: 0, right: 0 }, ...o });

/** Mise en place faite dans la page : espacements, tabulations, objets ancrés. */
async function settle(tab) {
  await document.fonts.ready; await Promise.all([...document.images].map((i) => i.decode().catch(() => 0)));
  const K = 96 / 72;
  for (const p of document.querySelectorAll(".p")) { // Word additionne les espacements, le HTML garde le plus grand
    const n = p.nextElementSibling; if (n?.classList.contains("p")) { const a = parseFloat(p.style.marginBottom) || 0; n.style.marginTop = (parseFloat(n.style.marginTop) || 0) + a + "pt"; p.style.marginBottom = "0"; }
  }
  for (const a of document.querySelectorAll(".an")) { const p = a.closest(".p"); if (a.dataset.c) { a.style.left = `calc(50% - ${parseFloat(a.style.width) / 2}pt)`; a.style.top = "200pt"; } else if (p) a.style.left = parseFloat(a.dataset.x || 0) - (parseFloat(p.style.marginLeft) || 0) + "pt"; }
  for (const a of document.querySelectorAll("[data-page] .p .an")) { const p = a.closest(".p").getBoundingClientRect(), g = a.closest("[data-page]").getBoundingClientRect(); if (a.dataset.y !== undefined) a.style.top = +a.dataset.y - (p.top - g.top) / K + "pt"; else if (a.dataset.c) { a.style.left = (g.left + g.width / 2 - p.left) / K - parseFloat(a.style.width) / 2 + "pt"; a.style.top = (g.top + g.height / 2 - p.top) / K - parseFloat(a.style.height) / 2 + "pt"; } }
  for (const p of document.querySelectorAll(".p[data-t]")) {
    const stops = JSON.parse(p.dataset.t), z = p.getBoundingClientRect(), x0 = z.left - +p.dataset.l * K, right = (z.right - x0) / K + (parseFloat(p.style.marginRight) || 0), tbs = [...p.querySelectorAll(".tb")].filter((t) => t.closest(".p") === p);
    if (/^(center|right|justify)$/.test(p.style.textAlign) && !tbs.some((t) => t.dataset.p)) p.style.textAlign = "left";
    tbs.forEach((t, i) => {
      const x = (t.getBoundingClientRect().left - x0) / K, r = document.createRange(); r.setStartAfter(t); if (tbs[i + 1]) r.setEndBefore(tbs[i + 1]); else r.setEndAfter(p.lastChild);
      let s = t.dataset.p ? { x: { right, center: right / 2, left: 0 }[t.dataset.p], t: t.dataset.p } : stops.find((q) => q.x > x + 0.5) || { x: (Math.floor(x / tab + 0.02) + 1) * tab, t: "left" };
      if (s.t !== "left" && s.x > right) s = { ...s, x: right };
      const w = s.t === "left" ? 0 : r.getBoundingClientRect().width / K; let v = s.x - x - (s.t === "center" ? w / 2 : s.t === "left" ? 0 : w); if (s.t !== "left") v -= 0.05;
      t.style.width = Math.max(s.t === "left" ? 0 : 1, v) + "pt"; if (s.d && s.d !== "none") { t.style.borderBottom = `.75pt ${/dot/i.test(s.d) ? "dotted" : /hyphen/i.test(s.d) ? "dashed" : "solid"} currentColor`; t.style.height = ".7em"; }
    });
  }
  const c = document.querySelector("[data-clip]"); if (c && document.documentElement.scrollWidth / K > +c.dataset.clip + 0.5) { let r = 0; for (const e of c.querySelectorAll("*")) r = Math.max(r, e.getBoundingClientRect().right / K); if (r > +c.dataset.clip) { c.style.width = c.dataset.clip + "pt"; c.style.overflowX = "clip"; const b = document.createElement("div"); b.style.width = document.body.style.width || getComputedStyle(document.body).width; b.append(...c.childNodes); c.append(b); } }
  return [...document.querySelectorAll("[data-m]")].map((e) => e.getBoundingClientRect().height / K);
}

/** Convertit un fichier Office en PDF dans `out`. `call` interroge le moteur. */
async function officeToPdf(file, out, call, label) {
  const r = await call("officeHtml", { file, name: label }); if (!r.ok) return r; const d = r.value;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atelier-conv-")), own = inside(dir), w = isolated((u) => own(u) || u.startsWith("data:"));
  const page = async (name, css, body) => { const f = path.join(dir, name); fs.writeFileSync(f, `<!doctype html><html lang="${d.lang}"><head><meta charset="utf-8">${CSP}<title></title><style>${d.css}${BASE}${css}</style></head><body>${body}</body></html>`); await w.loadFile(f); return w.webContents.executeJavaScript(`(${settle})(${d.tab || 36})`); };
  try {
    const parts = [];
    for (const [i, p] of d.parts.entries()) {
      const W = p.w - p.m[1] - p.m[3], hf = [["header", "default"], ["header", "first"], ["footer", "default"], ["footer", "first"], ["header", "even"], ["footer", "even"]], H = {};
      if (hf.some(([a, b]) => p[a]?.[b])) (await page("m.html", `body{width:${W}pt}`, hf.map(([a, b]) => `<div class="s" data-m>${p[a]?.[b] || ""}</div>`).join(""))).forEach((h, k) => { H[hf[k].join()] = h; });
      const top = (k) => Math.min(p.h * 0.6, p.fixed ? p.m[0] : Math.max(p.m[0], H["header," + k] ? p.hd + H["header," + k] : 0)), bot = (k) => Math.min(p.h * 0.3, p.fixed ? p.m[2] : Math.max(p.m[2], H["footer," + k] ? p.fd + H["footer," + k] : 0)), box = (k) => `${top(k)}pt 0 ${bot(k)}pt ${p.m[3]}pt`; // sans marge droite : un léger débordement ne doit pas réduire la page
      await page("b.html", `@page{size:${p.w}pt ${p.h}pt;margin:${box("default")}}${p.header?.first !== undefined ? `@page :first{margin:${box("first")}}` : ""}body{width:${W}pt}`, `<div data-clip="${p.w - p.m[3]}">${p.body}</div>`);
      const f = path.join(dir, `b${i}.pdf`); fs.writeFileSync(f, await pdf(w, { generateDocumentOutline: true, generateTaggedPDF: true })); parts.push({ body: f });
    }
    const n = await call("officePages", { files: parts.map((p) => p.body) }); if (!n.ok) return n;
    // En-têtes, pieds de page et objets placés par rapport à la page : posés ensuite, une fois la pagination connue.
    const total = n.value.reduce((a, p) => a + p.pages, 0); let no = 0;
    for (const [i, p] of d.parts.entries()) {
      const { pages, anchors } = n.value[i]; if (p.start != null) no = p.start - 1; const any = ["header", "footer"].some((k) => Object.values(p[k] || {}).some(Boolean)); let html = "";
      for (let k = 0; k < pages; k++) {
        no++; const kind = (a) => (k === 0 && p[a]?.first !== undefined ? p[a].first : d.evenOdd && no % 2 === 0 ? p[a]?.even || "" : p[a]?.default) || "", put = (s) => s.replaceAll('<i class="fp"></i>', String(no)).replaceAll('<i class="fp" ></i>', String(no)).replace(/<i class="fn" ?><\/i>/g, String(total)).replaceAll('<i class="fs"></i>', String(pages));
        html += `<div data-page style="position:relative;overflow:hidden;width:${p.w}pt;height:${p.h - 1}pt;${k < pages - 1 ? "break-after:page" : ""}">${any ? `<div class="s" style="position:absolute;left:${p.m[3]}pt;right:${p.m[1]}pt;top:${p.hd}pt">${put(kind("header"))}</div><div class="s" style="position:absolute;left:${p.m[3]}pt;right:${p.m[1]}pt;bottom:${Math.max(0, p.fd - 1)}pt">${put(kind("footer"))}</div>` : ""}${(anchors[k] || []).map((a) => `<div style="position:absolute;left:${p.m[3]}pt;top:${d.anchors[a].y}pt">${d.anchors[a].html}</div>`).join("")}</div>`;
      }
      if (!any && !Object.keys(anchors).length) continue;
      await page("h.html", `@page{size:${p.w}pt ${p.h}pt;margin:0}`, html); const f = path.join(dir, `h${i}.pdf`); fs.writeFileSync(f, await pdf(w)); parts[i].under = f;
    }
    const c = await call("officeCompose", { parts, out, title: d.title, author: d.author, lang: d.lang }); return c.ok ? { ok: true, value: { warn: d.warn } } : c;
  } finally { w.destroy(); fs.rmSync(dir, { recursive: true, force: true }); }
}

/** Fichier HTML local : sans script ni Internet, images du même dossier admises. */
async function htmlToPdf(file, out) {
  const own = inside(path.dirname(file)), w = isolated((u) => own(u) || u.startsWith("data:"), "file");
  try { await w.loadFile(file); fs.writeFileSync(out, await pdf(w, { pageSize: "A4", margins: { top: 0.5, bottom: 0.5, left: 0.5, right: 0.5 }, generateDocumentOutline: true, generateTaggedPDF: true })); return { ok: true, value: { warn: {} } }; } finally { w.destroy(); }
}

/** Page web demandée par l'utilisateur. */
async function webToPdf(url, out) {
  let u; try { u = new URL(/^https?:\/\//i.test(url) ? url : "https://" + url); } catch { u = null; }
  if (!u || !/^https?:$/.test(u.protocol) || !u.hostname.includes(".") && u.hostname !== "localhost") return { ok: false, user: true, error: "Adresse incorrecte. Exemple : https://www.exemple.fr/page" };
  const w = isolated((x) => /^(https?|data|blob):/i.test(x), "web"); let late;
  try {
    const go = w.loadURL(u.href), slow = new Promise((r) => { late = setTimeout(() => r("lent"), 45000); }); await Promise.race([go, slow]);
    // Fait défiler la page pour charger les images affichées à la demande.
    await Promise.race([w.webContents.executeJavaScript(`(async()=>{const H=Math.min(document.documentElement.scrollHeight,60000);for(let y=0;y<H;y+=900){scrollTo(0,y);await new Promise(r=>setTimeout(r,60))}scrollTo(0,0);await Promise.race([Promise.all([...document.images].map(i=>i.decode().catch(()=>0))),new Promise(r=>setTimeout(r,5000))])})()`), new Promise((r) => setTimeout(r, 15000))]);
    fs.writeFileSync(out, await pdf(w, { preferCSSPageSize: false, pageSize: "A4", margins: { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 }, generateDocumentOutline: true, generateTaggedPDF: true }));
    return { ok: true, value: { title: w.webContents.getTitle() || u.hostname } };
  } catch (e) { return { ok: false, user: true, error: /ERR_/.test(e.message) ? "Cette page n'a pas pu être chargée. Vérifiez l'adresse et la connexion Internet." : e.message }; } finally { clearTimeout(late); w.destroy(); }
}
module.exports = { inside, OFFICE, LEGACY, HTML, officeToPdf, htmlToPdf, webToPdf };
