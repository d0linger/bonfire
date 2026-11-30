// The browser suites assert the English source wording, while the interface
// opens in German by default. Importing the browsers from here pins every page
// a suite opens to English; tests/language.mjs covers the German default.
//
// With BONFIRE_TEXT_AUDIT set to a file path, every text a suite brings on
// screen is also collected there. ops/i18n-catalogue.mjs --untranslated then
// lists the ones the German dictionary does not cover.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import * as playwright from "playwright";

const auditFile = process.env.BONFIRE_TEXT_AUDIT;
const seen = new Set();

function pinEnglish() {
  try {
    if (!localStorage.getItem("bonfire-language")) localStorage.setItem("bonfire-language", "en");
  } catch {
    // Pages without storage, such as about:blank, have no interface language.
  }
}

// Runs in the page: reports each text node and readable attribute once.
function collectTexts() {
  const readable = ["aria-label", "placeholder", "title", "alt"];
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

if (auditFile)
  process.on("exit", () => {
    const earlier = existsSync(auditFile) ? JSON.parse(readFileSync(auditFile, "utf8")) : [];
    writeFileSync(auditFile, JSON.stringify([...new Set([...earlier, ...seen])].sort(), null, 1));
  });

export const chromium = pinned(playwright.chromium);
export const firefox = pinned(playwright.firefox);
export const webkit = pinned(playwright.webkit);
export const devices = playwright.devices;
