// @ts-check
// Where each line of a bank statement stands: in the cashbook, perhaps in it, still missing, without a booking of its own,
// or in another fiscal year. What was settled before counts first, then the rule (bank-match.js). Loaded with the page that
// shows it (bank-compare.js).
import { openBills, sponsorshipStatus } from "./shared.js";
import { bankInflow, comparable, matchLines, natureOf, ownWords, recogniser, settledBy } from "./bank-match.js";
import { emptyMark } from "./bank-statement.js";

/**
 * @typedef {import("./domain.js").Row} Row
 * @typedef {import("./bank-match.js").Entry} Entry
 * @typedef {import("./bank-bar.js").Span} Span
 * @typedef {import("./bank-statement.js").StatementLine & { mark: string, older?: string[] }} Line older: marks it may have been recorded under before
 * compared: the days earlier statements cover. open: whether it takes bookings
 * @typedef {{ event: { ID: string, Name: string, General?: boolean }, rows: Row[], compared: Span[], open: boolean }} Book
 * @typedef {{ Mark: string, Event: string, Entry: string, Reason: string, Account?: string }} Kept what the server keeps of a line: its booking, or why it needs none
 * @typedef {{ book: Book, row: Row }} Booking
 * state: "in" has a booking, unless its workspace is not at hand; "none" a reason. fixed: the cashbook says so itself. note: a reason in somebody's words
 * @typedef {{ line: Line, state: "in" | "asked" | "missing" | "none" | "outside", booking?: Booking, reason?: string, note?: string, fixed?: boolean, act?: Act }} Place
 * what: its booking states another amount now; an open invoice or claim it may pay, or several claims of its amount; cash; a donation
 * @typedef {{ what: "differs" | "bill" | "claim" | "cash" | "donation", booking?: Booking }} Act
 */

const keyOf = (/** @type {string} */ event, /** @type {string} */ entry) => event + " " + entry;
/** What is recorded for a line, under whichever of its marks. @template T @param {Map<string, T>} recorded @param {Line} line @returns {T | undefined} */
export const recordedFor = (recorded, { mark, older = [] }) => [mark, ...older].map((each) => recorded.get(each)).find((each) => each != null);
/** A booking's amount as the bank states it. @param {Row} row @param {string} account */
export const signed = (row, account) => (bankInflow(row, account) ? 1 : -1) * Number(row.Data.Amount);

/** What the cashbook itself says of lines: booked from their statement, or matched or left out when statements were read among the imports. @param {Book} book @param {string} account */
function recordedIn({ event, rows }, account) {
  /** @type {Map<string, Kept & { note: string }>} */
  const byMark = new Map(), byLegacy = new Map(byMark);
  for (const { ID, Kind, Data } of rows) {
    const { bankMark: mark, bankLegacy, bankAccount = "", sheet } = Data.Fields || {}, decided = Kind === "source-question";
    if (!mark || Data.Retired || emptyMark(mark, decided ? bankAccount : undefined)) continue;
    const entry = ID.startsWith("import:") && sheet === "Bank" ? ID : decided && ID.startsWith("match:") ? String(Data.Reference || "") : "";
    if (!entry && !(decided && ID.startsWith("skip:"))) continue;
    const found = { Mark: mark, Event: entry && event.ID, Entry: entry, Reason: entry ? "" : "other", Account: bankAccount, note: entry ? "" : String(Data.Note || "") };
    byMark.set(mark, found);
    // The mark without the account tells a line where the cashbook keeps none any more, and not one account from another.
    if (bankLegacy && !account) byLegacy.set(bankLegacy, found);
  }
  return { all: [...byMark.values()], of: (/** @type {Line} */ line) => recordedFor(byMark, line) || recordedFor(byLegacy, line) };
}

/** The open invoices and claims a line may pay, of the cashbook and its year's events. @param {Book[]} books @param {Set<string>} own */
const openItems = (books, own) =>
  books.filter((book, i) => book.open && !(i && book.event.General)).flatMap((book) => {
    const recognised = recogniser(book.rows, own);
    return [
      ...openBills(book.rows).map(({ bill, open }) => ({ ...recognised(bill, -open), book })),
      ...sponsorshipStatus(book.rows).filter(({ claim, outstanding, pledge }) => outstanding > 0 && !claim.Data.Retired && pledge !== "Zurückgezogen")
        .map(({ claim, outstanding }) => ({ ...recognised(claim, outstanding), book })),
    ];
  });

/**
 * @param {{ lines: Line[], year: { from: string, to: string }, account: string, books: Book[], kept: Map<string, Kept>, elsewhere: Kept[], refused: Map<string, Set<string>> }} known
 *   books: the cashbook first, then the other workspaces that may hold a line's booking. kept: what the server has of its lines, by mark.
 *   elsewhere: the bookings that stand for a line of another cashbook. refused: the bookings somebody said no to, by mark
 */
export function placeLines({ lines, year, account, books, kept, elsewhere, refused }) {
  const [book] = books, own = ownWords(book.rows), recorded = recordedIn(book, account), held = new Map(books.map((each) => [each.event.ID, { book: each, rows: new Map(each.rows.map((r) => [r.ID, r])) }]));
  const inside = (/** @type {{ date: string }} */ { date }) => date >= year.from && date <= year.to;
  // With accounts a transfer between two of them stands for a line of each.
  const taken = new Set([...kept.values(), ...elsewhere, ...recorded.all].filter((each) => each.Entry && (!account || !each.Account || each.Account === account)).map((each) => keyOf(each.Event, each.Entry)));
  const bookingOf = (/** @type {Kept} */ { Event, Entry }) => {
    const at = held.get(Event), row = at?.rows.get(Entry);
    return at && row && { book: at.book, row };
  };
  /** @type {Map<Line, Place>} */
  const places = new Map();
  for (const line of lines) {
    const before = recorded.of(line), now = recordedFor(kept, line);
    for (const found of [now, before]) {
      if (!found || places.has(line)) continue;
      const booking = bookingOf(found), fixed = found === before;
      if (found.Reason) places.set(line, { line, state: "none", reason: found.Reason, note: fixed ? before?.note : "", fixed });
      else if (booking ? signed(booking.row, booking.book === book ? account : "") === line.cents : !held.has(found.Event)) places.set(line, { line, state: "in", booking, fixed: !!before });
      // It was corrected since, and may stand for another line now.
      else if (!fixed && found.Entry !== before?.Entry) taken.delete(keyOf(found.Event, found.Entry));
    }
    // The line of a booking made from it cannot be booked again.
    const booking = before && bookingOf(before);
    if (before && !places.has(line)) places.set(line, { line, state: "missing", fixed: true, act: booking && { what: "differs", booking } });
  }

  const dates = lines.map((line) => line.date).sort(), span = { since: dates[0], until: dates[dates.length - 1] };
  const entries = books.flatMap((each) => comparable(each.rows, own, each === book ? account : "").filter(({ id }) => !taken.has(keyOf(each.event.ID, id))).map((entry) => ({ ...entry, book: each })));
  const open = lines.filter((line) => !places.has(line));
  const matches = matchLines(open, entries, {
    span, compared: books.flatMap((each) => each.compared), own,
    refused: (line, entry) => !!refused.get(line.mark)?.has(keyOf(entry.book.event.ID, entry.id)),
    doubted: (line) => refused.has(line.mark),
    // Another workspace keeps accounts of its own, so which one its booking is on cannot be compared.
    asks: (entry) => !!account && entry.book !== book,
  });
  const owed = openItems(books, own);
  for (const line of [...open.filter(inside), ...open.filter((line) => !inside(line))]) {
    const match = matches.get(line);
    if (match) {
      taken.add(keyOf(match.entry.book.event.ID, match.entry.id));
      places.set(line, { line, state: match.sure ? "in" : "asked", booking: { book: match.entry.book, row: match.entry.row } });
      continue;
    }
    const nature = natureOf(line), { entry: due, told, several } = settledBy(line, owed, own);
    /** @type {Act | undefined} */
    let act;
    if (nature === "cash" || (nature && !told)) act = { what: nature };
    else if (due) {
      // Paid by this line, it is not proposed for another.
      owed.splice(owed.indexOf(due), 1);
      act = { what: due.row.Kind === "bill" ? "bill" : "claim", booking: { book: due.book, row: due.row } };
    } else if (several > 1 && line.cents > 0) act = { what: "claim" };
    places.set(line, { line, state: "missing", act });
  }

  const all = lines.map((line) => ({ .../** @type {Place} */ (places.get(line)), ...(inside(line) ? {} : { state: /** @type {const} */ ("outside") }) }));
  const days = dates.filter((date) => inside({ date })), period = { since: days[0] || "", until: days[days.length - 1] || "" };
  // What the cashbook has of these days and no line stands for. Without accounts only a transfer has to be on the statement.
  const unseen = comparable(book.rows, own, account).filter(({ id, date }) => !!period.since && date >= period.since && date <= period.until && !taken.has(keyOf(book.event.ID, id)))
    .sort((a, b) => a.date.localeCompare(b.date)).map(({ row }) => row);
  const named = (/** @type {Row} */ row) => !!account || row.Data.Method === "Überweisung";
  return { places: all, period, taken, absent: unseen.filter(named), unsaid: unseen.filter((row) => !named(row)) };
}

/** The bookings of a line's amount it can stand for, whatever their day and paid in cash too, the nearest first. @param {Line} line @param {{ books: Book[], account: string, taken: Set<string> }} known @returns {Booking[]} */
export function bookingsFor(line, { books, account, taken }) {
  const apart = (/** @type {Booking} */ { row }) => Math.abs(Date.parse(line.date) - Date.parse(row.Data.Date || ""));
  return books.flatMap((book, i) => comparable(book.rows, new Set(), i ? "" : account, true).filter(({ id, cents }) => cents === line.cents && !taken.has(keyOf(book.event.ID, id))).map(({ row }) => ({ book, row })))
    .sort((a, b) => apart(a) - apart(b));
}

/** What the server is to keep of a place, or null where it is open or has a booking that is not at hand. @param {Place} place @returns {Kept | null} */
export const settledAs = ({ line: { mark: Mark }, state, booking, reason = "" }) =>
  state === "none" ? { Mark, Event: "", Entry: "", Reason: reason }
    : state === "in" && booking ? { Mark, Event: booking.book.event.ID, Entry: booking.row.ID, Reason: "" } : null;
