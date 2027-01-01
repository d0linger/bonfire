// Derives the interface texts from the sources.
//
// The browser code builds markup by concatenating strings. This walks every string-building
// expression, keeps the literal text and replaces computed parts with "{}". The result is the
// list of templates a translation has to cover, for example
// "Closing count pending for {} of {} wallets:". Server messages come from fail("…") and
// problem{…, "…"} in the Go sources, from the sentences a query chooses with THEN '…',
// and http.Error(…, "…") of the backup service. Run this file directly to print the catalogue as JSON, or with
// --untranslated <file> to list collected screen texts the German dictionary does not cover. With --sort it puts each
// wording where it belongs: a text that only a script loaded on demand holds into web/i18n-de-pages.json, with which it
// reaches the browser, any other into web/i18n-de.json. New wordings can be entered in either.
import { readdir, readFile } from "node:fs/promises";
import { parse } from "acorn";

const root = new URL("../", import.meta.url);
const serverRoot = new URL("server/", root);
const webRoot = new URL("web/", root);
// The pages themselves. What opens behind a link that asks for a receipt has a script of its own, which takes nothing
// from that of the page (build.mjs).
const markup = ["index.html", "receipt-link.html"], apart = ["receipt-link.html", "receipt-link.js"];
// These modules only build documents and data files. Their strings are not interface text.
const documentModules = new Set([
  "layouts.js",
  "letter.js",
  "letter-texts.js",
  "request-letter.js",
  "guest-sheets.js",
  "lfk.js",
  "word-profile.js",
  "word-renderer.js",
  "word-pdf-text.js",
  "render-original.js",
  "book-figures.js",
  "templates.js",
  "template-samples.js",
  "i18n.js",
]);
// Functions that return their argument as text.
const transparentCalls = new Set(["esc", "financialLabel", "priceCategoryLabel"]);
const limit = 128;
const boundary = "\u0000";

const lit = (text) => [[{ text }]];
function cross(a, b) {
  if (a.length * b.length > limit) return null;
  const out = [];
  for (const x of a) for (const y of b) out.push(x.concat(y));
  return out;
}
const branching = (node) => node.type === "ConditionalExpression" || node.type === "LogicalExpression";
// Alternatives of an expression: each is a list of literal and computed parts. Computed
// sub-expressions are collected in `opaque` so their own strings are visited afterwards.
function alternatives(node, opaque, splitBranches) {
  const dyn = () => {
    opaque.push(node);
    return [[{ dyn: true }]];
  };
  switch (node?.type) {
    case "Literal":
      return typeof node.value === "string" ? lit(node.value) : [[{ dyn: true }]];
    case "TemplateLiteral": {
      let out = lit(node.quasis[0].value.cooked ?? "");
      node.expressions.forEach((expression, i) => {
        if (out) out = cross(out, alternatives(expression, opaque, splitBranches) || [[{ dyn: true }]]);
        if (out) out = cross(out, lit(node.quasis[i + 1].value.cooked ?? ""));
      });
      return out;
    }
    case "BinaryExpression": {
      if (node.operator !== "+") return dyn();
      const left = alternatives(node.left, opaque, splitBranches),
        right = alternatives(node.right, opaque, splitBranches);
      return left && right ? cross(left, right) : null;
    }
    case "ConditionalExpression":
    case "LogicalExpression": {
      // Too many combinations: treat the choice as a break and read each branch on its own.
      if (splitBranches) {
        opaque.push(node.type === "ConditionalExpression" ? node.consequent : node.left);
        opaque.push(node.type === "ConditionalExpression" ? node.alternate : node.right);
        if (node.type === "ConditionalExpression") opaque.push(node.test);
        return [[{ text: boundary }]];
      }
      if (node.type === "ConditionalExpression") opaque.push(node.test);
      const a = alternatives(node.type === "ConditionalExpression" ? node.consequent : node.left, opaque, splitBranches),
        b = alternatives(node.type === "ConditionalExpression" ? node.alternate : node.right, opaque, splitBranches);
      return a && b && a.length + b.length <= limit ? a.concat(b) : null;
    }
    case "ParenthesizedExpression":
      return alternatives(node.expression, opaque, splitBranches);
    case "CallExpression":
      // An icon is markup without text, and the user's own words sit in an element of their own.
      if (node.callee.type === "Identifier" && /^(?:icon|own)$/.test(node.callee.name)) return [[{ text: boundary }]];
      if (node.callee.type === "Identifier" && transparentCalls.has(node.callee.name) && node.arguments.length === 1) {
        const probe = [];
        const inner = alternatives(node.arguments[0], probe, splitBranches);
        if (inner && !probe.length) return inner;
      }
      return dyn();
    default:
      return dyn();
  }
}
const isStringBuilder = (node) =>
  (node.type === "Literal" && typeof node.value === "string") ||
  node.type === "TemplateLiteral" ||
  (node.type === "BinaryExpression" && node.operator === "+") ||
  branching(node);
const containsString = (node) => {
  if (!node || typeof node !== "object") return false;
  if (node.type === "Literal") return typeof node.value === "string";
  if (node.type === "TemplateLiteral") return true;
  if (node.type === "BinaryExpression" && node.operator === "+") return containsString(node.left) || containsString(node.right);
  if (node.type === "ConditionalExpression") return containsString(node.consequent) || containsString(node.alternate);
  if (node.type === "LogicalExpression") return containsString(node.left) || containsString(node.right);
  return false;
};

const entities = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " " };
// Attributes whose value is shown or announced to the person using the page.
const textAttributes = /\b(?:aria-label|placeholder|title|alt|data-label|label)="([^"]*)"/g;
// The visible text of a markup template: text between tags plus the text attributes.
// Facts are joined with a middle dot; each part is translated on its own.
export function segments(template) {
  const out = [];
  for (const match of template.matchAll(textAttributes)) out.push(match[1]);
  // A "<" only starts a tag when a name or a slash follows, so "a < b" stays text.
  out.push(...template.replace(/<\/?[a-zA-Z][^>]*>?/g, boundary).split(boundary));
  return out
    .flatMap((segment) => segment.split("·"))
    .map((segment) =>
      segment
        .replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, (entity) => entities[entity])
        .replace(/\s+/g, " ")
        .trim()
        // A computed part glued to a word is markup such as an icon, not part of the sentence.
        .replace(/^(?:\{\})+(?=\S)/, "")
        .replace(/(?<=\S)(?:\{\})+$/, "")
        .replace(/(?:\{\}\s*)+\{\}/g, "{}")
        .trim(),
    )
    .filter(Boolean);
}
// Interface text has words. Selectors, paths, keys and markup fragments do not.
export function looksLikeText(segment) {
  const bare = segment.replace(/\{\}/g, " ").trim();
  if (!/[A-Za-zÄÖÜäöüß]{2}/.test(bare)) return false;
  if (/[=<>{}[\]\\|^$]|^[.#/?&]|\/api\/|^\w+\?|^https?:|^[a-z]+:[a-z]|\$\{/.test(bare)) return false;
  // File names and identifiers such as "Receipt-{}.pdf" or "bonfire-theme".
  if (!/\s/.test(bare) && /[-_.:]\w/.test(bare)) return false;
  // One capitalised word is a caption, also beside figures as in "Drinks 87,50".
  if (/^[A-ZÄÖÜ][a-zäöüß]{1,}[.…:]?$/.test(bare.replace(/\S*\d\S*/g, "").trim())) return true;
  const words = bare.split(/\s+/).filter((word) => /[A-Za-zÄÖÜäöüß]{2}/.test(word));
  if (words.length < 2) return false;
  // Lists of class names or keys: only lower-case tokens joined by hyphens.
  if (words.every((word) => /^[a-z]+(?:-[a-z]+)+$/.test(word) || /^[a-z-]+$/.test(word)) && /-/.test(bare)) return false;
  return /[A-Za-zÄÖÜäöüß]{3}/.test(bare);
}

function walk(node, visit, parent = null) {
  if (!node || typeof node.type !== "string") return;
  if (visit(node, parent) === false) return;
  for (const key of Object.keys(node)) {
    if (key === "type" || key === "start" || key === "end") continue;
    const value = node[key];
    if (Array.isArray(value)) for (const item of value) walk(item, visit, node);
    else if (value && typeof value.type === "string") walk(value, visit, node);
  }
}
const codeMethods =
  /^(querySelector|querySelectorAll|closest|matches|getAttribute|hasAttribute|removeAttribute|addEventListener|removeEventListener|createElement|createElementNS|namedItem|includes|startsWith|endsWith|indexOf|split|join|replace|replaceAll|padStart|padEnd|test|match|matchAll|localeCompare|get|has|set|delete|add|remove|toggle|contains|getItem|setItem|removeItem|digest|importKey|deriveKey|deriveBits|encode|decode|open|transaction|objectStore|createObjectStore|toLocaleLowerCase|toLocaleString|toLocaleDateString|toLocaleTimeString|toFixed|slice|getElementById|setAttribute|scrollTo|focus|getElementsByTagName|getElementsByTagNameNS|file|generateKey|sign|verify|encrypt|decrypt|exportKey|wrapKey|unwrapKey|register|postMessage|getRegistration|parseFromString|select|setProperty|at|trim)$/;
const textProperties = /^(textContent|innerHTML|innerText|outerHTML|title|placeholder|alt|ariaLabel|label|message|text)$/;
// Strings in these positions are code, not text.
function isCode(node, parent) {
  if (!parent) return false;
  if (/^(ImportDeclaration|ExportNamedDeclaration|ExportAllDeclaration|ImportExpression|ImportAttribute|SwitchCase)$/.test(parent.type)) return true;
  if (parent.type === "Property" && parent.key === node && !parent.computed) return true;
  if (parent.type === "MemberExpression") return true;
  if (parent.type === "BinaryExpression" && /^(===?|!==?|in|instanceof|<=?|>=?)$/.test(parent.operator)) return true;
  if (parent.type === "AssignmentExpression" && parent.right === node && parent.left.type === "MemberExpression") {
    const name = parent.left.property?.name;
    return !parent.left.computed && !textProperties.test(name || "");
  }
  if (parent.type === "CallExpression" && parent.callee !== node) {
    if (parent.callee.type === "MemberExpression" && !parent.callee.computed) {
      // insertAdjacentHTML(position, markup): only the position is code.
      if (parent.callee.property.name === "insertAdjacentHTML") return parent.arguments[0] === node;
      if (codeMethods.test(parent.callee.property.name)) return true;
    }
    if (parent.callee.type === "Identifier" && /^(icon|route|fetch|api|require|matchMedia|setTimeout|Symbol|BigInt|parseInt|cents)$/.test(parent.callee.name) && parent.arguments[0] === node) return true;
  }
  if (parent.type === "NewExpression" && parent.callee.type === "Identifier" && /^(Intl|Set|Map|URL|URLSearchParams|Blob|RegExp|DOMParser|TextEncoder|TextDecoder|File|Event|CustomEvent)$/.test(parent.callee.name)) return true;
  return false;
}

function addTemplate(found, template, origin) {
  for (const key of segments(template)) {
    if (!looksLikeText(key)) continue;
    if (!found.has(key)) found.set(key, new Set());
    found.get(key).add(origin);
  }
}
function readModule(found, name, source) {
  const ast = parse(source, { ecmaVersion: "latest", sourceType: "module" });
  const visit = (node, parent) => {
    if (!isStringBuilder(node) || !containsString(node)) return true;
    if (isCode(node, parent)) return false;
    let opaque = [];
    let options = alternatives(node, opaque, false);
    if (!options) {
      opaque = [];
      options = alternatives(node, opaque, true);
    }
    if (!options) return true;
    for (const option of options) addTemplate(found, option.map((part) => (part.dyn ? "{}" : part.text)).join(""), name);
    // Strings inside computed parts, such as call arguments, are texts of their own.
    for (const inner of opaque) walk(inner, visit, node);
    return false;
  };
  walk(ast, visit);
}

// Messages the server returns to the browser.
function readServer(found, name, source) {
  const text = '"((?:[^"\\\\]|\\\\.)*)"';
  for (const pattern of [
    new RegExp("\\bfail\\(\\s*" + text, "g"),
    new RegExp("\\bproblem\\{\\s*\\d+\\s*,\\s*" + text, "g"),
    new RegExp("\\bMessage\\s*[:=]\\s*" + text, "g"),
    // What the backup worker and the proxy in front of it answer.
    new RegExp("\\b(?:http\\.Error|badBackup)\\(\\s*\\w+\\s*,\\s*" + text, "g"),
    new RegExp("\\bremoteErr\\s*=\\s*" + text, "g"),
  ]) {
    for (const match of source.matchAll(pattern)) {
      const rest = source.slice(match.index + match[0].length, source.indexOf("\n", match.index));
      // A message continued with "+" has a computed tail, for example a list of names.
      const template = JSON.parse('"' + match[1] + '"') + (/^\s*\+/.test(rest) ? "{}" : "");
      addTemplate(found, template, name);
    }
  }
  // A query that finds out why something is refused names the reason as a full sentence.
  for (const [, reason] of source.matchAll(/\bTHEN\s+'([A-Z](?:[^']|'')*\.)'/g)) addTemplate(found, reason.replaceAll("''", "'"), name);
  // Errors written as a full sentence are shown to the person; terse ones only reach the log.
  for (const match of source.matchAll(new RegExp("\\b(?:errors\\.New|fmt\\.Errorf)\\(\\s*" + text, "g"))) {
    const message = JSON.parse('"' + match[1] + '"');
    if (/^[A-Z].*\.$/.test(message)) addTemplate(found, message.replace(/%[a-z]/g, "{}"), name);
  }
}

export async function catalogue() {
  const found = new Map();
  for (const name of (await readdir(webRoot)).sort()) {
    if (name.endsWith(".js") && !documentModules.has(name)) readModule(found, name, await readFile(new URL(name, webRoot), "utf8"));
    if (markup.includes(name)) addTemplate(found, await readFile(new URL(name, webRoot), "utf8"), name);
  }
  for (const name of (await readdir(serverRoot)).sort()) {
    if (name.endsWith(".go") && !name.endsWith("_test.go")) readServer(found, name, await readFile(new URL(name, serverRoot), "utf8"));
  }
  return new Map([...found].sort(([a], [b]) => a.localeCompare(b, "en")));
}

const readJSON = async (name) => JSON.parse(await readFile(new URL(name, webRoot), "utf8"));
// Every German wording by its English text, wherever it is kept.
export const wordings = async () => Object.assign(await readJSON("i18n-de.json"), ...Object.values(await readJSON("i18n-de-pages.json")));
// The wordings as they belong: those of the page and the documents, and for each script loaded on demand those of the texts
// that it alone holds. In doubt a text belongs to the page: a name such as "Done" stands in many places.
export async function sorted() {
  const names = (await readdir(webRoot)).filter((name) => name.endsWith(".js")), sources = new Map(), imports = new Map();
  for (const name of names) {
    const source = await readFile(new URL(name, webRoot), "utf8");
    sources.set(name, source);
    imports.set(name, parse(source, { ecmaVersion: "latest", sourceType: "module" }).body.map((node) => node.source?.value?.match(/^\.\/(.+\.js)$/)?.[1]).filter(Boolean));
  }
  for (const name of (await readdir(serverRoot)).filter((file) => file.endsWith(".go") && !file.endsWith("_test.go"))) sources.set(name, await readFile(new URL(name, serverRoot), "utf8"));
  for (const name of markup) sources.set(name, await readFile(new URL(name, webRoot), "utf8"));
  const brings = (name, all = new Set()) => {
    if (name === "shared.js" || all.has(name)) return all;
    all.add(name);
    for (const next of imports.get(name) || []) brings(next, all);
    return all;
  };
  const onDemand = [...JSON.parse((await readFile(new URL("build.mjs", root), "utf8")).match(/const onDemand = (\[[^\]]+\])/)[1]), "receipt-link"].sort();
  const scripts = new Map(onDemand.map((name) => [name, apart.includes(name + ".js") ? new Set(apart) : brings(name + ".js")]));
  // What the page brings itself speaks without them, even where one of them has a copy of it.
  const page = new Set(["app.js", ...imports.get("shared.js")].flatMap((name) => [...brings(name)]));
  const alone = (name, file) => scripts.get(name).has(file) && !page.has(file) && onDemand.every((other) => other === name || !scripts.get(other).has(file));
  const main = {}, pages = Object.fromEntries(onDemand.map((name) => [name, {}])), found = await catalogue(), all = await wordings();
  for (const [text, german] of Object.entries(all)) {
    const files = [...(found.get(text) || [])], parts = text.split("{}").map((part) => part.trim()).filter((part) => /\p{L}/u.test(part));
    const holder = files.length && onDemand.find((name) => files.every((file) => alone(name, file)));
    const elsewhere = [...sources].some(([file, source]) => !(holder && alone(holder, file)) && parts.every((part) => source.includes(part)));
    (holder && !elsewhere ? pages[holder] : main)[text] = german;
  }
  return { main, pages: Object.fromEntries(Object.entries(pages).filter(([, own]) => Object.keys(own).length)) };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop())) {
  const flag = process.argv.indexOf("--untranslated");
  if (flag > 0) {
    // Texts a browser run collected (tests/english-browser.mjs) that stay English in German.
    const { createTranslator } = await import("../web/i18n.js");
    const german = await wordings();
    const translate = createTranslator(german);
    const internal = new Set(JSON.parse(await readFile(new URL("ops/i18n-internal.json", root), "utf8")));
    const missing = new Set(), known = new Set(Object.values(german));
    // The collected file holds one JSON string per line.
    const collected = (await readFile(process.argv[flag + 1], "utf8")).split("\n").filter(Boolean).map((line) => JSON.parse(line));
    for (const text of new Set(collected)) {
      for (const part of text.split("·").map((piece) => piece.replace(/\s+/g, " ").trim())) {
        // A wording equal to its source, such as "Status", is translated all the same.
        // A part already in German, from a page shown in German, is covered too.
        const covered = internal.has(part) || Object.hasOwn(german, part) || translate(part) !== part || known.has(part);
        if (/\p{L}{2}/u.test(part) && !covered) missing.add(part);
      }
    }
    console.log([...missing].sort().join("\n"));
  } else if (process.argv.includes("--sort")) {
    const { main, pages } = await sorted(), { writeFile } = await import("node:fs/promises");
    await writeFile(new URL("i18n-de.json", webRoot), JSON.stringify(main, null, 2) + "\n");
    await writeFile(new URL("i18n-de-pages.json", webRoot), JSON.stringify(pages, null, 2) + "\n");
    console.log(Object.keys(main).length + " wordings of the page; " + Object.entries(pages).map(([name, own]) => name + " " + Object.keys(own).length).join(", "));
  } else {
    const entries = await catalogue();
    console.log(JSON.stringify(Object.fromEntries([...entries].map(([key, files]) => [key, [...files]])), null, 1));
  }
}
