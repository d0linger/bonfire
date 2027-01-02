// The interface is written in English and shown in German unless the user
// chooses English. Translation happens where text reaches the page: text nodes
// and the attributes that carry readable text are replaced with their German
// counterpart from i18n-de.json, or from i18n-de-pages.json for those that only
// a script loaded on demand holds. Values the application stores, sends, exports
// or compares never pass through here, so finance rules and generated
// documents keep working on the original strings.
import german from "./i18n-de.json" with { type: "json" };

const storageKey = "bonfire-language";
// "data-label" is the caption a table cell shows once narrow screens stack the
// rows; "label" heads a group of list entries.
const readable = ["aria-label", "placeholder", "title", "alt", "data-label", "label"];
// Everything about these elements is data or code, never interface wording.
const verbatimParts = '[translate="no"], script, style, pre, code, svg, [contenteditable]';
// What a text field holds is data as well, its label and hint are not.
const untranslated = verbatimParts + ", textarea";
const cacheLimit = 4000;

const escapePattern = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Dates are written as "3 May 2026" or "7 January 2027"; German reads "3. Mai 2026" and "7. Jänner 2027".
const months = {
  Jan: "Jän.",
  Feb: "Feb.",
  Mar: "März",
  Apr: "Apr.",
  May: "Mai",
  Jun: "Juni",
  Jul: "Juli",
  Aug: "Aug.",
  Sep: "Sep.",
  Oct: "Okt.",
  Nov: "Nov.",
  Dec: "Dez.",
  January: "Jänner",
  February: "Februar",
  March: "März",
  April: "April",
  June: "Juni",
  July: "Juli",
  August: "August",
  September: "September",
  October: "Oktober",
  November: "November",
  December: "Dezember",
};
const monthDate = new RegExp("\\b(\\d{1,2}) (" + Object.keys(months).join("|") + ") (\\d{4})\\b", "g");
// Calendar dates are written as 13/06/2040; German reads 13.06.2040.
const dated = (text) =>
  text
    .replace(monthDate, (match, day, month, year) => day + ". " + months[month] + " " + year)
    .replace(/\b(\d{2})\/(\d{2})\/(\d{4})\b/g, "$1.$2.$3");

const sharedWord = /^(?:Event|Version|Revision) \{\}$/;

// A name inside a sentence, a list entry or an attribute cannot carry markup.
// verbatim() frames it with two invisible characters instead. The translator
// keeps a framed part as written, wherever the German wording puts it, and the
// frame never stays on the page: it is removed in either language.
const frameStart = "⁢";
const frameEnd = "⁣";
const frame = /[⁢⁣]/g;
const framed = /⁢([^⁢⁣]*)⁣/g;
// While the wording around them is translated, private-use characters hold the
// place of the framed parts. They are no letters, digits or spaces, so no
// wording and no template rule can take them for text.
const held = /([-])/g;
const isFramed = (text) => text.includes(frameStart) || text.includes(frameEnd);
export const unframed = (text) => (isFramed(text) ? text.replace(frame, "") : text);
export const verbatim = (value) => {
  const text = String(value ?? "").replace(frame, "");
  return text ? frameStart + text + frameEnd : "";
};

// Builds the lookup for one dictionary. A key is either a complete phrase or a
// template whose "{}" stand for values inserted at run time. Its add() takes in
// a further dictionary.
export function createTranslator(dictionary) {
  const exact = new Map();
  const templates = [];
  const cache = new Map();
  function add(more) {
    for (const [source, target] of Object.entries(more)) {
      exact.set(source, target);
      if (!source.includes("{}")) continue;
      const literals = source.split("{}");
      // A template without wording would match any text.
      if (!literals.some((part) => /\p{L}/u.test(part))) continue;
      templates.push({
        weight: literals.join("").length,
        needle: literals
          .map((part) => part.trim())
          .reduce((longest, part) => (part.length > longest.length ? part : longest), ""),
        // After a word German shares with English only a number or code counts as
        // the inserted value, so "Event Technik" stays what the person wrote.
        match: new RegExp(
          "^" + literals.map(escapePattern).join(sharedWord.test(source) ? "(\\S*\\d\\S*)" : "(.+?)") + "$",
          "s",
        ),
        target,
      });
    }
    // The most specific template wins when several could match.
    templates.sort((a, b) => b.weight - a.weight);
    cache.clear();
  }
  add(dictionary);

  // Inserted values and alternatives are only replaced when they are a known
  // phrase as a whole, so a name is never matched against a template.
  // "Payment method: Cash" – a known caption, a known value, or both.
  function labelled(text) {
    const colon = text.indexOf(": ");
    if (colon < 1) return null;
    const caption = text.slice(0, colon),
      value = text.slice(colon + 2);
    if (!exact.has(caption) && !exact.has(value)) return null;
    return (exact.get(caption) ?? caption) + ": " + (exact.get(value) ?? dated(value));
  }

  function phrase(text) {
    const known = exact.get(text);
    if (known !== undefined) return known;
    for (const template of templates) {
      if (!text.includes(template.needle)) continue;
      const found = template.match.exec(text);
      if (!found) continue;
      let index = 0;
      return template.target.replace(/\{\}/g, () => {
        const value = found[++index];
        return exact.get(value) ?? labelled(value) ?? dated(value);
      });
    }
    const pair = labelled(text);
    if (pair !== null) return pair;
    if (text.includes(" / ")) {
      const parts = text.split(" / ");
      if (parts.some((part) => exact.has(part)))
        return parts.map((part) => exact.get(part) ?? part).join(" / ");
    }
    return null;
  }

  function piece(part) {
    const body = part.trim();
    if (!body) return part;
    // The fixed space within an amount stays, so no line ends after the "€".
    const found = phrase(body.replace(/[^\S\u00a0]+/g, " "));
    if (found === null) return dated(part);
    return /^\s*/.exec(part)[0] + found + /\s*$/.exec(part)[0];
  }

  function worded(text) {
    // Without words only a date can need rewriting.
    if (!/\p{L}/u.test(text)) return dated(text);
    const cached = cache.get(text);
    if (cached !== undefined) return cached;
    // "·" joins independent statements, each of which is translated alone.
    const result = text.split("·").map(piece).join("·");
    if (cache.size >= cacheLimit) cache.clear();
    cache.set(text, result);
    return result;
  }

  // Returns the German text, or the text itself when no wording matches.
  // Parts framed by verbatim() come back as written and without their frame.
  function translate(text) {
    if (!isFramed(text)) return worded(text);
    const kept = [];
    const wording = text.replace(
      framed,
      (match, part) => "" + String.fromCharCode(0xe100 + kept.push(part) - 1) + "",
    );
    return unframed(
      worded(wording).replace(held, (match, slot) => kept[slot.charCodeAt(0) - 0xe100] ?? match),
    );
  }
  return Object.assign(translate, { add });
}
// The one translator of a page, for what it shows and for what it stores (document-text.js). It is built when first used.
let ofPage = null;
export const germanText = (text) => (ofPage ??= createTranslator(german))(text);
// A script loaded on demand brings the wordings of the texts that only it holds (i18n-de-pages.json).
export const addWordings = (more) => (ofPage ??= createTranslator(german)).add(more);

// What the application wrote, kept so that switching back needs no re-render
// and so that code reading text back from the page still sees the original.
const texts = new WeakMap();
const attributes = new WeakMap();
let language = "en";

// A list entry such as "Wallet · Nord" says with data-wording="lead" that only
// the statement before its first middle dot is interface wording; the rest is
// a name or a figure and stays as written.
// A statement after the lead that is a calendar date alone is the
// application's, so it takes the German form as every other date does; a name
// framed by verbatim() stays as written even where it looks like a date.
export function translateLead(translate, text) {
  const cut = text.indexOf("·");
  if (cut < 0) return translate(text);
  // Framed names are kept whole, middle dots of their own included.
  const rest = text
    .slice(cut)
    .split(/(\u2062[^\u2062\u2063]*\u2063)/)
    .map((piece) =>
      isFramed(piece)
        ? unframed(piece)
        : piece
            .split("·")
            .map((part) => (/^\s*\d{2}\/\d{2}\/\d{4}\s*$/.test(part) ? dated(part) : part))
            .join("·"),
    )
    .join("");
  return translate(text.slice(0, cut)) + rest;
}

function renderText(node) {
  const record = texts.get(node);
  const current = node.data;
  if (!record && language === "en" && !isFramed(current)) return;
  const source = record && record.shown === current ? record.source : current;
  const shown =
    language !== "de"
      ? unframed(source)
      : node.parentElement?.dataset.wording === "lead"
        ? translateLead(germanText, source)
        : germanText(source);
  if (shown === source) texts.delete(node);
  else texts.set(node, { source, shown });
  if (shown !== current) node.data = shown;
}

function renderAttribute(element, name) {
  const records = attributes.get(element);
  const record = records?.get(name);
  const current = element.getAttribute(name);
  if (current === null) {
    records?.delete(name);
    return;
  }
  if (!record && language === "en" && !isFramed(current)) return;
  const source = record && record.shown === current ? record.source : current;
  const shown = language === "de" ? germanText(source) : unframed(source);
  if (shown === source) records?.delete(name);
  else if (records) records.set(name, { source, shown });
  else attributes.set(element, new Map([[name, { source, shown }]]));
  if (shown !== current) element.setAttribute(name, shown);
}

function renderTree(node) {
  if (node.nodeType === Node.TEXT_NODE) {
    if (!node.parentElement?.closest(untranslated)) renderText(node);
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE || node.closest(verbatimParts)) return;
  const walker = document.createTreeWalker(
    node,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    {
      acceptNode: (candidate) =>
        candidate.nodeType === Node.ELEMENT_NODE ? (candidate.matches(verbatimParts) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)
        : candidate.parentNode.localName === "textarea" ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
    },
  );
  for (let current = node; current; current = walker.nextNode()) {
    if (current.nodeType === Node.TEXT_NODE) renderText(current);
    else for (const name of readable) if (current.hasAttribute(name)) renderAttribute(current, name);
  }
}

// The text the application wrote into a node, whatever language is shown.
// The frames of verbatim() are left out unless the caller shows the text again
// and wants the names in it to stay protected, those own() marked included.
export function sourceText(node, framed = false) {
  if (!node) return "";
  if (node.nodeType === 3) {
    const source = texts.get(node)?.source ?? node.data;
    return framed ? source : unframed(source);
  }
  let text = "";
  for (const child of node.childNodes) text += sourceText(child, framed);
  return framed && node.getAttribute?.("translate") === "no" ? verbatim(text) : text;
}

function storedLanguage() {
  try {
    const value = localStorage.getItem(storageKey);
    return value === "en" || value === "de" ? value : null;
  } catch {
    return null;
  }
}

// The German wordings with the English each is built from; none where two
// share it. Built once for all texts of a page: it covers the whole dictionary.
export function sourceWordings(dictionary = german) {
  const sources = new Map();
  for (const [source, target] of Object.entries(dictionary)) sources.set(target, sources.has(target) ? null : source);
  return sources;
}
// The page arrives in German, so a reader and a screen reader get German from
// the first byte. Its wording is taken back to the English it was built from,
// so English can still be chosen. Only the markup present at start passes
// here; everything the application writes later is English at the source.
export function markupSource(text, sources) {
  const [, lead, body, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
  if (!body) return null;
  const parts = body.split(" · ").map((part) => sources.get(part) ?? part);
  const source = lead + parts.join(" · ") + trail;
  return source === text ? null : source;
}
function adoptMarkup(root) {
  const sources = sourceWordings();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (candidate) =>
      candidate.nodeType === Node.ELEMENT_NODE && candidate.matches(untranslated)
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT,
  });
  for (let current = root; current; current = walker.nextNode()) {
    if (current.nodeType === Node.TEXT_NODE) {
      const source = markupSource(current.data, sources);
      if (source) texts.set(current, { source, shown: current.data });
      continue;
    }
    for (const name of readable) {
      const value = current.getAttribute(name);
      const source = value && markupSource(value, sources);
      if (source) attributes.set(current, new Map([...(attributes.get(current) || []), [name, { source, shown: value }]]));
    }
  }
}

// Shows the interface in the stored language, German by default, and keeps
// later renders in that language. Returns the active language code.
export function startLanguage() {
  const root = document.documentElement;
  const button = document.getElementById("language-mode");

  function apply(next) {
    language = next;
    root.lang = language;
    if (button) {
      // The control names the language it switches to, in that language.
      const target = language === "de" ? "en" : "de";
      const label = target === "de" ? "DE – auf Deutsch umstellen" : "EN – switch to English";
      button.lang = target;
      button.textContent = target.toUpperCase();
      button.setAttribute("aria-label", label);
      button.title = label;
    }
    renderTree(root);
  }

  adoptMarkup(root);
  new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      if (mutation.type === "characterData") renderTree(mutation.target);
      else if (mutation.type === "attributes") {
        if (!mutation.target.closest(verbatimParts))
          renderAttribute(mutation.target, mutation.attributeName);
      } else for (const node of mutation.addedNodes) renderTree(node);
    }
  }).observe(root, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: readable,
  });

  apply(storedLanguage() ?? "de");
  button?.addEventListener("click", () => {
    apply(language === "de" ? "en" : "de");
    try {
      localStorage.setItem(storageKey, language);
    } catch {
      // Browsers with storage disabled keep the choice for this page.
    }
  });
  window.addEventListener("storage", (event) => {
    if (event.key !== storageKey && event.key !== null) return;
    const next = storedLanguage() ?? "de";
    if (next !== language) apply(next);
  });
  return language;
}
