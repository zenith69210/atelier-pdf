// Conversion d'un PDF en classeur Excel : tableaux remis en cellules, nombres et dates reconnus.
import { analyse, flowChars, esc, zip, LIG, cx } from "./word.mjs";

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main", R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
export const colName = (i) => { let s = ""; for (i++; i; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };
const clean = (chars) => chars.map((c) => LIG[c.c] || (c.c === "\u00ad" ? "" : c.c)).join("");

/** Texte d'une case : un paragraphe par ligne. */
const textOf = (b) => (b.kind === "p" ? (b.head ? b.head.mark + " " : "") + clean(flowChars(b.lines, new Set())) : b.kind === "tabs" ? b.segs.map((s) => clean(s.chars)).join("  ") : b.kind === "table" ? b.cells.map(cellText).filter(Boolean).join("\n") : "");
const cellText = (c) => (c.blocks || []).map(textOf).filter(Boolean).join("\n").trim();
const charsOf = (b) => (b.kind === "p" ? b.lines : b.kind === "tabs" ? b.segs : b.kind === "table" ? b.cells.flatMap((c) => c.lines).filter((l) => l.chars) : []).flatMap((l) => l.chars);

const MONEY = "€|\\$|£|EUR|USD|CHF|GBP";
const NUM = new RegExp(`^([-\u2212+]|\\()?\\s*(${MONEY})?\\s*([-\u2212])?\\s*(\\d{1,3}(?:([ .,'\u2019])\\d{3}(?:\\5\\d{3})*)|\\d+)(?:([.,])(\\d+))?\\s*(\\))?\\s*(%|${MONEY})?$`);
/** « 2 400,00 € » → { v: 2400, f: format }. Rend null si ce n'est pas un nombre sûr. */
export function number(text, comma = true) {
  const t = text.replace(/[\u00a0\u202f\u2009]/g, " ").trim(), m = NUM.exec(t);
  if (!m) return null;
  let [, sign, cur1, minus, int, sep, dec, frac, close, unit] = m;
  if ((sign === "(") !== !!close) return null;
  // Séparateur unique suivi de trois chiffres : milliers ou décimales, selon l'usage du document.
  if (sep && !dec && (sep === "," || sep === ".") && int.split(sep).length === 2 && (sep === ",") === comma) { frac = int.split(sep)[1]; int = int.split(sep)[0]; sep = undefined; }
  if (sep && dec === sep) return null;
  const digits = int.replace(/\D/g, "");
  if (digits.length > 1 && digits[0] === "0") return null; // téléphone, code postal, référence
  if (digits.length + (frac?.length || 0) > 15) return null;
  let v = Number(digits + "." + (frac || "0"));
  if (sign === "-" || sign === "\u2212" || sign === "(" || minus) v = -v;
  const cur = { EUR: "€", USD: "$", GBP: "£" }[cur1 || unit] || cur1 || (unit === "%" ? null : unit), d = frac ? "." + "0".repeat(Math.min(frac.length, 10)) : "", base = (sep ? "#,##0" : "0") + d;
  if (unit === "%") return { v: +(v / 100).toPrecision(15), f: base + "%" };
  return { v, f: cur ? `#,##0${d}\\ "${cur}"` : sep || frac ? base : null };
}
export function date(text, lang = "fr") {
  const m = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/.exec(text.trim()) || null, iso = /^(\d{4})-(\d\d)-(\d\d)$/.exec(text.trim());
  if (!m && !iso) return null;
  let [y, mo, d] = iso ? [+iso[1], +iso[2], +iso[3]] : lang.startsWith("en-US") ? [+m[3], +m[1], +m[2]] : [+m[3], +m[2], +m[1]];
  const t = Date.UTC(y, mo - 1, d), k = new Date(t);
  if (y < 1901 || k.getUTCMonth() !== mo - 1 || k.getUTCDate() !== d) return null;
  return { v: t / 86400000 + 25569, f: iso ? "yyyy\\-mm\\-dd" : lang.startsWith("en-US") ? "mm/dd/yyyy" : "dd/mm/yyyy" };
}

class Styles {
  constructor() { this.fonts = ['<font><sz val="11"/><name val="Calibri"/><family val="2"/></font>']; this.fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>']; this.borders = ["<border><left/><right/><top/><bottom/><diagonal/></border>"]; this.fmts = []; this.xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>']; }
  at(list, x) { let i = list.indexOf(x); if (i < 0) i = list.push(x) - 1; return i; }
  get({ bold, italic, color, size, fill, b = {}, align, wrap, f }) {
    const rgb = (c) => "FF" + c.slice(1).toUpperCase(), side = (n, s) => (s && !s.none ? `<${n} style="${(s.t || 0) > 1.6 ? "medium" : "thin"}"><color rgb="${rgb(s.color || "#000000")}"/></${n}>` : `<${n}/>`);
    const font = this.at(this.fonts, `<font>${bold ? "<b/>" : ""}${italic ? "<i/>" : ""}<sz val="${size || 11}"/>${color && color !== "#000000" ? `<color rgb="${rgb(color)}"/>` : ""}<name val="Calibri"/><family val="2"/></font>`);
    const fi = fill ? this.at(this.fills, `<fill><patternFill patternType="solid"><fgColor rgb="${rgb(fill)}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const bo = this.at(this.borders, `<border>${side("left", b.left)}${side("right", b.right)}${side("top", b.top)}${side("bottom", b.bottom)}<diagonal/></border>`), nf = f ? 164 + this.at(this.fmts, f) : 0;
    const al = align || wrap ? `<alignment${align ? ` horizontal="${align}"` : ""} vertical="${wrap ? "top" : "center"}"${wrap ? ' wrapText="1"' : ""}/>` : "";
    return this.at(this.xfs, `<xf numFmtId="${nf}" fontId="${font}" fillId="${fi}" borderId="${bo}" xfId="0"${nf ? ' applyNumberFormat="1"' : ""}${font ? ' applyFont="1"' : ""}${fi ? ' applyFill="1"' : ""}${bo ? ' applyBorder="1"' : ""}${al ? ` applyAlignment="1">${al}</xf>` : "/>"}`);
  }
  xml() { const l = (n, a) => `<${n} count="${a.length}">${a.join("")}</${n}>`; return `${HEAD}<styleSheet xmlns="${NS}">${this.fmts.length ? l("numFmts", this.fmts.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${esc(f)}"/>`)) : ""}${l("fonts", this.fonts)}${l("fills", this.fills)}${l("borders", this.borders)}<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>${l("cellXfs", this.xfs)}<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`; }
}

/** Tableaux d'un document, en lignes de textes. */
export function tablesOf(pages) {
  analyse(pages, { running: true }); return pages.flatMap((p) => p.bands.flatMap((b) => b.cols.flat())).filter((b) => b.kind === "table").map((t) => Array.from({ length: t.ys.length - 1 }, (_, j) => { const r = Array(t.xs.length - 1).fill(""); for (const k of t.cells) if (k.row === j) r[k.col] = cellText(k); return r; }));
}

/** mode : "pages" (une feuille par page), "one" (tout à la suite), "tables" (une feuille par tableau). */
export function toXlsx(pages, { mode = "pages", lang = "fr-FR", title = "", author = "", date: when = new Date() } = {}) {
  const stats = analyse(pages, { running: mode !== "pages" }), st = new Styles(), sheets = [], names = new Set();
  const all = pages.flatMap((p) => p.bands.flatMap((b) => b.cols.flat())), texts = all.flatMap((b) => (b.kind === "table" ? b.cells.map(cellText) : [textOf(b)]));
  const count = (re) => texts.filter((t) => re.test(t)).length, c = count(/\d,\d{1,2}(\s*(€|%|EUR))?$/), d = count(/\d\.\d{1,2}(\s*(€|%|\$|USD))?$/), comma = c === d ? !lang.startsWith("en") : c > d;
  const sheet = (name) => { let n = name.replace(/[\\/?*[\]:]/g, " ").slice(0, 31), k = 2; while (names.has(n.toLowerCase())) n = name.slice(0, 27) + " (" + k++ + ")"; names.add(n.toLowerCase()); const s = { name: n, rows: [], merges: [], widths: [], last: null }; sheets.push(s); return s; };
  const value = (text) => date(text, lang) || number(text, comma);
  const looks = (chars) => { const v = chars.filter((x) => x.c.trim()), a = v[0]; return a ? { bold: v.every((x) => x.bold), italic: v.every((x) => x.italic), color: a.color } : {}; };
  const table = (s, t, page) => {
    const nc = t.xs.length - 1, nr = t.ys.length - 1, sig = Array.from({ length: nr }, (_, j) => t.cells.filter((k) => k.row === j).map(cellText).join("\u0001"));
    const w = t.xs.slice(1).map((x, i) => x - t.xs[i]), same = s.last && s.last.page === page - 1 && s.last.nc === nc && w.every((x, i) => Math.abs(x - s.last.w[i]) < 6);
    // Suite d'un tableau coupé par un changement de page : l'en-tête répété n'est repris qu'une fois.
    const skip = same && mode !== "pages" && sig[0].replace(/\u0001/g, "") && sig[0] === s.last.sig ? 1 : 0;
    if (!same && s.rows.length && mode !== "pages") s.rows.push({ cells: [] });
    const r0 = s.rows.length - skip;
    for (let j = skip; j < nr; j++) s.rows.push({ cells: [], h: t.ys[j + 1] - t.ys[j] });
    for (const k of t.cells) {
      if (k.row < skip) continue;
      const text = cellText(k), chars = (k.blocks || []).flatMap(charsOf), v = value(text), ls = k.lines.filter((l) => l.chars), gl = ls.length ? Math.min(...ls.map((l) => l.r[0])) - k.r[0] : 0, gr = ls.length ? k.r[2] - Math.max(...ls.map((l) => l.r[2])) : 0;
      const align = v ? null : Math.abs(gl - gr) < 3 && gl > 8 ? "center" : gl > gr + 8 && gr < 12 ? "right" : null, multi = text.includes("\n") || ls.length > 1;
      const style = st.get({ ...looks(chars), fill: k.fill, b: k.b, align, wrap: multi && !v, f: v?.f });
      for (let y = 0; y < k.h; y++) for (let x = 0; x < k.w; x++) s.rows[r0 + k.row + y].cells[k.col + x] = { s: style, ...(x || y ? {} : v ? { v: v.v } : { t: text }) };
      if (k.w > 1 || k.h > 1) s.merges.push([k.col, r0 + k.row, k.col + k.w - 1, r0 + k.row + k.h - 1]);
    }
    w.forEach((x, i) => { s.widths[i] = Math.max(s.widths[i] || 0, x); });
    s.last = { page, nc, w, sig: same ? s.last.sig : sig[0] };
  };
  let one = null, prev = null, n = 0;
  for (const p of pages) {
    const s = mode === "pages" ? sheet("Page " + p.no) : mode === "one" ? (one ??= sheet(title || "Document")) : null;
    for (const b of p.bands) for (const col of b.cols) for (const k of col) {
      if (k.kind === "table" && (k.cells.length > 1 || mode === "tables")) {
        if (k.cells.length < 2) continue;
        if (s) table(s, k, p.no); else { const cont = prev?.last && prev.last.page === p.no - 1 && prev.last.nc === k.xs.length - 1 && k.xs.slice(1).every((x, i) => Math.abs(x - k.xs[i] - prev.last.w[i]) < 6); if (!cont) prev = sheet(`Tableau ${++n} (p. ${p.no})`); table(prev, k, p.no); }
      } else if (s) {
        const put = (cells) => { s.last = null; s.rows.push({ cells }); };
        if (k.kind === "tabs") put(k.segs.map((g) => { const t = clean(g.chars).trim(), v = value(t); return { s: st.get({ ...looks(g.chars), f: v?.f }), ...(v ? { v: v.v } : { t }) }; }));
        else for (const t of (k.kind === "table" ? cellText(k.cells[0]) : textOf(k)).split("\n")) if (t.trim()) { const cs = charsOf(k), v = value(t); put([{ s: st.get({ ...looks(cs), size: Math.min(20, Math.max(11, Math.round(cs[0]?.size || 11))), f: v?.f }), ...(v ? { v: v.v } : { t }) }]); }
      }
    }
  }
  if (!sheets.length) { const s = sheet("Document"); s.rows.push({ cells: [{ s: 0, t: "Aucun tableau trouvé dans ce document." }] }); }
  const strings = [], idx = new Map(), str = (t) => { t = t.slice(0, 32767); if (!idx.has(t)) idx.set(t, strings.push(t) - 1); return idx.get(t); };
  const xml = (s, i) => `${HEAD}<worksheet xmlns="${NS}"><sheetViews><sheetView${i ? "" : ' tabSelected="1"'} workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/>${s.widths.length ? `<cols>${s.widths.map((w, k) => `<col min="${k + 1}" max="${k + 1}" width="${Math.min(120, Math.max(4, ((w || 48) * 4) / 3 / 7 + 1.5)).toFixed(2)}" customWidth="1"/>`).join("")}</cols>` : ""}<sheetData>${s.rows.map((r, y) => (r.cells.length ? `<row r="${y + 1}"${r.h ? ` ht="${Math.max(15, r.h).toFixed(1)}" customHeight="1"` : ""}>${Array.from(r.cells, (k, x) => (k ? `<c r="${colName(x)}${y + 1}"${k.s ? ` s="${k.s}"` : ""}${k.v !== undefined ? `><v>${k.v}</v></c>` : k.t ? ` t="s"><v>${str(k.t)}</v></c>` : "/>"}` : "")).join("")}</row>` : "")).join("")}</sheetData>${s.merges.length ? `<mergeCells count="${s.merges.length}">${s.merges.map(([a, b, c2, d2]) => `<mergeCell ref="${colName(a)}${b + 1}:${colName(c2)}${d2 + 1}"/>`).join("")}</mergeCells>` : ""}<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/></worksheet>`;
  const parts = sheets.map(xml), P = "http://schemas.openxmlformats.org/package/2006/", CT = "application/vnd.openxmlformats-officedocument.spreadsheetml.";
  const files = [
    ["[Content_Types].xml", `${HEAD}<Types xmlns="${P}content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${CT}sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${CT}worksheet+xml"/>`).join("")}<Override PartName="/xl/styles.xml" ContentType="${CT}styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="${CT}sharedStrings+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`],
    ["_rels/.rels", `${HEAD}<Relationships xmlns="${P}relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="${P}relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`],
    ["docProps/core.xml", coreXml(title, author, when)],
    ["xl/workbook.xml", `${HEAD}<workbook xmlns="${NS}" xmlns:r="${R}"><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `${HEAD}<Relationships xmlns="${P}relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${R}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="${R}/styles" Target="styles.xml"/><Relationship Id="rId${sheets.length + 2}" Type="${R}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`],
    ["xl/styles.xml", st.xml()], ["xl/sharedStrings.xml", `${HEAD}<sst xmlns="${NS}" uniqueCount="${strings.length}">${strings.map((t) => `<si><t xml:space="preserve">${esc(t)}</t></si>`).join("")}</sst>`],
    ...parts.map((x, i) => [`xl/worksheets/sheet${i + 1}.xml`, x]),
  ];
  return { bytes: zip(files, when), stats: { ...stats, sheets: sheets.length, tables: all.filter((b) => b.kind === "table" && b.cells.length > 1).length } };
}
export const coreXml = (title, author, d) => `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(title)}</dc:title><dc:creator>${esc(author)}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${d.toISOString().slice(0, 19)}Z</dcterms:created></cp:coreProperties>`;
