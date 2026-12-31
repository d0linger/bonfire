// What a book starts with and what it adds up to. Free of anything only a page has: the server calculates with it too,
// after an update and every night (book-figures.js).
import { closure } from "./context.js";
import { differingBalances, monetary, standingBalances, summary } from "./domain.js";

/** @typedef {import("./domain.js").Row} Row */
/** @typedef {{ General: boolean, Accounts: boolean }} Book */

// One opening balance per account (or one in total) makes the book balance usable.
// A later one repeats the book balance of its day; one that differs is a second.
// An event without one starts at zero: its change money is counted in the
// wallets and is never revenue.
/** @param {Book} e @param {Row[]} rows @param {boolean} [whole] */
export function openingState(e, rows, whole = true) {
  const openings = (list) => list.filter((r) => r.Kind === "opening"), account = (r) => (e.Accounts ? r.Data.Account || "" : "total");
  const opening = openings(standingBalances(rows, e.Accounts)), opened = opening.map(account);
  // The accounts with two that contradict each other.
  const contradicting = new Set([...opened.filter((id, i) => opened.indexOf(id) < i), ...openings(differingBalances(rows, e.Accounts)).map(account)]);
  const duplicate = contradicting.size > 0;
  const zero = whole && !e.General && !opening.length;
  return {
    opening,
    contradicting,
    duplicate,
    zero,
    start: zero
      ? 0
      : opening.length && !duplicate
        ? opening.reduce((n, r) => n + r.Data.Amount, 0)
        : null,
  };
}
// What the book balance is made of, independent of any filter.
/** @param {Book} e @param {Row[]} rows */
export function bookFigures(e, rows) {
  const report = closure(rows, e.Accounts, false, rows, undefined, !e.General)["report.closing"], { opening, duplicate, zero, start } = openingState(e, rows);
  return {
    money: summary(rows), opening, duplicate, zero, start, counted: report.actual_closing_cents,
    book: duplicate ? null : report.book_balance_cents, accounts: start == null ? [] : report.account_lines || [],
  };
}

// The figures the server compares, each with the number of its rule. A release that calculates one differently on purpose
// raises its number: that figure is not compared with what the release before noted, and raises no alarm. As long as the
// number is not raised, the figures of a fixed book in tests/book-figures.test.mjs fail.
export const rules = { bookings: 1, receipts: 1, documents: 1, opening: 1, income: 1, expenses: 1, balance: 1, counted: 1 };
const noBooking = new Set(["opening", "actual", "price"]);
/** @param {Book} e @param {Row[]} rows @returns {Record<keyof typeof rules, number | null>} */
export function checkedFigures(e, rows) {
  const { money, start, book, counted } = bookFigures(e, rows), count = (is) => rows.filter((r) => is(r.Kind)).length;
  return {
    bookings: count((kind) => monetary.has(kind) && !noBooking.has(kind)),
    receipts: count((kind) => kind === "attachment"),
    documents: count((kind) => kind === "original"),
    opening: start, income: money.receipts, expenses: money.paid, balance: book, counted,
  };
}
