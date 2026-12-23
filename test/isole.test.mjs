import test from "node:test"; import assert from "node:assert/strict"; import path from "node:path"; import Module, { createRequire } from "node:module"; import { pathToFileURL } from "node:url";
const load = Module._load; Module._load = (n, ...a) => (n === "electron" ? {} : load(n, ...a)); const { inside } = createRequire(import.meta.url)("../src/print.js"); Module._load = load;
test("fenêtre de conversion : son dossier seulement, même avec « ~ », accents ou espaces", () => {
  const dir = path.resolve("RUNNER~1", "é à"), own = inside(dir), u = pathToFileURL(path.join(dir, "b 1.html")).href;
  assert.ok(own(u)); assert.ok(own(u.replace(/%7E/i, "~"))); assert.ok(own(pathToFileURL(path.join(dir, "..image.png")).href));
  for (const x of [pathToFileURL(dir + "-autre/x.html").href, pathToFileURL(path.join(dir, "..", "x")).href, u.replace(/b%201.html$/, "%2e%2e/%2e%2e/x"), "file://serveur/partage/x", "https://exemple.fr/", "file:///%zz"]) assert.ok(!own(x), x);
});
