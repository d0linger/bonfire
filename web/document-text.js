// Generated documents speak the language of the interface they are made in,
// with the interface's own wordings from i18n-de.json, so a heading reads the
// same on the page and on paper. Only the documents' own texts are translated:
// a name, label or note someone entered is framed with verbatim() where it sits
// inside a sentence and stays as written. The values a document stores or
// compares, such as its status, date and profile, keep their form.
import { germanText, unframed } from "./i18n.js";

let active = "en";

// The language the interface is shown in. Outside a browser, such as in tests,
// documents keep the wording of the sources unless a language is given.
export function interfaceLanguage() {
  return globalThis.document?.documentElement?.lang === "de" ? "de" : "en";
}

// Builds a document's texts in one language. build runs at once and must not
// wait, so no other document can change the language while it runs.
export function inLanguage(language, build) {
  const before = active;
  active = language === "de" ? "de" : "en";
  try {
    return build();
  } finally {
    active = before;
  }
}

// A document text in the language being built.
export function tr(text) {
  return active === "de" ? germanText(String(text)) : unframed(String(text));
}

// A document text for a document built earlier in the given language.
export const translatedIn = (language, text) => inLanguage(language, () => tr(text));

// A calendar date as the language writes it: 13.06.2040 in German. English
// documents keep the ISO form they always had. A moment, such as when a count
// was confirmed, shows the local day it fell on.
export function documentDate(value, language = active) {
  let text = String(value ?? "");
  const moment = /^\d{4}-\d{2}-\d{2}T/.test(text) ? new Date(text) : null;
  if (moment && !Number.isNaN(moment.getTime()))
    text = moment.getFullYear() + "-" + String(moment.getMonth() + 1).padStart(2, "0") + "-" +
      String(moment.getDate()).padStart(2, "0");
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!day) return value ?? "";
  if (language !== "de") return text;
  return day[3] + "." + day[2] + "." + day[1];
}

// A day as it is spoken, "1. Jänner", "1. Jänner 2026" or "Donnerstag, 1. Jänner 2026", and a span of days, which names a year both share once.
const spoken = (/** @type {string} */ language, /** @type {boolean} */ year, weekday = false) =>
  new Intl.DateTimeFormat(language === "de" ? "de-AT" : "en-GB", { weekday: weekday ? "long" : undefined, day: "numeric", month: "long", year: year ? "numeric" : undefined, timeZone: "UTC" });
export const spokenDay = (/** @type {string} */ iso, /** @type {string} */ language, year = false, weekday = false) => spoken(language, year, weekday).format(new Date(iso));
export const spokenSpan = (/** @type {string} */ from, /** @type {string} */ until, /** @type {string} */ language) =>
  spoken(language, true).formatRange(new Date(from), new Date(until)).replace(/\s*[–-]\s*/u, language === "de" ? " bis " : " to ");
