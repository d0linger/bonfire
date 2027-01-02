// @ts-check
// How a booking came to be what it is: who entered it, each correction with what stood there before, and why, the latest
// first (server/booking_history.go).
import { dat, dayAndTime, esc, eur, financialLabel, groupedIBAN, named, own } from "./shared.js";

/** @typedef {{ Label?: string, Date?: string, Amount?: number | null, Note?: string, Fields?: Record<string, string> | null, [field: string]: any }} Details what a booking holds */
/** @typedef {{ At: string, By: string, Did: "entered" | "corrected" | "deleted" | "returned" | "moved", From?: { Name: string, General: boolean }, Kind: string, Data: Details }} Step */
/** @typedef {{ title: string, from?: string, to?: string }} Change what stood there and what stands there now, as markup; one without them is only named */

const none = "—";
/** @type {(value: any) => string} */
const words = (value) => (value ? own(value) : none);
/** What a linked entry is called, for its ID. @typedef {(id: string) => string} Names */
/** @type {(value: any, names: Names) => string} */
const linked = (value, names) => (!value ? none : names(value) || (/^[0-9a-f-]{36}$|:/.test(value) ? "Linked entry" : own(value)));
// The details by the titles the form and the page give them.
/** @type {Record<string, [string, (value: any, names: Names) => string]>} */
const titles = {
  Amount: ["Amount", (value) => (value == null ? none : esc(eur(value)))],
  Date: ["Date", (value) => (value ? esc(dat(value)) : none)],
  Label: ["Description", words],
  Method: ["Payment method", (value) => (value ? esc(financialLabel(value)) : none)],
  Category: ["Category", words],
  Account: ["Account / source", linked], To: ["Destination", linked], Contact: ["Contact", linked], Wallet: ["Wallet", linked], Bar: ["Bar", linked], Reference: ["Reference", linked],
  Status: ["Status", (value) => (value ? esc(financialLabel(value)) : none)],
};
/** @type {typeof titles} */
const further = {
  payer: ["Business partner", words], issuer: ["Business partner", words], iban: ["IBAN", (value) => words(groupedIBAN(value))],
  due: ["Due date", titles.Date[1]], service: ["Service period", words], paymentRef: ["Bank transfer reference", words],
};
// The reasons BONFIRE writes by itself where nobody had to give one say nothing that the line does not.
const unsaid = ["Eigene Buchung berichtigt", "Konflikt übernommen"];
// The server's own order of the bookings, and the reason, are no details of the booking. Nor are the coins and notes of an
// amount that changed.
const beside = ["Note", "Fields", "PostingOrder", "BalanceOrder", "ImportNote", "FileAvailable"];

/** What a value says: an empty text, list or number of coins is stored or left out, and says nothing either way. @type {(value: any) => string} */
const said = (value) => {
  if (value == null || value === "" || value === false) return "";
  if (typeof value !== "object") return String(value);
  const parts = Object.entries(value).filter(([, part]) => part && said(part)).sort(([a], [b]) => (a < b ? -1 : 1));
  return parts.length ? JSON.stringify(parts) : "";
};
const same = (/** @type {any} */ a, /** @type {any} */ b) => said(a) === said(b);
/**
 * What a correction changed.
 * @param {Details} before @param {Details} after @param {Names} names @returns {Change[]}
 */
export function changesBetween(before, after, names) {
  /** @type {Change[]} */
  const found = [];
  let more = false;
  const compare = (/** @type {Record<string, any>} */ a, /** @type {Record<string, any>} */ b, /** @type {typeof titles} */ known, /** @type {string[]} */ left) => {
    for (const key of new Set([...Object.keys(known), ...Object.keys(a), ...Object.keys(b)])) {
      if (left.includes(key) || same(a[key], b[key])) continue;
      if (Object.hasOwn(known, key)) found.push({ title: known[key][0], from: known[key][1](a[key], names), to: known[key][1](b[key], names) });
      else more = true;
    }
  };
  compare(before, after, titles, same(before.Amount, after.Amount) ? beside : [...beside, "Pieces"]);
  compare(before.Fields || {}, after.Fields || {}, further, []);
  return more ? [...found, { title: "Further details" }] : found;
}
/** @param {Change} change */
const changeLine = ({ title, from, to }) =>
  "<p><span>" + title + "</span>" + (to == null ? "" : (from === none ? "" : ' <del><span class="visually-hidden">before</span> ' + from + "</del>") +
    ' <span aria-hidden="true">→</span> <strong><span class="visually-hidden">now</span> ' + to + "</strong>") + "</p>";

/**
 * @param {Step[]} steps the first one first
 * @param {Names} names
 * @param {boolean} [imported] whether it was read in from a file: its first note is the import's, and told apart
 */
export function bookingHistory(steps, names, imported = false) {
  const told = steps.map((step, i) => {
    const { At, By, Did, From, Data } = step, [day, time] = dayAndTime(At), { Note = "", Amount } = Data;
    const changes = Did === "corrected" && i ? changesBetween(steps[i - 1].Data, Data, names) : [];
    const said = {
      entered: Amount == null ? "<p>Entered</p>" : "<p>" + esc("Entered with " + eur(Amount)) + "</p>",
      corrected: changes.map(changeLine).join("") || "<p>Saved again without a change</p>",
      deleted: "<p>Deleted</p>", returned: "<p>Entered again</p>",
      moved: From ? "<p><span>Moved here from</span> " + named(From) + "</p>" : "<p>Moved here from a workspace you cannot open.</p>",
    }[Did];
    // The note of a booking never corrected stands among its details.
    const reason = Did === "corrected" || (Did === "entered" && !imported && steps.length > 1) ? Note.trim() : "";
    return "<li><div><strong>" + own(By) + "</strong> · <span>" + day + "</span>, <span>" + time + "</span></div>" + said +
      (reason && !unsaid.includes(reason) ? '<q translate="no">' + esc(reason) + "</q>" : "") + "</li>";
  });
  // A booking moved very often is not followed back to where it was entered.
  return '<ol class="booking-history" reversed>' + told.reverse().join("") + "</ol>" +
    (steps.length && steps[0].Did !== "entered" ? '<p class="muted">What was before that is not listed here.</p>' : "");
}
