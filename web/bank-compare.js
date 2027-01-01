// @ts-check
// The page that compares a bank statement with the cashbook: it reads the file, says where each line stands (bank-lines.js)
// and asks only about the rest. What a person settles goes to the server at once, and once no line is open any more the
// cashbook says up to which day it was compared. Loaded when somebody opens the page.
import { dat, described, esc, eur, form, icon, interfaceLanguage, label, own, partnerNames, select, spokenSpan, verbatim } from "./shared.js";
import { lineMarks, readStatement } from "./bank-statement.js";
import { onBank, tellingWords } from "./bank-match.js";
import { asKept, bookingsFor, placeLines, recordedFor, settledAs, signed } from "./bank-lines.js";
import { donorIn, nameIn } from "./donor-text.js";

/**
 * @typedef {import("./domain.js").Row} Row
 * @typedef {import("./bank-lines.js").Line} Line
 * @typedef {import("./bank-lines.js").Kept} Kept
 * @typedef {import("./bank-lines.js").Book} Book
 * @typedef {import("./bank-lines.js").Booking} Booking
 * @typedef {import("./bank-lines.js").Place} Place
 * @typedef {{ Account: string, File: string, Since: string, Until: string, Lines: number, Open: number, By: string, At: string }} Statement Open: its lines that stand for nothing any more
 * @typedef {{ what: "bill" | "claim" | "donation", line: Line, account: string, row?: Row, contact?: string, person?: import("./donor-text.js").Person | null }} Entering
 *   what a line is entered as in a form of its own, and what that starts with
 * @typedef {{
 *   key: string, arrived: boolean, event: Book["event"], year: { Starts: string, Ends: string }, accounts: string[][] | null,
 *   rows: () => Row[], statements: () => Statement[], head: (description: string, act?: string) => string,
 *   api: (path: string, body?: unknown) => Promise<any>, action: (fn: () => unknown, wait?: boolean) => Promise<void>,
 *   beside: (since: string, until: string) => Promise<Book[]>, refresh: () => Promise<void>, confirm: (text: string) => void, visit: (event: string) => Promise<void>,
 *   booking: (line: Line, account: string) => { Kind: string, Data: Record<string, unknown> }, enter: (trigger: Element, as: Entering, told: (saved: Row[]) => object | null) => void,
 *   dialog: { node: HTMLDialogElement, open: (trigger: Element, title: string, content: string) => void, close: () => void },
 * }} Tools what the page is given (app.js). key: the sign-in, the cashbook and whether it keeps accounts. arrived: whether another page was open
 *   before. accounts: the choice of them, where it does. beside: the other workspaces. booking: the one a line is entered as. enter: opens the
 *   form of a line, whose booking goes to the server together with what is told of the line
 * @typedef {{
 *   key: string, file: File, hash: string, account: string, read: ReturnType<typeof readStatement>, lines: Line[] | null, kept: Map<string, Kept>, elsewhere: Kept[],
 *   beside: Book[], refused: Map<Line, Set<string>>, entering: { entry: string, settled: Kept[], sent: boolean } | null, unfolded: Set<string>, found: ReturnType<typeof placed> | null,
 * }} Shown a statement on the page. refused: the bookings somebody said no to. entering: the form of a line is open. What it sent last: a booking
 *   and what it settles along with it. found: what the page shows
 */

/** @type {Shown | null} */
let shown = null;
/** What was read goes when the sign-in ends. */
export const forget = () => void (shown = null);

const isOpen = (/** @type {Place} */ { state }) => state === "asked" || state === "missing";
const marksOf = (/** @type {Line} */ { mark, older = [] }) => [mark, ...older];
/** A line that was settled from another kind of file goes on under the mark it was recorded by. @param {Place} place */
function asRecorded({ line, same }) {
  if (same) [line.mark, line.older] = [same, marksOf(line)];
}
/** Where each line stands now. @param {Tools} tools @param {Pick<Shown, "lines" | "account" | "beside" | "kept" | "elsewhere" | "refused">} at */
function placed(tools, { lines, account, beside, kept, elsewhere, refused }) {
  const compared = tools.statements().filter((st) => st.Account === account && !st.Open).map(({ Since, Until }) => ({ since: Since, until: Until }));
  const books = [{ event: tools.event, rows: tools.rows(), compared, open: true }, ...beside];
  const found = placeLines({ lines: lines || [], year: { from: tools.year.Starts, to: tools.year.Ends }, account, books, kept, elsewhere, refused });
  found.places.filter((place) => place.state !== "asked").forEach(asRecorded);
  return { books, account, ...found };
}

const money = (/** @type {number} */ cents) => '<b class="num">' + (cents < 0 ? "−" : "") + eur(Math.abs(cents)) + "</b>";
const when = (/** @type {string} */ date) => '<time datetime="' + esc(date) + '">' + dat(date) + "</time>";
const counterparty = (/** @type {Line} */ line) => line.party || line.text || line.reference || "—";
const act = (/** @type {string} */ name, /** @type {string} */ title, /** @type {number} */ i, look = "secondary", opens = false) =>
  '<button type="button" class="' + look + '" data-bank="' + name + '" data-line="' + i + '" aria-describedby="bank-line-' + i + '"' + (opens ? ' aria-haspopup="dialog"' : "") + ">" + title + "</button>";
/** A line with its day, whom it is with and what for. @param {Line} line @param {number} i @param {string} acts @param {string} [more] */
function lineRow(line, i, acts, more = "") {
  const what = line.party ? line.text || line.reference : "";
  return "<li>" + when(line.date) + '<div class="bank-said" id="bank-line-' + i + '"><strong>' + own(counterparty(line)) + "</strong>" + (what ? "<small>" + own(what) + "</small>" : "") + more + "</div>" +
    money(line.cents) + (acts ? '<div class="bank-acts">' + acts + "</div>" : "") + "</li>";
}
/** A booking as it is named beside a line, whom it is with only where the line does not say so. One of this cashbook opens. @param {Booking} booking @param {Tools} tools */
function bookingText({ book, row }, tools, { opens = true, said = "" } = {}) {
  const here = book.event.ID === tools.event.ID, whom = partnerNames(book.rows)(row), text = described(row) || "—";
  const more = [whom && ![row.Data.Label, said].some((name) => String(name).toLowerCase() === whom.toLowerCase()) && own(whom), !here && own(book.event.Name)].filter(Boolean);
  return (here && opens ? '<button type="button" class="booking-description" data-booking-detail="' + esc(row.ID) + '" aria-haspopup="dialog">' + text + "</button>" : "<span>" + text + "</span>") +
    (more.length ? "<small>" + more.join(" · ") + "</small>" : "");
}

/** What a missing line may be: a hint, and the button that enters it as that. @param {Place} place @param {number} i @param {Tools} tools */
function proposal({ act: may }, i, tools) {
  const hint = (/** @type {string} */ text) => '<p class="bank-hint">' + text + "</p>";
  if (!may) return { hint: "", button: "" };
  const { what, booking } = may;
  if (what === "cash") return { hint: hint("Cash between the bank and the till is neither income nor expense."), button: act("cash", "Needs no booking", i, "") };
  if (what === "donation") return { hint: "", button: act("enter", "Enter as a donation", i, "", true) };
  if (!booking) return { hint: hint("Several open claims have this amount."), button: act("enter", "Enter the payment", i, "", true) };
  const title = { differs: "Its booking states another amount now:", bill: "Open invoice:", claim: "Open claim:" }[what], here = booking.book.event.ID === tools.event.ID;
  return {
    hint: hint("<span>" + title + "</span> " + bookingText(booking, tools) + (what === "differs" ? " " + eur(booking.row.Data.Amount) : "")),
    button: what === "differs" ? "" : here ? act("enter", "Enter the payment", i, "", true) : act("visit", "Open the event", i, ""),
  };
}
/** Booked as plain income or expense along with others: a line that says no more than that. @param {Place} place */
const isPlain = ({ state, act: may }) => state === "missing" && !may;

/** @param {Shown} at @param {string} name @param {string} title @param {string[]} rows */
function group(at, name, title, rows, { button = "", note = "", folds = false } = {}) {
  if (!rows.length) return "";
  const list = (note ? '<p class="muted">' + note + "</p>" : "") + '<ul class="bank-list">' + rows.join("") + "</ul>", heading = '<h2 tabindex="-1">' + esc(title) + "</h2>";
  return '<section class="bank-group" data-group="' + name + '">' +
    (folds ? "<details" + (at.unfolded.has(name) ? " open" : "") + "><summary>" + heading + "</summary>" + list + "</details>" : '<div class="panel-head">' + heading + button + "</div>" + list) + "</section>";
}
const reasons = [
  ["cash", "Cash brought to the bank or taken from it"], ["accounts", "Moved between own accounts"],
  ["several", "In several bookings, or in one with another amount"], ["other", "For another reason"],
];

/** The lists of a statement: what to answer, what is missing, and the rest. @param {Shown} at @param {ReturnType<typeof placed>} found @param {Tools} tools */
function lists(at, { books, places, period, absent, unsaid }, tools) {
  const all = places.map((place, i) => ({ place, i })), of = (/** @type {Place["state"]} */ state) => all.filter(({ place }) => place.state === state);
  const asked = of("asked"), missing = of("missing"), known = of("in"), none = of("none"), outside = of("outside"), plain = missing.filter(({ place }) => isPlain(place));
  const bookings = (/** @type {Row[]} */ rows) => rows.map((row) => "<li>" + when(String(row.Data.Date)) + '<div class="bank-said">' + bookingText({ book: books[0], row }, tools) + "</div>" + money(signed(row, at.account)) + "</li>");
  const inside = places.length > outside.length;
  return (inside && !missing.length && !asked.length
    ? '<p class="bank-done">' + icon("CircleCheck") + '<span>Every line of this statement is settled.</span><button type="button" class="secondary" data-page="Journal">To the cashbook</button></p>' : "") +
    group(at, "asked", asked.length === 1 ? "1 is perhaps in already" : asked.length + " are perhaps in already", asked.map(({ place: { line, booking }, i }) =>
      lineRow(line, i, act("yes", "Yes, this one", i, "") + act("no", "No", i), '<div class="bank-ask"><p>Is it this booking?</p>' + (booking ? "<p>" + when(String(booking.row.Data.Date)) + " " + bookingText(booking, tools) + "</p>" : "") + "</div>"))) +
    group(at, "missing", missing.length === 1 ? "1 is still missing in the cashbook" : missing.length + " are still missing in the cashbook", missing.map(({ place, i }) => {
      const { hint, button } = proposal(place, i, tools);
      return lineRow(place.line, i, button + (place.fixed ? "" : act("book", "Book", i, button ? "secondary" : "")) + act("settle", "Is in already", i, "secondary", true), hint);
    }), { button: plain.length > 1 ? '<button type="button" class="secondary" data-bank="all">' + esc(plain.length === missing.length ? "Book all " + plain.length : "Book " + plain.length + " of them") + "</button>" : "" }) +
    group(at, "in", known.length === 1 ? "1 is in already" : known.length + " are in already", known.map(({ place: { line, booking, fixed }, i }) =>
      "<li>" + icon("Check") + '<div class="bank-said" id="bank-line-' + i + '">' + own(counterparty(line)) + "<small>" + when(line.date) + '</small></div><div class="bank-booking">' +
      (booking ? bookingText(booking, tools, { said: counterparty(line) }) : "<span>In another cashbook</span>") + "</div>" + money(line.cents) + (fixed ? "" : act("no", "Not this one", i, "text-button")) + "</li>"), { folds: known.length > 12 }) +
    group(at, "none", none.length === 1 ? "1 needs no booking" : none.length + " need no booking", none.map(({ place: { line, reason, note, fixed }, i }) =>
      lineRow(line, i, fixed ? "" : act("open", "Take back", i, "text-button"), '<p class="bank-hint">' + (note ? own(note) : reasons.find(([key]) => key === reason)?.[1] || "") + "</p>")), { folds: true }) +
    group(at, "outside", outside.length === 1 ? "1 belongs to another fiscal year" : outside.length + " belong to another fiscal year", outside.map(({ place, i }) => lineRow(place.line, i, "")),
      { folds: inside, note: "Compare the statement in the cashbook of that year too." }) +
    group(at, "left", at.read.left.length === 1 ? "1 row of the file has no day or no amount and was left out" : at.read.left.length + " rows of the file have no day or no amount and were left out", at.read.left.map((text) => '<li><div class="bank-said">' + own(text) + "</div></li>"), { folds: true }) +
    group(at, "absent", absent.length === 1 ? "1 booking in the cashbook is not on the statement" : absent.length + " bookings in the cashbook are not on the statement", bookings(absent), { note: "The bank may show it later, or the booking is wrong." }) +
    (period.since && !absent.length ? '<p class="muted bank-end">The cashbook has no transfer from this time that is not on the statement.</p>' : "") +
    group(at, "unsaid", unsaid.length === 1 ? "1 booking from this time is not on the statement and names no method of payment" : unsaid.length + " bookings from this time are not on the statement and name no method of payment", bookings(unsaid),
      { folds: true, note: "Where they were paid in cash, that is right." });
}

const columnNames = [
  ["date", "Booking date"], ["amount", "Amount, signed"], ["credit", "Or: money received"], ["debit", "And: money paid"], ["text", "Purpose"], ["party", "Counterparty"],
  ["reference", "Payment reference"], ["currency", "Currency"],
];
/** The choice of a CSV file's columns, each with an example from it. @param {Shown} at */
function columnsForm({ read: { columns, mapping } }) {
  const choices = [["-1", "Not in the file"], ...(columns || []).map(({ name, sample }, i) => [String(i), [name ? verbatim(name) : "Column " + (i + 1), sample && verbatim(sample.slice(0, 40))].filter(Boolean).join(" · ")])];
  const chosen = /** @type {Record<string, number>} */ (/** @type {unknown} */ (mapping || {}));
  return form("bank-columns", columnNames.map(([key, title]) => select(key, title, choices, String(chosen[key] ?? -1))).join(""), "Read the statement");
}

/** @param {Tools} tools */
function startPage(tools) {
  const done = tools.statements(), name = (/** @type {string} */ account) => tools.accounts?.find(([id]) => id === account)?.[1];
  return tools.head("What is still missing in the cashbook, and what is in already.") +
    "<section><p>Save the statement in your online banking as a CSV or CAMT.053 file and choose it here.</p>" +
    form("bank-file", (tools.accounts ? select("account", "Account of the statement", tools.accounts, "", true) : "") + label("Bank statement", '<input type="file" name="file" accept=".csv,.xml,.txt" required>'), "Compare") +
    '<p class="muted">The file is read on your device, goes to no other service and is not kept.</p></section>' +
    (done.length
      ? '<section><h2>Compared so far</h2><ul class="bank-list">' + done.map((st) => '<li><div class="bank-said">' + own(spokenSpan(st.Since, st.Until, interfaceLanguage())) + "<small>" +
          [st.Account && own(name(st.Account)), esc(st.Lines === 1 ? "1 line" : st.Lines + " lines"), st.Open && esc(st.Open === 1 ? "1 line is open again" : st.Open + " lines are open again"), own(st.By)].filter(Boolean).join(" · ") +
          "</small></div></li>").join("") + "</ul></section>"
      : "");
}

/** @param {HTMLElement} host @param {Tools} tools */
function draw(host, tools) {
  const at = shown?.key === tools.key ? shown : null;
  if (!at) {
    host.innerHTML = startPage(tools);
    return;
  }
  const dates = (at.lines || []).map(({ date }) => date).sort(), account = tools.accounts?.find(([id]) => id === at.account)?.[1];
  const said = [verbatim(at.file.name), account && verbatim(account), ...(dates.length ? [verbatim(spokenSpan(dates[0], dates[dates.length - 1], interfaceLanguage())), dates.length === 1 ? "1 line" : dates.length + " lines"] : [])];
  const head = tools.head(said.filter(Boolean).join(" · "), '<button type="button" class="secondary" data-bank="other">Another file</button>');
  at.found = at.lines && placed(tools, at);
  host.innerHTML = head + (at.found
    ? lists(at, at.found, tools) + (at.read.columns ? '<section class="bank-group" data-group="columns"><details' + (at.unfolded.has("columns") ? " open" : "") + "><summary><h2>Columns of the file</h2></summary>" + columnsForm(at) + "</details></section>" : "")
    : "<section><h2>Which column is which?</h2>" + (at.read.error ? '<p class="note warn" role="alert">' + esc(at.read.error) + "</p>" : "") +
      "<p>Say in which columns the day and the amount stand. Beside each is an example from the file.</p>" + columnsForm(at) + "</section>");
}
/** Draws the page anew. The focus goes to the first answer of the row that took the place of the one settled, or to what is left. @param {HTMLElement} host @param {Tools} tools @param {Element} [from] */
function redraw(host, tools, from) {
  const name = /** @type {HTMLElement | null | undefined} */ (from?.closest("[data-group]"))?.dataset.group, row = from?.closest("li"), i = row ? [...(row.parentElement?.children || [])].indexOf(row) : 0;
  draw(host, tools);
  const rows = host.querySelectorAll('[data-group="' + name + '"] li');
  const next = rows[Math.min(i, rows.length - 1)]?.querySelector("[data-bank]") || host.querySelector(".bank-done button, h2[tabindex]") || host.querySelector("h1");
  if (next instanceof HTMLElement) {
    if (next.matches("h1")) next.tabIndex = -1;
    next.focus({ preventScroll: true });
  }
}

/** What the server keeps of this cashbook's lines, by mark, and the bookings that stand for a line of another. @param {Tools} tools */
async function keptLines(tools) {
  const { Lines, Elsewhere } = await tools.api("bank-lines?event=" + encodeURIComponent(tools.event.ID));
  return { kept: new Map(Lines.map((/** @type {Kept} */ each) => [each.Mark, each])), elsewhere: /** @type {Kept[]} */ (Elsewhere) };
}
/** That, the cashbook's bookings as they are by now, and the other workspaces. @param {Tools} tools @param {Shown} at */
async function load(tools, at) {
  const dates = (at.lines || []).map(({ date }) => date).sort();
  const [recorded, beside] = await Promise.all([keptLines(tools), tools.beside(dates[0], dates[dates.length - 1]), tools.refresh()]);
  Object.assign(at, { ...recorded, beside });
}
/** What a recorded line stands for, as the server compares it: a booking with its workspace, or a reason. @param {Kept} [each] */
const standsFor = (each) => (each?.Entry ? each.Event + " " + each.Entry : each?.Reason || "");
/** @param {Tools} tools @param {File} chosen @param {string} account @param {import("./bank-statement.js").Mapping | null} [mapping] @returns {Promise<Shown>} */
async function open(tools, chosen, account, mapping = null) {
  if (chosen.size > 4 << 20) throw Error("Choose a statement of up to 4 MiB.");
  // The bytes are kept: a phone may take back a file it gave.
  const bytes = new Uint8Array(await chosen.arrayBuffer()), file = new File([bytes], chosen.name, { type: chosen.type }), read = readStatement(bytes, chosen.name, mapping);
  if (read.lines && !read.lines.length) throw Error("This file has no line of a bank statement.");
  const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((v) => v.toString(16).padStart(2, "0")).join("");
  const marks = await lineMarks(read.lines || [], account), lines = read.lines && read.lines.map((line, i) => ({ ...line, mark: marks[i][0], older: marks[i].slice(1) }));
  /** @type {Shown} */
  const at = { key: tools.key, file, hash, account, read, lines, kept: new Map(), elsewhere: [], beside: [], refused: new Map(), entering: null, unfolded: new Set(), found: null };
  if (lines) await load(tools, at);
  return at;
}

/** Somebody else settled one of the lines meanwhile, or deleted its booking. @param {any} err */
const isStale = ({ status }) => status === 409 || status === 410;
/** What went wrong is said above the page's title, which a long list leaves out of sight. */
const showMessage = () => document.querySelector("#notice")?.scrollIntoView({ block: "nearest" });

/** A line as one that stands for nothing any more, under each mark the server keeps it by. @param {Pick<Shown, "kept">} at @param {Line} line @returns {Kept[]} */
const opened = ({ kept }, line) => marksOf(line).filter((each) => kept.has(each)).map((mark) => asKept({ ...line, mark }));
/** Keeps what was decided among what is known of the lines. @param {Map<string, Kept>} kept @param {Kept[]} decided @param {string} account */
const keep = (kept, decided, account) => decided.forEach((each) => (each.Entry || each.Reason ? kept.set(each.Mark, { ...each, Account: account }) : kept.delete(each.Mark)));
/**
 * What the server is told: what was decided, and of every line once none is open any more, as the statement counts as compared then.
 * With each it says what the line stood for here, so that what somebody else decided meanwhile is not lost.
 * @param {Tools} tools @param {Shown} at @param {Kept[]} decided @param {Line[]} booked lines that are open and get a booking of their own along with it
 */
function decision(tools, at, decided, booked) {
  const { account } = at, kept = new Map(at.kept);
  keep(kept, decided, account);
  const { places, period } = placed(tools, { ...at, kept }), here = places.filter(({ state }) => state !== "outside"), rest = here.filter(({ line }) => !booked.includes(line));
  const was = tools.statements().some((st) => st.File === at.hash && st.Account === account && !st.Open), complete = here.length > 0 && !rest.some(isOpen);
  // One whose booking was corrected by now stands for nothing any more.
  const all = complete ? rest.map(settledAs).filter((each) => each != null) : rest.filter(isOpen).flatMap(({ line }) => opened({ kept }, line));
  const settled = [...decided.filter(({ Mark }) => !all.some((each) => each.Mark === Mark)), ...all.filter((each) => standsFor(each) !== standsFor(at.kept.get(each.Mark)))];
  keep(kept, all, account);
  return {
    settled, any: here.length > 0 && (settled.length > 0 || booked.length > 0 || (complete && !was)),
    // Another statement may have one of the lines too: what is said of it changes if it has one open, or one that was settled.
    told: booked.length > 0 || complete !== was || (tools.statements().length > 0 && (tools.statements().some(({ Open }) => Open) || settled.some(({ Mark }) => at.kept.has(Mark)))),
    says: { Account: account, File: at.hash, Since: period.since, Until: period.until, Marks: complete ? here.map(({ line }) => marksOf(line).find((each) => kept.has(each)) || line.mark) : [], Settled: asTold(at, settled) },
  };
}
/** @param {Shown} at @param {Kept[]} settled */
const asTold = ({ kept }, settled) => settled.map((each) => ({ ...each, Was: standsFor(kept.get(each.Mark)) }));
/**
 * Tells it, and has the bookings for these lines entered along with it.
 * @param {Tools} tools @param {Shown} at @param {Kept[]} [decided] @param {Line[]} [booked] @returns {Promise<boolean>} whether there was anything to tell
 */
async function settle(tools, at, decided = [], booked = []) {
  const { settled, any, told, says } = decision(tools, at, decided, booked), bookings = booked.map((line) => ({ Mark: line.mark, Target: crypto.randomUUID(), ...tools.booking(line, at.account) }));
  if (!any) return false;
  try {
    await tools.api("bank-lines", { ...says, Event: tools.event.ID, Bookings: bookings });
  } catch (err) {
    if (isStale(err)) await load(tools, at);
    throw err;
  }
  keep(at.kept, [...settled, ...booked.map((line, i) => asKept(line, { Event: tools.event.ID, Entry: bookings[i].Target }))], at.account);
  if (told) await tools.refresh();
  return true;
}
/**
 * What the server is told of a line along with what its form saves, so that both are stored or neither: somebody else may have booked
 * the line meanwhile. Saved with another amount or account, or as several bookings, none of it is the line's.
 * @param {Tools} tools @param {Shown} at @param {Line} line @param {Row[]} saved
 */
function enteredFor(tools, at, line, saved) {
  const made = saved.filter((row) => onBank(row, at.account, true) && signed(row, at.account) === line.cents);
  at.entering = { entry: "", settled: [], sent: true };
  if (made.length !== 1) return null;
  const as = asKept(line, { Event: tools.event.ID, Entry: made[0].ID }), { settled, says } = decision(tools, at, opened(at, line), [line]);
  at.entering = { entry: as.Entry, settled: [...settled.filter(({ Mark }) => Mark !== as.Mark), as], sent: true };
  return { ...says, Settled: asTold(at, at.entering.settled) };
}
/** @param {Shown} at @param {Place} place */
function refuse(at, { line, booking }) {
  if (booking) at.refused.set(line, new Set([...(at.refused.get(line) || []), booking.book.event.ID + " " + booking.row.ID]));
}

/** The dialog that says which booking a line stands for, or why it needs none. @param {Element} trigger @param {Place} place @param {Shown} at @param {Tools} tools @param {(as: Kept) => Promise<void>} choose */
function askBooking(trigger, { line }, at, tools, choose) {
  const all = at.found ? bookingsFor(line, at.found) : [], first = 6;
  const list = (/** @type {Booking[]} */ some, from = 0) => '<ul class="bank-choices">' + some.map((booking, i) =>
    '<li><button type="button" class="task" data-choice="' + (from + i) + '">' + when(String(booking.row.Data.Date)) + "<span>" + bookingText(booking, tools, { opens: false }) + "</span></button></li>").join("") + "</ul>";
  tools.dialog.open(trigger, "Is in already",
    '<div class="bank-dialog"><p class="bank-this">' + when(line.date) + " <strong>" + own(counterparty(line)) + "</strong> " + money(line.cents) + "</p>" +
      (all.length ? "<h3>Which booking is it?</h3>" + list(all.slice(0, first)) + (all.length > first ? "<details><summary>" + esc("Show " + (all.length - first) + " more") + "</summary>" + list(all.slice(first), first) + "</details>" : "")
        : "<p>No booking has this amount.</p>") +
      '<h3>It needs no booking of its own</h3><ul class="bank-choices">' + reasons.map(([key, text]) => '<li><button type="button" class="task" data-reason="' + key + '">' + text + "</button></li>").join("") + "</ul></div>");
  tools.dialog.node.querySelector(".bank-dialog")?.addEventListener("click", ({ target }) => {
    const b = target instanceof Element ? /** @type {HTMLElement | null} */ (target.closest("[data-choice], [data-reason]")) : null, booking = all[Number(b?.dataset.choice)];
    if (b) void tools.action(() => choose(asKept(line, { Event: booking?.book.event.ID, Entry: booking?.row.ID, Reason: b.dataset.reason })));
  });
}
/** The form a line is entered with, and what it starts with. @param {Place} place @param {string} account @param {Tools} tools @returns {Entering} */
function enteringOf({ line, act: may }, account, tools) {
  const what = may?.what === "bill" || may?.what === "donation" ? may.what : "claim";
  if (what !== "donation") return { what, line, account, row: may?.booking?.row };
  // A contact whose name is the payer's, in whatever order; else the person the line names.
  const words = (/** @type {unknown} */ name) => tellingWords(name).sort().join(" "), payer = words(line.party);
  const known = tools.rows().filter(({ Kind, Data }) => Kind === "contact" && !Data.Retired && payer && words(Data.Label) === payer);
  return { what, line, account, contact: known.length === 1 ? known[0].ID : "", person: donorIn(line.text, line.date) || nameIn(line.party) };
}

/** What each button of the page does. @type {Record<string, (b: HTMLElement, place: Place, at: Shown, tools: Tools, host: HTMLElement) => unknown>} */
const pressed = {
  other() {
    shown = null;
  },
  book: (_, { line }, at, tools) => book([line], at, tools),
  all: (_, __, at, tools) => book((at.found?.places || []).filter(isPlain).map(({ line }) => line), at, tools),
  yes(_, place, at, tools) {
    asRecorded(place);
    const as = settledAs({ ...place, state: "in" });
    return as && settle(tools, at, [as]);
  },
  // The line counts as missing then, or as in with another booking that says so.
  no(_, place, at, tools) {
    refuse(at, place);
    return settle(tools, at, opened(at, place.line));
  },
  open: (_, { line }, at, tools) => settle(tools, at, opened(at, line)),
  cash: (_, { line }, at, tools) => settle(tools, at, [asKept(line, { Reason: "cash" })]),
  settle: (b, place, at, tools, host) =>
    askBooking(b, place, at, tools, async (as) => {
      const done = () => {
        tools.dialog.close();
        redraw(host, tools, b);
      };
      try {
        await settle(tools, at, [as]);
      } catch (err) {
        // What the dialog offers is out of date then, and the page says why it closed.
        if (isStale(err)) {
          done();
          showMessage();
        }
        throw err;
      }
      done();
    }),
  // Its form is the page's own (app.js); once it is saved, the page is drawn anew and finds the new booking. A form that
  // could not be saved for a line that is settled by now does not open.
  async enter(b, place, at, tools, host) {
    const { line } = place;
    if (standsFor(recordedFor((await keptLines(tools)).kept, line)) !== standsFor(recordedFor(at.kept, line))) {
      await load(tools, at);
      redraw(host, tools, b);
      throw Error("One of these lines was booked or settled meanwhile. Check the lines again.");
    }
    tools.enter(b, enteringOf(place, at.account, tools), (saved) => enteredFor(tools, at, line, saved));
    at.entering = { entry: "", settled: [], sent: false };
    tools.dialog.node.addEventListener("close", () => {
      const sent = at.entering?.sent;
      at.entering = null;
      // What it sent was refused, or is not the line's: the page shows how the lines stand now.
      if (sent && host.isConnected) void tools.action(async () => {
        await load(tools, at);
        if (host.isConnected) redraw(host, tools, b);
      }, true);
    }, { once: true });
  },
  visit: (_, place, __, tools) => tools.visit(place.act?.booking?.book.event.ID || ""),
};
// These open something, over the page or in its place.
const opens = new Set(["settle", "enter", "visit"]);
/** Enters bookings for lines, each stored together with its line. @param {Line[]} lines @param {Shown} at @param {Tools} tools */
async function book(lines, at, tools) {
  // What one request takes.
  for (let from = 0; from < lines.length; from += 200) {
    const some = lines.slice(from, from + 200);
    // One whose booking was corrected or is gone stands for nothing first.
    await settle(tools, at, some.flatMap((line) => opened(at, line)), some);
  }
  if (lines.length) tools.confirm(lines.length === 1 ? "Booked." : lines.length + " lines booked.");
}

/** Shows the page. It is called whenever the app draws it anew. @param {HTMLElement} host @param {Tools} tools */
export function bankPage(host, tools) {
  const now = () => (shown?.key === tools.key ? shown : null);
  host.addEventListener("click", ({ target, detail }) => {
    // The second of two fast taps: by now the next line may stand there.
    if (detail > 1) return;
    const b = target instanceof Element ? /** @type {HTMLElement | null} */ (target.closest("button[data-bank]")) : null, at = now(), name = b?.dataset.bank || "";
    if (!b || !at) return;
    const i = Number(b.dataset.line), was = at.found?.places[i];
    // It waits for what the page still does, as right after it was opened. Where its line stands otherwise since, it was meant for something else.
    void tools.action(async () => {
      const place = at.found?.places[i];
      if (now() !== at || !host.isConnected || was?.state !== place?.state || was?.booking?.row.ID !== place?.booking?.row.ID) return;
      try {
        await pressed[name](b.isConnected ? b : host.querySelector('[data-bank="' + name + '"][data-line="' + i + '"]') || host, /** @type {Place} */ (place), at, tools, host);
      } catch (err) {
        showMessage();
        throw err;
      } finally {
        if (!opens.has(name) && host.isConnected) redraw(host, tools, b);
      }
    }, true);
  });
  host.addEventListener("toggle", ({ target }) => {
    const name = target instanceof HTMLDetailsElement && /** @type {HTMLElement | null} */ (target.closest("[data-group]"))?.dataset.group;
    if (name) now()?.unfolded[target.open ? "add" : "delete"](name);
  }, true);
  host.addEventListener("submit", (event) => {
    event.preventDefault();
    event.stopPropagation();
    const f = /** @type {HTMLFormElement} */ (event.target), values = new FormData(f), at = now();
    void tools.action(async () => {
      // Sent twice, or the page shows something else by now.
      if (!f.isConnected) return;
      const file = f.id === "bank-file" ? values.get("file") : at?.file, account = f.id === "bank-file" ? String(values.get("account") || "") : at?.account || "";
      if (!(file instanceof File) || !file.name) throw Error("Choose a file.");
      if (tools.accounts && !account) throw Error("Choose the account the statement belongs to.");
      // The columns that are not asked for stay as they were found: they are part of what a line is known by.
      const mapping = f.id === "bank-columns" ? /** @type {import("./bank-statement.js").Mapping} */ ({ ...at?.read.mapping, ...Object.fromEntries(columnNames.map(([key]) => [key, Number(values.get(key) ?? -1)])) }) : null;
      const next = await open(tools, file, account, mapping);
      if (!host.isConnected) return;
      shown = next;
      if (next.lines) await settle(tools, next);
      redraw(host, tools);
    }, true);
  });
  const at = now(), { entry, settled } = at?.entering || {};
  // The form of a line saved its booking, and with it what was told of the line.
  if (at && settled && tools.rows().some(({ ID }) => ID === entry)) {
    keep(at.kept, settled, at.account);
    at.entering = null;
  }
  draw(host, tools);
  // What was changed meanwhile, on another page or in a booking opened from here, is told from here.
  if (at?.lines)
    void tools.action(async () => {
      let changed = true;
      try {
        if (tools.arrived) await load(tools, at);
        changed = (await settle(tools, at)) || tools.arrived;
      } finally {
        if (changed && host.isConnected) draw(host, tools);
      }
    }, true);
}
