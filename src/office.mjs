// Aiguillage des fichiers Office vers le bon lecteur.
import path from "node:path";
import { unzip } from "./ooxml.mjs";
import { docx } from "./docx-html.mjs";
import { xlsx, csv } from "./xlsx-html.mjs";
import { pptx } from "./pptx-html.mjs";

export function officeHtml(buf, ext) {
  if (ext === "csv" || ext === "tsv") return csv(buf);
  if (buf.length > 8 && buf.readUInt32BE(0) === 0xd0cf11e0) { const e = new Error("chiffré ou ancien"); e.ole = buf.includes(Buffer.from("EncryptedPackage", "utf16le")) ? "mdp" : "ancien"; throw e; }
  const zip = unzip(buf), has = (p) => zip.names.some((n) => n === p);
  return has("word/document.xml") ? docx(zip) : has("xl/workbook.xml") ? xlsx(zip) : has("ppt/presentation.xml") ? pptx(zip) : (() => { throw new Error("contenu inconnu"); })();
}
/** Sort du texte les objets dont la place dépend de la page : une balise les remplace, retrouvée après la mise en page. */
export function pullAnchors(html, list) {
  let out = "", at = 0; const re = /<span class="an" data-y="(-?[\d.]+)"/g; let m;
  while ((m = re.exec(html))) {
    if (m.index < at) continue; let depth = 0, end = m.index; const tag = /<(\/?)span\b[^>]*>/g; tag.lastIndex = m.index; let t;
    while ((t = tag.exec(html))) { depth += t[1] ? -1 : 1; if (!depth) { end = tag.lastIndex; break; } }
    list.push({ y: +m[1], html: html.slice(m.index, end) }); out += html.slice(at, m.index) + `<a href="https://ancre.invalid/${list.length - 1}" style="position:absolute;left:0;top:0;width:3pt;height:3pt"></a>`; at = end;
  }
  return out + html.slice(at);
}
