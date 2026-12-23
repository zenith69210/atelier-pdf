// Ligne « Convertir en PDF avec Atelier PDF » du clic droit dans le Finder : une action rapide rangée dans la bibliothèque de l'utilisateur.
const fs = require("node:fs"), path = require("node:path"), os = require("node:os"), { execFile } = require("node:child_process");
const LABEL = "Convertir en PDF avec Atelier PDF", SERVICES = path.join(os.homedir(), "Library", "Services");
const TYPES = [
  ...["wordprocessingml.document", "wordprocessingml.document.macroenabled", "wordprocessingml.template", "spreadsheetml.sheet", "spreadsheetml.sheet.macroenabled", "spreadsheetml.template", "presentationml.presentation", "presentationml.presentation.macroenabled", "presentationml.slideshow", "presentationml.template"].map((t) => "org.openxmlformats." + t),
  "com.microsoft.word.doc", "public.rtf", "org.oasis-open.opendocument.text", "public.comma-separated-values-text", "public.tab-separated-values-text",
  "public.png", "public.jpeg", "com.compuserve.gif", "com.microsoft.bmp", "public.tiff", "org.webmproject.webp", "public.heic", "public.heif", "public.html",
];
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const xml = (v) => typeof v === "string" ? `<string>${esc(v)}</string>` : typeof v === "boolean" ? `<${v}/>` : typeof v === "number" ? `<integer>${v}</integer>` : Array.isArray(v) ? `<array>${v.map(xml).join("")}</array>` : `<dict>${Object.entries(v).map(([k, x]) => `<key>${esc(k)}</key>${xml(x)}`).join("")}</dict>`;
const plist = (o) => `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">${xml(o)}</plist>\n`;
const sh = (s) => `'${s.replaceAll("'", "'\\''")}'`;

/** Contenu de l'action rapide pour l'application `bundle`. */
function files(bundle) {
  const text = { Container: "List", Optional: true, Types: ["com.apple.cocoa.string"] };
  return {
    "Info.plist": plist({ CFBundleIdentifier: "local.atelier.pdf.convertir", CFBundleName: LABEL, NSServices: [{ NSMenuItem: { default: LABEL }, NSMessage: "runWorkflowAsService", NSRequiredContext: { NSApplicationIdentifier: "com.apple.finder" }, NSSendFileTypes: TYPES }] }),
    "document.wflow": plist({
      AMApplicationBuild: "534", AMApplicationVersion: "2.10", AMDocumentVersion: "2",
      actions: [{ action: {
        ActionBundlePath: "/System/Library/Automator/Run Shell Script.action", ActionName: "Run Shell Script", BundleIdentifier: "com.apple.RunShellScript", "Class Name": "RunShellScriptAction", AMActionVersion: "2.0.3", CFBundleVersion: "2.0.3", AMAccepts: text, AMProvides: { Container: "List", Types: ["com.apple.cocoa.string"] },
        ActionParameters: { CheckedForUserDefaultShell: true, COMMAND_STRING: `/usr/bin/open -n -a ${sh(bundle)} --args --convertir "$@"`, inputMethod: 1, shell: "/bin/sh", source: "" },
        InputUUID: "7E0C5B1A-6B0B-4B57-9E43-2A8C1D2F4A01", OutputUUID: "7E0C5B1A-6B0B-4B57-9E43-2A8C1D2F4A02", UUID: "7E0C5B1A-6B0B-4B57-9E43-2A8C1D2F4A03",
      } }],
      connectors: {},
      workflowMetaData: { serviceApplicationBundleID: "com.apple.finder", serviceApplicationPath: "/System/Library/CoreServices/Finder.app", serviceInputTypeIdentifier: "com.apple.Automator.fileSystemObject", serviceOutputTypeIdentifier: "com.apple.Automator.nothing", serviceProcessesInput: 0, workflowTypeIdentifier: "com.apple.Automator.servicesMenu" },
    }),
  };
}
const place = (dir = SERVICES) => path.join(dir, LABEL + ".workflow");
const refresh = () => execFile("/System/Library/CoreServices/pbs", ["-update"], { timeout: 20000 }, () => {});
/** Pose ou met à jour l'action ; n'écrit rien si elle est déjà bonne. */
function add(bundle, dir) {
  const to = path.join(place(dir), "Contents"), want = files(bundle); let changed = false;
  for (const [n, s] of Object.entries(want)) { const f = path.join(to, n); let old = null; try { old = fs.readFileSync(f, "utf8"); } catch {} if (old !== s) { fs.mkdirSync(to, { recursive: true }); fs.writeFileSync(f, s); changed = true; } }
  if (changed && !dir) refresh(); return changed;
}
function remove(dir) { fs.rmSync(place(dir), { recursive: true, force: true }); if (!dir) refresh(); }
/** Seulement depuis le dossier Applications : pas depuis l'image disque ni un dossier provisoire. */
const eligible = (bundle) => !!bundle && [path.join("/", "Applications"), path.join(os.homedir(), "Applications")].some((d) => bundle.startsWith(d + "/"));
module.exports = { LABEL, TYPES, files, add, remove, eligible };
