// Builds the extension for one environment and writes its manifest.
//   node scripts/build.mjs --mode production   -> dist/      (needs .env.production with https addresses)
//   node scripts/build.mjs --mode development  -> dist-dev/  (your local backend, mock portal allowed)
//   node scripts/build.mjs --mode test         -> dist-test/ (throwaway test backend)
//   node scripts/build.mjs --mode office       -> dist-office/ (other computers on the office network, see .env.office)
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { build, loadEnv } from "vite";

const args = process.argv.slice(2);
const mode = args[args.indexOf("--mode") + 1] || "development";
const watch = args.includes("--watch");
const root = resolve(import.meta.dirname, "..");
const outDir = resolve(root, { production: "dist", development: "dist-dev", test: "dist-test", office: "dist-office" }[mode] || "dist-dev");
const env = loadEnv(mode, root, "VITE_");
const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));

function fail(msg) { console.error("\n  Build stopped: " + msg + "\n"); process.exit(1); }
let api, app;
try { api = new URL(env.VITE_API_URL); app = new URL(env.VITE_APP_URL || env.VITE_API_URL); }
catch { fail(`VITE_API_URL is missing or not a URL in .env.${mode}` + (mode === "production" ? " (copy .env.production.example)" : "")); }
if (mode === "production") {
  if (api.protocol !== "https:" || app.protocol !== "https:") fail("production addresses must use https");
  if (/^(localhost|127\.|10\.|192\.168\.)/.test(api.hostname)) fail("production must not point at localhost or an office address");
}

const MOCK = "http://localhost:5179/*";
const manifest = {
  manifest_version: 3,
  name: mode === "production" ? "CredFlow AI: Credentialing Assistant" : mode === "office" ? "CredFlow AI (office)" : `CredFlow AI (${mode})`,
  short_name: "CredFlow",
  version: pkg.version,
  description: "Fills approved credentialing portal forms with verified CredFlow provider data. You review and submit.",
  minimum_chrome_version: "120",
  icons: { 16: "icons/icon16.png", 32: "icons/icon32.png", 48: "icons/icon48.png", 128: "icons/icon128.png" },
  // Clicking the toolbar icon opens the side panel directly (set in the service worker).
  action: { default_title: "Open CredFlow", default_icon: { 16: "icons/icon16.png", 32: "icons/icon32.png" } },
  commands: { _execute_action: { suggested_key: { default: "Alt+Shift+C" }, description: "Open the CredFlow panel" } },
  side_panel: { default_path: "sidepanel.html" },
  // Optional public key: keeps the same extension id on every computer for unpacked installs (see README).
  ...(env.VITE_EXTENSION_KEY ? { key: env.VITE_EXTENSION_KEY.trim() } : {}),
  background: { service_worker: "background.js", type: "module" },
  // No content script runs on its own: the panel injects it into the active tab, only on a portal you allowed.
  permissions: ["sidePanel", "storage", "scripting", "activeTab", "idle", "alarms", "tabs"],
  host_permissions: [`${api.origin}/*`, ...(mode === "production" ? [] : [MOCK])],
  // Portal sites are asked for one at a time, when an approved portal is opened (never all websites at install).
  optional_host_permissions: ["https://*/*"],
  content_security_policy: {
    extension_pages: `default-src 'self'; script-src 'self'; object-src 'none'; style-src 'self'; img-src 'self' data:; connect-src ${api.origin}${mode === "development" || mode === "office" ? " 'self'" : ""}; frame-ancestors 'none'`,
  },
};

// Development: keep the folder Chrome has loaded (only old assets are replaced) and leave a build stamp,
// so an open CredFlow panel notices a new build and reloads itself (see src/sidepanel/devReload.ts).
const dev = mode === "development" || mode === "office";
function stamp() {
  if (!dev) return;
  const h = createHash("sha1");
  for (const f of ["background.js", "content.js", "manifest.json"]) { try { h.update(readFileSync(resolve(outDir, f))); } catch { /* not built yet */ } }
  writeFileSync(resolve(outDir, "build-id.json"), JSON.stringify({ id: Date.now(), worker: h.digest("hex") }));
}
const stampPlugin = { name: "credflow-stamp", closeBundle: stamp };

const common = { root, mode, logLevel: "warn", configFile: resolve(root, "vite.config.ts") };
if (!watch) rmSync(dev ? resolve(outDir, "assets") : outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
writeFileSync(resolve(outDir, "manifest.json"), JSON.stringify(manifest, null, 2));
const pages = build({ ...common, plugins: [stampPlugin], build: { outDir, emptyOutDir: false, watch: watch ? {} : null } });
const content = build({
  ...common, configFile: false, publicDir: false, plugins: [stampPlugin],
  build: {
    outDir, emptyOutDir: false, watch: watch ? {} : null, target: "chrome120", minify: mode === "production",
    lib: { entry: resolve(root, "src/content/index.ts"), formats: ["iife"], name: "CredFlowContent", fileName: () => "content.js" },
  },
});
await Promise.all([pages, content]);
stamp();
console.log(`  CredFlow extension (${mode}) built in ${outDir}\n  API: ${api.origin}\n  Load it in chrome://extensions with Load unpacked.`);
if (watch) console.log("  Watching for changes. An open CredFlow panel reloads itself after each rebuild.");
