// @ts-check
// Where each line of a bank statement stands: in the cashbook, perhaps in it, still missing, without a booking of its own,
// or in another fiscal year. What was settled before counts first, also from another kind of file, then the rule
// (bank-match.js). Loaded with the page that shows it (bank-compare.js).
import { openBills, sponsorshipStatus } from "./shared.js";
import { bankInflow, comparable, matchLines, natureOf, ownWords, recogniser, sameLines, settledBy } from "./bank-match.js";
import { emptyMark } from "./bank-statement.js";

/**
 * @typedef {import("./domain.js").Row} Row
 * @typedef {import("./bank-match.js").Entry} Entry
 * @typedef {import("./bank-bar.js").Span} Span
 * @typedef {import("./bank-statement.js").StatementLine & { mark: string, older?: string[] }} Line older: marks it may have been recorded under before
 * compared: the days earlier statements cover. open: whether it takes bookings
 * @typedef {{ event: { ID: string, Name: string, General?: boolean }, rows: Row[], compared: Span[], open: boolean }} Book
 * @typedef {{ Mark: string, Event: string, Entry: string, Reason: string, Account?: string }} Recorded what was decided of a line: its booking, or why it needs none
 * @typedef {Recorded & { Day: string, Amount: number }} Kept the same as the server keeps it, with the day and the amount the bank states
 * @typedef {{ book: Book, row: Row }} Booking
 * state: "in" has a booking, unless its workspace is not at hand; "none" a reason. fixed: the cashbook says so itself. note: a reason in somebody's words.
 *   same: the mark it was settled under from another kind of file
 * @typedef {{ line: Line, state: "in" | "asked" | "missing" | "none" | "outside", booking?: Booking, reason?: string, note?: string, fixed?: boolean, act?: Act, same?: string }} Place
 * what: its booking states another amount now; an open invoice or claim it may pay, or several claims of its amount; cash; a donation
 * @typedef {{ what: "differs" | "bill" | "claim" | "cash" | "donation", booking?: Booking }} Act
 */

const keyOf = (/** @type {string} */ event, /** @type {string} */ entry) => event + " " + entry;
/** What is recorded for a line, under whichever of its marks. @template T @param {Map<string, T>} recorded @param {Line} line @returns {T | undefined} */
export const recordedFor = (recorded, { mark, older = [] }) => [mark, ...older].map((each) => recorded.get(each)).find((each) => each != null);
/** A booking's amount as the bank states it. @param {Row} row @param {string} account */
export const signed = (row, account) => (bankInflow(row, account) ? 1 : -1) * Number(row.Data.Amount);
/**
 * Whether a booking still says of a line what the bank does, as the server judges it (booking_fits_line): the amount, and the
 * account where the line names one of the booking's own workspace. Of the two it may name, money came in on the second.
 * @param {Row} row @param {number} cents @param {string} account
 */
const fits = ({ Data }, cents, account) => Number(Data.Amount) === Math.abs(cents) && (!account || !Data.Account || account === ((cents > 0 && Data.To) || Data.Account));

/** What the cashbook itself says of lines: booked from their statement, or matched or left out when statements were read among the imports. @param {Book} book @param {string} account */
function recordedIn({ event, rows }, account) {
  /** @type {Map<string, Recorded & { note: string }>} */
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
 * Which lines were settled under a mark the file does not have. sure: they are nearly all the file has of these days, so it is the same
 * account's. Of another one only a few have a like amount on the same day.
 * @param {Line[]} lines all of the file @param {Line[]} open those that stand for nothing yet @param {Kept[]} kept what was settled for its days under other marks
 * @param {{ own: Set<string>, said: (each: Kept) => Entry | undefined, refused: (line: Line, each: Kept) => boolean }} known said: its booking as it is compared
 */
function settledOtherwise(lines, open, kept, { own, said, refused }) {
  const settled = kept.map((each) => ({ date: each.Day, cents: each.Amount, entry: said(each), each })), days = settled.map(({ date }) => date).sort();
  const found = sameLines(open, settled, { own, refused: (line, { each }) => refused(line, each) }), near = lines.filter(({ date }) => date >= days[0] && date <= days[days.length - 1]);
  return { of: (/** @type {Line} */ line) => found.get(line)?.each, sure: found.size > 2 && found.size >= 0.8 * near.length };
}

/**
 * @param {{ lines: Line[], year: { from: string, to: string }, account: string, books: Book[], kept: Map<string, Kept>, elsewhere: Kept[], refused: Map<Line, Set<string>> }} known
 *   books: the cashbook first, then the other workspaces that may hold a line's booking. kept: what the server has of its lines, by mark.
 *   elsewhere: the bookings that stand for a line of another cashbook. refused: the bookings somebody said no to
 */
export function placeLines({ lines, year, account, books, kept, elsewhere, refused }) {
  const [book] = books, own = ownWords(book.rows), recorded = recordedIn(book, account), held = new Map(books.map((each) => [each.event.ID, { book: each, rows: new Map(each.rows.map((r) => [r.ID, r])) }]));
  const inside = (/** @type {{ date: string }} */ { date }) => date >= year.from && date <= year.to;
  const dates = lines.map((line) => line.date).sort(), span = { since: dates[0], until: dates[dates.length - 1] }, marks = new Set(lines.flatMap(({ mark, older = [] }) => [mark, ...older]));
  const bookingOf = (/** @type {Recorded} */ { Event, Entry }) => {
    const at = held.get(Event), row = at?.rows.get(Entry);
    return at && row && { book: at.book, row };
  };
  /** Whether what was decided still holds: a reason, or a booking that says what the bank does. One that is not at hand is believed. @param {Recorded} found @param {number} cents */
  const holds = (found, cents) => {
    if (found.Reason) return true;
    const booking = bookingOf(found);
    return booking ? fits(booking.row, cents, booking.book === book ? found.Account || account : "") : !held.has(found.Event);
  };
  // Of these days, but of a line this file marks otherwise, if it has it at all.
  const unmarked = (/** @type {string} */ mark, /** @type {string} */ date = "") => !marks.has(mark) && !!date && date >= span.since && date <= span.until;
  const ofAccount = (/** @type {Recorded} */ each) => !account || !each.Account || each.Account === account;
  // A booking that was corrected or deleted since stands for its line no more, and may stand for another now.
  const standing = new Map([...kept].filter(([, each]) => ofAccount(each) && holds(each, each.Amount)));
  const apart = new Map([...standing.values()].filter((each) => unmarked(each.Mark, each.Day)).map((each) => [each.Entry ? keyOf(each.Event, each.Entry) : each.Mark, each]));
  // With accounts a transfer between two of them stands for a line of each. What an import recorded for an unmarked line is compared like any other booking.
  const taken = new Set([...standing.values(), ...elsewhere, ...recorded.all.filter((each) => !unmarked(each.Mark, bookingOf(each)?.row.Data.Date))]
    .filter((each) => each.Entry && ofAccount(each)).map((each) => keyOf(each.Event, each.Entry)));
  const placeOf = (/** @type {Line} */ line, /** @type {Recorded} */ found) => /** @type {Place} */ (found.Reason ? { line, state: "none", reason: found.Reason } : { line, state: "in", booking: bookingOf(found) });
  /** @type {Map<Line, Place>} */
  const places = new Map();
  for (const line of lines) {
    const before = recorded.of(line), now = recordedFor(standing, line), booking = before && bookingOf(before);
    if (now) places.set(line, { ...placeOf(line, now), fixed: !now.Reason && !!before });
    else if (before && holds(before, line.cents)) {
      // What an import recorded may have been settled from another kind of file since.
      const key = keyOf(before.Event, before.Entry);
      places.set(line, { ...placeOf(line, before), note: before.note, fixed: true, same: apart.get(key)?.Mark });
      apart.delete(key);
    }
    // The line of a booking made from it cannot be booked again.
    else if (before) places.set(line, { line, state: "missing", fixed: true, act: booking && { what: "differs", booking } });
    if (booking) taken.add(keyOf(booking.book.event.ID, booking.row.ID));
  }

  const entries = books.flatMap((each) => comparable(each.rows, own, each === book ? account : "").map((entry) => ({ ...entry, book: each })));
  const byKey = new Map(entries.map((entry) => [keyOf(entry.book.event.ID, entry.id), entry])), no = (/** @type {Line} */ line, /** @type {string} */ booking) => !!refused.get(line)?.has(booking);
  const left = lines.filter((line) => !places.has(line)), otherwise = settledOtherwise(lines, left, [...apart.values()], {
    own, said: (each) => byKey.get(keyOf(each.Event, each.Entry)), refused: (line, each) => no(line, keyOf(each.Event, each.Entry)),
  });
  const settled = (/** @type {Line} */ line) => {
    const each = otherwise.of(line);
    return each && { ...placeOf(line, each), same: each.Mark };
  };
  for (const place of otherwise.sure ? left.map(settled) : []) if (place) places.set(place.line, place);

  const open = lines.filter((line) => !places.has(line));
  const matches = matchLines(open, entries.filter((entry) => !taken.has(keyOf(entry.book.event.ID, entry.id))), {
    span, compared: books.flatMap((each) => each.compared), own,
    refused: (line, entry) => no(line, keyOf(entry.book.event.ID, entry.id)),
    doubted: (line) => refused.has(line),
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
    const before = settled(line);
    if (before?.booking) {
      places.set(line, { ...before, state: "asked" });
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
  const unseen = entries.filter((entry) => entry.book === book && !!period.since && entry.date >= period.since && entry.date <= period.until && !taken.has(keyOf(book.event.ID, entry.id)))
    .sort((a, b) => a.date.localeCompare(b.date)).map(({ row }) => row);
  const named = (/** @type {Row} */ row) => !!account || row.Data.Method === "Überweisung";
  return { places: all, period, taken, absent: unseen.filter(named), unsaid: unseen.filter((row) => !named(row)) };
}

/**
 * The bookings of a line's amount it can stand for, whatever their day and paid in cash too, the nearest first.
 * @param {Line} line @param {{ books: Book[], account: string, taken: Set<string> }} known @returns {Booking[]}
 */
export function bookingsFor(line, { books, account, taken }) {
  const apart = (/** @type {Booking} */ { row }) => Math.abs(Date.parse(line.date) - Date.parse(row.Data.Date || ""));
  // What moved between two accounts of another workspace came in on one of them and went out on the other.
  const moved = (/** @type {Row} */ row) => row.Kind === "transfer" && fits(row, line.cents, "");
  return books.flatMap((book, i) => [...comparable(book.rows, new Set(), i ? "" : account, true).filter(({ cents }) => cents === line.cents).map(({ row }) => row), ...(i ? book.rows.filter(moved) : [])]
    .filter((row) => !taken.has(keyOf(book.event.ID, row.ID))).map((row) => ({ book, row }))).sort((a, b) => apart(a) - apart(b));
}

/** What the server is to keep of a line: a booking, a reason, or neither where it is open. @param {Line} line @param {{ Event?: string, Entry?: string, Reason?: string }} [as] @returns {Kept} */
export const asKept = ({ mark: Mark, date: Day, cents: Amount }, { Event = "", Entry = "", Reason = "" } = {}) => ({ Mark, Event, Entry, Reason, Day, Amount });
/** That of a place, or null where it is open or has a booking that is not at hand. @param {Place} place */
export const settledAs = ({ line, state, booking, reason: Reason }) =>
  state === "none" ? asKept(line, { Reason }) : state === "in" && booking ? asKept(line, { Event: booking.book.event.ID, Entry: booking.row.ID }) : null;
