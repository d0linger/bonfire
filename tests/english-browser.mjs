// The browser suites assert the English source wording, while the interface
// opens in German by default. Importing the browsers from here pins every page
// a suite opens to English; tests/language.mjs covers the German default.
//
// With BONFIRE_TEXT_AUDIT set to a file path, every text a suite brings on
// screen is also collected there. ops/i18n-catalogue.mjs --untranslated then
// lists the ones the German dictionary does not cover.
//
// With BONFIRE_TRACE_DIR set to a folder, every browser context records a
// Playwright trace, and each of its pages leaves a screenshot when it closes.
// A suite that passes removes them again, so the folder holds only what a
// failure left: open a trace with npx playwright show-trace <file>.
import { appendFileSync, mkdirSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import * as playwright from "playwright";

const auditFile = process.env.BONFIRE_TEXT_AUDIT;
const seen = new Set();
const traceDir = process.env.BONFIRE_TRACE_DIR;
const suite = basename(process.argv[1] || "suite", ".mjs");
const traceFiles = [];
let traced = 0;

async function record(context) {
  mkdirSync(traceDir, { recursive: true });
  const name = join(traceDir, suite + "-" + ++traced);
  await context.tracing.start({ screenshots: true, snapshots: true, sources: false, title: suite });
  const close = context.close.bind(context);
  // Every close waits for the same save, so closing the browser while a page's
  // own close still saves its context neither cuts the trace short nor lets the
  // suite end before the file is listed for removal.
  let saving = null;
  const save = async () => {
    for (const [index, page] of context.pages().entries()) {
      const picture = name + "-page" + (index + 1) + ".png";
      traceFiles.push(picture);
      await page.screenshot({ path: picture, fullPage: true, timeout: 5000 }).catch(() => {});
    }
    traceFiles.push(name + ".zip");
    await context.tracing.stop({ path: name + ".zip" }).catch(() => {});
  };
  context.close = async (options) => {
    saving ??= save();
    await saving;
    return close(options);
  };
}

function pinEnglish() {
  try {
    if (!localStorage.getItem("bonfire-language")) localStorage.setItem("bonfire-language", "en");
  } catch {
    // Pages without storage, such as about:blank, have no interface language.
  }
}

// Runs in the page: reports each text node and readable attribute once.
function collectTexts() {
  const readable = ["aria-label", "placeholder", "title", "alt", "data-label", "label"];
  const skipped = '[translate="no"], script, style, textarea, pre, code, svg, [contenteditable]';
  const pending = new Set();
  const reported = new Set();
  const note = (text) => {
    if (text && /\p{L}{2}/u.test(text) && !reported.has(text)) pending.add(text);
  };
  function read(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (!node.parentElement?.closest(skipped)) note(node.data);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE || node.closest(skipped)) return;
    for (const element of [node, ...node.querySelectorAll("*")]) {
      if (element.closest(skipped)) continue;
      for (const name of readable) note(element.getAttribute(name));
      for (const child of element.childNodes) if (child.nodeType === Node.TEXT_NODE) note(child.data);
    }
  }
  function flush() {
    if (!pending.size || typeof window.bonfireTextAudit !== "function") return;
    const batch = [...pending];
    pending.clear();
    for (const text of batch) reported.add(text);
    window.bonfireTextAudit(batch);
  }
  function start() {
    read(document.documentElement);
    new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.type === "childList") for (const node of mutation.addedNodes) read(node);
        else if (mutation.type === "characterData") read(mutation.target);
        else if (!mutation.target.closest(skipped)) note(mutation.target.getAttribute(mutation.attributeName));
      }
    }).observe(document.documentElement, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: readable,
    });
    setInterval(flush, 200);
    addEventListener("pagehide", flush);
  }
  if (document.documentElement) start();
  else addEventListener("DOMContentLoaded", start);
}

async function prepare(context) {
  if (traceDir) await record(context);
  await context.addInitScript(pinEnglish);
  if (auditFile) {
    await context.exposeFunction("bonfireTextAudit", (texts) => {
      for (const text of texts) seen.add(text);
    });
    await context.addInitScript(collectTexts);
  }
  return context;
}

function pinned(type) {
  return {
    name: () => type.name(),
    executablePath: () => type.executablePath(),
    async launch(options) {
      const browser = await type.launch(options);
      const newContext = browser.newContext.bind(browser);
      // Closing the browser closes its contexts first, so each keeps its trace.
      const closeBrowser = browser.close.bind(browser);
      browser.close = async (options) => {
        if (traceDir) for (const context of browser.contexts()) await context.close().catch(() => {});
        return closeBrowser(options);
      };
      browser.newContext = async (contextOptions) => prepare(await newContext(contextOptions));
      // A page opened straight from the browser owns its context and takes it along when it closes.
      browser.newPage = async (contextOptions) => {
        const context = await browser.newContext(contextOptions);
        const page = await context.newPage();
        page.once("close", () => context.close().catch(() => {}));
        return page;
      };
      return browser;
    },
    async launchPersistentContext(directory, options) {
      return prepare(await type.launchPersistentContext(directory, options));
    },
  };
}

// A suite that passed leaves no traces behind.
if (traceDir)
  process.on("exit", (code) => {
    if (code === 0) for (const file of traceFiles) rmSync(file, { force: true });
  });

if (auditFile)
  process.on("exit", () => {
    // One JSON string per line, so every suite of a run can add to the same file.
    if (seen.size) appendFileSync(auditFile, [...seen].map((text) => JSON.stringify(text) + "\n").join(""));
  });

export const chromium = pinned(playwright.chromium);
export const firefox = pinned(playwright.firefox);
export const webkit = pinned(playwright.webkit);
export const devices = playwright.devices;
