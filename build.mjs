import { build, transform } from "esbuild";
import sharp from "sharp";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import {
  mkdir,
  writeFile,
  readFile,
  copyFile,
  readdir,
} from "node:fs/promises";
import Ajv from "ajv/dist/2020.js";
import formats from "ajv-formats";
import standalone from "ajv/dist/standalone/index.js";
const schemas = JSON.parse(await readFile("web/variants.json", "utf8"));
const ajv = new Ajv({ code: { source: true, esm: true }, strict: false });
formats(ajv);
for (const [key, schema] of Object.entries(schemas))
  ajv.addSchema(schema, "urn:bonfire:" + key);
const generated = standalone(ajv, {
  t8: "urn:bonfire:T8",
  t9: "urn:bonfire:T9",
  t10: "urn:bonfire:T10",
});
const validators = {
  name: "bonfire-validators",
  setup(b) {
    b.onResolve({ filter: /^bonfire:validators$/ }, () => ({
      path: "variants",
      namespace: "generated",
    }));
    b.onLoad({ filter: /.*/, namespace: "generated" }, () => ({
      contents: generated,
      resolveDir: process.cwd(),
    }));
  },
};
const require = createRequire(import.meta.url);
const { Flame } = require("lucide");
const path = Flame.map(
  ([tag, attrs]) =>
    "<" +
    tag +
    " " +
    Object.entries(attrs)
      .map(([k, v]) => k + '="' + v + '"')
      .join(" ") +
    "/>",
).join("");
const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" width="29" height="29" viewBox="0 0 24 24" fill="none" stroke="#F08B64" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
  path +
  "</svg>";
const brandHash = createHash("sha256").update(svg).digest("hex");
if (
  brandHash !==
  "f12b47ae30d1c088420b3407eae7ad912218208440d851c8c848772ec7f46119"
)
  throw Error(
    "Die aus der Designübergabe übernommene Flamme hat sich verändert.",
  );
await mkdir("dist", { recursive: true });
await writeFile("dist/logo-original.svg", svg);
await copyFile("node_modules/lucide/LICENSE", "dist/lucide-license.txt");
// IBM Plex Sans ships with the application so the interface needs no font host.
const fontRoot = "node_modules/@fontsource/ibm-plex-sans/";
const fontFiles = ["latin", "latin-ext"].flatMap((subset) =>
  [400, 500, 600].map(
    (weight) => "ibm-plex-sans-" + subset + "-" + weight + "-normal.woff2",
  ),
);
await mkdir("dist/fonts", { recursive: true });
for (const file of fontFiles)
  await copyFile(fontRoot + "files/" + file, "dist/fonts/" + file);
await copyFile(fontRoot + "LICENSE", "dist/ibm-plex-sans-license.txt");
// Carlito sets the letters with Calibri's widths. The browser fetches it when
// a letter is made, so it stays out of the cached application shell; the
// server's renderer carries it inside its bundle.
const carlitoRoot = "node_modules/@expo-google-fonts/carlito/";
const carlito = {
  regular: carlitoRoot + "400Regular/Carlito_400Regular.ttf",
  bold: carlitoRoot + "700Bold/Carlito_700Bold.ttf",
};
for (const [face, file] of Object.entries(carlito))
  await copyFile(file, "dist/fonts/carlito-" + face + ".ttf");
await copyFile(carlitoRoot + "LICENSE_FONT", "dist/carlito-license.txt");
const embeddedFonts = {
  name: "bonfire-embedded-fonts",
  setup(b) {
    b.onResolve({ filter: /\/letter-fonts\.js$/ }, () => ({
      path: "letter-fonts",
      namespace: "embedded-fonts",
    }));
    b.onLoad({ filter: /.*/, namespace: "embedded-fonts" }, async () => {
      const fonts = {};
      for (const [face, file] of Object.entries(carlito))
        fonts[face] = (await readFile(file)).toString("base64");
      return {
        contents: "export async function letterFonts() { return " + JSON.stringify(fonts) + "; }",
      };
    });
  },
};
const iconSizes = [32, 192, 512];
// The maskable icon keeps the flame inside the circle a launcher may cut out.
for (const size of [...iconSizes, "maskable-512"]) {
  const maskable = typeof size === "string";
  const pixels = maskable ? 512 : size;
  const inset = maskable ? 8 : 5;
  const padded =
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
    pixels +
    '" height="' +
    pixels +
    '" viewBox="0 0 34 34"><rect width="34" height="34" fill="#20242B"/><g transform="translate(' +
    inset +
    " " +
    inset +
    ")" + (maskable ? " scale(0.75)" : "") + '" fill="none" stroke="#F08B64" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
    path +
    "</g></svg>";
  await sharp(Buffer.from(padded))
    .png()
    .toFile("dist/icon-" + size + ".png");
}
const staticFiles = [
  "index.html",
  "word-renderer.html",
  "manifest.webmanifest",
];
for (const file of staticFiles)
  await copyFile("web/" + file, "dist/" + file);
// The worker that takes receipts shared from a phone; it caches no app file.
const shareWorker = await transform(await readFile("web/share-sw.js", "utf8"), { minify: true, target: "es2022" });
await writeFile("dist/share-sw.js", shareWorker.code);
// A page is served in German, so it reads German before the script runs.
// The script takes each wording back to its English source, which therefore
// has to be unambiguous.
const { markupSource, sourceWordings } = await import("./web/i18n.js");
const wordings = JSON.parse(await readFile("web/i18n-de.json", "utf8")), pageWordings = JSON.parse(await readFile("web/i18n-de-pages.json", "utf8"));
async function germanPage(name, german) {
  const sources = sourceWordings(german);
  const word = (text) => {
    const [, lead, body, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
    const shown = body.split(" · ").map((part) => german[part] ?? part).join(" · ");
    const result = lead + shown + trail;
    if (result !== text && markupSource(result, sources) !== text)
      throw Error("The German page cannot be read back to English: " + body);
    return result;
  };
  const page = (await readFile("web/" + name, "utf8"))
    .replace('<html lang="en">', '<html lang="de">')
    .replace(/>([^<>]+)</g, (_, text) => ">" + word(text) + "<")
    .replace(/(\s(?:title|aria-label|placeholder|alt|data-label|label)=")([^"]*)"/g, (_, name, value) => name + word(value) + '"');
  await writeFile("dist/" + name, page);
}
await germanPage("index.html", wordings);
// The page behind a link that asks for a receipt opens on any phone, over any network. Its script is a small one
// of its own, which knows the wordings of its own texts only.
const { metafile: { inputs: linkInputs } } = await build({ entryPoints: ["web/receipt-link.js"], bundle: true, write: false, metafile: true, format: "esm" });
const linkTexts = (await Promise.all(["web/receipt-link.html", ...Object.keys(linkInputs).filter((name) => name.endsWith(".js"))].map((name) => readFile(name, "utf8")))).join();
const linkWordings = { ...Object.fromEntries(Object.entries(wordings).filter(([text]) => linkTexts.includes(text))), ...pageWordings["receipt-link"] };
await germanPage("receipt-link.html", linkWordings);
// The built-in pictures behind the sign-in card.
await mkdir("dist/backdrops", { recursive: true });
for (const file of (await readdir("web/backdrops")).filter((name) => name.endsWith(".webp")))
  await copyFile("web/backdrops/" + file, "dist/backdrops/" + file);
const styles = [
  "app.css",
  ...(await readdir("web"))
    .filter((name) => /^admin-.*\.css$/.test(name))
    .sort(),
];
await writeFile(
  "dist/app.css",
  (
    await Promise.all(styles.map((name) => readFile("web/" + name, "utf8")))
  ).join("\n"),
);
const lock = JSON.parse(await readFile("package-lock.json", "utf8"));
const inputHash = createHash("sha256");
const inputs = (await readdir("web"))
  .filter((name) => /\.(js|html|json|css|webmanifest)$/.test(name))
  .sort()
  .map((name) => "web/" + name);
for (const path of ["build.mjs", "package-lock.json", ...inputs]) {
  inputHash
    .update(path)
    .update("\0")
    .update(
      createHash("sha256")
        .update(await readFile(path))
        .digest(),
    );
}
// Every package whose code a build ships, for the notices that travel with it:
// the runtime packages of the lockfile, since jszip and html2canvas arrive as
// prebuilt files with their dependencies inside, and whatever a build reads.
// Optional packages, such as the canvas pdf.js uses under Node.js, ship only
// when a build reads them.
const shipped = new Set(
  Object.keys(lock.packages).filter(
    (path) => path && !lock.packages[path].dev && !lock.packages[path].optional && !path.includes("node_modules/@types/"),
  ),
);
async function bundle(options) {
  const { metafile } = await build({ ...options, metafile: true });
  for (const input of Object.keys(metafile.inputs)) {
    const root = input.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1];
    if (root) shipped.add(root);
  }
}
const renderBuild = {
  sourceSHA256: inputHash.digest("hex"),
  brandSHA256: brandHash,
  libraries: Object.fromEntries(
    ["jspdf", "docx", "pdf-lib", "docx-preview", "html2canvas"].map((name) => [
      name,
      lock.packages["node_modules/" + name].version,
    ]),
  ),
};
// The release the page is built from, named as the server names its own
// (server/release.go). Only the page's script carries it: export.js and the
// server's renderer stay the same from one release to the next.
const releaseCommit = process.env.BONFIRE_RELEASE_COMMIT || "";
const releaseName = /^[0-9a-f]{7,40}$/.test(releaseCommit)
  ? releaseCommit.slice(0, 7) + (process.env.BONFIRE_RELEASE_DATE ? " · " + process.env.BONFIRE_RELEASE_DATE : "")
  : "";
// What is needed now and then loads with it, and keeps the page's own script
// small: the pages of the administration and of the account, reading a bank statement or old
// account books, the files for the tax office, and the code of a till receipt
// once receipts are being photographed.
const onDemand = ["account-security", "admin-appearance", "admin-audit", "admin-backup", "admin-users", "assembly-report", "bank-compare", "book-checks", "booking-history", "booking-questions", "donor-check", "earmarked-funds", "historical", "news", "own-receipt", "page-search", "receipt-code", "task-entry", "tax-office", "year-package"];
// What such a script shares with the page (web/shared.js) it takes from the
// page's own script, which gives all of it on: nothing of it exists twice. It
// brings the German wording of the texts that only it holds.
const fromPage = {
  name: "bonfire-from-page",
  setup(b) {
    b.onResolve({ filter: /^\.\/shared\.js$/ }, () => ({ path: "./app.js", external: true }));
    b.onResolve({ filter: /^worded:/ }, ({ path }) => ({ path: path.slice(7), namespace: "worded" }));
    b.onLoad({ filter: /.*/, namespace: "worded" }, ({ path }) => ({
      contents: 'import { addWordings } from "./shared.js";\nexport * from "./' + path + '.js";\naddWordings(' + JSON.stringify(pageWordings[path]) + ");",
      resolveDir: process.cwd() + "/web",
    }));
  },
};
await bundle({
  define: { __BONFIRE_RENDER_BUILD__: JSON.stringify(renderBuild), __BONFIRE_RELEASE__: JSON.stringify(releaseName) },
  plugins: [validators],
  entryPoints: ["web/app.js"],
  external: ["./export.js", "./pdf-preview.js", ...onDemand.map((name) => "./" + name + ".js")],
  bundle: true,
  minify: true,
  // Umlauts as they are, each in half the room: modules are always read as UTF-8.
  charset: "utf8",
  format: "esm",
  target: "es2022",
  outfile: "dist/app.js",
});
// A script that knows other wordings than those of the page.
const knowing = (german) => ({
  name: "bonfire-wordings",
  setup(b) {
    b.onLoad({ filter: /[\\/]i18n-de\.json$/ }, () => ({ contents: JSON.stringify(german), loader: "json" }));
  },
});
// A file made in the browser may name what any page hands to it, so this script knows every wording.
await bundle({
  define: { __BONFIRE_RENDER_BUILD__: JSON.stringify(renderBuild) },
  plugins: [validators, knowing(Object.assign({}, wordings, ...Object.values(pageWordings)))],
  entryPoints: ["web/export.js"],
  bundle: true, minify: true, format: "esm", target: "es2022",
  outfile: "dist/export.js",
});
await bundle({
  plugins: [knowing(linkWordings)],
  entryPoints: ["web/receipt-link.js"],
  bundle: true, minify: true, charset: "utf8", format: "esm", target: "es2022",
  outfile: "dist/receipt-link.js",
});
await bundle({
  plugins: [fromPage],
  entryPoints: onDemand.map((name) => ({ in: pageWordings[name] ? "worded:" + name : "web/" + name + ".js", out: name })),
  bundle: true, minify: true, charset: "utf8", format: "esm", target: "es2022",
  outdir: "dist",
});
// pdf.js, which draws the preview of a receipt on the LFK form and the PDF
// receipts a phone opens, loads only then, with its parser as a worker.
const pdfRoot = "node_modules/pdfjs-dist/";
await bundle({
  entryPoints: { "pdf-preview": "web/pdf-preview.js", "pdf-worker": pdfRoot + "legacy/build/pdf.worker.mjs" },
  bundle: true, minify: true, format: "esm", target: "es2022",
  outdir: "dist",
});
// What some PDFs need beside it, fetched for those only: the letters a PDF
// names without carrying them, and the decoders of scans as plain scripts,
// since the page's policy runs no WebAssembly.
await mkdir("dist/pdf", { recursive: true });
for (const file of (await readdir(pdfRoot + "standard_fonts")).filter((name) => /\.(?:pfb|ttf)$/.test(name)))
  await copyFile(pdfRoot + "standard_fonts/" + file, "dist/pdf/" + file);
for (const file of ["jbig2", "openjpeg"])
  await copyFile(pdfRoot + "wasm/" + file + "_nowasm_fallback.js", "dist/pdf/" + file + "_nowasm_fallback.js");
await bundle({
  entryPoints: ["web/word-renderer.js", "web/theme.js"],
  bundle: true,
  minify: true,
  target: "es2022",
  outdir: "dist",
});
await bundle({
  define: { __BONFIRE_RENDER_BUILD__: JSON.stringify(renderBuild) },
  plugins: [validators, embeddedFonts],
  entryPoints: ["web/render-original.js"],
  platform: "node",
  format: "cjs",
  bundle: true,
  minify: true,
  outfile: "render-original.cjs",
});
// What the books add up to, for the server's checks of them.
await bundle({
  entryPoints: ["web/book-figures.js"],
  platform: "node", format: "cjs", bundle: true, minify: true, charset: "utf8",
  outfile: "book-figures.cjs",
});
// The copyright and license notices of the shipped packages, as their
// authors wrote them. A package without a notice file stops the build.
const licenseName = /^(?:licen[cs]e|copying|copyright|notice)(?:[._-]|$)/i;
const notices = new Map();
for (const root of [...shipped].sort()) {
  const pkg = JSON.parse(await readFile(root + "/package.json", "utf8"));
  if (notices.has(pkg.name + "@" + pkg.version)) continue;
  const names = (await readdir(root, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && licenseName.test(entry.name))
    .map((entry) => entry.name)
    .sort();
  const texts = await Promise.all(names.map((name) => readFile(root + "/" + name, "utf8")));
  // qrcode-generator states its copyright and MIT license only in the head
  // of its source; the MIT terms themselves come from another MIT package.
  if (!texts.length && pkg.name === "qrcode-generator") {
    const head = (await readFile(root + "/dist/qrcode.mjs", "utf8")).match(/^\/\/-+\r?\n([\s\S]*?)\r?\n\/\/-+/)?.[1];
    const mit = await readFile("node_modules/pdf-lib/LICENSE.md", "utf8");
    const terms = mit.indexOf("Permission is hereby granted");
    if (!head?.includes("Copyright") || pkg.license !== "MIT" || terms < 0) throw Error("Missing third-party notice for " + pkg.name);
    texts.push(head.replace(/^\/\/ ?/gm, ""), mit.slice(terms));
  }
  // isarray keeps its MIT notice in the README.
  if (!texts.length && pkg.name === "isarray") texts.push((await readFile(root + "/README.md", "utf8")).split("## License")[1] ?? "");
  if (!texts.length || texts.some((text) => !text.trim())) throw Error("Missing third-party notice for " + pkg.name);
  notices.set(pkg.name + "@" + pkg.version, pkg.name + " " + pkg.version + " (" + pkg.license + ")\n\n" + texts.join("\n\n").trim());
}
// The letters and decoders that come with pdf.js are the work of others.
for (const name of ["standard_fonts/LICENSE_FOXIT", "standard_fonts/LICENSE_LIBERATION", "wasm/LICENSE_JBIG2", "wasm/LICENSE_PDFJS_JBIG2", "wasm/LICENSE_OPENJPEG", "wasm/LICENSE_PDFJS_OPENJPEG"])
  notices.set("pdfjs-dist/" + name, "pdfjs-dist " + name + "\n\n" + (await readFile(pdfRoot + name, "utf8")).trim());
// Its build for older browsers carries core-js, whose notice comes from that package.
if (![...notices.keys()].some((name) => name.startsWith("core-js@"))) throw Error("Missing third-party notice for core-js");
// Prebuilt packages such as docx also carry code of others with its own
// notices. esbuild keeps those at the end of each script; they travel here too.
const kept = [];
for (const script of ["dist/app.js", "dist/export.js", "dist/pdf-preview.js", "dist/pdf-worker.js", ...onDemand.map((name) => "dist/" + name + ".js"), "dist/receipt-link.js", "dist/theme.js", "dist/word-renderer.js", "render-original.cjs", "book-figures.cjs"]) {
  const block = (await readFile(script, "utf8")).match(/\/\*! Bundled license information:\n([\s\S]*?)\*\/\s*$/)?.[1];
  if (block) kept.push("Kept in " + script.replace(/^dist\//, "") + ":\n\n" + block.trim());
}
await writeFile("dist/third-party-notices.txt", [...notices.values(), ...kept].join("\n\n--------------------\n\n") + "\n");
const files = [...staticFiles, ...[...iconSizes, "maskable-512"].map((n) => "icon-" + n + ".png"),
  "app.css", "app.js", "export.js", "pdf-preview.js", "pdf-worker.js", ...onDemand.map((name) => name + ".js"), "theme.js", "word-renderer.js", "lucide-license.txt", "logo-original.svg",
  "ibm-plex-sans-license.txt", "third-party-notices.txt", ...fontFiles.map((file) => "fonts/" + file)].sort();
const hash = createHash("sha256");
for (const f of files) hash.update(await readFile("dist/" + f));
hash.update(await readFile("web/sw.js"));
hash.update(JSON.stringify(files));
const version = "bonfire-" + hash.digest("hex").slice(0, 16);
const sw = await readFile("web/sw.js", "utf8");
const shellPaths = files.map((file) => file === "index.html" ? "/" : "/" + file);
const workerSource = "const CACHE=" + JSON.stringify(version) +
  ",FILES=" + JSON.stringify(shellPaths) + ";\n" + sw;
const worker = await transform(workerSource, { minify: true, target: "es2022" });
await writeFile("dist/sw.js", worker.code);
console.log("Web-Build", version, "Logo SHA-256", brandHash);
