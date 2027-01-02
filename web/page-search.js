// @ts-check
// What the search everywhere finds beside bookings and contacts: every page and what can be done there, by its name, by
// what is said of it and by other words people use for it (page-words.json).
import { documentKinds, esc, icon, interfaceLanguage, translatedIn } from "./shared.js";
import others from "./page-words.json" with { type: "json" };

/**
 * page: where it is. press: the button there that opens it. show: one that acts at once, which is only brought into view.
 * doc: the document the documents page opens on. here: it belongs to the workspace that is open, an event too; any other
 * is the general cashbook's, as in the navigation. needs: whom it is for.
 * @typedef {{ id: string, page: string, glyph: string, title: string, text: string, press?: string, show?: string,
 *   doc?: string, here?: boolean, needs?: "keeps" | "books" | "reports" | "audits" | "writes" | "open" | "cash" | "running" | "event" }} Place
 * knows: whether the account's navigation has the page. keeps: it keeps the books. books: those of a fiscal year, which is
 * open. reports: it reads the reports of one. audits: it is an auditor's. writes: the open workspace can be changed.
 * open: the year's cashbook takes bookings. cash: its accounts can be checked now. running: its year is the one that runs.
 * event: an event is open. offers: whether the documents page has the document.
 * @typedef {{ knows: (page: string) => boolean, keeps: boolean, books: boolean, reports: boolean, audits: boolean, writes: boolean, open: boolean, cash: boolean, running: boolean, event: boolean, offers: (kind: typeof documentKinds[number]) => boolean }} Reach
 */
const act = (/** @type {string} */ name) => '[data-act="' + name + '"]', opens = (/** @type {string} */ name) => '[data-open-form="' + name + '"]';
/** @type {Place[]} */
const places = [
  { id: "overview", page: "Übersicht", glyph: "LayoutDashboard", title: "Overview", text: "Balance, what is to be done and the last bookings" },
  { id: "cash-check", page: "Übersicht", glyph: "Coins", title: "Check the cash", text: "Compare counted money with the book balance", press: act("checkCash"), needs: "cash" },
  { id: "earmarked", page: "Übersicht", glyph: "Coins", title: "Money with a purpose", text: "Overview · It stays in the balance and does not count as free", press: act("earmarked"), needs: "running" },
  { id: "task", page: "Übersicht", glyph: "ListChecks", title: "Add a task", text: "Overview · What you have to do by a day, once or every year", press: '[data-own-task="new"]', needs: "running" },
  { id: "cashbook", page: "Journal", glyph: "BookOpen", title: "Cashbook", text: "All bookings of the fiscal year" },
  { id: "record", page: "Journal", glyph: "Plus", title: "Record transaction", text: "Cashbook · Income or an expense, with its receipt", press: act("focusEntry"), needs: "open" },
  { id: "later", page: "Journal", glyph: "Camera", title: "Add receipts for later", text: "Cashbook · Photos now, the booking when there is time", press: act("collectReceipts"), needs: "open" },
  { id: "slips", page: "Journal", glyph: "Printer", title: "Print receipt slips", text: "Cashbook", press: act("printSlips"), needs: "books" },
  { id: "receipts", page: "Journal", glyph: "ListChecks", title: "Check receipts", text: "Cashbook · Each booking beside its receipt", press: act("checkReceipts") },
  { id: "own-receipt", page: "Journal", glyph: "FilePen", title: "Substitute receipt", text: "Cashbook · In the details of an expense whose receipt is missing", show: '[data-preset*="missing"]', needs: "open" },
  { id: "questions", page: "Journal", glyph: "MessageCircle", title: "Ask about a booking", text: "Cashbook · In the details of each booking", needs: "audits" },
  { id: "excel", page: "Journal", glyph: "Sheet", title: "Save bookings as Excel", text: "Cashbook · In the menu “More”", show: act("saveRows") },
  { id: "bank", page: "Kontoauszug", glyph: "Landmark", title: "Compare bank statement", text: "Shows what is missing in the cashbook", needs: "open" },
  { id: "events", page: "Veranstaltungsliste", glyph: "CalendarDays", title: "Events", text: "Each with its own bookings, wallets and prices" },
  { id: "event-new", page: "Veranstaltungsliste", glyph: "Plus", title: "Create event", text: "Events", press: opens("event"), needs: "open" },
  { id: "event-wallets", page: "Geldtaschen", glyph: "Wallet", title: "Wallets", text: "Of the open event · Issue, count and return", here: true, needs: "event" },
  { id: "event-bookings", page: "Zahlungen", glyph: "ArrowLeftRight", title: "Payments and costs", text: "Of the open event", here: true, needs: "event" },
  { id: "event-prices", page: "Preise", glyph: "Files", title: "Prices and printing", text: "Of the open event · Price list and price cards", here: true, needs: "event" },
  { id: "contacts", page: "Kontakte", glyph: "ContactRound", title: "Contacts", text: "Sponsors, donors and suppliers" },
  { id: "contact-new", page: "Kontakte", glyph: "Plus", title: "Add contact", text: "Contacts", press: act("focusEntry"), needs: "open" },
  { id: "donations", page: "Spenden", glyph: "HeartHandshake", title: "Donations", text: "Who gave what, and the report to the tax office" },
  { id: "donation-new", page: "Spenden", glyph: "Plus", title: "Record donation", text: "Donations", press: act("focusEntry"), needs: "open" },
  ...documentKinds.map((kind) => /** @type {Place} */ ({ id: "doc-" + kind.id, page: "Dokumente", glyph: "FileText", title: kind.name, text: "Documents · " + kind.hint, doc: kind.id, here: true })),
  { id: "documents", page: "Dokumente", glyph: "Files", title: "Documents", text: "Invoices, receipts and letters", here: true },
  { id: "templates", page: "Vorlagen", glyph: "Pencil", title: "Templates", text: "Documents · Their texts and how they look", here: true, needs: "writes" },
  { id: "reports", page: "Berichte", glyph: "ChartColumn", title: "Reports", text: "For the general assembly, the auditors and yourself", needs: "reports" },
  { id: "report-assembly", page: "Berichte", glyph: "ChartColumn", title: "For the general assembly", text: "Reports · Where the money came from and what it was spent on", press: "[data-assembly-report]", needs: "reports" },
  { id: "report-audit", page: "Berichte", glyph: "SquareCheckBig", title: "For the cash auditors", text: "Reports · Every booking, with room for the signatures", press: '[data-cash-report="audit"]', needs: "reports" },
  { id: "report-package", page: "Berichte", glyph: "Briefcase", title: "Review package for the whole year", text: "Reports · One file with all receipts", press: "[data-year-package]", needs: "reports" },
  { id: "report-donations", page: "Berichte", glyph: "HeartHandshake", title: "Donation report to the tax office", text: "Reports", press: act("donationReport"), needs: "books" },
  { id: "report-excel", page: "Berichte", glyph: "Sheet", title: "Yearly report as an Excel file", text: "Reports · Each booking on a line, with sums", press: '[data-cash-report="yearly"]', needs: "reports" },
  { id: "report-today", page: "Berichte", glyph: "Clock", title: "Where we stand today", text: "Reports · All bookings up to a day, with the balance before and after", press: '[data-cash-report="status"]', needs: "reports" },
  { id: "year-plan", page: "Berichte", glyph: "ListChecks", title: "Plan the year", text: "Reports · What you expect for each group, beside the bookings", press: "[data-budget-edit]", needs: "open" },
  { id: "closing", page: "Perioden", glyph: "ClipboardCheck", title: "Closing", text: "What is still to be done before the fiscal year is closed" },
  { id: "audit", page: "Perioden", glyph: "SquareCheckBig", title: "Record cash audit", text: "Closing · Who audited, when and with what result", press: '[data-cash-audit="record"]', needs: "books" },
  { id: "balances", page: "Perioden", glyph: "Landmark", title: "Account reconciliation", text: "Closing · The balance of each account at the end of the year", press: act("yearBalances"), needs: "books" },
  { id: "year-close", page: "Perioden", glyph: "ClipboardCheck", title: "Close fiscal year", text: "Closing", press: opens("scope-closure"), needs: "open" },
  { id: "years", page: "Geschäftsjahre", glyph: "CalendarDays", title: "Fiscal years", text: "All of them, and a new one", needs: "keeps" },
  { id: "organization", page: "Verwaltung", glyph: "Settings2", title: "Organization profile", text: "Name, address and bank details for documents" },
  { id: "exchange", page: "Datenaustausch", glyph: "ArrowLeftRight", title: "Data exchange", text: "Take over older account books, save the journal as a file", needs: "books" },
  { id: "accounts", page: "Feuerwehrkonten", glyph: "Landmark", title: "Treasury accounts", text: "Bank accounts and cash boxes with their opening balances" },
  { id: "wallets", page: "Wallet list", glyph: "Wallet", title: "Wallet list", text: "All wallets of the fire brigade, for every event" },
  { id: "backup", page: "Backup", glyph: "Database", title: "Backup", text: "When it runs, where the copies are, and how to restore one" },
  { id: "users", page: "Benutzer", glyph: "Users", title: "Users", text: "Accounts, their rights and the rules for signing in" },
  { id: "user-new", page: "Benutzer", glyph: "Plus", title: "Create user", text: "Users", press: '[data-account-action="create"]' },
  { id: "log", page: "Audit-Log", glyph: "FileText", title: "Audit log", text: "Who changed what, and when" },
  { id: "status", page: "Systemstatus", glyph: "Activity", title: "System status", text: "Version, backups, and whether the figures are right" },
  { id: "appearance", page: "Erscheinungsbild", glyph: "Image", title: "Appearance", text: "The picture at sign-in" },
  { id: "account", page: "Konto und Sicherheit", glyph: "FingerprintPattern", title: "Account and security", text: "Password, fingerprint, second step and your devices" },
  { id: "password", page: "Konto und Sicherheit", glyph: "Settings2", title: "Change password", text: "Account and security", press: '[data-personal="password"]' },
];

/**
 * In small letters without marks, and one way for what is written in several: "Prüfung" and "pruefung", "Kassabuch" and
 * "Kassenbuch".
 * @param {string} text
 */
const folded = (text) => text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ß/g, "ss").replace(/([aou])e/g, "$1").replace(/kassen?/g, "kassa");
/** @param {string} text */
const wordsOf = (text) => folded(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/**
 * How well a word fits, the best first: the name starts with it, a word of the name does, it is in the name, another word
 * for it starts with it, or what is said of it has it. A few letters are looked for at the start of words alone.
 * @param {string} word @param {{ name: string[], other: string[], said: string[] }} place
 */
function rank(word, { name, other, said }) {
  const starts = (/** @type {string} */ one) => one.startsWith(word), within = (/** @type {string} */ one) => word.length > 2 && one.includes(word);
  return name[0]?.startsWith(word) ? 0 : name.some(starts) ? 1 : name.some(within) ? 2 : other.some(starts) ? 3 : said.some(starts) ? 4 : other.some(within) || said.some(within) ? 5 : Infinity;
}
/**
 * The pages and functions a query finds and this account may open, the best first. Every word has to fit. first: how many
 * of them are listed at once, those whose name has every word before any others.
 * @param {string} query @param {Reach} reach @returns {{ places: Place[], first: number }}
 */
export function placesFor(query, { knows, offers, ...has }) {
  const words = wordsOf(query), language = interfaceLanguage();
  if (!words.length || folded(query).trim().length < 2) return { places: [], first: 0 };
  const found = places
    .filter(({ page, needs, doc }) => knows(page) && (!needs || has[needs]) && (!doc || documentKinds.some((kind) => kind.id === doc && offers(kind))))
    .map((place) => {
      const texts = { name: wordsOf(translatedIn(language, place.title)), said: wordsOf(translatedIn(language, place.text)), other: wordsOf(others[place.id] || "") };
      const fits = words.map((word) => rank(word, texts));
      return { place, named: Math.max(...fits) < 3, fit: fits.reduce((sum, fit) => sum + fit, 0) };
    })
    .filter(({ fit }) => fit < Infinity)
    .sort((a, b) => Number(b.named) - Number(a.named) || a.fit - b.fit);
  return { places: found.map(({ place }) => place), first: Math.min(5, found.filter(({ named }) => named).length || found.length) };
}
/** Their list: the first ones, the rest on a press. @param {{ places: Place[], first: number }} found */
export const placeList = ({ places: found, first }) => {
  if (!found.length) return "";
  const line = (/** @type {Place} */ { glyph, title, text }, /** @type {number} */ i) =>
    "<li" + (i < first ? "" : " hidden") + '><button type="button" class="task" data-place="' + i + '">' + icon(glyph) + "<span><strong>" + esc(title) + "</strong><small>" + esc(text) + "</small></span>" + icon("ChevronRight") + "</button></li>";
  const rest = found.length - first;
  return '<h3 id="place-title">Pages and functions</h3><ul aria-labelledby="place-title">' + found.map(line).join("") + "</ul>" +
    (rest > 0 ? '<button type="button" class="text-button" data-more-places>' + (rest === 1 ? "Show 1 more" : "Show " + rest + " more") + "</button>" : "");
};
/** For the test that opens every one of them. */
export const allPlaces = places;
