// Processus isolé : un PDF défectueux ne peut pas bloquer ni faire tomber l'interface.
import api, { UserError } from "./engine.mjs";
process.parentPort.on("message", ({ data: { n, fn, args } }) => {
  try {
    if (!Object.hasOwn(api, fn)) throw new Error("Fonction inconnue : " + fn);
    process.parentPort.postMessage({ n, ok: true, value: api[fn](args || {}) });
  } catch (err) {
    process.parentPort.postMessage({ n, ok: false, user: err instanceof UserError, error: String(err?.message || err) });
  }
});
