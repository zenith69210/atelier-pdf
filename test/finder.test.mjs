import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { execFileSync } from "node:child_process"; import { createRequire } from "node:module";
import api from "../src/engine.mjs"; import { fileURLToPath } from "node:url"; const finder = createRequire(import.meta.url)("../src/finder.js"), here = path.dirname(fileURLToPath(import.meta.url));
test("photo prise appareil tourné : remise droite", () => {
  const { id, pages } = api.open({ file: path.join(here, "fixtures/photos/debout.jpg") }); assert.ok(pages[0].w > pages[0].h); api.close({ id });
});
test("action du Finder : posée une fois, retirée proprement, chemin protégé", { skip: process.platform !== "darwin" }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "finder-")), app = "/Applications/L'atelier & $(id) <x>.app";
  try {
    assert.equal(finder.add(app, dir), true); assert.equal(finder.add(app, dir), false);
    const c = path.join(dir, finder.LABEL + ".workflow", "Contents");
    {
      const get = (f, k) => execFileSync("/usr/bin/plutil", ["-extract", k, "raw", path.join(c, f)], { encoding: "utf8" }).trim();
      assert.equal(get("Info.plist", "NSServices.0.NSMenuItem.default"), "Convertir en PDF avec Atelier PDF");
      const cmd = get("document.wflow", "actions.0.action.ActionParameters.COMMAND_STRING"); assert.equal(execFileSync("/bin/sh", ["-c", cmd.replace("/usr/bin/open", "printf '%s|'"), "x", "/a b.docx"], { encoding: "utf8" }), `-n|-a|${app}|--args|--convertir|/a b.docx|`);
    }
    finder.remove(dir); assert.deepEqual(fs.readdirSync(dir), []);
    assert.ok(finder.eligible("/Applications/Atelier PDF.app")); assert.ok(!finder.eligible("/Volumes/Atelier PDF/Atelier PDF.app")); assert.ok(!finder.eligible(undefined));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
