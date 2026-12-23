// Reconnaissance de texte, dans son propre processus. Les langues sont livrées
// avec l'application : aucune connexion n'est utilisée.
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const { createWorker } = require("tesseract.js");

let worker = null, current = "";
async function ready(langs) {
  if (current === langs) return worker;
  await worker?.terminate();
  worker = await createWorker(langs, 1, { langPath: fileURLToPath(new URL("./langs", import.meta.url)), cacheMethod: "none", errorHandler() {} });
  current = langs;
  return worker;
}

export async function recognize(png, langs) {
  const w = await ready(langs);
  const { data } = await w.recognize(Buffer.from(png), {}, { blocks: true, text: false });
  const lines = [];
  for (const b of data.blocks || []) for (const p of b.paragraphs) for (const l of p.lines) {
    const words = l.words.filter((x) => x.confidence >= 30 && x.text.trim()).map((x) => ({ text: x.text.trim(), bbox: [x.bbox.x0, x.bbox.y0, x.bbox.x1, x.bbox.y1] }));
    if (words.length) lines.push({ words, base: [l.baseline.x0, l.baseline.y0, l.baseline.x1, l.baseline.y1], height: l.bbox.y1 - l.bbox.y0 });
  }
  return lines;
}
export const stop = async () => { await worker?.terminate(); worker = null; current = ""; };

process.parentPort?.on("message", async ({ data: { png, langs } }) => {
  try { process.parentPort.postMessage({ ok: true, value: await recognize(png, langs) }); }
  catch (e) { process.parentPort.postMessage({ ok: false, error: String(e?.message || e) }); }
});
