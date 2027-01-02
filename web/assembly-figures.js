// @ts-check
// A fiscal year by the groups of the report for the general assembly (report-groups.js): what its bookings come to, what was
// there before and after them, and what is planned for it. The report (assembly-report.js) and the plan (year-plan.js) count
// with the same figures.
import { openingState, partnerNames, today } from "./shared.js";
import { groupedBookings, groupSums, learnedFrom, named } from "./report-groups.js";

/**
 * @typedef {import("./domain.js").Row} Row
 * @typedef {"in" | "out"} Side
 * @typedef {{ ID: string, Name: string, Starts: string, Ends: string, Closed: boolean }} Year
 * @typedef {{ ID: string, Name: string, General: boolean, Accounts: boolean, ReceiptsCents?: number, PaidCents?: number, OutstandingCents?: number }} Space
 * @typedef {{
 *   ID: string, Name: string, Space: string, Part?: string, General: boolean, Ledger?: boolean, Documented?: boolean, Workspaces?: string[], Cashbook?: string,
 *   Opening?: number | null, Actual?: number | null, OpeningElsewhere?: number, Lines?: { Event: string }[] | null,
 * }} Balance an account of the year, or the total of a cashbook kept without accounts, whose ID is the cashbook's (server/fire_accounts.go)
 * @typedef {{ event: Space, rows: Row[], assigned: Record<string, unknown>, chosen: Record<string, string> }} Book
 * @typedef {{ year: Year, books: Book[], events: Space[], balances: Balance[] }} YearBooks a fiscal year as the server holds it
 * @typedef {ReturnType<typeof groupedBookings>[number] & { book: Book }} Grouped
 * @typedef {{ Year: string, Revision: number, Income: Record<string, number>, Expenses: Record<string, number>, Grouped?: boolean }} Plan as the server keeps it (server/budget.go)
 */

export const sides = /** @type {Side[]} */ (["in", "out"]);
const added = (/** @type {(number | null | undefined)[]} */ amounts) =>
  amounts.length && amounts.every((v) => v != null) ? amounts.reduce((/** @type {number} */ n, v) => n + Number(v), 0) : null;

// What the cashbooks began with: their opening balances, or what was on the accounts that a book kept as a total documents.
// Cashbooks that share such an account have one name in Cashbook, and their accounts hold the money of them all.
function openingOf(/** @type {Book[]} */ books, /** @type {Balance[]} */ balances, /** @type {string} */ until) {
  const begun = books.map(({ event, rows }) => ({
    ...openingState(event, rows.filter((r) => !r.Data.Retired && (!r.Data.Date || r.Data.Date <= until))),
    used: books.length === 1 || rows.some((r) => r.Data.Amount), cashbook: balances.find((b) => b.ID === event.ID)?.Cashbook || event.ID,
  }));
  if (begun.some(({ duplicate }) => duplicate)) return null;
  return added([...new Set(begun.map(({ cashbook }) => cashbook))].flatMap((cashbook) => {
    const together = begun.filter((b) => b.cashbook === cashbook), stated = together.flatMap(({ start }) => start ?? []), used = together.filter((b) => b.used || b.start != null);
    if (stated.length && stated.length === used.length) return stated;
    // What a workspace with accounts of its own has on them is not the cashbook's.
    const held = added(balances.filter((b) => b.Documented && b.Cashbook === cashbook).map((b) => (b.Opening == null ? null : b.Opening - (b.OpeningElsewhere || 0))));
    // A further cashbook that was never used says nothing.
    return used.length || held != null ? [held] : [];
  }));
}

/**
 * What the report says of a fiscal year, up to its last day or, while it runs, up to today.
 * @param {YearBooks} shown @param {Map<string, string>} [learned] @param {string} [now]
 */
export function yearReport({ year, books, balances }, learned, now = today()) {
  const until = year.Closed || now > year.Ends || now < year.Starts ? year.Ends : now;
  /** @type {Grouped[]} */
  const bookings = books.flatMap((book) => groupedBookings(book, partnerNames(book.rows), learned).map((b) => ({ ...b, book })))
    .filter(({ row }) => String(row.Data.Date) <= until).sort((a, b) => String(a.row.Data.Date).localeCompare(String(b.row.Data.Date)));
  const sum = (/** @type {Side} */ side) => bookings.reduce((n, b) => n + (b.side === side ? b.amount : 0), 0);
  const opening = openingOf(books, balances, until), income = sum("in"), spent = sum("out");
  // Documented accounts hold the money of the cashbook total beside them: it counts once, as that total.
  const accounts = balances.filter((b) => !b.Documented && (b.General || b.Ledger || !b.Space)), cashbooks = new Set(books.map(({ event }) => event.ID));
  // An account with money of an event on it says nothing of the cashbooks alone, nor does a total without what one of them has elsewhere.
  const mixed = balances.some((b) => b.Lines?.some(({ Event }) => cashbooks.has(Event) === !!b.Documented) && (b.Documented || accounts.includes(b)));
  return {
    year, until, bookings, accounts, opening, income, spent,
    groups: { in: groupSums(bookings, "in"), out: groupSums(bookings, "out") },
    closing: opening == null ? null : opening + income - spent,
    counted: until === year.Ends && !mixed ? added(accounts.map((b) => b.Actual)) : null,
  };
}
/** @typedef {ReturnType<typeof yearReport>} Report */

/** The reports of fiscal years, each learning from the choices made in any of them. @param {YearBooks[]} years the latest first */
export function reportsOf(years) {
  const learned = learnedFrom(years.flatMap(({ books }) => books).reverse(), partnerNames);
  return years.map((each) => yearReport(each, learned));
}

const planned = /** @type {const} */ ({ in: "Income", out: "Expenses" });
/**
 * A plan's amounts by group, what has none as "". A plan from before the groups names categories: each is the group that is
 * called like it, or one of its own, as with the bookings.
 * @param {Plan} plan @param {Side} side
 */
export function plannedGroups(plan, side) {
  const amounts = /** @type {Map<string, number>} */ (new Map());
  for (const [name, cents] of Object.entries(plan[planned[side]])) {
    const found = plan.Grouped || !name ? name : named(side, name), group = found === "other" ? "" : found;
    amounts.set(group, (amounts.get(group) || 0) + cents);
  }
  return amounts;
}
/** What a plan's side comes to. @param {Plan} plan @param {Side} side */
export const plannedSum = (plan, side) => Object.values(plan[planned[side]]).reduce((n, cents) => n + cents, 0);
/** Whether a plan says anything. @param {Plan} plan */
export const isPlanned = (plan) => sides.some((side) => Object.keys(plan[planned[side]]).length > 0);
/**
 * What a year is planned to end with, from what it began with or, before that is known, what the year before ended with.
 * @param {Plan} plan @param {{ opening: number | null } | undefined} year @param {{ closing: number | null } | undefined} before
 */
export function plannedEnd(plan, year, before) {
  const start = year?.opening ?? before?.closing ?? null;
  return { start, end: start == null ? null : start + plannedSum(plan, "in") - plannedSum(plan, "out") };
}
