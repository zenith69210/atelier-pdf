const { host } = window;
const $ = (s, r = document) => r.querySelector(s);
const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null) continue;
    if (k === "style") Object.assign(n.style, v);
    else if (k === "data") Object.assign(n.dataset, v);
    else if (k in n) n[k] = v; else n.setAttribute(k, v);
  }
  n.append(...kids.filter((k) => k != null));
  return n;
};
const px = (v) => v + "px";
const base = (f) => f.split(/[\\/]/).pop();

// ---------------------------------------------------------------- appels et messages

async function api(fn, args) {
  const r = await host.api(fn, args);
  if (r.ok) return r.value;
  const e = new Error(r.user ? r.error : "Opération impossible sur ce document. Détail : " + r.error);
  throw e;
}
function toast(msg, { err, action, run } = {}) {
  const t = el("div", { className: "toast" + (err ? " err" : action === "Annuler" ? " undo" : "") }, el("span", { textContent: msg }));
  if (action) t.append(el("button", { textContent: action, onclick: () => { t.remove(); run(); } }));
  $("#toasts").append(t);
  setTimeout(() => t.remove(), err ? 7000 : 4500);
}
const guard = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message, { err: true }); } };

// ---------------------------------------------------------------- état

const docs = [];
let cur = null, tool = "select", zoom = 1, sel = null, selText = null, clip = null, hits = [], hitAt = -1, stampSrc = null;
const opt = { color: "#d92d20", hl: "#ffd400", width: 2, size: 14, fam: "Helvetica", bold: false, italic: false, field: "text", group: null, cert: null };

const ICON = {
  print: "M7 8V3h10v5M7 17H3V8h18v9h-4M7 14h10v7H7z",
  convert: "M4 8h13l-4-4M20 16H7l4 4", web: "M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM3 12h18M12 3c5 5 5 13 0 18M12 3c-5 5-5 13 0 18", link: "M10 14l4-4M9 17l-2 2a3.500 3.500 0 0 1-5-5l3-3M15 7l2-2a3.500 3.500 0 0 1 5 5l-3 3", crop: "M7 2v15h15M2 7h15v15", stamp: "M5 20h14M6 16h12v-2c0-2-4-2-4-5 0-1 1-2 1-3a3 3 0 0 0-6 0c0 1 1 2 1 3 0 3-4 3-4 5z",
  word: "M6 3h8l4 4v14H6zM14 3v4h4M8.5 11l1.6 6 1.9-5 1.9 5 1.6-6",
  compare: "M4 4h7v16H4zM13 4h7v16h-7zM6 8h3M6 11h3M15 8h3M15 14h3",
  open: "M3 6h6l2 2h10v11H3z", save: "M5 3h11l4 4v14H5zM8 3v6h7V3M8 21v-7h8v7", undo: "M9 7 4 12l5 5M4 12h11a5 5 0 0 1 0 10h-3", redo: "m15 7 5 5-5 5M20 12H9a5 5 0 0 0 0 10h3",
  select: "m6 3 12 9-5.5 1L15 20l-2.500 1-2.500-7L6 17z", edit: "M4 20h4L19 9l-4-4L4 16zM13 7l4 4", text: "M5 6V4h14v2M12 4v16M9 20h6", image: "M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 6M15.500 9h.01", sign: "M3 17c3-9 6-12 7-9s-4 9-1 9 4-5 6-5 0 5 2 5 2-1 4-2M3 21h18",
  hl: "m9 15-3 3v2h5l1.500-1.500M9 15l9-11 4 4-10 9z", under: "M7 4v7a5 5 0 0 0 10 0V4M5 20h14", strike: "M4 12h16M16 7c-1-2-7-3-8 0-.500 2 1 3 4 4M8 16c1 3 8 3 8-1", note: "M4 4h16v12H10l-4 4v-4H4z",
  square: "M4 6h16v12H4z", circle: "M12 5c5 0 9 3 9 7s-4 7-9 7-9-3-9-7 4-7 9-7z", line: "M5 19 19 5", arrow: "M5 19 19 5M10 5h9v9", ink: "M3 18c4 0 3-11 7-11s1 10 5 10 3-6 6-6", redact: "M3 8h18v8H3zM6 8v8M10 8v8M14 8v8M18 8v8", grid: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z", trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5", rotl: "M4 5v5h5M4.500 10a8 8 0 1 1-.500 4", rotr: "M20 5v5h-5M19.500 10a8 8 0 1 0 .500 4", dup: "M8 8h12v12H8zM4 16V4h12",
  tl: "M4 6h16M4 10h10M4 14h16M4 18h10", tc: "M4 6h16M7 10h10M4 14h16M7 18h10", tr: "M4 6h16M10 10h10M4 14h16M10 18h10", tj: "M4 6h16M4 10h16M4 14h16M4 18h16",
  al: "M4 3v18M7 6h13v4H7zM7 14h8v4H7z", ac: "M12 3v18M5 6h14v4H5zM8 14h8v4H8z", ar: "M20 3v18M4 6h13v4H4zM9 14h8v4H9z", at: "M3 4h18M6 7h4v13H6zM14 7h4v8h-4z", am: "M3 12h18M6 5h4v14H6zM14 8h4v8h-4z", ab: "M3 20h18M6 4h4v13H6zM14 9h4v8h-4z", dh: "M4 3v18M20 3v18M9 7h6v10H9z", dv: "M3 4h18M3 20h18M7 9h10v6H7z",
  find: "M10.500 4a6.500 6.500 0 1 1 0 13 6.500 6.500 0 0 1 0-13zM15.500 15.500 21 21", cert: "M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6zM9 11.500l2 2 4-4", field: "M3 7h18v10H3zM7 10v4M6 10h2M6 14h2", ocr: "M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M8 9h8M8 12h8M8 15h5", merge: "M4 4h9v9H4zM11 13v7h9v-9h-7",
};
const svg = (n) => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("viewBox", "0 0 24 24"); const p = document.createElementNS(s.namespaceURI, "path"); p.setAttribute("d", ICON[n]); s.append(p); return s; };

const TOOLS = [
  ["select", "select", "Sélectionner", 1], ["edit", "edit", "Modifier, déplacer et aligner le texte et les images", 1, "Modifier"], ["text", "text", "Ajouter du texte", 1, "Texte"], ["image", "image", "Ajouter une image", 0], ["sign", "sign", "Ajouter une signature manuscrite", 1, "Signer"], ["cert", "cert", "Signer électroniquement avec un certificat", 1], ["field", "field", "Créer et modifier des champs de formulaire", 1], null,
  ["stamp", "stamp", "Tampon : Approuvé, Payé, Confidentiel…"], ["link", "link", "Créer et supprimer des liens"], ["crop", "crop", "Recadrer les pages"], null,
  ["Highlight", "hl", "Surligner"], ["Underline", "under", "Souligner"], ["StrikeOut", "strike", "Barrer"], ["note", "note", "Ajouter un commentaire"], null,
  ["Square", "square", "Rectangle"], ["Circle", "circle", "Ellipse"], ["Line", "line", "Ligne"], ["arrow", "arrow", "Flèche"], ["Ink", "ink", "Dessin à main levée"], null,
  ["redact", "redact", "Caviarder : supprimer définitivement une zone", 1, "Caviarder"],
];

function buildBar() {
  const b = $("#bar");
  const btn = (icon, title, on, label, id) => { const x = el("button", { title, "aria-label": title, onclick: on, id: id || "" }, svg(icon)); if (label) x.append(label); return x; };
  b.append(btn("open", "Ouvrir", () => run("open")), btn("save", "Enregistrer", () => run("save"), null, "b-save"), btn("print", "Imprimer", () => run("print")), btn("undo", "Annuler", () => run("undo"), null, "b-undo"), btn("redo", "Rétablir", () => run("redo"), null, "b-redo"), el("i"));
  for (const t of TOOLS) {
    if (!t) { b.append(el("i")); continue; }
    const x = btn(t[1], t[2], () => setTool(t[0]), t[4]); x.dataset.t = t[0]; b.append(x);
  }
  b.append(el("span", { className: "grow" }), btn("ocr", "Reconnaître le texte d'un scan (OCR)", () => run("ocr")), btn("convert", "Convertir en Word, Excel, PowerPoint, images ou texte", () => run("convert"), "Convertir"), btn("compare", "Comparer deux documents", () => run("compare")), btn("merge", "Assembler des fichiers", () => run("merge")), btn("find", "Rechercher", () => run("find")));
  const st = $("#sidetools");
  for (const [l, c] of [["Insérer…", "insert-file"], ["Page vierge", "insert-blank"], ["Pivoter", "rotate-right"], ["Extraire", "extract"], ["Dupliquer", "duplicate"], ["Supprimer", "delete-pages"], ["Organiser les pages", "organize"]]) st.append(el("button", { textContent: l, data: { c }, onclick: () => run(c) }));
  $("#status").append(el("span", { id: "s-msg" }), el("span", { className: "grow" }), el("span", { textContent: "Page" }), el("input", { id: "s-page", "aria-label": "Aller à la page", onchange: (e) => goto(Math.min(cur.pages.length, Math.max(1, +e.target.value || 1)) - 1) }), el("span", { id: "s-total" }), el("button", { textContent: "−", title: "Zoom arrière", onclick: () => run("zoom-out") }), el("b", { id: "s-zoom" }), el("button", { textContent: "+", title: "Zoom avant", onclick: () => run("zoom-in") }), el("button", { textContent: "Largeur", onclick: () => run("zoom-fit") }));
}

const setTool = guard(async (t) => {
  if (!cur) return;
  await commitInline();
  if (cur.readOnly && t !== "select") return toast("Document protégé. Menu Document > Déverrouiller pour le modifier.", { err: true });
  if (t === "image") {
    const [f] = await host.call("pickFiles", { images: true, multi: false });
    if (!f) return;
    stampSrc = { file: f };
  }
  if (t === "sign") { const d = await signDialog(); if (!d) return; stampSrc = { data: d }; }
  tool = t; sel = null; clearSelText();
  $("#viewer").dataset.tool = t;
  document.querySelectorAll("#bar [data-t]").forEach((b) => { b.classList.toggle("on", b.dataset.t === t); b.setAttribute("aria-pressed", b.dataset.t === t); });
  drawProps(); drawLayers();
});

// ---------------------------------------------------------------- barre de propriétés

const HINT = {
  select: "Glissez sur le texte pour le sélectionner, cliquez sur un élément ajouté pour le déplacer.", edit: "Glissez un bloc pour le déplacer, double-cliquez pour changer son texte. Majuscule + clic pour en prendre plusieurs.", text: "Cliquez à l'endroit où écrire.", image: "Tracez un cadre ou cliquez pour placer l'image.", sign: "Cliquez à l'endroit où signer, ou tracez un cadre.",
  Highlight: "Glissez sur le texte à surligner.", Underline: "Glissez sur le texte à souligner.", StrikeOut: "Glissez sur le texte à barrer.", note: "Cliquez pour poser un commentaire.", Square: "Tracez un rectangle.", Circle: "Tracez une ellipse.", Line: "Tracez une ligne.", arrow: "Tracez une flèche.", Ink: "Dessinez à main levée.",
  cert: "Tracez le cadre de la signature électronique, ou cliquez pour le placer.",
  field: "Tracez le champ ou cliquez pour le placer. Cliquez sur un champ existant pour le modifier.",
  redact: "Tracez les zones à supprimer, puis appliquez.",
  stamp: "Cliquez à l'endroit où tamponner.", link: "Tracez la zone cliquable. Cliquez sur un lien existant pour le modifier.", crop: "Tracez la partie de la page à garder.",
};
function field(label, input) { return el("label", {}, label, input); }
const colorInput = (v, on) => el("input", { type: "color", value: v, onchange: (e) => on(e.target.value) });
const numInput = (v, min, max, on) => el("input", { type: "number", value: v, min, max, onchange: (e) => { const n = Math.min(max, Math.max(min, +e.target.value || v)); e.target.value = n; on(n); } });
const STDFAM = { Helvetica: "Helvetica / Arial", Times: "Times", Courier: "Courier" };
const famName = (v) => (v.startsWith("sys:") ? v.slice(4) : STDFAM[v] || v);
/** Bouton affichant la police en cours et ouvrant la liste complète. */
const famInput = (v, on, label) => el("button", { type: "button", className: "fam", title: "Choisir une police", textContent: (label || famName(v)) + " ▾", onclick: guard(async () => { const r = await fontDialog(v); if (r) on(r); }) });
let fontList = null;
const loadFonts = async (refresh) => (fontList = refresh || !fontList ? await api("fonts", { refresh }) : fontList);
const hasStyle = (fam, k) => !fam?.startsWith("sys:") || (fontList?.find((f) => f.name === fam.slice(4))?.[k] ?? true);
/** Rend une police téléchargée utilisable à l'écran pendant la saisie. */
const shown = new Set();
async function showFont(fam) {
  const name = fam?.startsWith("sys:") ? fam.slice(4) : null;
  if (!name || shown.has(name)) return;
  shown.add(name);
  for (const f of await api("fontFiles", { name })) try { document.fonts.add(await new FontFace(name, f.data, { weight: f.bold ? "700" : "400", style: f.italic ? "italic" : "normal" }).load()); } catch {}
}
async function installFont(name) {
  const r = await host.call("installFont", { name });
  if (!r.ok) throw new Error(r.error);
  await loadFonts(true); shown.delete(name); await showFont("sys:" + name);
  return "sys:" + name;
}
const fkey = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
let catalog = null;
const loadCatalog = async () => (catalog ??= await host.call("fontCatalog"));
// Équivalents libres de polices payantes ou absentes (mêmes largeurs pour les premières).
const NEAR = { arial: "Arimo", timesnewroman: "Tinos", couriernew: "Cousine", calibri: "Carlito", cambria: "Caladea", georgia: "Gelasio", helveticaneue: "Inter", helveticanow: "Inter", sfpro: "Inter", sfprotext: "Inter", sfprodisplay: "Inter", segoeui: "Open Sans", futura: "Jost", futurapt: "Jost", avenir: "Nunito Sans", avenirnext: "Nunito Sans", gillsans: "Cabin", gillsansmt: "Cabin", garamond: "EB Garamond", adobegaramondpro: "EB Garamond", agaramondpro: "EB Garamond", baskerville: "Libre Baskerville", franklingothic: "Libre Franklin", bodoni: "Libre Bodoni", bodonimt: "Libre Bodoni", didot: "Libre Bodoni", proximanova: "Montserrat", gotham: "Montserrat", centurygothic: "Poppins", comicsansms: "Comic Neue", caslon: "Libre Caslon Text", adobecaslonpro: "Libre Caslon Text", impact: "Anton", myriadpro: "Source Sans 3", minionpro: "Source Serif 4", rockwell: "Roboto Slab", frutiger: "Open Sans", din: "Barlow", dinpro: "Barlow", optima: "Alegreya Sans", verdana: "Open Sans", tahoma: "Open Sans", trebuchetms: "PT Sans", palatino: "Crimson Pro", palatinolinotype: "Crimson Pro", aptos: "Inter" };
/** Police gratuite à proposer pour une ligne dont la police manque : { name, exact, have }. */
async function suggestFont(l) {
  if (l.installed) return null;
  const k = fkey(l.base), all = await loadCatalog(), exact = all.find((f) => fkey(f[0]) === k), name = exact?.[0] || NEAR[k];
  if (!name) return null;
  return { name, exact: !!exact, have: (await loadFonts()).some((f) => f.name === name) };
}

/** Liste des polices : installées, puis catalogue libre. Renvoie la police choisie ou null. */
async function fontDialog(current) {
  const [mine, all] = [await loadFonts(), await loadCatalog()], have = new Set(mine.map((f) => f.name));
  const KIND = { "Sans Serif": "sans empattement", Serif: "avec empattements", Display: "titres", Handwriting: "manuscrite", Monospace: "chasse fixe" };
  const search = el("input", { type: "search", placeholder: "Rechercher une police…", "aria-label": "Rechercher une police" }), list = el("div", { className: "fonts" });
  let close, busy = false;
  const err = el("p", { className: "err", role: "alert" });
  const pick = (b, fn) => async () => {
    if (busy) return; busy = true; err.textContent = ""; const s = b.querySelector("small"), old = s?.textContent;
    try { const v = await fn(s); if (v.startsWith("sys:")) await api("tryFont", { name: v.slice(4) }); await showFont(v); close(v); }
    catch (e) { err.textContent = e.message; if (s) s.textContent = old; }
    busy = false;
  };
  const row = (label, note, fam, fn, css) => { const b = el("button", { type: "button", className: fam === current ? "on" : "" }, el("span", { textContent: label, style: css ? { fontFamily: css } : {} }), el("small", { textContent: note })); b.onclick = pick(b, fn); return b; };
  const draw = () => {
    const q = fkey(search.value), hit = (n) => !q || fkey(n).includes(q);
    const a = mine.filter((f) => hit(f.name)), b = all.filter((f) => !have.has(f[0]) && hit(f[0])), cut = b.slice(0, q ? 200 : 60);
    list.replaceChildren(
      ...Object.keys(STDFAM).filter((k) => hit(STDFAM[k])).map((k) => row(STDFAM[k], "toujours disponible", k, async () => k, CSSFAM[k])),
      ...(a.length ? [el("h3", { textContent: `Sur cet ordinateur (${a.length})` })] : []),
      ...a.map((f) => row(f.name, f.own ? "téléchargée" : "", "sys:" + f.name, async () => "sys:" + f.name, `"${f.name}"`)),
      ...(b.length ? [el("h3", { textContent: `Gratuites, à télécharger (${b.length})` })] : []),
      ...cut.map((f) => row(f[0], KIND[f[1]] || "", null, (s) => { s.textContent = "téléchargement…"; return installFont(f[0]); })),
      ...(cut.length < b.length ? [el("p", { textContent: "Tapez un nom pour trouver les autres." })] : []),
      ...(!a.length && !b.length ? [el("p", { textContent: "Aucune police de ce nom. Si elle est payante, installez-la d'abord sur l'ordinateur, puis rouvrez cette liste." })] : []));
  };
  search.oninput = draw; draw();
  search.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); list.querySelector("button")?.click(); } };
  return form({ title: "Choisir une police", text: "Les polices gratuites viennent de Google Fonts. Seul le nom de la police est transmis, jamais votre document.", body: el("div", {}, search, list, err), closer: (f) => (close = f), focus: search, cancel: "Fermer" });
}

function styleBtn(t, k, on, fam, run) {
  const has = hasStyle(fam, k), name = k === "bold" ? "Gras" : "Italique";
  return el("button", { textContent: t, className: on && has ? "primary" : "", disabled: !has, title: has ? name : "Cette police n'a pas de style " + name.toLowerCase(), "aria-label": name, "aria-pressed": !!on, style: k === "bold" ? { fontWeight: 700 } : { fontStyle: "italic" }, onclick: run });
}

function drawProps() {
  const p = $("#props"); p.replaceChildren();
  if (!cur) return;
  const a = sel?.annot;
  if (inline?.kind === "line") return lineProps(p);
  if (inline?.kind === "block") return blockProps(p);
  if (a) {
    const up = (o) => mutate("updateAnnot", { page: sel.page, index: a.index, ...o }).then(() => reselect());
    if (a.type === "FreeText") p.append(field("Couleur", colorInput(a.color, (v) => up({ color: v }))), field("Taille", numInput(a.size, 4, 200, (v) => up({ size: v }))), field("Police", famInput(a.fam, (v) => up({ fam: v }))), styleBtn("G", "bold", a.bold, a.fam, () => up({ bold: !a.bold })), styleBtn("I", "italic", a.italic, a.fam, () => up({ italic: !a.italic })), el("button", { textContent: "Modifier le texte", onclick: () => editFree(sel.page, a) }));
    else if (!["Stamp", "Redact"].includes(a.type)) { p.append(field("Couleur", colorInput(a.color || "#000000", (v) => up({ color: v })))); if (a.width != null && !["Highlight", "Underline", "StrikeOut", "Text"].includes(a.type)) p.append(field("Épaisseur", numInput(a.width, 1, 30, (v) => up({ width: v })))); }
    if (a.type === "Text") p.append(el("button", { textContent: "Lire et modifier", onclick: () => editNote(sel.page, a) }), el("span", { className: "hint", textContent: a.contents.slice(0, 90) }));
    p.append(el("button", { textContent: "Supprimer", onclick: deleteSel }));
    return;
  }
  if (sel?.field) {
    const f = sel.field, s = sel;
    p.append(el("strong", { textContent: KINDS[f.kind] || "Champ" }), el("span", { className: "hint", textContent: f.name + (f.kind === "radio" ? " : " + f.value : "") + (f.required ? " (obligatoire)" : "") }));
    if (f.kind !== "other") p.append(el("button", { textContent: "Propriétés…", onclick: () => fieldDialog(s.page, f) }));
    if (f.kind === "radio") p.append(el("button", { textContent: "Ajouter un choix à ce groupe", onclick: () => { opt.field = "radio"; opt.group = f.name; sel = null; drawProps(); drawLayers(); } }));
    p.append(el("button", { textContent: "Supprimer", onclick: deleteSel }));
    return;
  }
  if (sel?.items) return itemProps(p);
  if (tool === "text") p.append(field("Couleur", colorInput(opt.color, (v) => (opt.color = v))), field("Taille", numInput(opt.size, 4, 200, (v) => (opt.size = v))), field("Police", famInput(opt.fam, (v) => { opt.fam = v; drawProps(); })), styleBtn("G", "bold", opt.bold, opt.fam, () => { opt.bold = !opt.bold; drawProps(); }), styleBtn("I", "italic", opt.italic, opt.fam, () => { opt.italic = !opt.italic; drawProps(); }));
  if (["Square", "Circle", "Line", "arrow", "Ink"].includes(tool)) p.append(field("Couleur", colorInput(opt.color, (v) => (opt.color = v))), field("Épaisseur", numInput(opt.width, 1, 30, (v) => (opt.width = v))));
  if (tool === "field") {
    const s = el("select", { onchange: (e) => { opt.field = e.target.value; opt.group = null; drawProps(); } });
    for (const [k, l] of Object.entries(KINDS)) s.append(new Option(l, k, false, k === opt.field));
    p.append(field("Type de champ", s));
    if (opt.field === "radio" && opt.group) p.append(el("span", { textContent: `Groupe « ${opt.group} »` }), el("button", { textContent: "Nouveau groupe", onclick: () => { opt.group = null; drawProps(); } }));
  }
  if (tool === "stamp") {
    const c = el("select", { onchange: (e) => { opt.stamp = +e.target.value; drawProps(); } }); STAMPS.forEach((x, k) => c.append(new Option(x[0], k, false, k === (opt.stamp || 0))));
    p.append(field("Tampon", c)); if (!STAMPS[opt.stamp || 0][2]) p.append(field("Texte", el("input", { value: opt.stampText || "", maxLength: 40, onchange: (e) => (opt.stampText = e.target.value) })), field("Couleur", colorInput(opt.color, (v) => (opt.color = v))));
    p.append(el("label", { className: "c" }, el("input", { type: "checkbox", checked: !!opt.stampDate, onchange: (e) => (opt.stampDate = e.target.checked) }), "Avec la date"));
  }
  if (["Underline", "StrikeOut"].includes(tool)) p.append(field("Couleur", colorInput(opt.color, (v) => (opt.color = v))));
  if (tool === "Highlight") p.append(field("Couleur", colorInput(opt.hl, (v) => (opt.hl = v))));
  if (tool === "redact") p.append(el("button", { textContent: "Rechercher et caviarder…", onclick: () => run("find-redact") }),el("button", { className: "primary", textContent: "Appliquer le caviardage…", onclick: () => run("apply-redact") }));
  p.append(el("span", { className: "hint", textContent: HINT[tool] || "" }));
}

// ---------------------------------------------------------------- documents et onglets

function drawTabs() {
  const t = $("#tabs"); t.replaceChildren();
  for (const d of docs) {
    const x = el("div", { className: "tab" + (d === cur ? " on" : ""), role: "tab", tabIndex: 0, title: d.file || d.name, "aria-selected": d === cur, onclick: () => show(d), onkeydown: (e) => { if (e.key === "Enter") show(d); } }, el("span", { textContent: (d.dirty ? "• " : "") + d.name }));
    x.append(el("button", { textContent: "×", title: "Fermer", "aria-label": "Fermer " + d.name, onclick: (e) => { e.stopPropagation(); closeDoc(d); } }));
    t.append(x);
  }
  t.hidden = !docs.length;
}

async function addDoc(info) {
  const d = { ...info, selected: new Set([0]), anchor: 0, page: 0, scroll: 0 };
  docs.push(d);
  await show(d);
  if (d.signed) toast(d.signed > 1 ? `Ce document porte ${d.signed} signatures électroniques.` : "Ce document porte une signature électronique.", { action: "Vérifier", run: () => run("signatures") });
  if (d.warn) { const w = d.warn, t = [w.images && `${w.images} image${w.images > 1 ? "s" : ""} dans un format non pris en charge`, w.objects && `${w.objects} objet${w.objects > 1 ? "s" : ""} non repris`, w.hidden && `${w.hidden} feuille${w.hidden > 1 ? "s" : ""} ou diapositive${w.hidden > 1 ? "s" : ""} masquée${w.hidden > 1 ? "s" : ""}, ignorée${w.hidden > 1 ? "s" : ""}`, w.truncated && "feuille coupée à 50 000 lignes"].filter(Boolean); if (t.length) toast("Conversion : " + t.join(", ") + "."); delete d.warn; }
  if (d.invoice) toast("Facture électronique : ses données sont lisibles.", { action: "Voir les données", run: () => run("invoice") });
  if (d.readOnly) toast("Ce document est protégé : lecture seule.", { action: "Déverrouiller", run: () => run("unlock") });
}

async function show(d) {
  await commitInline();
  if (cur) cur.scroll = $("#viewer").scrollTop;
  cur = d; sel = null; hits = []; hitAt = -1; $("#find").hidden = true; clearSelText();
  const has = !!d;
  for (const s of ["#bar", "#props", "#work", "#status"]) $(s).hidden = !has;
  $("#home").hidden = has;
  drawTabs();
  if (!has) { host.call("title", {}); return drawHome(); }
  if (!d.seen) { d.seen = true; zoom = fitZoom(); }
  if (d.readOnly && tool !== "select") tool = "select";
  buildPages(); buildThumbs(); drawOutline(); chrome();
  $("#viewer").scrollTop = d.scroll;
  setTool(["image", "sign"].includes(tool) ? "select" : tool);
}

function chrome() {
  $("#b-undo").disabled = !cur.canUndo; $("#b-redo").disabled = !cur.canRedo; $("#b-save").disabled = !cur.dirty;
  $("#s-total").textContent = "/ " + cur.pages.length; $("#s-zoom").textContent = Math.round(zoom * 100) + " %"; $("#s-page").value = cur.page + 1;
  $("#s-msg").textContent = [cur.signed && (cur.dirty ? "Signé, puis modifié" : "Signé électroniquement"), cur.readOnly && "Lecture seule", cur.encrypted && "Protégé par mot de passe"].filter(Boolean).join(" · ");
  host.call("title", { name: cur.name, dirty: cur.dirty, file: cur.file });
}

/** Relit l'état du document après une modification et redessine ce qui a changé. */
async function refresh(d = cur) {
  document.querySelectorAll(".toast.undo").forEach((n) => n.remove()); // ne vaut que pour la dernière action
  const old = d.pages.map((p) => p.w + "x" + p.h).join();
  Object.assign(d, await api("info", { id: d.id }));
  drawTabs();
  if (d !== cur) return;
  d.page = Math.min(d.page, d.pages.length - 1);
  d.selected = new Set([...d.selected].filter((i) => i < d.pages.length));
  if (!d.selected.size) d.selected.add(d.page);
  if (old !== d.pages.map((p) => p.w + "x" + p.h).join()) { const s = $("#viewer").scrollTop; buildPages(); buildThumbs(); $("#viewer").scrollTop = s; }
  chrome(); paint(); drawLayers(); paintThumbs(); drawOutline();
}

async function mutate(fn, args = {}) {
  const d = cur;
  try { return await api(fn, { id: d.id, ...args }); }
  catch (e) { toast(e.message, { err: true }); return undefined; }
  finally { hits = []; clearSelText(); await refresh(d); }
}

async function openFile(file) {
  const already = docs.find((d) => d.file === file);
  if (already) return show(already);
  const info = await withPassword(file, (password) => api("open", { file, password }));
  if (!info) return;
  host.call("addRecent", file);
  await addDoc(info);
}
async function withPassword(file, call, password) {
  let r = await call(password);
  while (r?.needsPassword) {
    const v = await form({ title: "Document protégé", text: `Mot de passe de « ${base(file)} »`, fields: [{ k: "p", type: "password", label: "Mot de passe" }], error: r.wrong ? "Mot de passe incorrect." : "", ok: "Ouvrir" });
    if (!v) return null;
    r = await call(v.p || " ");
    if (r && !r.needsPassword) r.password = v.p;
  }
  return r;
}

async function save(d, as) {
  let file = d.file;
  if (as || !file) { file = await host.call("pickSave", { name: d.file || d.name }); if (!file) return false; if (!/\.pdf$/i.test(file)) file += ".pdf"; }
  if (d.signed && d.dirty && !(await ask("Enregistrer retirera les signatures électroniques", "Ce document signé a été modifié : ses signatures ne correspondent plus à son contenu. Pour garder l'original signé, annulez puis choisissez Enregistrer sous.", "Enregistrer sans signature"))) return false;
  if (docs.some((x) => x !== d && x.file === file)) throw new Error("Ce fichier est déjà ouvert dans un autre onglet.");
  Object.assign(d, await api("save", { id: d.id, file }));
  host.call("addRecent", file);
  sel = null;
  if (d === cur) await refresh(d); else drawTabs();
  toast("Enregistré : " + d.name + (d.lostPdfa ? ". Le document modifié n'est plus déclaré PDF/A : recréez une copie PDF/A si besoin." : ""));
  return true;
}
async function closeDoc(d) {
  if (d === cur) await commitInline();
  if (d.dirty) {
    const r = await host.call("ask", { message: `Enregistrer les modifications de « ${d.name} » ?`, detail: "Sans enregistrement, elles seront perdues.", buttons: ["Enregistrer", "Ne pas enregistrer", "Annuler"] });
    if (r === 2 || (r === 0 && !(await save(d)))) return false;
  }
  const i = docs.indexOf(d);
  docs.splice(i, 1);
  if (d === cur) { cur = null; await show(docs[Math.min(i, docs.length - 1)] || null); } else drawTabs();
  await api("close", { id: d.id });
  return true;
}

async function drawHome() {
  const rec = await host.call("recents");
  const card = (t, s, c, p) => el("button", { className: p ? "primary" : "", onclick: () => run(c) }, el("b", { textContent: t }), el("small", { textContent: s }));
  const box = el("div", {}, el("h1", { textContent: "Atelier PDF" }), el("p", { textContent: "Vos documents restent sur cet ordinateur." }),
    el("div", { className: "cards" }, card("Ouvrir", "Un PDF ou tout autre document", "open", true), card("Assembler", "Réunir plusieurs fichiers en un seul PDF", "merge"), card("Convertir un PDF", "En Word, Excel, PowerPoint, images, texte", "convert"), card("Créer un PDF", "Depuis Word, Excel, PowerPoint, une image", "to-pdf"), card("Comparer", "Voir ce qui change entre deux versions", "compare"), card("Page vierge", "Commencer un nouveau document", "new"), card("Images en PDF", "Une page par photo ou numérisation", "from-images"), card("Page web en PDF", "À partir de son adresse", "from-web"), card("Facture électronique", "Créer une facture Factur-X", "facturx-new"), card("Convertir en série", "Plusieurs fichiers à la fois", "batch")));
  if (rec.length) {
    box.append(el("h2", {}, "Fichiers récents", el("button", { textContent: "Effacer la liste", onclick: async () => { await host.call("clearRecents"); drawHome(); } })));
    for (const f of rec) box.append(el("button", { className: "rec", onclick: () => guard(openFile)(f) }, el("b", { textContent: base(f) }), el("span", { textContent: "\u200e" + f.slice(0, -base(f).length - 1) })));
  }
  $("#home").replaceChildren(box);
}

// ---------------------------------------------------------------- pages affichées

const fitZoom = () => Math.min(2, Math.max(0.2, (($("#viewer").clientWidth || 1000) - 60) / Math.max(...cur.pages.map((p) => p.w)) / 1.3333));
const S = () => zoom * 1.3333; // pixels écran par point PDF

function buildPages() {
  inline = null;
  $("#pages").replaceChildren(...cur.pages.map((p, i) => el("div", { className: "page", data: { i }, style: { width: px(p.w * S()), height: px(p.h * S()) } }, el("div", { className: "layer" }))));
  paint(); drawLayers();
}
const pageEls = () => [...$("#pages").children];
function visible(margin = 300) {
  const v = $("#viewer"), r = v.getBoundingClientRect(), out = [];
  for (const n of pageEls()) { const b = n.getBoundingClientRect(); if (b.bottom > r.top - margin && b.top < r.bottom + margin) out.push(n); else if (b.top > r.bottom + margin) break; }
  return out;
}

function putCanvas(node, r, key) {
  const c = el("canvas", { width: r.w, height: r.h });
  c.getContext("2d").putImageData(new ImageData(r.data, r.w, r.h), 0, 0);
  node.querySelector(":scope>canvas")?.remove();
  node.prepend(c); node.dataset.key = key;
}
let painting = false, again = false;
/** Dessine les pages visibles, une à la fois ; libère les pages éloignées. */
async function paint() {
  if (painting) { again = true; return; }
  painting = true;
  try {
    do {
      again = false;
      const d = cur; if (!d) break;
      const vis = visible(), z = zoom;
      for (const n of pageEls()) if (n.dataset.key && !vis.includes(n)) { n.querySelector(":scope>canvas")?.remove(); delete n.dataset.key; }
      for (const n of vis) {
        const i = +n.dataset.i, p = d.pages[i], key = `${d.id}/${d.rev}/${z}`;
        if (!p || n.dataset.key === key) continue;
        const scale = Math.min(S() * devicePixelRatio, Math.sqrt(24e6 / (p.w * p.h)));
        const r = await api("render", { id: d.id, page: i, scale });
        if (cur !== d || again || !n.isConnected) { again = true; break; }
        putCanvas(n, r, key);
      }
    } while (again);
  } catch (e) { toast(e.message, { err: true }); }
  painting = false;
}

function setZoom(z) {
  const v = $("#viewer"), k = (v.scrollTop + v.clientHeight / 2) / v.scrollHeight;
  zoom = Math.min(6, Math.max(0.1, z));
  commitInline().then(() => { buildPages(); v.scrollTop = k * v.scrollHeight - v.clientHeight / 2; chrome(); paint(); });
}
function goto(i) { pageEls()[i]?.scrollIntoView({ block: "start" }); setPage(i); }
function setPage(i) {
  if (cur.page === i) { $("#s-page").value = i + 1; return; }
  cur.page = i; $("#s-page").value = i + 1;
  document.querySelectorAll(".thumb").forEach((t, k) => t.classList.toggle("cur", k === i));
}

let scrollT;
function onScroll() {
  clearTimeout(scrollT);
  scrollT = setTimeout(() => {
    if (!cur) return;
    const r = $("#viewer").getBoundingClientRect(), mid = r.top + r.height / 3;
    const n = visible(0).find((x) => x.getBoundingClientRect().bottom > mid);
    if (n) setPage(+n.dataset.i);
    paint(); drawLayers();
  }, 60);
}

// ---------------------------------------------------------------- miniatures

const organizing = () => $("#work").classList.contains("org");
function buildThumbs() {
  const W = organizing() ? 190 : 128;
  $("#thumbs").replaceChildren(...cur.pages.map((p, i) => {
    const w = p.w >= p.h ? W : (W * 1.35 * p.w) / p.h > W ? W : W * 1.35 * p.w / p.h;
    const t = el("div", { className: "thumb", draggable: !cur.readOnly, data: { i } }, el("div", { className: "ph", style: { width: px(w), height: px((w * p.h) / p.w) } }), el("span", { textContent: i + 1 }));
    if (!cur.readOnly) {
      const act = (icon, title, id) => { const b = iconBtn(icon, title, (e) => { e.stopPropagation(); if (!cur.selected.has(i)) { cur.selected = new Set([i]); cur.anchor = i; markThumbs(); } run(id); }); b.ondblclick = (e) => e.stopPropagation(); return b; };
      t.append(el("div", { className: "acts" }, act("rotl", "Pivoter à gauche", "rotate-left"), act("rotr", "Pivoter à droite", "rotate-right"), act("trash", "Supprimer", "delete-pages")));
    }
    t.oncontextmenu = (e) => { e.preventDefault(); menu(e.clientX, e.clientY, pageMenu(i)); };
    t.ondblclick = () => { if (organizing()) { run("organize"); goto(i); } };
    t.onclick = (e) => {
      if (e.shiftKey) { const [a, b] = [Math.min(cur.anchor, i), Math.max(cur.anchor, i)]; cur.selected = new Set(Array.from({ length: b - a + 1 }, (_, k) => a + k)); }
      else if (e.metaKey || e.ctrlKey) { cur.selected.has(i) && cur.selected.size > 1 ? cur.selected.delete(i) : cur.selected.add(i); cur.anchor = i; }
      else { cur.selected = new Set([i]); cur.anchor = i; if (organizing()) setPage(i); else goto(i); }
      markThumbs();
    };
    t.ondragstart = (e) => { if (!cur.selected.has(i)) { cur.selected = new Set([i]); markThumbs(); } e.dataTransfer.setData("application/x-pages", "1"); e.dataTransfer.effectAllowed = "move"; };
    const after = (e) => { const r = t.getBoundingClientRect(); return organizing() ? e.clientX > r.left + r.width / 2 : e.clientY > r.top + r.height / 2; };
    t.ondragover = (e) => { if (!cur.readOnly) { e.preventDefault(); e.stopPropagation(); const a = after(e); t.classList.toggle("after", a); t.classList.toggle("before", !a); } };
    t.ondragleave = () => t.classList.remove("before", "after");
    t.ondrop = guard(async (e) => {
      e.preventDefault(); e.stopPropagation(); document.body.classList.remove("drag");
      t.classList.remove("before", "after");
      const at = i + (after(e) ? 1 : 0);
      if (e.dataTransfer.files.length) return insertFiles([...e.dataTransfer.files].map(host.pathOf), at);
      movePages(at);
    });
    return t;
  }));
  markThumbs(); paintThumbs();
}
async function movePages(at) {
  const s = [...cur.selected].sort((a, b) => a - b), all = cur.pages.map((_, i) => i);
  const order = [...all.filter((i) => i < at && !cur.selected.has(i)), ...s, ...all.filter((i) => i >= at && !cur.selected.has(i))];
  if (order.every((v, i) => v === i)) return;
  const first = order.indexOf(s[0]);
  cur.selected = new Set(s.map((_, k) => first + k));
  await mutate("reorder", { order });
  buildThumbs();
}
const markThumbs = () => document.querySelectorAll(".thumb").forEach((t, i) => { t.classList.toggle("sel", cur.selected.has(i)); t.classList.toggle("cur", i === cur.page); });

let thumbing = false, thumbAgain = false;
async function paintThumbs() {
  if (thumbing) { thumbAgain = true; return; }
  thumbing = true;
  try {
    do {
      thumbAgain = false;
      const d = cur, box = $("#thumbs"); if (!d || box.hidden) break;
      const r = box.getBoundingClientRect();
      for (const t of [...box.children]) {
        const b = t.getBoundingClientRect(), ph = t.firstChild, key = d.id + "/" + d.rev;
        if (b.bottom < r.top - 200 || b.top > r.bottom + 200 || ph.dataset.key === key) continue;
        const p = d.pages[+t.dataset.i]; if (!p) continue;
        const img = await api("render", { id: d.id, page: +t.dataset.i, scale: (ph.clientWidth * devicePixelRatio) / p.w });
        if (cur !== d || thumbAgain) { thumbAgain = true; break; }
        putCanvas(ph, img, key);
      }
    } while (thumbAgain);
  } catch {}
  thumbing = false;
}

async function drawOutline() {
  if ($("#outline").hidden) return;
  const d = cur, items = await api("outline", { id: d.id }); if (d !== cur) return;
  const act = (t, title, fn) => el("button", { textContent: t, title, "aria-label": title, onclick: guard(fn) });
  const mk = (list) => list.map((o) => el("div", {}, el("span", { className: "bm" }, el("a", { textContent: o.title, tabIndex: 0, onkeydown: (e) => { if (e.key === "Enter") e.target.click(); }, onclick: () => o.page != null && goto(o.page) }),
    ...(d.readOnly ? [] : [act("✎", "Renommer « " + o.title + " »", async () => { const v = await form({ title: "Modifier le signet", fields: [{ k: "title", label: "Titre", value: o.title }, { k: "page", type: "number", label: "Page", value: (o.page ?? 0) + 1, min: 1, max: d.pages.length }], ok: "Modifier" }); if (v) await mutate("editBookmark", { path: o.path, title: v.title, page: +v.page - 1 === o.page ? null : Math.min(d.pages.length, Math.max(1, +v.page || 1)) - 1 }); }), act("×", "Supprimer « " + o.title + " »", () => mutate("deleteBookmark", { path: o.path }))])), ...mk(o.children)));
  $("#outline").replaceChildren(...(items.length ? mk(items) : [el("p", { className: "empty", textContent: "Aucun signet" })]), ...(d.readOnly ? [] : [el("div", { className: "bmadd" }, el("button", { textContent: "Ajouter pour cette page…", onclick: () => run("add-bookmark") }), el("button", { textContent: "Créer d'après les titres", onclick: () => run("auto-bookmarks") }))]));
}

// ---------------------------------------------------------------- calques interactifs

let layerRun = 0;
const place = (n, r) => Object.assign(n.style, { left: px(r[0] * S()), top: px(r[1] * S()), width: px((r[2] - r[0]) * S()), height: px((r[3] - r[1]) * S()) });
const quadEl = (q, cls = "") => { const xs = [q[0], q[2], q[4], q[6]], ys = [q[1], q[3], q[5], q[7]], n = el("div", { className: "q " + cls }); place(n, [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]); return n; };

/** Construit les zones cliquables (annotations, champs, lignes, images) des pages visibles. */
async function drawLayers() {
  const run = ++layerRun, d = cur;
  if (!d) return;
  try {
    for (const n of visible(100)) {
      const page = +n.dataset.i, layer = $(".layer", n), kids = [];
      if (inline?.page === page) continue;
      hits.forEach((h, k) => { if (h.page === page) h.quads.forEach((q) => kids.push(quadEl(q, k === hitAt ? "hit now" : "hit"))); });
      if (selText?.page === page) selText.quads.forEach((q) => kids.push(quadEl(q)));
      if (["select", "redact"].includes(tool)) {
        const [as, ws] = await Promise.all([api("annots", { id: d.id, page }), tool === "select" ? api("widgets", { id: d.id, page }) : []]);
        for (const a of as) if (tool === "select" || a.type === "Redact") kids.push(annotBox(page, a));
        for (const w of ws) { const x = widgetEl(page, w); if (x) kids.push(x); }
      }
      if (tool === "link") for (const l of await api("links", { id: d.id, page })) { const x = el("div", { className: "box fld fixed", title: l.uri || "Page " + (l.page + 1), onpointerdown: (e) => { e.stopPropagation(); linkDialog(page, null, l); } }); place(x, l.rect); kids.push(x); }
      if (tool === "field") for (const f of await api("fields", { id: d.id, page })) kids.push(fieldBox(page, f));
      if (tool === "edit") kids.push(...(await editBoxes(page)));
      if (run !== layerRun || cur !== d) return;
      layer.replaceChildren(...kids);
    }
  } catch (e) { if (run === layerRun) toast(e.message, { err: true }); }
}

function annotBox(page, a) {
  const on = sel?.page === page && sel.annot?.index === a.index;
  const n = el("div", { className: "box" + (on ? " sel" : "") + (a.movable ? "" : " fixed"), title: a.type === "Text" ? a.contents : "" });
  const r = a.rect, pad = Math.max(0, 8 / S() - (r[3] - r[1])) / 2;
  place(n, [r[0] - pad, r[1] - pad, r[2] + pad, r[3] + pad]);
  if (on && a.resizable && !cur.readOnly) n.append(el("div", { className: "h" }));
  n.ondblclick = () => { if (cur.readOnly) return; if (a.type === "FreeText") editFree(page, a); if (a.type === "Text") editNote(page, a); };
  n.onpointerdown = (e) => {
    if (e.button) return;
    e.stopPropagation(); e.preventDefault(); $("#viewer").focus({ preventScroll: true });
    const resize = e.target.className === "h", x0 = e.clientX, y0 = e.clientY;
    let dx = 0, dy = 0;
    n.setPointerCapture(e.pointerId);
    n.onpointermove = (ev) => {
      if (cur.readOnly || !a.movable) return;
      dx = (ev.clientX - x0) / S(); dy = (ev.clientY - y0) / S();
      if (resize && a.type === "Stamp") { const k = Math.max(0.05, 1 + dx / (r[2] - r[0])); dx = (r[2] - r[0]) * (k - 1); dy = (r[3] - r[1]) * (k - 1); }
      if (resize) place(n, [r[0], r[1], Math.max(r[0] + 8, r[2] + dx), Math.max(r[1] + 8, r[3] + dy)]);
      else place(n, [r[0] + dx, r[1] + dy, r[2] + dx, r[3] + dy]);
    };
    n.onpointerup = async () => {
      n.onpointermove = n.onpointerup = null;
      const was = on;
      sel = { page, annot: a }; clearSelText();
      if (Math.hypot(dx, dy) * S() > 3) {
        await mutate("updateAnnot", resize ? { page, index: a.index, rect: [r[0], r[1], Math.max(r[0] + 8, r[2] + dx), Math.max(r[1] + 8, r[3] + dy)] } : { page, index: a.index, dx, dy });
        await reselect();
      } else if (!was) { drawProps(); drawLayers(); }
    };
  };
  return n;
}
const KINDS = { text: "Texte", multiline: "Texte sur plusieurs lignes", checkbox: "Case à cocher", radio: "Bouton radio", combo: "Liste déroulante" };
const FIELD_SIZE = { text: [180, 22], multiline: [240, 70], checkbox: [16, 16], radio: [16, 16], combo: [180, 22] };

function fieldBox(page, f) {
  const on = sel?.field && sel.page === page && sel.field.index === f.index, r = f.rect;
  const n = el("div", { className: "box fld" + (on ? " sel" : ""), title: f.name });
  place(n, r);
  if (on) n.append(el("div", { className: "h" }));
  n.ondblclick = () => f.kind !== "other" && fieldDialog(page, f);
  n.onpointerdown = (e) => {
    if (e.button) return;
    e.stopPropagation(); e.preventDefault(); $("#viewer").focus({ preventScroll: true });
    const resize = e.target.className === "h", x0 = e.clientX, y0 = e.clientY;
    let to = null;
    n.setPointerCapture(e.pointerId);
    n.onpointermove = (ev) => {
      const dx = (ev.clientX - x0) / S(), dy = (ev.clientY - y0) / S();
      if (!to && Math.hypot(dx, dy) * S() < 3) return;
      to = resize ? [r[0], r[1], Math.max(r[0] + 8, r[2] + dx), Math.max(r[1] + 8, r[3] + dy)] : [r[0] + dx, r[1] + dy, r[2] + dx, r[3] + dy];
      place(n, to);
    };
    n.onpointerup = async () => {
      n.onpointermove = n.onpointerup = null;
      sel = { page, field: f };
      if (to) { await mutate("updateField", { page, index: f.index, rect: to }); await selectField(page, f.index); }
      else if (!on) { drawProps(); drawLayers(); }
    };
  };
  return n;
}
async function selectField(page, index) {
  const d = cur, f = (await api("fields", { id: d.id, page }))[index];
  if (cur !== d || tool !== "field") return;
  sel = f ? { page, field: f } : null;
  drawProps(); drawLayers();
}
const fieldDialog = guard(async (page, f) => {
  const d = cur, id = d.id, k = f.kind, txt = k === "text" || k === "multiline";
  const ok = await form({ title: "Propriétés du champ", fields: [
    { k: "name", label: k === "radio" ? "Nom du groupe" : "Nom du champ (unique dans le document)", value: f.name }, ...(k === "radio" ? [{ k: "value", label: "Valeur de ce choix", value: f.value }] : []), { k: "label", label: "Aide affichée au survol", value: f.label },
    ...(k === "combo" ? [{ k: "options", type: "textarea", label: "Choix proposés, un par ligne", value: f.options.join("\n") }] : []), ...(txt || k === "combo" ? [{ k: "size", type: "number", label: "Taille du texte", value: f.size, min: 4, max: 200, half: true }] : []), ...(txt ? [{ k: "maxLen", type: "number", label: "Longueur maximale (0 = libre)", value: f.maxLen, min: 0, half: true }] : []),
    { k: "required", type: "checkbox", label: "Champ obligatoire", value: f.required }], ok: "Appliquer",
    submit: (v) => { const a = { ...v }; if ("size" in a) a.size = +a.size; if ("maxLen" in a) a.maxLen = +a.maxLen; if ("options" in a) a.options = a.options.split("\n"); return api("updateField", { id, page, index: f.index, ...a }).then(() => true); } });
  if (ok) { if (k === "radio" && opt.group === f.name) opt.group = null; await refresh(d); await selectField(page, f.index); }
});

async function reselect() {
  const s = sel, d = cur;
  if (!s?.annot) return;
  const a = (await api("annots", { id: d.id, page: s.page })).find((x) => x.index === s.annot.index);
  if (sel !== s || cur !== d) return; // l'utilisateur est passé à autre chose
  sel = a ? { page: s.page, annot: a } : null;
  drawProps(); drawLayers();
}
const deleteSel = guard(async () => {
  const s = sel; if (!s || cur.readOnly) return;
  sel = null;
  if (s.field) await mutate("deleteField", { page: s.page, index: s.field.index });
  else if (s.annot) await mutate("deleteAnnot", { page: s.page, index: s.annot.index });
  else if (s.items) await mutate("arrange", { page: s.page, ...toArrange(s.items, () => ({ remove: true })) });
  drawProps();
});

function widgetEl(page, w) {
  if (w.type === "signature" && !cur.readOnly) {
    const b = el("button", { className: "wid", title: w.signed ? "Vérifier la signature" : "Signer ici avec un certificat", onclick: () => (w.signed ? run("signatures") : certDialog({ page, index: w.index })) });
    b.onpointerdown = (e) => e.stopPropagation(); place(b, w.rect); return b;
  }
  if (w.readOnly || cur.readOnly || ["button", "signature"].includes(w.type)) return null;
  const send = (value) => mutate("fill", { page, index: w.index, value });
  let n;
  if (w.type === "text") {
    n = el(w.multiline ? "textarea" : "input", { className: "wid txt", value: w.value, title: w.label || w.name, onchange: () => send(n.value) });
    if (w.maxLen > 0) n.maxLength = w.maxLen;
    n.style.fontSize = px(Math.min(12, (w.rect[3] - w.rect[1]) * 0.7) * S());
    n.onkeydown = (e) => { e.stopPropagation(); if (e.key === "Enter" && !w.multiline) n.blur(); };
  } else if (w.type === "combobox" || w.type === "listbox") {
    n = el("select", { className: "wid", title: w.label || w.name, onchange: () => send(n.value) });
    n.append(new Option("", "")); w.options.forEach((o) => n.append(new Option(o, o, false, o === w.value)));
  } else n = el("button", { className: "wid", title: w.label || w.name, "aria-label": w.label || w.name, onclick: () => send() });
  n.onpointerdown = (e) => e.stopPropagation();
  place(n, w.rect);
  return n;
}

// ---------------------------------------------------------------- saisie dans la page

let inline = null;
const CSSFAM = { Helvetica: "Helvetica, Arial, sans-serif", Times: "Times, 'Times New Roman', serif", Courier: "Courier, 'Courier New', monospace" };
const cssFam = (f) => CSSFAM[f] || `"${f.replace(/^sys:/, "")}", Helvetica, sans-serif`;

async function commitInline() {
  const it = inline; if (!it) return;
  inline = null;
  await it.commit();
  it.node.remove(); drawProps();
}
function cancelInline() { const it = inline; inline = null; it?.node.remove(); drawProps(); drawLayers(); }

function openInline(page, node, kind, commit, extra = {}) {
  const layer = $(".layer", pageEls()[page]);
  layer.replaceChildren(node);
  inline = { page, node, kind, commit, ...extra };
  node.onpointerdown = (e) => e.stopPropagation();
  node.onkeydown = (e) => { e.stopPropagation(); if (e.key === "Escape") cancelInline(); if (e.key === "Enter" && (kind === "line" || e.metaKey || e.ctrlKey)) { e.preventDefault(); commitInline(); } };
  node.focus(); node.select?.();
  drawProps();
}

const editLine = guard(async (page, index, text) => {
  await commitInline();
  // Les numéros de ligne ont pu changer après validation de la saisie précédente.
  const ls = await api("lines", { id: cur.id, page });
  const l = ls[index]?.text === text ? ls[index] : ls.find((x) => x.text === text);
  if (!l) return;
  const st = {}, n = el("input", { className: "inline", value: l.text, spellcheck: false, "aria-label": "Texte de la ligne" });
  const look = () => {
    n.style.font = `${(st.italic ?? l.italic) ? "italic " : ""}${(st.bold ?? l.bold) ? "bold " : ""}${(st.size || l.size) * S()}px ${cssFam(st.fam || (l.installed ? "sys:" + l.installed : l.family))}`;
    n.style.color = st.color || (l.color === "#ffffff" ? "#777" : l.color);
  };
  place(n, l.bbox); look();
  const grow = () => { n.style.width = px(Math.max((l.bbox[2] - l.bbox[0]) * S(), n.scrollWidth) + 6); };
  n.oninput = grow;
  openInline(page, n, "line", async () => {
    if (n.value === l.text && !Object.keys(st).length) return drawLayers();
    const r = await mutate("editLine", { page, index: l.index, original: l.text, text: n.value, ...st });
    if (r?.fallback) toast("La police d'origine ne contient pas tous les caractères saisis : une police proche les remplace.");
  }, { l, st, look });
  grow();
  const near = await suggestFont(l).catch(() => null);
  if (near && inline?.node === n) { inline.near = near; drawProps(); }
});
function lineProps(p) {
  const { l, st, look, node } = inline;
  const set = (k) => (v) => { st[k] = v; look(); node.focus(); };
  const move = (dx, dy) => () => { st.dx = (st.dx || 0) + dx; st.dy = (st.dy || 0) + dy; node.style.left = px((l.bbox[0] + st.dx) * S()); node.style.top = px((l.bbox[1] + st.dy) * S()); node.focus(); };
  p.append(field("Couleur", colorInput(st.color || l.color, set("color"))), field("Taille", numInput(st.size || l.size, 2, 300, set("size"))));
  const setFam = (v) => { if (inline?.node === node) { set("fam")(v); drawProps(); } };
  const f = famInput(st.fam || "", setFam, st.fam ? "" : "D'origine : " + l.font);
  p.append(field("Police", f));
  const near = inline.near;
  if (near && !st.fam) p.append(el("button", { className: "tip", title: near.exact ? "Police gratuite, absente de cet ordinateur" : `« ${l.base} » n'est pas installée sur cet ordinateur. ${near.name} est gratuite et ressemblante.`, textContent: near.have ? `Utiliser ${near.name}` : near.exact ? `Installer ${near.name} (gratuite)` : `Proche et gratuite : ${near.name}`, onclick: guard(async (e) => { const b = e.target; b.disabled = true; b.textContent = "Téléchargement…"; try { const v = near.have ? "sys:" + near.name : await installFont(near.name); await showFont(v); setFam(v); } catch (x) { drawProps(); throw x; } }) }));
  p.append(styleBtn("G", "bold", st.bold ?? l.bold, st.fam, () => { st.bold = !(st.bold ?? l.bold); look(); drawProps(); node.focus(); }), styleBtn("I", "italic", st.italic ?? l.italic, st.fam, () => { st.italic = !(st.italic ?? l.italic); look(); drawProps(); node.focus(); }),
    ...[["←", -1, 0, "à gauche"], ["→", 1, 0, "à droite"], ["↑", 0, -1, "vers le haut"], ["↓", 0, 1, "vers le bas"]].map(([t, x, y, n]) => el("button", { textContent: t, title: "Déplacer " + n, "aria-label": "Déplacer " + n, onclick: move(x, y) })),
    el("button", { textContent: "Supprimer la ligne", onclick: () => { node.value = ""; commitInline(); } }), el("button", { className: "primary", textContent: "Valider", onclick: () => commitInline() }), el("button", { textContent: "Annuler", onclick: cancelInline }));
}

function textArea(r, { size, fam, color, bold, italic }, value = "") {
  const n = el("textarea", { className: "inline", value, "aria-label": "Texte" });
  n.style.font = `${italic ? "italic " : ""}${bold ? "bold " : ""}${size * S()}px/1.2 ${cssFam(fam)}`; n.style.color = color; n.style.whiteSpace = "pre-wrap";
  place(n, r);
  n.oninput = () => { n.style.height = "auto"; n.style.height = px(Math.max((r[3] - r[1]) * S(), n.scrollHeight)); };
  return n;
}
function addText(page, r) {
  const { size, fam, color, bold, italic } = opt, n = textArea(r, opt);
  openInline(page, n, "free", async () => {
    const text = n.value.trimEnd(); if (!text) return drawLayers();
    const h = Math.max(n.scrollHeight / S(), size * 1.4) + 2;
    const index = await mutate("addAnnot", { page, type: "FreeText", rect: [r[0], r[1], r[2], r[1] + h], text, size, fam, color, bold, italic });
    if (index != null && tool === "text") { await setTool("select"); sel = { page, annot: { index } }; await reselect(); }
  });
}
function editFree(page, a) {
  showFont(a.fam);
  const n = textArea(a.rect, a, a.contents);
  openInline(page, n, "free", async () => {
    if (n.value === a.contents) return drawLayers();
    const r = a.rect;
    await mutate("updateAnnot", { page, index: a.index, text: n.value, rect: [r[0], r[1], r[2], Math.max(r[3], r[1] + n.scrollHeight / S() + 2)] });
    await reselect();
  });
  n.oninput();
}
const editNote = guard(async (page, a) => {
  const v = await form({ title: "Commentaire", fields: [{ k: "t", type: "textarea", label: "Texte", value: a.contents }], ok: "Enregistrer" });
  if (v) { await mutate("updateAnnot", { page, index: a.index, text: v.t }); await reselect(); }
});

// ---------------------------------------------------------------- blocs de texte et images : déplacer, aligner, réécrire

/** Éléments modifiables d'une page : blocs de texte (k: "t") et images (k: "i"). */
async function pageItems(page) {
  const id = cur.id, [bs, ims] = await Promise.all([api("blocks", { id, page }), api("images", { id, page })]);
  return [...ims.map((bbox, index) => ({ k: "i", index, bbox })), ...bs.map((b) => ({ k: "t", ...b }))];
}
const sameItem = (a, b) => a.k === b.k && a.index === b.index;
const chosen = (page) => (sel?.items && sel.page === page ? sel.items : []);
const pick = (page, items) => { sel = items.length ? { page, items } : null; drawProps(); return drawLayers(); };
/** Traduit un déplacement par élément en demande au moteur. `how` rend { dx, dy }, { rect } ou { remove }. */
function toArrange(items, how) {
  const lines = [], images = [];
  for (const it of items) {
    const h = how(it);
    if (it.k === "i") images.push({ index: it.index, remove: h.remove, rect: h.rect || (h.remove ? undefined : [it.bbox[0] + h.dx, it.bbox[1] + h.dy, it.bbox[2] + h.dx, it.bbox[3] + h.dy]) });
    else it.lines.forEach((l, n) => lines.push({ index: l.index, original: l.text, remove: h.remove, dx: h.lineDx ? h.lineDx(l, n) : h.dx, dy: h.dy }));
  }
  return { lines, images };
}
/** Applique le déplacement puis resélectionne les mêmes éléments à leur nouvelle place. */
async function arrange(page, items, how) {
  const d = cur, r = await mutate("arrange", { page, ...toArrange(items, how) });
  if (!r || cur !== d) return;
  if (r.fallback) toast("Une police de ce texte n'a pas pu être reprise telle quelle : une police proche la remplace.");
  await findAgain(page, items.map((it) => { const h = how(it); return { k: it.k, text: it.text, bbox: h.rect || [it.bbox[0] + (h.dx || 0), it.bbox[1] + (h.dy || 0), it.bbox[2] + (h.dx || 0), it.bbox[3] + (h.dy || 0)] }; }));
}
async function findAgain(page, want) {
  const d = cur, all = await pageItems(page), far = (a, b) => Math.hypot((a[0] + a[2] - b[0] - b[2]) / 2, (a[1] + a[3] - b[1] - b[3]) / 2);
  if (cur !== d || tool !== "edit") return;
  const out = [];
  for (const w of want) {
    const near = all.filter((x) => x.k === w.k && !out.includes(x) && (w.k === "i" || x.text === w.text)).sort((a, b) => far(a.bbox, w.bbox) - far(b.bbox, w.bbox))[0];
    // Posé contre un autre texte, le bloc peut avoir fusionné avec lui.
    const x = near || all.find((x) => x.k === w.k && !out.includes(x) && x.bbox[0] <= w.bbox[0] + 2 && x.bbox[1] <= w.bbox[1] + 2 && x.bbox[2] >= w.bbox[2] - 2 && x.bbox[3] >= w.bbox[3] - 2);
    if (x) out.push(x);
  }
  await pick(page, out);
}

async function editBoxes(page) {
  const items = await pageItems(page), mine = chosen(page);
  return items.map((it) => {
    const on = mine.some((x) => sameItem(x, it)), n = el("div", { className: (it.k === "i" ? "im" : "blk") + (on ? " sel" : ""), title: it.k === "i" ? "Image : glissez pour déplacer" : "Glissez pour déplacer, double-cliquez pour modifier" });
    place(n, it.bbox); n.item = it;
    if (on && mine.length === 1 && (it.k === "i" || it.flat)) n.append(el("div", { className: it.k === "i" ? "h" : "h w", title: it.k === "i" ? "Changer la taille" : "Changer la largeur du bloc" }));
    n.onpointerdown = (e) => itemDown(e, page, it, items, n);
    return n;
  });
}

/** Repères d'alignement : bords et milieux des autres éléments, milieu de la page. */
function snapper(page, others) {
  const P = cur.pages[page], X = [P.w / 2], Y = [P.h / 2];
  for (const { bbox: b } of others) { X.push(b[0], (b[0] + b[2]) / 2, b[2]); Y.push(b[1], (b[1] + b[3]) / 2, b[3]); }
  const best = (vals, list) => { let r = null; for (const v of vals) for (const x of list) { const g = x - v; if (Math.abs(g) * S() < 5 && (!r || Math.abs(g) < Math.abs(r.g))) r = { g, at: x }; } return r; };
  return (r) => ({ x: best([r[0], (r[0] + r[2]) / 2, r[2]], X), y: best([r[1], (r[1] + r[3]) / 2, r[3]], Y) });
}
const boxOf = (items) => [0, 1, 2, 3].map((k) => Math[k < 2 ? "min" : "max"](...items.map((x) => x.bbox[k])));

let lastTap = { t: 0 };
function itemDown(e, page, it, all, n) {
  if (e.button) return;
  e.stopPropagation(); e.preventDefault(); $("#viewer").focus({ preventScroll: true });
  if (inline) { commitInline(); return; }
  const again = Date.now() - lastTap.t < 450 && lastTap.page === page && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 6;
  lastTap = { t: Date.now(), page, x: e.clientX, y: e.clientY };
  if (again && it.k === "t" && !e.shiftKey) { lastTap.t = 0; return editItem(page, it); }
  const layer = $(".layer", pageEls()[page]), canvas = $(":scope>canvas", pageEls()[page]), P = cur.pages[page], was = chosen(page), on = was.some((x) => sameItem(x, it));
  const handle = e.target.classList.contains("h"), wide = e.target.classList.contains("w"), multi = e.shiftKey || e.metaKey || e.ctrlKey;
  const items = handle ? [it] : multi ? (on ? was : [...was, it]) : on ? was : [it], b = boxOf(items), snap = snapper(page, all.filter((x) => !items.some((y) => sameItem(x, y))));
  const x0 = e.clientX, y0 = e.clientY, guides = el("div", { className: "guides" });
  let ghosts = null, dx = 0, dy = 0, rect = null;
  const begin = () => {
    // La partie de page déplacée suit la souris : on voit le résultat avant de lâcher.
    ghosts = items.map((x) => {
      const g = el("div", { className: "ghost" }); place(g, x.bbox);
      if (canvas) { const k = canvas.width / P.w, w = Math.max(1, Math.round((x.bbox[2] - x.bbox[0]) * k)), h = Math.max(1, Math.round((x.bbox[3] - x.bbox[1]) * k)), c = el("canvas", { width: w, height: h }); c.getContext("2d").drawImage(canvas, x.bbox[0] * k, x.bbox[1] * k, w, h, 0, 0, w, h); if (!wide) g.append(c); }
      return g;
    });
    layer.append(guides, ...ghosts);
  };
  const move = (ev) => {
    dx = (ev.clientX - x0) / S(); dy = (ev.clientY - y0) / S();
    if (!ghosts) { if (Math.hypot(dx, dy) * S() < 4) return; begin(); }
    if (handle) {
      const o = it.bbox;
      if (wide) rect = [o[0], o[1], Math.min(P.w, Math.max(o[0] + it.size * 2, o[2] + dx)), o[3]];
      else { const k = Math.max(0.03, 1 + Math.max(dx / (o[2] - o[0]), dy / (o[3] - o[1]))); rect = ev.shiftKey ? [o[0], o[1], Math.max(o[0] + 4, o[2] + dx), Math.max(o[1] + 4, o[3] + dy)] : [o[0], o[1], o[0] + (o[2] - o[0]) * k, o[1] + (o[3] - o[1]) * k]; }
      return place(ghosts[0], rect);
    }
    if (ev.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
    const lim = (v, lo, hi) => Math.min(Math.max(hi, 0), Math.max(Math.min(lo, 0), v));
    dx = lim(dx, -b[0], P.w - b[2]); dy = lim(dy, -b[1], P.h - b[3]);
    const s = ev.altKey ? {} : snap([b[0] + dx, b[1] + dy, b[2] + dx, b[3] + dy]);
    if (s.x && !(ev.shiftKey && !dx)) dx += s.x.g; else s.x = null;
    if (s.y && !(ev.shiftKey && !dy)) dy += s.y.g; else s.y = null;
    guides.replaceChildren(...(s.x ? [el("i", { className: "v", style: { left: px(s.x.at * S()) } })] : []), ...(s.y ? [el("i", { className: "o", style: { top: px(s.y.at * S()) } })] : []));
    ghosts.forEach((g, k) => { const r = items[k].bbox; place(g, [r[0] + dx, r[1] + dy, r[2] + dx, r[3] + dy]); });
  };
  const up = guard(async () => {
    n.onpointermove = n.onpointerup = n.onpointercancel = null; guides.remove();
    if (!ghosts) return pick(page, multi ? (on ? was.filter((x) => !sameItem(x, it)) : [...was, it]) : [it]);
    lastTap.t = 0;
    if (handle && !rect) return ghosts.forEach((g) => g.remove());
    if (wide) await rewrite(page, it, { width: rect[2] - rect[0] }, [rect[0], rect[1], rect[2], rect[3]]);
    else if (handle) await arrange(page, items, () => ({ rect }));
    else if (dx || dy) await arrange(page, items, () => ({ dx, dy }));
    ghosts.forEach((g) => g.remove());
  });
  n.setPointerCapture(e.pointerId); n.onpointermove = move; n.onpointerup = up; n.onpointercancel = () => { ghosts?.forEach((g) => g.remove()); guides.remove(); n.onpointermove = n.onpointerup = null; };
}

/** Cadre de sélection tracé dans une zone vide. */
function marquee(page, layer, e, a, pt) {
  e.preventDefault();
  const boxes = [...layer.children].filter((n) => n.item), had = e.shiftKey ? chosen(page) : [];
  let draft = null, r = null;
  const move = (ev) => { const b = pt(ev); r = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])]; if (!draft) layer.append((draft = el("div", { className: "draft" }))); place(draft, r); };
  const up = () => {
    removeEventListener("pointermove", move); removeEventListener("pointerup", up); draft?.remove();
    const hit = r ? boxes.map((n) => n.item).filter(({ bbox: b }) => b[0] < r[2] && b[2] > r[0] && b[1] < r[3] && b[3] > r[1]) : [];
    if (hit.length || had.length || sel) pick(page, [...had, ...hit.filter((x) => !had.some((y) => sameItem(x, y)))]);
  };
  addEventListener("pointermove", move); addEventListener("pointerup", up);
}

/** Déplacement au clavier : les appuis rapprochés ne font qu'une étape à annuler. */
let nudge = null;
function nudgeSel(dx, dy) {
  const s = sel; if (!s?.items) return;
  if (nudge?.s !== s) nudge = { s, dx: 0, dy: 0 };
  nudge.dx += dx; nudge.dy += dy; clearTimeout(nudge.t);
  const now = nudge;
  document.querySelectorAll(".blk.sel,.im.sel").forEach((n) => (n.style.transform = `translate(${now.dx * S()}px,${now.dy * S()}px)`));
  now.t = setTimeout(guard(async () => { if (nudge === now) nudge = null; if (sel === s) await arrange(s.page, s.items, () => ({ dx: now.dx, dy: now.dy })); }), 350);
}

/** Aligne : un seul élément par rapport à la page, plusieurs entre eux. */
const alignSel = guard(async (how) => {
  const s = sel; if (!s?.items) return;
  const P = cur.pages[s.page], one = s.items.length === 1; let r = boxOf(s.items);
  if (one) {
    // Marges de la page : celles du reste du contenu, à défaut 1,5 cm.
    const rest = (await pageItems(s.page)).filter((x) => !sameItem(x, s.items[0])).map((x) => x.bbox), m = 42;
    // À gauche, la marge du texte courant : un en-tête ou un numéro de page décalé ne compte pas.
    const edges = new Map(); for (const x of await pageItems(s.page)) if (x.k === "t" && !sameItem(x, s.items[0])) { const k = Math.round(x.bbox[0] / 2); const e = edges.get(k) || { n: 0, v: x.bbox[0] }; e.n += x.lines.length; edges.set(k, e); }
    const usual = [...edges.values()].sort((a, b) => b.n - a.n)[0];
    const lo = (k) => Math.max(0, Math.min(...(rest.length ? rest.map((b) => b[k]) : [m]))), hi = (k, max) => Math.min(max, Math.max(...(rest.length ? rest.map((b) => b[k]) : [max - m])));
    r = how === "c" ? [0, 0, P.w, P.h] : how === "m" ? [0, 0, P.w, P.h] : [usual?.n > 1 ? usual.v : lo(0), lo(1), hi(2, P.w), hi(3, P.h)];
  }
  const D = { l: (b) => [r[0] - b[0], 0], c: (b) => [(r[0] + r[2] - b[0] - b[2]) / 2, 0], r: (b) => [r[2] - b[2], 0], t: (b) => [0, r[1] - b[1]], m: (b) => [0, (r[1] + r[3] - b[1] - b[3]) / 2], b: (b) => [0, r[3] - b[3]] };
  const to = new Map();
  if (how === "h" || how === "v") {
    const k = how === "h" ? 0 : 1, list = [...s.items].sort((a, b) => a.bbox[k] - b.bbox[k]), free = r[k + 2] - r[k] - list.reduce((t, x) => t + x.bbox[k + 2] - x.bbox[k], 0), gap = free / (list.length - 1);
    let at = r[k]; for (const x of list) { to.set(x, k ? [0, at - x.bbox[1]] : [at - x.bbox[0], 0]); at += x.bbox[k + 2] - x.bbox[k] + gap; }
  } else for (const x of s.items) to.set(x, D[how](x.bbox));
  if ([...to.values()].every(([x, y]) => Math.hypot(x, y) < 0.05)) return toast("C'est déjà aligné.");
  await arrange(s.page, s.items, (it) => { const [dx, dy] = to.get(it); return { dx, dy }; });
});

/** Alignement des lignes à l'intérieur de leur bloc. */
const alignText = guard(async (how) => {
  const s = sel, bs = s?.items?.filter((x) => x.k === "t" && x.lines.length > 1); if (!bs?.length) return;
  if (how === "justify") { for (const b of bs) { const now = bs.length === 1 ? b : (await pageItems(s.page)).find((x) => x.text === b.text && Math.abs(x.bbox[1] - b.bbox[1]) < 2); if (now) await rewrite(s.page, now, { align: how }, b.bbox); } return; }
  // Un texte justifié a des espaces étirées : il est recomposé. Sinon les lignes glissent telles quelles.
  if (bs.length === 1 && bs[0].align === "justify") return rewrite(s.page, bs[0], { align: how }, bs[0].bbox);
  await arrange(s.page, bs, (it) => ({ dx: 0, dy: 0, lineDx: ({ bbox: l }) => (how === "left" ? it.bbox[0] - l[0] : how === "right" ? it.bbox[2] - l[2] : (it.bbox[0] + it.bbox[2] - l[0] - l[2]) / 2) }));
});

/** Réécrit un bloc (texte, style, largeur, alignement), puis le resélectionne. */
async function rewrite(page, it, change, near = it.bbox) {
  const r = await mutate("editBlock", { page, index: it.index, original: it.text, ...change });
  if (!r) return;
  if (r.fallback) toast("La police d'origine ne contient pas tous les caractères nécessaires : une police proche les remplace.");
  await findAgain(page, [{ k: "t", text: change.text ?? it.text, bbox: near }]);
}

const iconBtn = (icon, title, on, cls = "") => { const b = el("button", { type: "button", title, "aria-label": title, className: "ic " + cls, onclick: on }, svg(icon)); return b; };
function itemProps(p) {
  const { page, items } = sel, one = items.length === 1 ? items[0] : null, text = items.filter((x) => x.k === "t");
  if (one?.k === "t") p.append(el("button", { className: "primary", textContent: "Modifier le texte", onclick: () => editItem(page, one) }), field("Couleur", colorInput(one.color, (v) => rewriteAny(page, one, { color: v }))), field("Taille", numInput(one.size, 2, 300, (v) => rewriteAny(page, one, { size: v }))), field("Police", famInput("", (v) => rewriteAny(page, one, { fam: v }), "D'origine : " + one.font)), styleBtn("G", "bold", one.bold, null, () => rewriteAny(page, one, { bold: !one.bold })), styleBtn("I", "italic", one.italic, null, () => rewriteAny(page, one, { italic: !one.italic })));
  else if (one) p.append(el("button", { textContent: "Remplacer l'image…", onclick: guard(async () => { const [f] = await host.call("pickFiles", { images: true, multi: false }); if (f) { sel = null; await mutate("editImage", { page, index: one.index, file: f }); } }) }));
  else p.append(el("strong", { textContent: `${items.length} éléments` }));
  const group = (label, ...k) => el("span", { className: "grp", role: "group", "aria-label": label }, el("small", { textContent: label }), ...k);
  if (text.some((x) => x.lines.length > 1 && x.flat)) p.append(group("Texte", ...[["tl", "left", "Aligner les lignes à gauche"], ["tc", "center", "Centrer les lignes"], ["tr", "right", "Aligner les lignes à droite"], ["tj", "justify", "Justifier"]].map(([i, k, t]) => iconBtn(i, t, () => alignText(k), one?.align === k ? "on" : ""))));
  p.append(group(one ? "Placer sur la page" : "Aligner entre eux", ...[["al", "l", "à gauche"], ["ac", "c", "au centre"], ["ar", "r", "à droite"], ["at", "t", "en haut"], ["am", "m", "au milieu"], ["ab", "b", "en bas"]].map(([i, k, t]) => iconBtn(i, "Aligner " + t, () => alignSel(k))), ...(items.length > 2 ? [iconBtn("dh", "Répartir horizontalement", () => alignSel("h")), iconBtn("dv", "Répartir verticalement", () => alignSel("v"))] : [])));
  p.append(el("button", { textContent: "Supprimer", onclick: deleteSel }));
}
/** Une ligne seule passe par l'éditeur de ligne, qui accepte aussi le texte incliné. */
const rewriteAny = guard(async (page, it, change) => {
  if (it.flat) return rewrite(page, it, change);
  await mutate("editLine", { page, index: it.lines[0].index, original: it.lines[0].text, text: it.lines[0].text, ...change }); await findAgain(page, [it]);
});

const editItem = guard(async (page, it) => {
  if (it.k !== "t") return;
  if (it.lines.length < 2) { sel = null; return editLine(page, it.lines[0].index, it.lines[0].text); }
  await commitInline();
  const now = (await pageItems(page)).find((x) => x.k === "t" && x.text === it.text && Math.abs(x.bbox[1] - it.bbox[1]) < 3) || it, b = now.bbox, st = {};
  sel = null;
  const n = el("textarea", { className: "inline block", value: now.text, spellcheck: false, "aria-label": "Texte du bloc" });
  const look = () => {
    n.style.font = `${(st.italic ?? now.italic) ? "italic " : ""}${(st.bold ?? now.bold) ? "bold " : ""}${(st.size || now.size) * S()}px ${cssFam(st.fam || (now.installed ? "sys:" + now.installed : now.family))}`;
    n.style.lineHeight = px(now.gap * ((st.size || now.size) / now.size) * S());
    n.style.color = st.color || (now.color === "#ffffff" ? "#777" : now.color); n.style.textAlign = st.align || now.align; grow();
  };
  const grow = () => { n.style.height = "auto"; n.style.height = px(Math.max((b[3] - b[1]) * S(), n.scrollHeight)); };
  place(n, [b[0], b[1], b[2] + 1, b[3]]); n.oninput = grow;
  openInline(page, n, "block", async () => {
    if (n.value === now.text && !Object.keys(st).length) return drawLayers();
    await rewrite(page, now, { text: n.value, ...st });
  }, { l: now, st, look });
  look(); n.setSelectionRange(0, 0);
});
function blockProps(p) {
  const { l, st, look, node } = inline, set = (k) => (v) => { if (inline?.node !== node) return; st[k] = v; look(); drawProps(); node.focus(); };
  p.append(field("Couleur", colorInput(st.color || l.color, set("color"))), field("Taille", numInput(st.size || l.size, 2, 300, set("size"))), field("Police", famInput(st.fam || "", set("fam"), st.fam ? "" : "D'origine : " + l.font)),
    styleBtn("G", "bold", st.bold ?? l.bold, st.fam, () => set("bold")(!(st.bold ?? l.bold))), styleBtn("I", "italic", st.italic ?? l.italic, st.fam, () => set("italic")(!(st.italic ?? l.italic))),
    el("span", { className: "grp" }, ...[["tl", "left", "Aligner à gauche"], ["tc", "center", "Centrer"], ["tr", "right", "Aligner à droite"], ["tj", "justify", "Justifier"]].map(([i, k, t]) => iconBtn(i, t, () => set("align")(k), (st.align || l.align) === k ? "on" : ""))),
    el("button", { className: "primary", textContent: "Valider", onclick: () => commitInline() }), el("button", { textContent: "Annuler", onclick: cancelInline }));
}

// ---------------------------------------------------------------- menus au clic droit

function menu(x, y, items) {
  $("#menu")?.remove();
  const box = el("div", { id: "menu", role: "menu" }), end = () => { box.remove(); removeEventListener("pointerdown", out, true); removeEventListener("blur", end); }, out = (e) => { if (!box.contains(e.target)) end(); };
  for (const it of items) box.append(it ? el("button", { type: "button", role: "menuitem", textContent: it[0], className: it[2] || "", onclick: () => { end(); guard(it[1])(); } }) : el("hr"));
  box.onkeydown = (e) => { e.stopPropagation(); const l = [...box.querySelectorAll("button")], k = l.indexOf(document.activeElement); if (e.key === "Escape") end(); if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); l[(k + (e.key === "ArrowDown" ? 1 : l.length - 1)) % l.length].focus(); } };
  document.body.append(box);
  box.style.left = px(Math.max(4, Math.min(x, innerWidth - box.offsetWidth - 6))); box.style.top = px(Math.max(4, Math.min(y, innerHeight - box.offsetHeight - 6)));
  addEventListener("pointerdown", out, true); addEventListener("blur", end); box.querySelector("button").focus();
}
function pageMenu(i) {
  if (!cur.selected.has(i)) { cur.selected = new Set([i]); cur.anchor = i; markThumbs(); }
  const n = cur.selected.size, many = n > 1 ? `les ${n} pages` : "la page";
  if (cur.readOnly) return [["Imprimer…", () => run("print")]];
  return [["Supprimer " + many, () => run("delete-pages"), "danger"], null, ["Pivoter à droite", () => run("rotate-right")], ["Pivoter à gauche", () => run("rotate-left")], null, ["Insérer une page vierge après", () => run("insert-blank")], ["Insérer un fichier après…", () => run("insert-file")], ["Dupliquer " + many, () => run("duplicate")], ["Extraire dans un nouveau PDF", () => run("extract")], null, ["Placer au début", () => movePages(0)], ["Placer à la fin", () => movePages(cur.pages.length)], null, ["Tout sélectionner", () => run("select-all")], ["Imprimer…", () => run("print")]];
}

// ---------------------------------------------------------------- souris sur la page

function clearSelText() { if (selText) { selText = null; document.querySelectorAll(".q:not(.hit)").forEach((n) => n.remove()); } }

function onDown(e) {
  const pg = e.target.closest(".page");
  if (!pg || !cur || e.button) { if (!e.target.closest(".inline")) commitInline(); return; }
  $("#viewer").focus({ preventScroll: true });
  if (inline) { commitInline(); return; }
  const page = +pg.dataset.i, layer = $(".layer", pg), box = pg.getBoundingClientRect(), P = cur.pages[page];
  const pt = (ev) => [Math.max(0, Math.min(P.w, (ev.clientX - box.left) / S())), Math.max(0, Math.min(P.h, (ev.clientY - box.top) / S()))];
  const a = pt(e), t = tool;
  if (sel && t !== "edit") { sel = null; drawProps(); drawLayers(); }
  if (t === "edit") { if (e.target === layer) marquee(page, layer, e, a, pt); return; }
  e.preventDefault(); clearSelText();
  let b = a, draft = null, pts = [a], busy = false, last = null, active = true;
  const marks = ["select", "Highlight", "Underline", "StrikeOut"].includes(t);

  const query = async () => {
    if (busy) { last = b; return; }
    busy = true;
    try {
      const r = await api("select", { id: cur.id, page, from: a, to: b });
      selText = { page, ...r };
      layer.querySelectorAll(".q:not(.hit)").forEach((n) => n.remove());
      layer.append(...r.quads.map((q) => quadEl(q)));
    } catch (err) { if (active) toast(err.message, { err: true }); active = false; }
    busy = false;
    if (last && active) { last = null; await query(); }
  };
  const move = (ev) => {
    b = pt(ev);
    if (marks) { if (active && Math.hypot(b[0] - a[0], b[1] - a[1]) > 2) query(); return; }
    if (["note"].includes(t)) return;
    if (["Line", "arrow", "Ink"].includes(t)) {
      if (!draft) { draft = document.createElementNS("http://www.w3.org/2000/svg", "svg"); draft.setAttribute("class", "draft"); draft.append(document.createElementNS(draft.namespaceURI, "polyline")); layer.append(draft); }
      if (t === "Ink") pts.push(b); else pts = [a, b];
      const l = draft.firstChild; l.setAttribute("points", pts.map((p) => p.map((v) => v * S()).join()).join(" ")); l.setAttribute("fill", "none"); l.setAttribute("stroke", opt.color); l.setAttribute("stroke-width", opt.width * S());
    } else {
      if (!draft) { draft = el("div", { className: "draft" }); if (t === "Circle") draft.style.borderRadius = "50%"; if (t === "redact") draft.style.background = "#0006"; layer.append(draft); }
      place(draft, [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])]);
    }
  };
  const up = guard(async (ev) => {
    removeEventListener("pointermove", move); removeEventListener("pointerup", up);
    b = pt(ev); draft?.remove();
    const big = Math.hypot(b[0] - a[0], b[1] - a[1]) * S() > 5;
    const r = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
    if (marks) {
      if (!big) return clearSelText();
      if (t === "select") return;
      const q = await api("select", { id: cur.id, page, from: a, to: b });
      if (!q.quads.length) { clearSelText(); return toast("Aucun texte à cet endroit. Est-ce un document scanné ?", { action: "Reconnaître le texte", run: () => run("ocr") }); }
      return mutate("addAnnot", { page, type: t, quads: q.quads, color: t === "Highlight" ? opt.hl : opt.color });
    }
    if (t === "text") return addText(page, big && r[2] - r[0] > 20 ? [r[0], r[1], r[2], Math.max(r[3], r[1] + opt.size * 1.4)] : [a[0], a[1] - opt.size * 0.6, Math.min(P.w - 4, a[0] + Math.max(200, opt.size * 12)), a[1] + opt.size * 0.8]);
    if (t === "note") {
      const v = await form({ title: "Commentaire", fields: [{ k: "t", type: "textarea", label: "Texte" }], ok: "Ajouter" });
      if (v?.t.trim()) await mutate("addAnnot", { page, type: "Text", rect: a, text: v.t, color: "#ffb300" });
      return;
    }
    if (t === "image" || t === "sign") {
      const w = t === "sign" ? 160 : P.w * 0.4, h = t === "sign" ? 70 : P.h * 0.4;
      const index = await mutate("addAnnot", { page, type: "Stamp", ...stampSrc, rect: big ? r : [a[0] - w / 2, a[1] - h / 2, a[0] + w / 2, a[1] + h / 2] });
      if (index != null) { await setTool("select"); sel = { page, annot: { index } }; await reselect(); }
      return;
    }
    if (t === "stamp") {
      const st = makeStamp(), w = 170, h = (w * st.h) / st.w, index = await mutate("addAnnot", { page, type: "Stamp", data: st.data, rect: big && r[2] - r[0] > 30 ? r : [a[0] - w / 2, a[1] - h / 2, a[0] + w / 2, a[1] + h / 2] });
      if (index != null) { await setTool("select"); sel = { page, annot: { index } }; await reselect(); } return;
    }
    if (t === "link") return big ? linkDialog(page, r) : null;
    if (t === "crop") { if (!big) return; const k = 25.4 / 72, f = (v) => Math.max(0, Math.round(v * k * 10) / 10); return cropDialog(page, { left: f(r[0]), top: f(r[1]), right: f(P.w - r[2]), bottom: f(P.h - r[3]) }); }
    if (t === "cert") return certDialog({ page, rect: big && r[2] - r[0] > 40 && r[3] - r[1] > 18 ? r : [a[0], a[1] - 32, a[0] + 210, a[1] + 32] });
    if (t === "field") {
      const k = opt.field, [w, h] = FIELD_SIZE[k];
      const index = await mutate("addField", { page, kind: k, rect: big && r[2] - r[0] > 5 && r[3] - r[1] > 5 ? r : [a[0], a[1] - h / 2, a[0] + w, a[1] + h / 2], ...(k === "radio" && opt.group ? { name: opt.group } : {}) });
      if (index != null) {
        await selectField(page, index);
        if (k === "radio" && sel?.field) opt.group = sel.field.name;
        if (k === "combo" && sel?.field) fieldDialog(page, sel.field);
      }
      return;
    }
    if (!big) return;
    const c = { page, color: opt.color, width: opt.width };
    if (t === "Line" || t === "arrow") await mutate("addAnnot", { ...c, type: "Line", line: [a, b], arrow: t === "arrow" });
    else if (t === "Ink") await mutate("addAnnot", { ...c, type: "Ink", ink: [pts] });
    else await mutate("addAnnot", { ...c, type: t === "redact" ? "Redact" : t, rect: r });
  });
  addEventListener("pointermove", move); addEventListener("pointerup", up);
}

// ---------------------------------------------------------------- boîtes de dialogue

/** Formulaire modal. Renvoie les valeurs, ou null si annulé. `submit` peut lever une erreur affichée sur place. */
function form({ title, text, fields = [], ok = "OK", error = "", body, wide, submit, closer, focus, cancel }) {
  return new Promise((done) => {
    const dlg = $("#dlg"), inputs = {}, f = el("form", { method: "dialog" }, el("h2", { textContent: title }));
    if (text) f.append(el("p", { textContent: text }));
    if (body && fields.length) f.append(body);
    let row = null;
    for (const x of fields) {
      let i;
      if (x.type === "select") { i = el("select"); x.options.forEach(([v, l]) => i.append(new Option(l, v, false, v === x.value))); }
      else if (x.type === "textarea") i = el("textarea", { rows: 5, value: x.value || "" });
      else i = el("input", { type: x.type || "text", value: x.value ?? "", placeholder: x.placeholder || "", min: x.min, max: x.max });
      if (x.type === "checkbox") i.checked = !!x.value; if (x.type === "number") i.step = "any";
      inputs[x.k] = i;
      const w = x.type === "checkbox" ? el("label", { className: "c" }, i, x.label) : el("label", { className: "f" }, el("span", { textContent: x.label }), i);
      if (x.half) { if (!row) f.append((row = el("div", { className: "row" }))); row.append(w); if (row.children.length === 2) row = null; } else { row = null; f.append(w); }
    }
    if (body && !fields.length) f.append(body);
    const err = el("p", { className: "err", role: "alert", textContent: error }), okb = el("button", { className: "primary", textContent: ok, type: "submit" });
    f.append(err, el("div", { className: "btns" }, ...(cancel === false ? [] : [el("button", { type: "button", textContent: cancel || "Annuler", onclick: () => finish(null) })]), ...(closer ? [] : [okb])));
    const finish = (v) => { dlg.oncancel = null; dlg.close(); dlg.replaceChildren(); done(v); };
    dlg.oncancel = (e) => { e.preventDefault(); finish(null); };
    f.oninput = () => (err.textContent = "");
    f.onsubmit = async (e) => {
      e.preventDefault();
      const v = {}; for (const k in inputs) v[k] = inputs[k].type === "checkbox" ? inputs[k].checked : inputs[k].value;
      if (!submit) return finish(v);
      okb.disabled = true; err.textContent = "";
      try { const r = await submit(v); if (r !== false) return finish(r ?? v); } catch (x) { err.textContent = x.message; }
      okb.disabled = false;
    };
    dlg.className = wide ? "wide" : ""; dlg.replaceChildren(f); dlg.showModal(); closer?.(finish);
    (focus || Object.values(inputs)[0] || okb).focus();
  });
}
const RANGE = { k: "range", label: "Pages (vide = toutes)", placeholder: "1-3, 5, 8-" };

async function mergeDialog(start = []) {
  const items = [], list = el("div", { className: "list" });
  let from = -1;
  const draw = () => {
    list.replaceChildren(...items.map((it, i) => {
      const n = el("div", { className: "item", draggable: true }, el("b", { textContent: base(it.file), title: it.file }), el("small", { textContent: it.pages + (it.pages > 1 ? " pages" : " page") }), el("input", { placeholder: "Toutes", value: it.range, title: "Pages à garder, ex. 1-3, 5", "aria-label": "Pages de " + base(it.file), oninput: (e) => (it.range = e.target.value) }),
        el("button", { type: "button", textContent: "↑", title: "Monter", disabled: !i, onclick: () => { items.splice(i - 1, 0, items.splice(i, 1)[0]); draw(); } }), el("button", { type: "button", textContent: "↓", title: "Descendre", disabled: i === items.length - 1, onclick: () => { items.splice(i + 1, 0, items.splice(i, 1)[0]); draw(); } }), el("button", { type: "button", textContent: "×", title: "Retirer", onclick: () => { items.splice(i, 1); draw(); } }));
      n.ondragstart = (e) => { from = i; e.dataTransfer.setData("text/plain", ""); };
      n.ondragover = (e) => { if (from >= 0) { e.preventDefault(); e.stopPropagation(); n.classList.add("over"); } };
      n.ondragleave = () => n.classList.remove("over");
      n.ondrop = (e) => { if (from < 0) return; e.preventDefault(); e.stopPropagation(); const m = items.splice(from, 1)[0]; items.splice(from < i ? i - 1 : i, 0, m); from = -1; draw(); };
      n.ondragend = () => { from = -1; };
      return n;
    }));
    if (!items.length) list.append(el("div", { className: "empty", textContent: "Déposez des fichiers ici ou cliquez sur Ajouter." }));
  };
  const msg = el("p", { className: "err" });
  const add = async (files) => {
    msg.textContent = "";
    for (const file of files) try {
      let r = await api("probe", { file }), pw;
      if (r.needsPassword) { pw = el("input", { type: "password", placeholder: "Mot de passe" }); r = await askInline(msg, file); if (!r) continue; }
      items.push({ file, pages: r.pages, range: "", password: r.password });
    } catch (e) { msg.textContent = e.message; }
    draw();
  };
  // Mot de passe demandé dans la même fenêtre, sans perdre la liste.
  const askInline = (host_, file) => new Promise((done) => {
    const i = el("input", { type: "password", "aria-label": "Mot de passe" }), go = async () => { const r = await api("probe", { file, password: i.value || " " }); if (r.needsPassword) { i.value = ""; i.placeholder = "Incorrect, réessayez"; return; } host_.textContent = ""; done({ ...r, password: i.value }); };
    i.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); go(); } };
    host_.replaceChildren(`Mot de passe de « ${base(file)} » : `, i, " ", el("button", { type: "button", textContent: "Valider", onclick: go }), " ", el("button", { type: "button", textContent: "Ignorer", onclick: () => { host_.textContent = ""; done(null); } }));
    i.focus();
  });
  list.ondragover = (e) => e.preventDefault();
  const body = el("div", { className: "f" }, list, msg, el("div", {}, el("button", { type: "button", textContent: "Ajouter des fichiers…", onclick: async () => add(await host.call("pickFiles", {})) })));
  body.ondragover = (e) => e.preventDefault();
  body.ondrop = (e) => { if (e.dataTransfer.files.length) { e.preventDefault(); e.stopPropagation(); document.body.classList.remove("drag"); add([...e.dataTransfer.files].map(host.pathOf)); } };
  draw();
  const p = form({ title: "Assembler des fichiers", text: "PDF, images, documents Word, Excel et PowerPoint sont réunis dans l'ordre de la liste.", body, wide: true, ok: "Assembler", submit: () => api("merge", { items }) });
  if (start.length) add(start);
  const info = await p;
  if (info?.id) await addDoc(info);
}

function signDialog() {
  const c = el("canvas", { id: "sig", width: 1200, height: 460 }), g = c.getContext("2d");
  let dirty = false, img = null, on = false;
  g.lineWidth = 6; g.lineCap = g.lineJoin = "round"; g.strokeStyle = "#12275c";
  const at = (e) => { const r = c.getBoundingClientRect(); return [((e.clientX - r.left) * c.width) / r.width, ((e.clientY - r.top) * c.height) / r.height]; };
  c.onpointerdown = (e) => { if (img) wipe(); on = dirty = true; c.setPointerCapture(e.pointerId); name.value = ""; g.beginPath(); g.moveTo(...at(e)); };
  c.onpointermove = (e) => { if (on) { g.lineTo(...at(e)); g.stroke(); } };
  c.onpointerup = () => { on = false; };
  const wipe = () => { g.clearRect(0, 0, c.width, c.height); dirty = false; img = null; };
  const name = el("input", { placeholder: "Ou saisissez votre nom", "aria-label": "Nom à écrire", oninput: () => {
    wipe(); if (!name.value.trim()) return;
    let s = 190; const f = () => (g.font = `italic ${s}px "Snell Roundhand","Segoe Script","Brush Script MT",cursive`); f(); while (g.measureText(name.value).width > 1100 && s > 30) { s -= 8; f(); }
    g.fillStyle = "#12275c"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(name.value, 600, 230); dirty = true;
  } });
  const crop = () => {
    const d = g.getImageData(0, 0, c.width, c.height).data; let x0 = c.width, y0 = c.height, x1 = 0, y1 = 0;
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (d[(y * c.width + x) * 4 + 3] > 10) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    const w = x1 - x0 + 9, h = y1 - y0 + 9, o = el("canvas", { width: w, height: h }); o.getContext("2d").drawImage(c, x0 - 4, y0 - 4, w, h, 0, 0, w, h);
    return o.toDataURL("image/png").split(",")[1];
  };
  const body = el("div", { className: "f" }, c, el("div", { className: "row" }, name, el("button", { type: "button", textContent: "Effacer", onclick: () => { wipe(); name.value = ""; } })));
  return form({ title: "Votre signature", text: "Dessinez-la dans le cadre. Il s'agit d'une signature visuelle, sans certificat électronique.", body, wide: true, ok: "Placer sur la page", submit: async () => { if (!dirty) throw new Error("Dessinez ou saisissez d'abord votre signature."); return { png: crop() }; } }).then((r) => r?.png);
}

/** Choix du certificat, puis signature dans un nouveau fichier. */
const certDialog = guard(async (where) => {
  const d = cur;
  const name = el("b", { textContent: opt.cert ? base(opt.cert) : "Aucun fichier choisi" });
  const pick = async () => { const [f] = await host.call("pickFiles", { certs: true, multi: false, title: "Choisir un certificat" }); if (f) { opt.cert = f; name.textContent = base(f); } };
  const r = await form({ title: "Signer avec un certificat", text: "La signature garantit que le document n'a pas changé depuis. Le mot de passe n'est jamais enregistré.",
    body: el("div", { className: "c" }, el("button", { type: "button", textContent: "Choisir le certificat (.p12, .pfx)…", onclick: guard(pick) }), name),
    fields: [{ k: "password", type: "password", label: "Mot de passe du certificat" }, { k: "reason", label: "Motif (facultatif)", placeholder: "Bon pour accord", half: true }, { k: "location", label: "Lieu (facultatif)", half: true }], ok: "Signer et enregistrer…",
    submit: async (v) => {
      if (!opt.cert) throw new Error("Choisissez d'abord votre certificat. Pour en créer un : menu Document > Créer un certificat personnel.");
      await api("readCert", { cert: opt.cert, password: v.password });
      let file = await host.call("pickSave", { name: d.name.replace(/\.pdf$/i, "").replace(/ - signé$/, "") + " - signé.pdf" });
      if (!file) return false;
      if (!/\.pdf$/i.test(file)) file += ".pdf";
      if (docs.some((x) => x !== d && x.file === file)) throw new Error("Ce fichier est déjà ouvert dans un autre onglet.");
      return api("sign", { id: d.id, file, cert: opt.cert, ...v, ...where });
    } });
  if (!r) return;
  Object.assign(d, r); host.call("addRecent", r.file); sel = null;
  await refresh(d);
  if (cur === d) await setTool("select");
  toast("Document signé : " + d.name, { action: "Vérifier", run: () => run("signatures") });
});

async function signaturesDialog() {
  const { list, modified } = await api("signatures", { id: cur.id });
  if (!list.length) return toast("Ce document ne porte aucune signature électronique.");
  const day = (t) => new Date(t).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" });
  const rows = list.map((s) => {
    const [cls, title] = s.state === "bad" ? ["bad", "Signature non valide : le document a été altéré"] : s.state === "unknown" ? ["warn", "Signature impossible à vérifier"] : ["ok", s.later ? "Signature valide. Le fichier a été complété ensuite" : "Signature valide. Document inchangé depuis"];
    const info = [s.date && "Date déclarée : " + day(s.date), s.reason && "Motif : " + s.reason, s.location && "Lieu : " + s.location, s.issuer && (s.selfSigned ? "Certificat personnel : identité non garantie par un organisme" : "Certificat émis par : " + s.issuer), s.expired && "Le certificat n'était pas valable à cette date"].filter(Boolean);
    return el("div", { className: "sigrow " + cls }, el("b", { textContent: s.name || "Signataire inconnu" }), el("strong", { textContent: title }), ...info.map((t) => el("small", { textContent: t })));
  });
  await form({ title: "Signatures électroniques", wide: true, ok: "Fermer", cancel: false, text: modified ? "Le document a été modifié dans cette fenêtre. Le résultat ci-dessous porte sur le fichier enregistré." : "",
    body: el("div", { className: "sigs" }, ...rows, el("p", { textContent: "Cette vérification porte sur l'intégrité du document. Elle ne contrôle pas si l'émetteur est un organisme reconnu, ni si le certificat a été révoqué." })) });
}

async function createCertDialog() {
  let saved = null;
  const r = await form({ title: "Créer un certificat personnel", text: "Valable 3 ans. Il prouve que le document n'a pas changé, mais votre identité n'est pas garantie par un organisme. Conservez bien ce fichier et son mot de passe : ils permettent de signer à votre nom.",
    fields: [{ k: "name", label: "Nom complet" }, { k: "org", label: "Société (facultatif)", half: true }, { k: "email", label: "E-mail (facultatif)", half: true }, { k: "password", type: "password", label: "Mot de passe (8 caractères minimum)", half: true }, { k: "again", type: "password", label: "Confirmer le mot de passe", half: true }], ok: "Créer et enregistrer…",
    submit: async (v) => {
      if (!v.name.trim()) throw new Error("Saisissez votre nom.");
      if (v.password !== v.again) throw new Error("Les deux mots de passe sont différents.");
      if (v.password.length < 8) throw new Error("Choisissez un mot de passe d'au moins 8 caractères.");
      let file = await host.call("pickSave", { name: v.name.trim().replace(/[\\/:*?"<>|]/g, "_") + ".p12", ext: "p12" });
      if (!file) return false;
      if (!/\.p12$/i.test(file)) file += ".p12";
      await api("createCert", { file, name: v.name, org: v.org, email: v.email, password: v.password });
      saved = file; return true;
    } });
  if (r && saved) { opt.cert = saved; toast("Certificat créé : " + base(saved)); }
}

const KIND_OUT = [["word", "Word (.docx)"], ["excel", "Excel (.xlsx)"], ["powerpoint", "PowerPoint (.pptx)"], ["jpg", "Images JPEG"], ["png", "Images PNG"], ["text", "Texte (.txt)"]];
const MODES = { word: [["pages", "Garder les pages du PDF"], ["flow", "Texte continu, plus facile à réécrire"]], excel: [["tables", "Seulement les tableaux, une feuille chacun"], ["pages", "Tout le contenu, une feuille par page"], ["one", "Tout le contenu sur une seule feuille"]], jpg: [["150", "150 ppp (écran)"], ["300", "300 ppp (impression)"], ["72", "72 ppp (léger)"]] }; MODES.png = MODES.jpg;
const ABOUT = { word: "Titres, paragraphes, listes, tableaux, colonnes et images deviennent modifiables.", excel: "Les tableaux deviennent des cellules. Les montants, dates et pourcentages restent des nombres calculables.", powerpoint: "Une diapositive par page, avec des textes, tableaux et images modifiables.", jpg: "Une image par page.", png: "Une image par page, sans perte de qualité.", text: "Le texte seul, sans mise en page." };
/** Choix du format et de ses réglages ; rend [nœud, valeurs]. */
function kindPicker(kinds, start) {
  const s = el("select", { "aria-label": "Format" }), m = el("select", { "aria-label": "Disposition" }), row = el("label", { className: "f" }, el("span", { textContent: "Disposition" }), m), about = el("small", { className: "hint" });
  kinds.forEach(([v, l]) => s.append(new Option(l, v, false, v === start)));
  const draw = () => { const o = MODES[s.value]; row.hidden = !o; m.replaceChildren(...(o || []).map(([v, l]) => new Option(l, v))); about.textContent = ABOUT[s.value] || ""; }; s.onchange = draw; draw();
  return [el("div", { className: "kinds" }, el("label", { className: "f" }, el("span", { textContent: "Convertir en" }), s), about, row), () => ({ to: s.value, mode: m.value || undefined })];
}
async function convertDialog(start = "word") {
  const d = cur, n = await api("scanPages", { id: d.id }), total = d.pages.length, [body, value] = kindPicker(KIND_OUT, start);
  const r = await form({
    title: "Convertir le PDF", body, ok: "Convertir…", fields: [RANGE], focus: $("select", body),
    text: n ? `${n === total ? "Ce document est une numérisation" : n + (n > 1 ? " pages sont des images" : " page est une image")} sans texte. Pour obtenir du texte modifiable, annulez et lancez d'abord la reconnaissance de texte (OCR).` : "",
    submit: async ({ range }) => {
      const { to, mode } = value(), ext = { word: "docx", excel: "xlsx", powerpoint: "pptx", text: "txt" }[to];
      if (!ext) { const dir = await host.call("pickDir", {}); return dir ? { ...(await api("exportImages", { id: d.id, dir, format: to, dpi: +mode, range })), to } : false; }
      const file = await host.call("pickSave", { name: d.name.replace(/\.pdf$/i, "") + "." + ext, ext }); if (!file) return false;
      return { file, ...(to === "text" ? await api("exportText", { id: d.id, file, range }) : await api("exportOffice", { id: d.id, file, to, mode, range })), to };
    },
  });
  if (!r) return; const f = r.file || r.files[0], name = Object.fromEntries(KIND_OUT)[r.to];
  toast(r.files ? `${r.files.length} image${r.files.length > 1 ? "s créées" : " créée"}` : `${name.split(" (")[0]} : fichier créé${r.to === "excel" && !r.tables ? ". Aucun tableau reconnu, le texte a été placé dans les cellules" : r.turned ? ". Le texte incliné a été placé en fin de page" : r.ocr ? ". Relisez le texte reconnu par OCR" : ""}`, { action: "Afficher", run: () => host.call("reveal", f) });
}
/** Fenêtre d'impression avec aperçu. */
const PAPER = [["A4", "A4"], ["A3", "A3"], ["A5", "A5"], ["A6", "A6"], ["Letter", "Lettre US"], ["Legal", "Légal US"], ["Tabloid", "Tabloïd"], ["Executive", "Executive"], ["EnvDL", "Enveloppe DL"], ["EnvC5", "Enveloppe C5"]];
async function printDialog() {
  const d = cur, sel0 = pagesSel(), page = d.page || 0, [printers, saved] = await Promise.all([host.call("printers"), host.call("printPrefs", {})]);
  const I = {}, field = (k, label, i) => { I[k] = i; i.addEventListener("input", () => later()); return i.type === "checkbox" ? el("label", { className: "c" }, i, label) : el("label", { className: "f" }, el("span", { textContent: label }), i); };
  const pick = (k, label, options, v) => { const i = el("select"); for (const [a, b] of options) i.append(new Option(b, a, false, a === v)); return field(k, label, i); }, box = (k, label, v) => field(k, label, el("input", { type: "checkbox", checked: !!v })), text = (k, label, v, type = "text") => field(k, label, el("input", { type, value: v ?? "", ...(type === "number" ? { min: 1, max: 999 } : {}) }));
  const part = (t, ...k) => el("fieldset", {}, el("legend", { textContent: t }), ...k), row = (...k) => el("div", { className: "prow" }, ...k), names = host.mac ? printers.map((p) => [p.name, p.label]) : [["", "Imprimante par défaut"], ...printers.map((p) => [p.name, p.label])];
  const first = printers.some((p) => p.name === saved.printer) ? saved.printer : printers.find((p) => p.isDefault)?.name ?? names[0]?.[0];
  const left = el("div", { className: "popts" },
    part("Imprimante", row(pick("printer", "Imprimante", names, first), text("copies", "Copies", 1, "number")), row(pick("paper", "Papier", PAPER, saved.paper || "A4"), pick("tray", "Bac", [["", "Automatique"]], "")), row(pick("quality", "Qualité", [["normale", "Normale"], ["haute", "Haute"]], "normale"), el("div", { className: "pchk" }, box("collate", "Copies assemblées", true), box("gray", "Noir et blanc", saved.gray)))),
    part("Pages", row(pick("which", "Imprimer", [["tout", `Tout le document (${d.pages.length} p.)`], ["active", `Page active (${page + 1})`], ...(sel0.length > 1 ? [["choisies", `Pages sélectionnées (${sel0.length})`]] : []), ["plage", "Certaines pages…"]], "tout"), pick("subset", "Parmi elles", [["", "Toutes"], ["impaires", "Pages impaires"], ["paires", "Pages paires"]], "")), text("range", "Pages, par exemple : 1-3, 5, 8-", ""), box("reverse", "Ordre inverse", false)),
    part("Recto verso", row(pick("duplex", "Faces", [["", "Recto seul"], ["long", "Recto verso, bord long"], ["court", "Recto verso, bord court"]], saved.duplex ?? ""), pick("faces", "À imprimer", [["", "Toutes les faces"], ["rectos", "Rectos seulement"], ["versos", "Versos seulement"]], ""))),
    part("Mise en page", row(pick("mode", "Disposition", [["taille", "Une page par feuille"], ["plusieurs", "Plusieurs pages par feuille"], ["livret", "Livret à plier"], ["affiche", "Affiche sur plusieurs feuilles"]], "taille"), pick("orient", "Orientation", [["", "Automatique"], ["portrait", "Portrait"], ["paysage", "Paysage"]], "")),
      row(pick("size", "Taille", [["ajuster", "Ajuster à la feuille"], ["reelle", "Taille réelle"], ["reduire", "Réduire si trop grande"], ["echelle", "Échelle personnalisée"]], saved.size || "ajuster"), pick("per", "Pages par feuille", [["2", "2"], ["4", "4"], ["6", "6"], ["9", "9"], ["16", "16"]], "2"), pick("order", "Ordre", [["h", "En lignes"], ["v", "En colonnes"]], "h"), text("scale", "Échelle (%)", ""), text("overlap", "Recouvrement (mm)", "5")), el("div", { className: "pchk" }, box("border", "Cadre autour des pages", false), box("marks", "Repères de coupe", true))),
    part("Contenu", row(pick("what", "Imprimer", [["", "Document et commentaires"], ["document", "Document seul"], ["tampons", "Document et tampons"], ["champs", "Champs de formulaire seulement"]], ""), el("div", { className: "pchk" }, box("image", "Imprimer comme image", false)))));
  const img = el("img", { alt: "Aperçu de la feuille" }), info = el("p", { className: "hint", role: "status" }), num = el("span", {}), prev = el("button", { type: "button", textContent: "‹", ariaLabel: "Feuille précédente", onclick: () => { side--; draw(); } }), next = el("button", { type: "button", textContent: "›", ariaLabel: "Feuille suivante", onclick: () => { side++; draw(); } });
  const system = el("button", { type: "button", textContent: "Réglages de l'imprimante…", title: "Ouvre la fenêtre d'impression du système", onclick: async () => { system.disabled = true; try { const r = await send(true); if (r) $("#dlg form").requestSubmit(); } catch (x) { $("#dlg .err").textContent = x.message; } finally { system.disabled = false; } } });
  const body = el("div", { className: "prt" }, left, el("div", { className: "pprev" }, el("div", { className: "psheet" }, img), el("div", { className: "pnav" }, prev, num, next), info, system));
  let side = 0, t, turn = 0, sent = null, scaleOf = ""; const read = () => ({ ...Object.fromEntries(Object.entries(I).map(([k, i]) => [k, i.type === "checkbox" ? i.checked : i.value])), page, pages: sel0 }), printer = () => printers.find((p) => p.name === I.printer.value), hide = (k, v) => { I[k].closest("label").hidden = v; };
  const adapt = () => {
    const p = printer(), m = I.mode.value, keep = I.paper.value, tray = I.tray.value; const list = p?.papers?.length && PAPER.some(([k]) => p.papers.includes(k)) ? PAPER.filter(([k]) => p.papers.includes(k)) : PAPER; I.paper.replaceChildren(...list.map(([v, l]) => new Option(l, v, false, v === keep)));
    const trays = (p?.trays || []).filter((x) => !/^auto/i.test(x)); I.tray.replaceChildren(...[["", "Automatique"], ...trays.map((x) => [x, /^manual/i.test(x) ? "Alimentation manuelle" : x.replace(/^tray-?/i, "Bac ")])].map(([v, l]) => new Option(l, v, false, v === tray))); hide("tray", !trays.length);
    const no = p?.known && !p.duplex; for (const o of I.duplex.options) o.disabled = !!no && !!o.value; if (no) I.duplex.value = ""; I.duplex.title = no ? "Cette imprimante ne fait pas le recto verso seule : imprimez les rectos, retournez les feuilles, puis imprimez les versos." : "";
    hide("range", I.which.value !== "plage"); hide("size", m !== "taille"); hide("per", m !== "plusieurs"); hide("order", m !== "plusieurs"); hide("border", m !== "plusieurs"); hide("orient", m === "livret"); hide("scale", !(m === "affiche" || (m === "taille" && I.size.value === "echelle"))); hide("overlap", m !== "affiche"); hide("duplex", m === "affiche"); hide("faces", m === "affiche"); hide("marks", m !== "affiche"); hide("image", !host.mac); hide("collate", !(+I.copies.value > 1));
    const kind = m === "affiche" ? "200" : "100"; if (scaleOf !== kind) { scaleOf = kind; I.scale.value = kind; }
  };
  const later = () => { adapt(); clearTimeout(t); t = setTimeout(draw, 160); }, draw = async () => {
    const n = ++turn; let r; try { r = await api("printPreview", { id: d.id, o: read(), side, width: 620 }); } catch (x) { if (n === turn) { img.hidden = true; num.textContent = ""; prev.disabled = next.disabled = true; info.className = "err"; info.textContent = x.message; } return; } if (n !== turn) return;
    side = r.side; img.hidden = false; img.src = r.png; prev.disabled = side === 0; next.disabled = side >= r.sides - 1; num.textContent = r.duplex ? `Feuille ${(side >> 1) + 1}, ${side % 2 ? "verso" : "recto"}` : `Feuille ${side + 1} sur ${r.sides}`; const c = Math.max(1, +I.copies.value || 1), total = r.papers * c;
    info.className = "hint"; info.textContent = `${total} feuille${total > 1 ? "s" : ""} de papier${c > 1 ? ` pour ${c} copies` : ""}${r.zoom ? `, échelle ${Math.round(r.zoom * 100)} %` : ""}` + (I.mode.value === "livret" && !r.duplex && !I.faces.value ? ". Un livret s'imprime en recto verso." : "");
  };
  const send = async (sys) => { const o = read(), r = await host.call("print", { id: d.id, o, printer: printer() && { name: printer().name, label: printer().label }, system: !!sys }); if (!r.ok) throw new Error(r.error); if (r.value) { sent = r.value; await host.call("printPrefs", { save: { printer: o.printer, paper: o.paper, duplex: o.duplex, gray: o.gray, size: o.size } }); } return r.value; };
  adapt(); draw();
  const r = await form({ title: "Imprimer", wide: true, body, ok: "Imprimer", focus: I.copies, submit: async () => { if (sent) return sent; if (host.mac && !printers.length) throw new Error("Aucune imprimante n'est installée sur ce Mac."); return (await send(false)) || false; } });
  clearTimeout(t); turn++; if (r) toast(r.printer ? `Envoyé à ${r.printer} : ${r.papers} feuille${r.papers > 1 ? "s" : ""}` : "Document envoyé à l'imprimante");
}
/** Copie PDF/A pour l'archivage. */
async function pdfaDialog() {
  const d = cur, n = (await api("attachments", { id: d.id })).length;
  const x = await form({ title: "Copie PDF/A pour l'archivage", text: "Le PDF/A garde tout ce qu'il faut pour rester lisible dans des dizaines d'années : polices et couleurs incluses, aucun contenu externe. L'original n'est pas modifié. La copie ne contient plus de mot de passe, et les champs et annotations deviennent du contenu fixe." + (d.signed ? " Les signatures électroniques ne seront plus vérifiables dans la copie : gardez aussi l'original signé." : ""), ok: "Créer la copie…",
    fields: n ? [{ k: "keep", type: "checkbox", value: true, label: `Garder ${n > 1 ? `les ${n} pièces jointes` : "la pièce jointe"} (PDF/A-3)` }] : [],
    submit: async ({ keep }) => { const file = await host.call("pickSave", { name: stem() + " - PDFA.pdf" }); return file ? api("toPdfa", { id: d.id, file, keep: !!keep }) : false; } });
  if (!x) return; const list = (l) => l.slice(0, 5).join(", ") + (l.length > 5 ? "…" : "");
  toast(`Copie PDF/A-${x.level} créée` + (x.differ?.length ? `. Vérifiez la page ${list(x.differ)} : l'aspect a un peu changé` : x.replaced?.length ? `. Police absente du PDF, remplacée par une police proche : ${list(x.replaced)}` : ""), { action: "Afficher", run: () => host.call("reveal", x.file) });
}

// ---- factures électroniques
const TAXES = [["20", "20 %"], ["10", "10 %"], ["5.5", "5,5 %"], ["2.1", "2,1 %"], ["8.5", "8,5 % (outre-mer)"], ["franchise", "Franchise (art. 293 B)"], ["autoliquidation", "Autoliquidation"], ["intracom", "Livraison intra-UE"], ["export", "Export hors UE"]];
const UNIT = [["C62", "unité"], ["HUR", "heure"], ["DAY", "jour"], ["MON", "mois"], ["LS", "forfait"], ["KGM", "kg"], ["MTR", "m"], ["MTK", "m²"], ["MTQ", "m³"], ["LTR", "litre"], ["KMT", "km"]];
const euro = (v) => Number(v).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "\u00a0€";
async function facturxDialog(d) {
  const [saved, g] = await Promise.all([host.call("invoiceSeller", {}), d ? api("guessInvoice", { id: d.id }) : { lines: [] }]), today = new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  const mine = saved?.siret?.replace(/\s/g, ""), ids = g.sirets || [], sid = mine || ids[0] || "", other = ids.find((x) => x !== sid && x.slice(0, 9) !== sid.slice(0, 9)) || "", vat = (id) => (g.vats || []).find((v) => id && v.slice(4) === id.slice(0, 9)) || "";
  const I = {}, input = (k, label, value = "", o = {}) => { const i = o.options ? el("select") : el("input", { type: o.type || "text", value, placeholder: o.placeholder || "" }); if (o.options) o.options.forEach(([v, l]) => i.append(new Option(l, v, false, v === value))); I[k] = i; return el("label", { className: "f" + (o.big ? " big" : "") }, el("span", { textContent: label }), i); };
  const grid = (...k) => el("div", { className: "fgrid" }, ...k), part = (t, ...k) => el("fieldset", {}, el("legend", { textContent: t }), ...k);
  const lines = el("div", { className: "flines" }), sum = el("div", { className: "ftot", role: "status" }), rows = [];
  const addLine = (l = {}) => {
    const cell = (k, label, v, options) => { const i = options ? el("select", { ariaLabel: label }) : el("input", { type: "text", ariaLabel: label, placeholder: label, value: v ?? "" }); options?.forEach(([a, b]) => i.append(new Option(b, a, false, a === v))); i.oninput = later; return [k, i]; };
    const w = Object.fromEntries([cell("name", "Désignation", l.name), cell("qty", "Quantité", l.qty ?? "1"), cell("unit", "Unité", l.unit || "C62", UNIT), cell("price", "Prix HT", l.price), cell("tax", "TVA", l.tax || rows.at(-1)?.w.tax.value || g.tax || "20", TAXES)]), net = el("output", {}), row = { w, net };
    const box = el("div", { className: "fline" }, ...Object.values(w), net, el("button", { type: "button", title: "Retirer cette ligne", ariaLabel: "Retirer cette ligne", textContent: "×", onclick: () => { if (rows.length < 2) return; rows.splice(rows.indexOf(row), 1); box.remove(); later(); } })); rows.push(row); lines.append(box); return w.name;
  };
  const read = () => rows.map(({ w }) => Object.fromEntries(Object.entries(w).map(([k, i]) => [k, i.value.trim()])));
  let t, turn = 0; const later = () => { clearTimeout(t); t = setTimeout(count, 180); }, count = async () => { const n = ++turn; let x = null, why = ""; try { x = await api("invoiceTotals", { lines: read(), paid: I.paid.value }); } catch (e) { why = e.message; } if (n !== turn) return; rows.forEach((r, i) => (r.net.textContent = x ? euro(x.lines[i]) : "")); sum.className = "ftot" + (x ? "" : " wait"); sum.replaceChildren(...(x ? [el("span", { textContent: "HT " + euro(x.ht) }), el("span", { textContent: "TVA " + euro(x.vat) }), el("b", { textContent: "TTC " + euro(x.ttc) }), ...(x.due !== x.ttc ? [el("span", { textContent: "Reste à payer " + euro(x.due) })] : []), ...(g.ttc && Math.abs(g.ttc - x.ttc) > 0.004 ? [el("em", { textContent: "Total lu dans le PDF : " + euro(g.ttc) })] : [])] : [el("span", { textContent: why })])); };
  const body = el("div", { className: "inv" },
    part("Facture", grid(input("type", "Type", g.type || "380", { options: [["380", "Facture"], ["381", "Avoir"]] }), input("number", "Numéro", g.number), input("date", "Date", g.date || today, { type: "date" }), input("due", "Échéance", g.due, { type: "date" }), input("nature", "Objet", saved?.nature || "S", { options: [["S", "Services"], ["B", "Biens"], ["M", "Biens et services"]] }), input("delivery", "Date de livraison", "", { type: "date" }), input("previous", "N° de la facture d'origine", "", { big: true }), input("previousDate", "Date de la facture d'origine", "", { type: "date" }))),
    part("Vendeur", grid(input("s.name", "Nom", saved?.name, { big: true }), input("s.siret", "SIRET ou SIREN", saved?.siret || sid), input("s.vat", "N° de TVA", saved?.vat || vat(sid)), input("s.street", "Rue", saved?.street, { big: true }), input("s.zip", "Code postal", saved?.zip), input("s.city", "Ville", saved?.city), input("s.endpoint", "Adresse de facturation électronique", saved?.endpoint, { big: true, placeholder: "Vide : le SIREN" }))),
    part("Client", grid(input("b.kind", "Client", "fr", { options: [["fr", "Entreprise en France"], ["etranger", "Entreprise à l'étranger"], ["particulier", "Particulier"]] }), input("b.name", "Nom", "", { big: true }), input("b.siret", "SIRET ou SIREN", other), input("b.vat", "N° de TVA", vat(other)), input("b.street", "Rue", "", { big: true }), input("b.zip", "Code postal"), input("b.city", "Ville"), input("b.country", "Pays (2 lettres)", "FR"), input("b.email", "Adresse e-mail", "", { big: true }), input("b.endpoint", "Adresse de facturation électronique", "", { big: true, placeholder: "Vide : le SIREN" }))),
    part("Lignes", lines, el("button", { type: "button", textContent: "Ajouter une ligne", onclick: () => { addLine().focus(); later(); } }), sum),
    part("Paiement", grid(input("iban", "IBAN", g.iban || saved?.iban, { big: true }), input("bic", "BIC", g.bic || saved?.bic), input("paid", "Déjà payé (TTC)"), input("terms", "Conditions de paiement", saved?.terms, { big: true, placeholder: "Exemple : à 30 jours" }), input("order", "N° de commande du client"), input("free", "Remarque", "", { big: true }))),
    el("p", { className: "hint", textContent: d ? "Les mentions légales obligatoires (retard de paiement, indemnité de 40 €, escompte) sont ajoutées aux données avec les formules habituelles. Vérifiez qu'elles correspondent à celles de votre PDF." : "Les mentions légales obligatoires (retard de paiement, indemnité de 40 €, escompte) sont ajoutées avec les formules habituelles." }));
  const hide = (k, v) => { I[k].closest("label").hidden = v; }, adapt = () => { const c = I.type.value === "381", k = I["b.kind"].value; hide("previous", !c); hide("previousDate", !c); hide("b.siret", k !== "fr"); hide("b.endpoint", k !== "fr"); hide("b.email", k === "fr"); hide("b.country", k === "fr"); hide("b.vat", k === "particulier"); };
  I.type.onchange = I["b.kind"].onchange = adapt; I.paid.oninput = later; adapt(); (g.lines.length ? g.lines : [{}]).forEach(addLine); count();
  const group = (p) => Object.fromEntries(Object.keys(I).filter((k) => k.startsWith(p)).map((k) => [k.slice(2), I[k].value.trim()])), v = (k) => I[k].value.trim();
  const out = await form({ title: "Facture électronique Factur-X", wide: true, body, ok: "Créer la facture…", focus: I.number,
    text: d ? (g.text ? "Vos données sont ajoutées à une copie du PDF ouvert. Ce qui a pu être lu est prérempli : relisez chaque champ." : "Vos données sont ajoutées à une copie du PDF ouvert. Ce PDF n'a pas de texte lisible : rien n'a pu être prérempli.") : "L'application fabrique la page de la facture et y joint les données.",
    submit: async () => {
      const data = { seller: group("s."), buyer: group("b."), lines: read() }; for (const k of ["type", "number", "date", "due", "nature", "delivery", "previous", "previousDate", "iban", "bic", "paid", "terms", "order", "free"]) data[k] = v(k); if (data.type !== "381") data.previous = data.previousDate = "";
      await api("invoiceCheck", { data }); const file = await host.call("pickSave", { name: `${data.type === "381" ? "Avoir" : "Facture"} ${data.number.replace(/[\\/:*?"<>|]/g, "-")}.pdf` }); if (!file) return false;
      const make = async (sure) => { if (d) return api("facturx", { id: d.id, data, file, sure }); const x = await host.call("invoiceNew", { data, file }); if (!x.ok) throw new Error(x.error); return x.value; };
      let x = await make(); if (x.ask) { if (!(await ask("Les données ne correspondent pas au PDF", x.ask, "Créer quand même"))) return false; x = await make(true); }
      await host.call("invoiceSeller", { save: { ...data.seller, iban: data.iban, bic: data.bic, terms: data.terms, nature: data.nature } }); return x;
    } });
  if (!out) return; await openFile(out.file); toast("Facture Factur-X créée. Pour la transmettre, déposez-la sur votre plateforme agréée.", { action: "Afficher", run: () => host.call("reveal", out.file) });
}
/** Données d'une facture électronique reçue. */
async function invoiceDialog() {
  const d = cur, v = await api("readInvoice", { id: d.id }), m = (x) => (x === "" ? "" : v.currency === "EUR" ? euro(x) : `${Number(x).toLocaleString("fr-FR", { minimumFractionDigits: 2 })} ${v.currency}`), who = (t, p) => el("div", {}, el("small", { textContent: t }), ...(p ? [el("b", { textContent: p.name }), ...[p.address, p.id && "N° " + p.id, p.vat && "TVA " + p.vat].filter(Boolean).map((x) => el("span", { textContent: x }))] : [el("span", { textContent: "Non indiqué" })]));
  const units = Object.fromEntries(UNIT), num = (x) => (x === "" ? "" : Number(x).toLocaleString("fr-FR", { maximumFractionDigits: 6 })), tr = (tag, c) => el("tr", {}, ...c.map((x) => el(tag, { textContent: x })));
  const body = el("div", { className: "inv" }, el("p", { className: v.checks.length ? "err" : "hint", textContent: v.checks.length ? v.checks.join(" ") : "Les totaux des données sont cohérents entre eux. Comparez-les à la page : seules les données sont lues par les logiciels comptables." }), el("div", { className: "who" }, who("Vendeur", v.seller), who("Client", v.buyer)),
    ...(v.lines.length ? [el("div", { className: "ftable" }, el("table", {}, tr("th", ["Désignation", "Quantité", "Prix HT", "TVA", "Total HT"]), ...v.lines.slice(0, 500).map((l) => tr("td", [l.name, `${num(l.qty)} ${units[l.unit] || ""}${Math.abs(l.qty) >= 2 && ["C62", "HUR", "DAY", "LTR", "LS"].includes(l.unit) ? "s" : ""}`.trim(), m(l.price), l.rate === "" ? "" : num(l.rate) + " %", m(l.net)]))))] : []),
    el("div", { className: "ftot" }, el("span", { textContent: "HT " + m(v.ht) }), el("span", { textContent: "TVA " + m(v.vat) }), el("b", { textContent: "TTC " + m(v.ttc) }), el("span", { textContent: "À payer " + m(v.due$) })), ...(v.iban ? [el("p", { className: "hint", textContent: "IBAN indiqué : " + v.iban.replace(/(.{4})(?=.)/g, "$1 ") + ". Avant de payer, vérifiez-le auprès du vendeur s'il est nouveau." })] : []));
  const save = await form({ title: `${v.type === "381" ? "Avoir" : "Facture"} ${v.number}`, wide: true, body, cancel: "Fermer", ok: "Enregistrer les données…", text: [v.date && "Du " + v.date, v.due && "échéance " + v.due, v.level && "profil " + v.level].filter(Boolean).join(", "), submit: async () => { const file = await host.call("pickSave", { name: stem() + ".xml", ext: "xml" }); if (!file) return false; await api("saveInvoiceXml", { id: d.id, file }); return { file }; } });
  if (save) toast("Données enregistrées", { action: "Afficher", run: () => host.call("reveal", save.file) });
}
/** Conversion de plusieurs fichiers à la suite. */
async function batchDialog() {
  const files = await host.call("pickFiles", { title: "Choisir les fichiers à convertir" }); if (!files.length) return;
  const [body, value] = kindPicker([["pdf", "PDF"], ...KIND_OUT], files.every((f) => /\.pdf$/i.test(f)) ? "word" : "pdf");
  const v = await form({ title: `Convertir ${files.length} fichier${files.length > 1 ? "s" : ""}`, text: "Les originaux ne sont pas modifiés. Les résultats vont dans le dossier de votre choix.", body, ok: "Choisir le dossier…", submit: async () => { const dir = await host.call("pickDir", {}); return dir ? { dir, ...value() } : false; } }); if (!v) return;
  const bar = el("progress", { max: files.length, value: 0 }), msg = el("p", { role: "status" }), log = el("ul", { className: "log" }), stopb = el("button", { type: "button", textContent: "Arrêter", onclick: () => (stop = true) }), dlg = $("#dlg"); let stop = false, ok = 0, first = null;
  dlg.className = ""; dlg.replaceChildren(el("form", {}, el("h2", { textContent: "Conversion en cours" }), msg, bar, log, el("div", { className: "btns" }, stopb))); dlg.oncancel = (e) => { e.preventDefault(); stop = true; }; dlg.showModal();
  for (const [i, f] of files.entries()) { if (stop) break; msg.textContent = `${base(f)} (${i + 1} sur ${files.length})`; try { const r = await api("batchOne", { file: f, ...v }); ok++; first ??= r.files[0]; } catch (e) { log.append(el("li", { textContent: `${base(f)} : ${e.message}` })); } bar.value = i + 1; }
  const end = () => { dlg.oncancel = null; dlg.close(); dlg.replaceChildren(); }; if (!log.children.length) end(); else { $("h2", dlg).textContent = "Conversion terminée"; msg.textContent = `${ok} réussi${ok > 1 ? "s" : ""}, ${log.children.length} en échec :`; stopb.textContent = "Fermer"; await new Promise((r) => { stopb.onclick = r; dlg.oncancel = (e) => { e.preventDefault(); r(); }; }); end(); }
  if (ok) toast(`${ok} fichier${ok > 1 ? "s convertis" : " converti"}`, { action: "Afficher", run: () => host.call("reveal", first) });
}

const STAMPS = [["Approuvé", "#157a3c", 1], ["Payé", "#157a3c", 1], ["Reçu", "#1d4ed8", 1], ["Copie", "#1d4ed8", 1], ["Brouillon", "#b45309", 1], ["À signer", "#b45309", 1], ["Urgent", "#b42318", 1], ["Confidentiel", "#b42318", 1], ["Refusé", "#b42318", 1], ["Annulé", "#b42318", 1], ["Personnalisé…", null, 0]];
function makeStamp() {
  const [t, c, fixed] = STAMPS[opt.stamp || 0], text = (fixed ? t : opt.stampText?.trim() || "Tampon").toUpperCase(), color = c || opt.color, day = opt.stampDate ? new Date().toLocaleDateString("fr-FR") : "", o = el("canvas"), g = o.getContext("2d"), F = '700 110px "Helvetica Neue",Arial,sans-serif';
  g.font = F; const w = Math.max(320, Math.ceil(g.measureText(text).width) + 130), h = day ? 260 : 200; o.width = w; o.height = h; g.strokeStyle = g.fillStyle = color; g.lineWidth = 12; g.beginPath(); g.roundRect(8, 8, w - 16, h - 16, 26); g.stroke(); g.lineWidth = 4; g.beginPath(); g.roundRect(24, 24, w - 48, h - 48, 16); g.stroke();
  g.textAlign = "center"; g.textBaseline = "middle"; g.font = F; g.fillText(text, w / 2, 106); if (day) { g.font = '500 56px "Helvetica Neue",Arial,sans-serif'; g.fillText(day, w / 2, 198); }
  return { data: o.toDataURL("image/png").split(",")[1], w, h };
}
const linkDialog = guard(async (page, rect, old) => {
  const id = cur.id, n = cur.pages.length, del = old && el("button", { type: "button", textContent: "Supprimer ce lien", onclick: () => { gone = true; $("#dlg form").requestSubmit(); } }); let gone = false;
  const r = await form({ title: old ? "Modifier le lien" : "Nouveau lien", body: del ? el("div", {}, del) : undefined, fields: [{ k: "uri", label: "Adresse web ou e-mail", value: old?.uri || "", placeholder: "www.exemple.fr" }, { k: "to", type: "number", label: `Ou numéro de page (1 à ${n})`, value: old?.page != null ? old.page + 1 : "", min: 1, max: n }], ok: old ? "Modifier" : "Créer", submit: async (v) => {
    if (!gone && !v.uri.trim() && !v.to) throw new Error("Indiquez une adresse ou un numéro de page.");
    if (!gone) await api("addLink", { id, page, rect: rect || old.rect, ...(v.uri.trim() ? { uri: v.uri } : { target: +v.to - 1 }) }); if (old) await api("deleteLink", { id, page, index: old.index }); return true; } });
  if (r) await refresh();
});
const cropDialog = guard(async (page, v = {}) => {
  const id = cur.id, F = (k, label) => ({ k, type: "number", label: label + " (mm)", value: v[k] || 0, min: 0, half: true });
  const r = await form({ title: "Recadrer", text: "Le contenu hors du cadre est masqué, pas supprimé. Pour le supprimer vraiment, utilisez le caviardage.", fields: [F("left", "Gauche"), F("right", "Droite"), F("top", "Haut"), F("bottom", "Bas"), { ...RANGE, value: page == null ? "" : String(page + 1) }], ok: "Recadrer", submit: (x) => api("crop", { id, range: x.range, left: +x.left, right: +x.right, top: +x.top, bottom: +x.bottom }).then(() => true) });
  if (r) { await refresh(); buildThumbs(); await setTool("select"); }
});
async function attachDialog() {
  const d = cur, box = el("div", { className: "list" }), size = (n) => (n > 1e6 ? (n / 1e6).toFixed(1).replace(".", ",") + " Mo" : Math.max(1, Math.round(n / 1000)) + " ko"), err = el("p", { className: "err", role: "alert" }), safe = (fn) => async () => { err.textContent = ""; try { await fn(); await draw(); } catch (e) { err.textContent = e.message; } };
  const draw = async () => { const l = await api("attachments", { id: d.id }); box.replaceChildren(...(l.length ? l.map((a) => el("div", { className: "item" }, el("b", { textContent: a.name }), el("small", { textContent: size(a.size) }), el("span", { className: "grow" }), el("button", { type: "button", textContent: "Enregistrer…", onclick: safe(async () => { const ext = (a.name.match(/\.(\w+)$/) || [])[1], file = await host.call("pickSave", { name: a.name.replace(/[\\/:*?"<>|]/g, "_"), ext: ext || "*" }); if (file) await api("saveAttachment", { id: d.id, key: a.key, file }); }) }), ...(d.readOnly ? [] : [el("button", { type: "button", textContent: "Supprimer", onclick: safe(() => api("detach", { id: d.id, key: a.key })) })]))) : [el("p", { className: "empty", textContent: "Aucune pièce jointe" })])); }; await draw();
  await form({ title: "Pièces jointes", text: "Des fichiers de toute sorte peuvent voyager à l'intérieur du PDF. N'ouvrez que ceux dont vous connaissez l'origine.", wide: true, cancel: false, ok: "Fermer", body: el("div", {}, box, err, ...(d.readOnly ? [] : [el("button", { type: "button", textContent: "Ajouter des fichiers…", onclick: safe(async () => { const files = await host.call("pickFiles", { any: true }); if (files.length) await api("attach", { id: d.id, files }); }) })])) }); await refresh(d);
}
async function findRedactDialog() {
  const id = cur.id, r = await form({ title: "Rechercher et caviarder", text: "Les passages trouvés sont encadrés. Vérifiez-les, puis cliquez sur Appliquer pour les supprimer définitivement.", fields: [{ k: "words", type: "textarea", label: "Mots ou phrases, un par ligne (facultatif)" }, { k: "email", type: "checkbox", label: "Adresses e-mail" }, { k: "phone", type: "checkbox", label: "Numéros de téléphone français" }, { k: "iban", type: "checkbox", label: "IBAN" }, { k: "card", type: "checkbox", label: "Numéros de carte bancaire" }, { k: "ssn", type: "checkbox", label: "Numéros de sécurité sociale" }, RANGE], ok: "Rechercher", submit: (v) => api("markPrivate", { id, words: v.words, range: v.range, kinds: ["email", "phone", "iban", "card", "ssn"].filter((k) => v[k]) }) });
  if (r) { await refresh(); await setTool("redact"); toast(`${r.count} passage${r.count > 1 ? "s encadrés" : " encadré"}. Relisez avant d'appliquer : une donnée écrite autrement peut avoir échappé à la recherche.`); }
}
async function cleanDialog() {
  const id = cur.id, h = await api("hiddenInfo", { id }), L = { meta: "Auteur, titre et autres propriétés", files: "Pièces jointes", scripts: "Programmes et actions automatiques", comments: "Commentaires et annotations", other: "Données internes d'autres logiciels" }, keys = Object.keys(L).filter((k) => h[k]);
  if (!keys.length) return toast("Aucune information cachée trouvée dans ce document." + (h.layers ? " Il contient des calques masqués : aplatissez-le pour les retirer." : ""));
  const v = await form({ title: "Supprimer les informations cachées", text: "À faire avant d'envoyer un document à l'extérieur." + (h.layers ? " Ce document contient aussi des calques masqués, qui ne sont pas retirés ici." : ""), fields: keys.map((k) => ({ k, type: "checkbox", label: `${L[k]} (${h[k]})`, value: true })), ok: "Supprimer" }); if (!v) return;
  sel = null; const kinds = keys.filter((k) => v[k]); if (kinds.length && (await api("cleanHidden", { id, kinds }).then(() => true))) { await refresh(); toast("Informations supprimées. Enregistrez pour finaliser."); }
}

async function ocrDialog() {
  const d = cur, id = d.id;
  const v = await form({ title: "Reconnaître le texte", text: "Rend un document scanné cherchable et copiable, sans changer son aspect. Tout se passe sur cet ordinateur. Les pages qui contiennent déjà du texte sont ignorées.", ok: "Reconnaître",
    fields: [{ k: "langs", type: "select", label: "Langue du document", options: [["fra", "Français"], ["eng", "Anglais"], ["fra+eng", "Français et anglais mélangés"]] }, RANGE],
    submit: async (x) => { const r = await api("ocrPages", { id, range: x.range }); if (!r.pages.length) throw new Error("Ces pages contiennent déjà du texte."); return { ...x, ...r }; } });
  if (!v) return;
  const dlg = $("#dlg"), n = v.pages.length, bar = el("progress", { max: n, value: 0 }), msg = el("p", { role: "status" });
  let stop = false;
  const cancel = () => { stop = true; host.call("ocrStop"); };
  dlg.className = ""; dlg.replaceChildren(el("form", {}, el("h2", { textContent: "Reconnaissance en cours" }), msg, bar, el("div", { className: "btns" }, el("button", { type: "button", textContent: "Annuler", onclick: cancel }))));
  dlg.oncancel = (e) => { e.preventDefault(); cancel(); };
  dlg.showModal();
  const results = [];
  try {
    for (const page of v.pages) {
      msg.textContent = `Page ${page + 1} (${results.length + 1} sur ${n})`;
      const r = await host.call("ocrPage", { id, page, langs: v.langs });
      if (stop) return;
      if (!r.ok) throw new Error(r.error);
      results.push({ page, lines: r.value });
      bar.value = results.length;
    }
  } finally { dlg.oncancel = null; dlg.close(); dlg.replaceChildren(); host.call("ocrStop"); }
  const r = await api("ocrApply", { id, results });
  await refresh(d);
  toast(r.words ? `${r.words.toLocaleString("fr-FR")} mots reconnus sur ${n} page${n > 1 ? "s" : ""}. Relisez les passages importants.` : "Aucun texte reconnu. Si la page est de travers, pivotez-la puis réessayez.");
}

// ---------------------------------------------------------------- comparaison

const DIFF = { mod: "Modifié", add: "Ajouté", del: "Supprimé", move: "Déplacé", style: "Mise en forme", image: "Image" };
let closeCompare = () => {};

/** Choix des deux documents : onglets ouverts ou fichiers. */
async function compareDialog() {
  const names = docs.map((d) => ({ d, name: d.name + (d.dirty ? " (modifié, non enregistré)" : "") }));
  const pickd = [names[0] || null, names[1] || null];
  if (docs.length > 1 && cur && !pickd.some((p) => p.d === cur)) pickd[1] = names.find((n) => n.d === cur);
  const box = el("div", { className: "cmpick" });
  const draw = () => box.replaceChildren(...["Original", "Nouvelle version"].map((label, i) => {
    const s = el("select", { "aria-label": label, onchange: guard(async (e) => {
      const v = e.target.value;
      if (v === "file") { const [f] = await host.call("pickFiles", { multi: false, title: label }); if (f) pickd[i] = names.find((n) => n.d?.file === f) || { file: f, name: base(f) }; }
      else pickd[i] = names[+v] || null;
      draw();
    }) });
    if (!pickd[i]) s.append(new Option("Choisir…", "", true, true));
    names.forEach((n, k) => s.append(new Option(n.name, k, false, n === pickd[i])));
    if (pickd[i]?.file) s.append(new Option(pickd[i].name, "same", false, true));
    s.append(new Option("Choisir un fichier…", "file"));
    return el("label", { className: "f" }, el("span", { textContent: label }), s);
  }), el("button", { type: "button", textContent: "Inverser", onclick: () => { pickd.reverse(); draw(); } }));
  draw();
  const go = await form({ title: "Comparer deux documents", text: "Trouve les textes ajoutés, supprimés, modifiés ou déplacés, les changements de mise en forme et d'image.", body: box, ok: "Comparer", submit: () => {
    if (!pickd[0] || !pickd[1]) throw new Error("Choisissez les deux documents.");
    if (pickd[0] === pickd[1] || (pickd[0].file && pickd[0].file === pickd[1].file)) throw new Error("Choisissez deux documents différents.");
    return true;
  } });
  if (!go) return;
  const temp = [], pair = [];
  const drop = () => { for (const id of temp.splice(0)) api("close", { id }).catch(() => {}); };
  try {
    for (const p of pickd) {
      if (p.d) { pair.push(p.d); continue; }
      const info = await withPassword(p.file, (password) => api("open", { file: p.file, password }));
      if (!info) return drop();
      temp.push(info.id); pair.push(info);
    }
    await compareView(pair, drop);
  } catch (e) { closeCompare(); drop(); throw e; }
}

async function compareView([a, b], done) {
  const dlg = $("#cmp"), msg = el("span", { className: "hint", role: "status", textContent: "Comparaison en cours…" }), scroll = el("div", { className: "cmpages", tabIndex: 0, "aria-label": "Pages côte à côte" }), list = el("div", { className: "cmplist" }), filters = el("div", { className: "cmpfilters" });
  const btn = (t, title, fn) => el("button", { textContent: t, title, "aria-label": title, onclick: fn });
  let live = true, zoomC = 1, data = null, all = [], view = [], at = -1, ready = false;
  const hidden = new Set(), ids = [a.id, b.id];
  const prev = btn("‹", "Différence précédente", () => go(at - 1)), next = btn("›", "Différence suivante", () => go(at + 1)), count = el("b"), zoomOut = btn("−", "Zoom arrière", () => size(zoomC / 1.25)), zoomIn = btn("+", "Zoom avant", () => size(zoomC * 1.25));
  const report = el("button", { textContent: "Créer un rapport PDF", disabled: true, onclick: async () => {
    report.disabled = true; msg.textContent = "Création du rapport…";
    try { const info = await api("compareReport", { changes: view.map(({ row, node, ...c }) => c) }); closeCompare(); await addDoc(info); toast("Rapport créé. Enregistrez-le pour le garder."); }
    catch (e) { msg.textContent = e.message; report.disabled = false; }
  } });
  const end = (closeCompare = () => { if (!live) return; live = false; closeCompare = () => {}; removeEventListener("resize", layout); dlg.close(); dlg.replaceChildren(); api("compareEnd", {}).catch(() => {}); done(); });
  dlg.oncancel = (e) => { e.preventDefault(); end(); };
  dlg.replaceChildren(el("header", {}, el("strong", { textContent: "Comparaison" }), msg, el("span", { className: "grow" }), zoomOut, zoomIn, prev, count, next, report, el("button", { className: "primary", textContent: "Fermer", onclick: end })),
    el("div", { className: "cmpnames" }, el("div", {}, "Original : ", el("b", { textContent: a.name, title: a.name })), el("div", {}, "Nouvelle version : ", el("b", { textContent: b.name, title: b.name }))),
    el("div", { className: "cmpbody" }, scroll, el("aside", {}, filters, list)));
  dlg.showModal(); scroll.focus();

  // Une rangée par paire de pages : les deux documents défilent ensemble.
  let unit = 1, rows = [];
  function layout() {
    if (!live || !data) return;
    const keep = scroll.scrollTop / (scroll.scrollHeight || 1), max = Math.max(...data.sizes.flat().map((p) => p.w));
    unit = (Math.max(300, (scroll.clientWidth - 54) / 2) * zoomC) / max;
    for (const n of scroll.querySelectorAll(".cmpg")) { const p = data.sizes[n.dataset.s][n.dataset.p]; n.style.width = px(p.w * unit); n.style.height = px(p.h * unit); }
    for (const c of scroll.querySelectorAll(".cmside")) c.style.width = px(max * unit);
    scroll.scrollTop = keep * scroll.scrollHeight;
    paintC();
  }
  function size(z) { zoomC = Math.min(4, Math.max(0.5, z)); layout(); }
  let busy = false, more = false;
  async function paintC() {
    if (busy) { more = true; return; }
    busy = true;
    try {
      do {
        more = false;
        const box = scroll.getBoundingClientRect(), scale = unit * devicePixelRatio;
        for (const n of scroll.querySelectorAll(".cmpg")) {
          const r = n.getBoundingClientRect(), near = r.bottom > box.top - 400 && r.top < box.bottom + 400;
          if (!near) { if (n.dataset.key) { n.querySelector("canvas")?.remove(); delete n.dataset.key; } continue; }
          const key = scale.toFixed(3); if (n.dataset.key === key) continue;
          const img = await api("render", { id: ids[n.dataset.s], page: +n.dataset.p, scale });
          if (!live) return;
          putCanvas(n, img, key);
          if (more) break;
        }
      } while (more);
    } catch (e) { if (live) msg.textContent = e.message; } finally { busy = false; }
  }
  scroll.onscroll = () => paintC();

  function marks() {
    for (const n of scroll.querySelectorAll(".cmk")) n.remove();
    view.forEach((c, i) => [c.a, c.b].forEach((zs, s) => { for (const z of zs) {
      const n = scroll.querySelector(`.cmpg[data-s="${s}"][data-p="${z.page}"]`), p = data.sizes[s][z.page]; if (!n) continue;
      const pc = (v, t) => (100 * v) / t + "%";
      n.append(el("div", { className: `cmk k-${c.type}` + (i === at ? " now" : ""), title: DIFF[c.type] + (c.note ? " : " + c.note : ""), data: { i }, style: { left: pc(z.r[0], p.w), top: pc(z.r[1], p.h), width: pc(z.r[2] - z.r[0], p.w), height: pc(z.r[3] - z.r[1], p.h) }, onclick: () => go(i, false) }));
    } }));
  }
  function go(i, move = true) {
    if (!view.length) return;
    at = (i + view.length) % view.length;
    for (const n of scroll.querySelectorAll(".cmk")) n.classList.toggle("now", +n.dataset.i === at);
    [...list.querySelectorAll("button")].forEach((n, k) => { n.classList.toggle("on", k === at); n.setAttribute("aria-current", k === at); if (k === at) n.scrollIntoView({ block: "nearest" }); });
    count.textContent = `${at + 1} / ${view.length}`;
    if (!move) return;
    const c = view[at], s = c.b.length ? 1 : 0, z = (s ? c.b : c.a)[0], n = scroll.querySelector(`.cmpg[data-s="${s}"][data-p="${z.page}"]`);
    if (n) { const top = n.getBoundingClientRect().top - scroll.getBoundingClientRect().top + scroll.scrollTop, x = n.offsetLeft + z.r[0] * unit; scroll.scrollTo({ top: top + z.r[1] * unit - scroll.clientHeight / 3, left: zoomC > 1 ? x - 60 : 0 }); }
  }
  function draw() {
    const now = view[at];
    all.sort((x, y) => x.row - y.row || (x.b[0] || x.a[0]).r[1] - (y.b[0] || y.a[0]).r[1]);
    view = all.filter((c) => !hidden.has(c.type)); at = view.indexOf(now);
    filters.replaceChildren(...Object.keys(DIFF).filter((k) => all.some((c) => c.type === k)).map((k) => el("label", { className: "k-" + k }, el("input", { type: "checkbox", checked: !hidden.has(k), onchange: (e) => { hidden[e.target.checked ? "delete" : "add"](k); draw(); } }), `${DIFF[k]} (${all.filter((c) => c.type === k).length})`)));
    const cutS = (t) => (t.length > 160 ? t.slice(0, 160) + "…" : t);
    list.replaceChildren(...view.map((c, i) => {
      const pa = c.a[0]?.page, pb = c.b[0]?.page, pg = pa === undefined ? `page ${pb + 1}` : pb === undefined || pa === pb ? `page ${pa + 1}` : `page ${pa + 1} → ${pb + 1}`;
      return el("button", { className: "k-" + c.type, onclick: () => go(i) }, el("span", { className: "t" }, el("b", { textContent: DIFF[c.type] }), el("small", { textContent: pg })), ...(c.note ? [el("span", { textContent: c.note[0].toUpperCase() + c.note.slice(1) })] : []), ...(c.type === "style" || c.type === "move" ? (c.before ? [el("span", { textContent: cutS(c.before) })] : []) : [...(c.before ? [el("del", { textContent: cutS(c.before) })] : []), ...(c.after ? [el("ins", { textContent: cutS(c.after) })] : [])]));
    }));
    if (ready && !view.length) list.append(el("p", { textContent: all.length ? "Toutes les différences sont masquées par les filtres." : "Aucune différence trouvée. Les deux documents ont le même texte et le même aspect." }));
    count.textContent = view.length ? `${at < 0 ? "–" : at + 1} / ${view.length}` : "0";
    prev.disabled = next.disabled = !view.length;
    marks();
    if (at >= 0) go(at, false);
  }
  list.onkeydown = (e) => { const d = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (d) { e.preventDefault(); go(at + d); list.querySelectorAll("button")[at]?.focus(); } };

  data = await api("compare", { a: a.id, b: b.id });
  if (!live) return;
  rows = data.rows;
  const side = (s, p) => el("div", { className: "cmside" }, p === null ? el("div", { className: "cmnone", textContent: "Pas de page correspondante" }) : el("div", { className: "cmpg", data: { s, p } }), p === null ? "" : el("small", { textContent: "Page " + (p + 1) }));
  scroll.replaceChildren(...rows.map((r) => el("div", { className: "cmrow" }, side(0, r.a), side(1, r.b))));
  const rowOf = (c) => rows.findIndex((r) => (c.b.length ? r.b === c.b[0].page : r.a === c.a[0].page));
  const take = (cs) => { for (const c of cs) all.push({ ...c, row: rowOf(c) }); };
  take(data.changes);
  addEventListener("resize", layout); layout(); draw(); if (view.length) go(0);
  const n = rows.filter((r) => r.a !== null && r.b !== null).length; let k = 0;
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].a === null || rows[i].b === null) continue;
    msg.textContent = `Comparaison des images… ${++k} / ${n}`;
    const found = await api("compareImages", { row: i });
    if (!live) return;
    if (found.length) { take(found); draw(); if (at < 0) go(0); }
  }
  ready = true; draw(); report.disabled = false;
  msg.textContent = (all.length ? `${all.length} différence${all.length > 1 ? "s" : ""}` : "Aucune différence") + (data.scans.some(Boolean) ? ". Des pages sans texte ont été comparées comme des images : lancez l'OCR pour comparer leur contenu." : "");
}

async function insertFiles(files, at) {
  let n = 0;
  for (const file of files) {
    const r = await withPassword(file, (password) => api("insertFile", { id: cur.id, at: at + n, file, password }));
    if (r) n += r.count;
  }
  if (n) { cur.selected = new Set(Array.from({ length: n }, (_, k) => at + k)); await refresh(); buildThumbs(); goto(at); toast(n + (n > 1 ? " pages insérées" : " page insérée")); }
}

// ---------------------------------------------------------------- recherche

async function find() {
  const q = $("#findtext").value;
  hits = await api("search", { id: cur.id, query: q }); hitAt = hits.length ? Math.max(0, hits.findIndex((h) => h.page >= cur.page)) : -1;
  showHit();
}
function showHit() {
  $("#findcount").textContent = hits.length ? `${hitAt + 1} / ${hits.length}` : $("#findtext").value.trim() ? "Aucun" : "";
  const h = hits[hitAt];
  if (h) { const v = $("#viewer"), n = pageEls()[h.page]; v.scrollTop = n.offsetTop - $("#pages").offsetTop + Math.min(h.quads[0][1], h.quads[0][5]) * S() - v.clientHeight / 3; }
  drawLayers();
}
const showOutline = () => $('[data-side="outline"]').click();
const step = (k) => { if (hits.length) { hitAt = (hitAt + k + hits.length) % hits.length; showHit(); } };

// ---------------------------------------------------------------- commandes

const pagesSel = () => [...cur.selected].sort((a, b) => a - b);
const ask = async (message, detail, ok) => (await host.call("ask", { message, detail, buttons: [ok, "Annuler"], type: "warning" })) === 0;
const stem = () => cur.name.replace(/\.pdf$/i, "");

/** État des mises à jour et des composants. */
async function updatesDialog(r) {
  const box = el("div", { className: "upd" }), day = (t) => (t ? new Date(t).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" }) : "jamais"), NAME = { electron: "Affichage et sécurité (Electron)", mupdf: "Moteur PDF (MuPDF)", "node-forge": "Certificats (node-forge)", "tesseract.js": "Reconnaissance de texte (Tesseract)" };
  let busy = false;
  const line = (cls, t, small) => el("div", { className: "sigrow " + cls }, el("strong", { textContent: t }), ...(small ? [el("small", { textContent: small })] : []));
  const draw = () => {
    const a = r.audit, bad = a?.filter((c) => c.state === "faille") || [], late = a?.filter((c) => c.state === "retard") || [], out = [];
    if (r.update) out.push(line(r.update.security ? "bad" : "warn", `La version ${r.update.version} est disponible`, r.update.notes || null), el("button", { type: "button", className: "primary", textContent: "Installer et redémarrer", disabled: busy, onclick: install }));
    else out.push(r.feed ? (r.lastUpdate && !r.errors.some((e) => e.startsWith("Mise à jour")) ? line("ok", `Version ${r.version} : à jour`, `Vérifié le ${day(r.lastUpdate)}`) : line("", `Version ${r.version}`, "Présence d'une nouvelle version : pas encore vérifiée.")) : line("warn", `Version ${r.version}`, "Aucun lieu de publication n'est encore configuré : les nouvelles versions ne peuvent pas arriver automatiquement."));
    if (!a) out.push(line("", "Failles connues : pas encore contrôlées")); else if (bad.length) out.push(line("bad", `${bad.length} composant${bad.length > 1 ? "s" : ""} à mettre à jour d'urgence`, bad.map((c) => `${NAME[c.name] || c.name} ${c.version}${c.ended ? ", version qui n'est plus corrigée" : c.vulns.length ? ", " + c.vulns.join(", ") : ""}`).join(" ; "))); else out.push(line("ok", `Aucune faille connue dans les ${a.length} composants`, late.length ? "Une version plus récente existe pour : " + late.map((c) => `${NAME[c.name] || c.name} (${c.version} → ${c.newer})`).join(", ") : null));
    out.push(...r.errors.map((e) => line("warn", e)), el("details", {}, el("summary", { textContent: "Composants" }), ...r.components.map((c) => el("small", { textContent: `${NAME[c.name] || c.name} ${c.version}` }))), el("small", { textContent: `Dernier contrôle des failles : ${day(r.lastAudit)}` }),
      el("label", { className: "c" }, el("input", { type: "checkbox", checked: r.auto, onchange: (e) => { r.auto = e.target.checked; host.call("setAuto", { auto: r.auto }); } }), "Vérifier chaque jour automatiquement"), el("button", { type: "button", textContent: busy ? "Vérification…" : "Vérifier maintenant", disabled: busy, onclick: check }));
    box.replaceChildren(...out);
  };
  const check = async () => { busy = true; draw(); try { r = await host.call("checkUpdates"); } catch (e) { r.errors = [e.message]; } busy = false; draw(); };
  const install = async () => {
    if (docs.some((d) => d.dirty)) { r.errors = ["Enregistrez ou fermez d'abord les documents modifiés, puis recommencez."]; return draw(); }
    busy = true; draw(); const bar = el("progress", { max: 1, value: 0 }); box.prepend(el("span", { textContent: "Téléchargement…" }), bar); progress = (v) => (bar.value = v); const x = await host.call("installUpdate"); progress = null; if (!x.ok) { busy = false; r.errors = [x.error]; draw(); }
  };
  r ??= await host.call("updateStatus"); draw();
  await form({ title: "Mises à jour et sécurité", text: "Seuls les noms et numéros de version des composants sont envoyés, jamais vos documents.", body: box, cancel: false, ok: "Fermer" });
}
let progress = null;
host.on("update-progress", (v) => progress?.(v));
host.on("security", (r) => toast(r.update ? `La version ${r.update.version} est disponible.` : "Un composant de l'application a une faille connue.", { action: "Voir", run: () => run("updates") }));

const GLOBAL = {
  updates: () => updatesDialog(),
  new: async () => addDoc(await api("create", {})),
  open: async () => { for (const f of await host.call("pickFiles", {})) await guard(openFile)(f); },
  "from-images": async () => { const files = await host.call("pickFiles", { images: true }); if (files.length) await addDoc(await api("fromImages", { files })); },
  convert: () => convertAny(), "export-word": () => convertAny("word"), "export-excel": () => convertAny("excel"), "export-ppt": () => convertAny("powerpoint"),
  "to-pdf": async () => { const files = await host.call("pickFiles", { office: true, title: "Choisir les fichiers à convertir en PDF" }); for (const f of files) await guard(openFile)(f); }, batch: () => batchDialog(),
  "facturx-new": () => facturxDialog(null),
  "from-web": async () => { const r = await form({ title: "Page web en PDF", text: "L'application se connecte à cette adresse, sans vos identifiants ni vos cookies.", fields: [{ k: "url", label: "Adresse de la page", placeholder: "https://www.exemple.fr/page" }], ok: "Créer le PDF", submit: async (v) => { const x = await host.call("webToPdf", { url: v.url.trim() }); if (!x.ok) throw new Error(x.error); return x.value; } }); if (r) await addDoc(r); },
  compare: () => compareDialog(), merge: () => mergeDialog(), "create-cert": () => createCertDialog(),
  quit: async () => { for (const d of [...docs]) { if (d.dirty) await show(d); if (!(await closeDoc(d))) return; } host.call("quit"); },
};
async function convertAny(to) { if (!cur) { const [f] = await host.call("pickFiles", { multi: false, title: "Choisir le PDF à convertir" }); if (!f) return; await openFile(f); if (!cur) return; } await convertDialog(to); }
const COMMANDS = {
  crop: () => setTool("crop"), "crop-margins": () => cropDialog(null), "crop-reset": () => mutate("crop", { reset: true }).then(buildThumbs), link: () => setTool("link"), stamp: () => setTool("stamp"),
  "add-bookmark": async () => { const page = cur.page, v = await form({ title: `Signet vers la page ${page + 1}`, fields: [{ k: "title", label: "Titre", value: "Page " + (page + 1) }], ok: "Ajouter" }); if (v) await mutate("addBookmark", { title: v.title, page }); showOutline(); },
  "auto-bookmarks": async () => { if ((await api("outline", { id: cur.id })).length && !(await ask("Remplacer les signets existants ?", "Les signets seront recréés d'après les titres du document.", "Remplacer"))) return; const r = await mutate("autoBookmarks"); if (r) toast(`${r.count} signet${r.count > 1 ? "s créés" : " créé"}`); showOutline(); },
  attachments: () => attachDialog(), pdfa: () => pdfaDialog(), invoice: () => invoiceDialog(),
  facturx: () => (cur.invoice ? toast("Ce document est déjà une facture électronique.", { action: "Voir les données", run: () => run("invoice") }) : facturxDialog(cur)), "find-redact": () => findRedactDialog(), clean: () => cleanDialog(),
  nup: async () => { const id = cur.id, r = await form({ title: "Plusieurs pages par feuille", text: "Crée un nouveau document A4, prêt à imprimer.", fields: [{ k: "layout", type: "select", label: "Disposition", options: [["2", "2 pages par feuille"], ["4", "4 pages par feuille"], ["6", "6 pages par feuille"], ["9", "9 pages par feuille"], ["livret", "Livret à plier (imprimer recto verso, bord court)"]] }, { k: "border", type: "checkbox", label: "Tracer un cadre autour des pages" }, RANGE], ok: "Créer", submit: (v) => api("nup", { id, ...v }) }); if (r) await addDoc(r); },
  "extract-images": async () => { const id = cur.id, dir = await host.call("pickDir", { title: "Dossier où enregistrer les images" }); if (!dir) return; const r = await api("extractImages", { id, dir }); toast(`${r.files.length} image${r.files.length > 1 ? "s extraites" : " extraite"}`, { action: "Afficher", run: () => host.call("reveal", r.files[0]) }); },
  "export-form": async () => { const id = cur.id, file = await host.call("pickSave", { name: stem() + " - données.csv", ext: "csv" }); if (!file) return; const r = await api("exportForm", { id, file }); toast(`${r.count} champ${r.count > 1 ? "s exportés" : " exporté"}`, { action: "Afficher", run: () => host.call("reveal", file) }); },
  save: () => (cur.dirty || !cur.file ? save(cur) : null), "save-as": () => save(cur, true), close: () => closeDoc(cur),
  undo: async () => { sel = null; await mutate("undo"); drawProps(); }, redo: async () => { sel = null; await mutate("redo"); drawProps(); },
  copy: async () => { if (selText?.text) { await host.call("copy", selText.text); toast("Texte copié"); } },
  "select-all": () => { cur.selected = new Set(cur.pages.keys()); markThumbs(); },
  find: () => { $("#find").hidden = false; $("#findtext").focus(); $("#findtext").select(); },
  "insert-blank": async () => { const at = Math.max(...cur.selected) + 1; await mutate("insertBlank", { at }); cur.selected = new Set([at]); markThumbs(); goto(at); },
  "insert-file": async () => { const at = Math.max(...cur.selected) + 1, f = await host.call("pickFiles", {}); if (f.length) await insertFiles(f, at); },
  duplicate: () => mutate("duplicate", { pages: pagesSel() }), extract: async () => addDoc(await api("extract", { id: cur.id, pages: pagesSel() })),
  "rotate-right": () => mutate("rotate", { pages: pagesSel(), angle: 90 }), "rotate-left": () => mutate("rotate", { pages: pagesSel(), angle: -90 }),
  "delete-pages": async () => {
    const p = pagesSel(), d = cur, n = d.pages.length; sel = null; await mutate("deletePages", { pages: p }); if (cur !== d || d.pages.length === n) return;
    d.selected = new Set([Math.min(p[0], d.pages.length - 1)]); d.anchor = [...d.selected][0]; buildThumbs(); if (!organizing()) goto(d.anchor); $("#thumbs").focus({ preventScroll: true });
    toast(p.length > 1 ? `${p.length} pages supprimées` : `Page ${p[0] + 1} supprimée`, { action: "Annuler", run: () => { if (cur === d) run("undo"); } });
  },
  organize: () => { const on = $("#work").classList.toggle("org"); if (on) $('[data-side="pages"]').click(); $('#sidetools [data-c="organize"]').textContent = on ? "Revenir à la lecture" : "Organiser les pages"; buildThumbs(); if (!on) { paint(); drawLayers(); } $("#thumbs").focus({ preventScroll: true }); },
  split: async () => {
    const id = cur.id, r = await form({ title: "Diviser le document", fields: [{ k: "mode", type: "select", label: "Méthode", options: [["n", "Toutes les N pages"], ["r", "Par plages (une plage par fichier)"]] }, { k: "every", type: "number", label: "Nombre de pages par fichier", value: 1, min: 1 }, { k: "ranges", label: "Plages séparées par des points-virgules", placeholder: "1-3; 4-10; 11-" }], ok: "Choisir le dossier…", submit: async (v) => { const dir = await host.call("pickDir", {}); return dir ? api("split", { id, dir, ...(v.mode === "r" ? { ranges: v.ranges || ";" } : { every: +v.every }) }) : false; } });
    if (r?.files) toast(r.files.length + " fichiers créés", { action: "Afficher", run: () => host.call("reveal", r.files[0]) });
  },
  ocr: () => ocrDialog(), cert: () => setTool("cert"), signatures: () => signaturesDialog(),
  "header-footer": async () => { const id = cur.id; if (await form({ title: "Numéros de page, en-tête, pied de page", text: "{page}, {total} et {date} sont remplacés automatiquement. {page:6} écrit 000001, pour numéroter des pièces.", fields: [{ k: "text", label: "Texte", value: "{page} / {total}" }, { k: "place", type: "select", label: "Emplacement", half: true, options: [["bottom", "Bas de page"], ["top", "Haut de page"]] }, { k: "position", type: "select", label: "Alignement", half: true, value: "center", options: [["left", "Gauche"], ["center", "Centre"], ["right", "Droite"]] }, { k: "size", type: "number", label: "Taille", value: 10, min: 4, max: 60, half: true }, { k: "start", type: "number", label: "Premier numéro", value: 1, half: true }, RANGE], ok: "Ajouter", submit: (v) => api("headerFooter", { id, ...v, size: +v.size || 10, start: +v.start }).then(() => true) })) refresh(); },
  watermark: async () => { const id = cur.id; if (await form({ title: "Filigrane", fields: [{ k: "text", label: "Texte", value: "CONFIDENTIEL" }, { k: "color", type: "color", label: "Couleur", value: "#b42318", half: true }, { k: "opacity", type: "number", label: "Intensité (%)", value: 20, min: 5, max: 100, half: true }, RANGE], ok: "Ajouter", submit: (v) => api("watermark", { id, ...v, opacity: Math.min(100, Math.max(5, +v.opacity || 20)) / 100 }).then(() => true) })) refresh(); },
  "apply-redact": async () => {
    const n = await api("redactCount", { id: cur.id });
    if (!n) return toast("Aucune zone à caviarder. Tracez d'abord des zones avec l'outil Caviarder.");
    if (await ask(`Supprimer définitivement le contenu de ${n} zone(s) ?`, "Une fois le document enregistré, ce contenu ne pourra plus être récupéré.", "Caviarder")) { sel = null; if ((await mutate("applyRedactions")) != null) toast("Contenu supprimé. Enregistrez pour finaliser."); }
  },
  flatten: async () => { if (await ask("Aplatir le document ?", "Les annotations, signatures et champs de formulaire deviennent du contenu fixe.", "Aplatir")) { sel = null; await mutate("flatten"); } },
  security: async () => {
    const id = cur.id, r = await form({ title: "Protéger par mot de passe", text: "Chiffrement AES 256 bits, appliqué au prochain enregistrement. Un mot de passe perdu ne peut pas être retrouvé.", fields: [{ k: "user", type: "password", label: "Mot de passe pour ouvrir le document" }, { k: "owner", type: "password", label: "Mot de passe propriétaire (pour lever les restrictions)" }, { k: "print", type: "checkbox", label: "Autoriser l'impression", value: true }, { k: "copy", type: "checkbox", label: "Autoriser la copie du texte", value: true }, { k: "edit", type: "checkbox", label: "Autoriser la modification", value: true }, ...(cur.encrypted ? [{ k: "remove", type: "checkbox", label: "Retirer toute protection existante" }] : [])], ok: "Appliquer", submit: (v) => api("setSecurity", { id, ...v }).then(() => true) });
    if (r) { await refresh(); toast("Protection prête. Enregistrez pour l'appliquer."); }
  },
  unlock: async () => { if (!cur.readOnly) return toast("Ce document n'est pas verrouillé."); const id = cur.id; if (await form({ title: "Déverrouiller", fields: [{ k: "password", type: "password", label: "Mot de passe propriétaire" }], ok: "Déverrouiller", submit: (v) => api("unlock", { id, ...v }).then(() => true) })) { await refresh(); buildThumbs(); } },
  meta: async () => { const id = cur.id, m = await api("getMeta", { id }); const v = await form({ title: "Propriétés du document", fields: [{ k: "title", label: "Titre", value: m.title }, { k: "author", label: "Auteur", value: m.author }, { k: "subject", label: "Sujet", value: m.subject }, { k: "keywords", label: "Mots-clés", value: m.keywords }], ok: "Appliquer" }); if (v) await mutate("setMeta", { meta: v }); },
  compress: async () => { const id = cur.id, v = await form({ title: "Copie allégée", fields: [{ k: "q", type: "select", label: "Qualité des images", value: "m", options: [["h", "Haute (impression)"], ["m", "Moyenne (écran, e-mail)"], ["l", "Faible (fichier le plus petit)"]] }], ok: "Enregistrer…" }); if (!v) return; const file = await host.call("pickSave", { name: stem() + " - allégé.pdf" }); if (!file) return; const r = await api("compress", { id, file, ...{ h: { maxSide: 2600, quality: 85 }, m: { maxSide: 1600, quality: 70 }, l: { maxSide: 1000, quality: 50 } }[v.q] }); const mo = (b) => (b / 1e6).toLocaleString("fr-FR", { maximumFractionDigits: 2 }) + " Mo"; toast(`${mo(r.before)} → ${mo(r.after)}`, { action: "Afficher", run: () => host.call("reveal", file) }); },
  "export-images": async () => { const id = cur.id, r = await form({ title: "Exporter en images", fields: [{ k: "format", type: "select", label: "Format", half: true, options: [["png", "PNG"], ["jpg", "JPEG"]] }, { k: "dpi", type: "select", label: "Résolution", half: true, value: "150", options: [["72", "72 ppp"], ["150", "150 ppp"], ["300", "300 ppp"]] }, RANGE], ok: "Choisir le dossier…", submit: async (v) => { const dir = await host.call("pickDir", {}); return dir ? api("exportImages", { id, dir, ...v, dpi: +v.dpi }) : false; } }); if (r?.files) toast(r.files.length + " image(s) créée(s)", { action: "Afficher", run: () => host.call("reveal", r.files[0]) }); },
  "export-text": async () => { const file = await host.call("pickSave", { name: stem() + ".txt", ext: "txt" }); if (file) { await api("exportText", { id: cur.id, file }); toast("Texte exporté", { action: "Afficher", run: () => host.call("reveal", file) }); } },
  print: () => printDialog(),
  "zoom-in": () => setZoom(zoom * 1.2), "zoom-out": () => setZoom(zoom / 1.2), "zoom-100": () => setZoom(1), "zoom-fit": () => setZoom(fitZoom()),
};
const run = guard(async (id) => {
  const f = document.activeElement, typing = f?.matches("input:not([type=color]),textarea");
  if (typing && ["copy", "undo", "redo", "select-all"].includes(id)) return document.execCommand(id === "select-all" ? "selectAll" : id);
  if (id === "copy" && !selText) return document.execCommand("copy");
  if ($("#cmp").open) { if (["quit", "close"].includes(id)) closeCompare(); if (id !== "quit") return; }
  if ($("#dlg").open) return;
  if (f?.classList.contains("wid")) { f.blur(); await new Promise((r) => setTimeout(r, 50)); }
  if (id !== "copy") await commitInline();
  if (GLOBAL[id]) return GLOBAL[id]();
  if (cur && COMMANDS[id]) return COMMANDS[id]();
});

// ---------------------------------------------------------------- démarrage

buildBar();
$("#viewer").addEventListener("scroll", onScroll);
$("#viewer").addEventListener("pointerdown", onDown);
$("#viewer").addEventListener("contextmenu", (e) => {
  const pg = e.target.closest(".page"); if (!pg || !cur || e.target.closest(".inline,.wid")) return;
  e.preventDefault(); const i = +pg.dataset.i, it = e.target.closest(".blk,.im")?.item, items = [];
  if (it) { if (!chosen(i).some((x) => sameItem(x, it))) pick(i, [it]); if (it.k === "t") items.push(["Modifier le texte", () => editItem(i, it)]); items.push(["Centrer sur la page", () => alignSel("c")], [sel.items.length > 1 ? `Supprimer les ${sel.items.length} éléments` : it.k === "t" ? "Supprimer ce texte" : "Supprimer cette image", deleteSel, "danger"], null); }
  if (selText?.text) items.push(["Copier", () => run("copy")], null);
  if (tool !== "edit" && !cur.readOnly) items.push(["Modifier le texte et les images", () => setTool("edit")], null);
  // Le menu porte sur la page cliquée, même si d'autres vignettes étaient sélectionnées.
  if (cur.selected.size > 1 || !cur.selected.has(i)) { cur.selected = new Set([i]); cur.anchor = i; markThumbs(); }
  menu(e.clientX, e.clientY, [...items, ...pageMenu(i)].filter((x) => !x || x[0] !== "Tout sélectionner"));
});
$("#viewer").addEventListener("wheel", (e) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); wheel += e.deltaY; clearTimeout(wheelT); wheelT = setTimeout(() => { setZoom(zoom * Math.exp(-wheel / 200)); wheel = 0; }, 60); } }, { passive: false });
let wheel = 0, wheelT;
$("#thumbs").addEventListener("scroll", () => paintThumbs());
addEventListener("resize", () => { if (cur) { paint(); paintThumbs(); } });
document.querySelectorAll("[data-side]").forEach((b) => (b.onclick = () => { document.querySelectorAll("[data-side]").forEach((x) => x.classList.toggle("on", x === b)); $("#thumbs").hidden = b.dataset.side !== "pages"; $("#sidetools").hidden = $("#thumbs").hidden; $("#outline").hidden = !$("#thumbs").hidden; guard(drawOutline)(); paintThumbs(); }));
let findT;
$("#findtext").oninput = () => { clearTimeout(findT); findT = setTimeout(guard(find), 200); };
$("#findtext").onkeydown = (e) => { if (e.key === "Enter") step(e.shiftKey ? -1 : 1); if (e.key === "Escape") $("#findclose").click(); };
$("#findnext").onclick = () => step(1); $("#findprev").onclick = () => step(-1);
$("#findclose").onclick = () => { $("#find").hidden = true; hits = []; drawLayers(); };
addEventListener("keydown", (e) => {
  if (!cur || $("#dlg").open || $("#cmp").open || e.target.matches("input,textarea,select")) return;
  if (e.key === "Escape") { if (sel?.items) return void pick(sel.page, []); if (organizing()) return void run("organize"); sel = null; setTool("select"); }
  const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (arrow && sel?.items) { e.preventDefault(); const k = e.shiftKey ? 10 : 1; nudgeSel(arrow[0] * k, arrow[1] * k); }
  if (e.key === "Enter" && sel?.items?.length === 1) { e.preventDefault(); editItem(sel.page, sel.items[0]); }
  if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); if (sel) deleteSel(); else if (document.activeElement === $("#thumbs") || document.activeElement?.closest?.("#side")) run("delete-pages"); }
});
$("#thumbs").addEventListener("pointerdown", () => $("#thumbs").focus({ preventScroll: true }));
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
addEventListener("dragover", (e) => { if (hasFiles(e)) { e.preventDefault(); if (!$("#dlg").open && !$("#cmp").open) document.body.classList.add("drag"); } });
addEventListener("dragleave", (e) => { if (!e.relatedTarget) document.body.classList.remove("drag"); });
addEventListener("drop", async (e) => { document.body.classList.remove("drag"); if (!hasFiles(e)) return; e.preventDefault(); if ($("#dlg").open || $("#cmp").open) return; for (const f of [...e.dataTransfer.files].map(host.pathOf)) await guard(openFile)(f); });
host.on("command", run);
host.on("open-files", async (files) => { closeCompare(); for (const f of files) await guard(openFile)(f); });
host.on("engine-restarted", () => { closeCompare(); docs.length = 0; cur = null; show(null); });
show(null);
host.call("ready");
