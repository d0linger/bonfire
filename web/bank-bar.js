// @ts-check
// Up to which day the cashbook was compared with the bank: a line above its list, with the way to compare a statement
// (bank-compare.js).
import { spokenDay, spokenSpan } from "./document-text.js";
import { verbatim } from "./i18n.js";
import { esc, icon, own } from "./workplace.js";

/** @typedef {{ since: string, until: string }} Span */
/** A statement of which every line was settled, as the server lists it (bank_comparisons.go). @typedef {{ Account: string, Since: string, Until: string }} Statement */

const dayAfter = (/** @type {string} */ date, days = 1) => new Date(Date.parse(date + "T00:00:00Z") + days * 864e5).toISOString().slice(0, 10);
/**
 * Up to which day statements cover the fiscal year, and the longest stretch before it that none does: more than a month,
 * as a small account has weeks without any line.
 * @param {Span[]} spans @param {{ Starts: string, Ends: string }} year @returns {{ until: string, gap: Span | null } | null}
 */
export function coverage(spans, { Starts, Ends }) {
  const within = spans.filter(({ since, until }) => until >= Starts && since <= Ends).sort((a, b) => a.since.localeCompare(b.since));
  if (!within.length) return null;
  const length = (/** @type {Span} */ span) => Date.parse(span.until) - Date.parse(span.since);
  let until = dayAfter(Starts, -1), /** @type {Span | null} */ gap = null;
  for (const span of within) {
    const between = { since: dayAfter(until), until: dayAfter(span.since, -1) };
    if (length(between) > 31 * 864e5 && (!gap || length(between) > length(gap))) gap = between;
    if (span.until > until) until = span.until;
  }
  return { until: until > Ends ? Ends : until, gap };
}

/** The way to the page that compares a statement. @param {string} look @param {string} [sign] */
export const bankWay = (look, sign = "") => '<button type="button" class="' + look + '" data-page="Kontoauszug"><span>Compare bank statement</span>' + sign + "</button>";
/**
 * @param {{ statements: Statement[], year: { Starts: string, Ends: string }, accounts: { ID: string, Data: { Label?: string } }[] | null, may: boolean, language: string }} shown
 *   accounts: those of a cashbook that keeps them, each with statements of its own. may: whether the account can compare one here
 */
export function bankBar({ statements, year, accounts, may, language }) {
  const lines = (accounts || [null]).flatMap((account) => {
    const found = coverage(statements.filter((st) => st.Account === (account?.ID || "")).map(({ Since, Until }) => ({ since: Since, until: Until })), year);
    if (!found) return [];
    const until = verbatim(spokenDay(found.until, language, true));
    return ["<strong>" + (account ? own(account.Data.Label) + " <span>" + esc("compared up to " + until) + "</span>" : esc("Compared with the bank up to " + until)) + "</strong>" +
      (found.gap ? "<small>" + esc("Not compared: " + verbatim(spokenSpan(found.gap.since, found.gap.until, language))) + "</small>" : "")];
  });
  // Until the first one it is a mere line, and on a phone an entry of the list's menu: not every brigade compares them.
  if (!lines.length) return may ? '<div class="bank-never"><p>Not compared with the bank yet.</p>' + bankWay("text-button") + "</div>" : "";
  return '<div class="bank-bar">' + icon("Check") + "<div>" + lines.map((line) => "<p>" + line + "</p>").join("") + "</div>" + (may ? bankWay("secondary", icon("ChevronRight")) : "") + "</div>";
}
