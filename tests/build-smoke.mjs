import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { parse } from "acorn";
import { transform } from "esbuild";

const dist = new URL("../dist/", import.meta.url);
// Bundled fonts live in a subdirectory. Compare URL paths on every platform.
const files = (await readdir(dist, { recursive: true })).map((file) => file.replaceAll("\\", "/"));
const scripts = files.filter((file) => file.endsWith(".js"));
const entrypoints = new Set();
for (const page of ["index.html", "receipt-link.html", "word-renderer.html"]) {
  const html = await readFile(new URL(page, dist), "utf8");
  for (const [, path] of html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)) {
    assert.match(path, /^\/[\w./-]+\.js$/);
    assert.ok(scripts.includes(path.slice(1)), `${page} references missing ${path}`);
    entrypoints.add(path);
  }
}
for (const entry of ["/app.js", "/receipt-link.js", "/theme.js", "/word-renderer.js"]) {
  assert.ok(entrypoints.has(entry), `Missing production entry point ${entry}`);
}

for (const script of scripts) {
  const code = await readFile(new URL(script, dist), "utf8");
  const compact = await transform(code, {
    minifyWhitespace: true, target: "es2022", legalComments: "eof",
  });
  // Small differences come from printing an already compressed bundle a second time.
  assert.ok(Buffer.byteLength(compact.code) >= Buffer.byteLength(code) * 0.98,
    `${script} ships with removable whitespace`);
}

const appBundle = await readFile(new URL("app.js", dist), "utf8");
// What is needed now and then loads with it, and has to be there then.
const onDemand = new Set([...appBundle.matchAll(/import\("\.\/([\w-]+\.js)"\)/g)].map(([, name]) => name));
for (const name of ["export.js", "historical.js", "pdf-preview.js", "tax-office.js"]) assert.ok(onDemand.has(name), `${name} must load on demand`);
for (const name of onDemand) assert.ok(files.includes(name), `Missing on-demand script ${name}`);
assert.ok(Buffer.byteLength(appBundle) < 1024 * 1024, "Sign-in bundle exceeds its 1 MiB budget");
// These load through web/on-demand.js, by a name kept as a word. What they share with the page they take from its own
// script: that has to give each name on, and none of them brings the texts or other parts of the page a second time.
const syntax = (code) => parse(code, { ecmaVersion: "latest", sourceType: "module" }).body;
const given = new Set(syntax(appBundle).flatMap((node) => (node.type === "ExportNamedDeclaration" ? node.specifiers.map((s) => s.exported.name) : [])));
for (const name of ["account-security", "admin-appearance", "admin-audit", "admin-backup", "admin-users", "bank-compare", "book-checks", "booking-history", "booking-questions", "donor-check", "earmarked-funds", "news", "own-receipt", "page-search", "receipt-code", "task-entry", "year-package"]) {
  assert.ok(appBundle.includes(`"${name}"`) && files.includes(name + ".js"), `${name}.js must load on demand`);
  const code = await readFile(new URL(name + ".js", dist), "utf8");
  assert.ok(Buffer.byteLength(code) < 64 * 1024, `${name}.js brings parts of the page along`);
  for (const node of syntax(code)) {
    if (node.type !== "ImportDeclaration") continue;
    assert.equal(node.source.value, "./app.js", `${name}.js imports ${node.source.value}`);
    for (const { imported } of node.specifiers) assert.ok(given.has(imported.name), `app.js does not give ${imported.name} on to ${name}.js`);
  }
}

// What opens behind a link that asks for a receipt loads on any phone over any network, and nothing of the page with it.
assert.ok(files.includes("receipt-link.js") && Buffer.byteLength(await readFile(new URL("receipt-link.js", dist))) < 48 * 1024, "receipt-link.js brings parts of the page along");

// The wording of a text that only such a script holds comes with it, and none gets lost on the way.
const loaded = new Map(await Promise.all([...scripts].map(async (name) => [name, await readFile(new URL(name, dist), "utf8")])));
// However the script writes it: with quotes as they are or not, and with letters beyond ASCII as numbers.
const plain = (text) => text.replaceAll('\\"', '"').replace(/\\u([0-9a-f]{4})|\\x([0-9a-f]{2})/gi, (_, four, two) => String.fromCharCode(parseInt(four || two, 16)));
const readable = new Map();
const has = (name, text) => {
  if (!readable.has(name)) readable.set(name, plain(loaded.get(name)));
  return readable.get(name).includes(plain(JSON.stringify(text).slice(1, -1)));
};
const wordings = async (name) => JSON.parse(await readFile(new URL("../web/" + name, import.meta.url), "utf8"));
assert.deepEqual(Object.values(await wordings("i18n-de.json")).filter((text) => !has("app.js", text)), []);
for (const [name, own] of Object.entries(await wordings("i18n-de-pages.json")))
  for (const script of [name, "export"]) assert.deepEqual(Object.values(own).filter((text) => !has(script + ".js", text)), [], `${script}.js lacks wordings`);

const handlers = new Map();
let cacheName;
let shell;
globalThis.self = { addEventListener: (name, handle) => handlers.set(name, handle) };
globalThis.caches = {
  async open(name) {
    cacheName = name;
    return { addAll: (paths) => { shell = paths; } };
  },
};
await import("../dist/sw.js");
let installed;
handlers.get("install")({ waitUntil: (promise) => { installed = promise; } });
await installed;
assert.match(cacheName, /^bonfire-[a-f0-9]{16}$/);
assert.equal(new Set(shell).size, shell.length, "Duplicate precache URL");
assert.ok(shell.includes("/"), "Missing application shell");
for (const path of shell) {
  assert.ok(path === "/" || files.includes(path.slice(1)), `Missing precache file ${path}`);
}
// The interface font ships with the application and is available from the precache.
const css = await readFile(new URL("app.css", dist), "utf8");
const fonts = [...css.matchAll(/url\("\/(fonts\/[\w.-]+\.woff2)"\)/g)].map((match) => match[1]);
// Each face is named, so one file standing in for another weight or subset does not pass.
for (const subset of ["latin", "latin-ext"])
  for (const weight of [400, 500, 600]) {
    const font = `fonts/ibm-plex-sans-${subset}-${weight}-normal.woff2`;
    assert.ok(fonts.includes(font), `The stylesheet does not reference ${font}`);
  }
for (const font of fonts) {
  assert.ok(files.includes(font), `Missing font file ${font}`);
  assert.ok(shell.includes("/" + font), `Uncached font file ${font}`);
}
assert.doesNotMatch(css, /url\(\s*["']?(?:https?:)?\/\//, "The stylesheet must not load remote resources");
assert.doesNotMatch(css, /@import\s+["'](?:https?:)?\/\//i, "The stylesheet must not import a remote stylesheet");
assert.ok(files.includes("ibm-plex-sans-license.txt"), "Missing font license");
// The notices of the bundled packages ship with them, including those of the
// prebuilt bundles and of packages whose notice is not in a license file.
assert.ok(shell.includes("/third-party-notices.txt"), "Uncached third-party notices");
const notices = await readFile(new URL("third-party-notices.txt", dist), "utf8");
for (const holder of ["Andrew Dillon", "2016 Dolan", "2012 Niklas von Hertzen", "2009 Kazuhiko Arase", "Feross Aboukhadijeh", "Permission is hereby granted"])
  assert.ok(notices.includes(holder), `The third-party notices lack ${holder}`);
// So are the notices that prebuilt packages carry inside them, which esbuild
// keeps at the end of each script; theme.js keeps none. The server's renderer
// is built next to dist.
for (const script of ["app.js", "export.js", "word-renderer.js", "../render-original.cjs"]) {
  const kept = (await readFile(new URL(script, dist), "utf8")).match(/\/\*! Bundled license information:\n([\s\S]*?)\*\/\s*$/)?.[1];
  assert.ok(kept && notices.includes(kept.trim()), `The third-party notices lack those kept in ${script}`);
}
// The workers themselves are not part of the page: sw.js caches it, and
// share-sw.js only takes shared receipts under /share/. What a few PDFs need to
// be drawn is fetched with such a PDF, which comes from the server as well, and
// so is the page behind a link that asks for a receipt.
const forPdfs = files.filter((file) => file.startsWith("pdf/"));
for (const file of ["jbig2_nowasm_fallback.js", "openjpeg_nowasm_fallback.js", "LiberationSans-Regular.ttf", "FoxitSymbol.pfb"])
  assert.ok(forPdfs.includes("pdf/" + file), `Missing ${file} for the PDFs that need it`);
for (const script of scripts.filter((file) => !["sw.js", "share-sw.js", "receipt-link.js"].includes(file) && !forPdfs.includes(file))) {
  assert.ok(shell.includes("/" + script), `Uncached script ${script}`);
}
globalThis.location = new URL("https://bonfire.example.test");
handlers.get("fetch")({
  request: { method: "GET", url: new URL("/api/session", location).href },
  respondWith: () => assert.fail("The service worker intercepted a private API request"),
});
console.log(`Verified ${scripts.length} production scripts and ${shell.length} precached URLs.`);
