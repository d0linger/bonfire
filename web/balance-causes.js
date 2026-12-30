// Where to look when the cash and the books differ: entries that would explain
// the whole difference by themselves, such as an invoice that was paid but not
// entered, a booking entered twice or an amount with two digits swapped. These
// are hints. Whether one is right only the person looking can tell, and
// nothing is changed here.
import { flowOf } from "./booking-rows.js";
import { enteredTwice, eur, openBills } from "./domain.js";
import { sponsorshipStatus } from "./sponsorship.js";
import { dat, described, describedText, esc } from "./workplace.js";

// The amounts two neighbouring digits typed the wrong way round make of this one.
function withDigitsSwapped(cents) {
  const typed = String(cents);
  return Array.from({ length: typed.length - 1 }, (_, i) => typed.slice(0, i) + typed[i + 1] + typed[i] + typed.slice(i + 2))
    // Nobody types a zero in front.
    .filter((other) => other[0] !== "0").map(Number);
}
const newest = (list) => list.sort((a, b) => (b.Data.Date || "").localeCompare(a.Data.Date || "") || Number(b.Data.PostingOrder || 0) - Number(a.Data.PostingOrder || 0));

/**
 * difference: what the accounts hold more than the books, less below zero. booked: the entries the book balance holds.
 * Each reason looked for, by its name, with the entries that fit; the likelier one first.
 * @param {any[]} rows @param {any[]} booked @param {number} difference @param {string} day of the check
 * @returns {[string, { row: any, amount: number, other?: any }[]][]}
 */
export function causes(rows, booked, difference, day) {
  const less = difference < 0, size = Math.abs(difference), asked = (r) => !r.Data.Retired && (!r.Data.Date || r.Data.Date <= day);
  // Money that has moved already, but is not entered yet.
  const open = less
    ? openBills(rows).filter((b) => b.open === size && asked(b.bill)).map((b) => b.bill)
    : sponsorshipStatus(rows).filter((c) => c.outstanding === size && c.pledge !== "Zurückgezogen" && asked(c.claim)).map((c) => c.claim);
  // Money that is entered, but has not moved.
  const flows = newest(booked.filter(flowOf)), same = flows.filter((r) => flowOf(r) === -difference), twice = enteredTwice(same), counted = new Set([...twice].flat());
  const swapped = flows.flatMap((row) => withDigitsSwapped(row.Data.Amount).filter((other) => (other - row.Data.Amount) * Math.sign(flowOf(row)) === difference).map((other) => ({ row, amount: row.Data.Amount, other })));
  const fits = (list) => list.map((row) => ({ row, amount: row.Data.Amount }));
  return [
    [less ? "bill" : "claim", newest(open).map((row) => ({ row, amount: size }))],
    ["twice", newest([...twice.keys()]).map((row) => ({ row, amount: size, other: twice.get(row) }))],
    [less ? "income" : "expense", fits(same.filter((r) => !counted.has(r)))],
    ["digits", swapped],
    [less ? "asIncome" : "asExpense", fits(flows.filter((r) => 2 * flowOf(r) === -difference))],
  ];
}

// Each reason in the list of those without a hit, and beside an entry that fits.
const reasons = {
  bill: ["open invoices", () => "Open invoice of just this amount. Already paid, but not entered here yet?"],
  claim: ["open receivables", () => "Open receivable of just this amount. Already received, but not entered here yet?"],
  twice: ["entered twice", (other) => "Entered twice? The same is also entered for " + dat(other.Data.Date) + "."],
  income: ["income of this amount", () => "Income of just this amount. Has the money really arrived?"],
  expense: ["expenses of this amount", () => "Expense of just this amount. Has it really been paid?"],
  digits: ["digits swapped", (other) => "Two digits swapped? With " + eur(other) + " the cash would add up."],
  asIncome: ["expense instead of income", () => "Entered as income. Was it an expense?"],
  asExpense: ["income instead of expense", () => "Entered as an expense. Was it income?"],
};
// Of one reason only the newest few: many bookings can have the same amount.
const shown = 3;
const named = (list) => list.map(([why]) => "<span>" + reasons[why][0] + "</span>").join(", ");
// What the overview lists below a difference. day: of the check; mayBook: whether a payment can be entered here.
export function whereToLook(found, day, mayBook) {
  const hits = found.filter(([, list]) => list.length), none = found.filter(([, list]) => !list.length);
  if (!hits.length) return '<p class="muted look-here"><span>No entry explains just this amount; several things at once may. Checked:</span> ' + named(none) + ".</p>";
  const line = (why, { row, amount, other }) => {
    const pays = mayBook && { bill: ["data-pay-bill", "Pay"], claim: ["data-pay-claim", "Record payment"] }[why], [act, name] = pays || ["data-show-booking", "Open entry"];
    return (
      "<li><div><span><strong>" + described(row) + "</strong>" + (row.Data.Date ? " · " + dat(row.Data.Date) : "") + " · " + esc(eur(amount)) + "</span><small>" + esc(reasons[why][1](other)) + "</small></div>" +
      // Made by the day of the check, or it would explain nothing.
      '<button type="button" class="secondary" ' + act + '="' + esc(row.ID) + (pays ? '" data-day="' + esc(day) : "") + '" aria-haspopup="dialog" aria-label="' + esc(name + " · " + describedText(row) + " · " + eur(amount)) + '">' + name + "</button></li>"
    );
  };
  const more = hits.reduce((n, [, list]) => n + Math.max(0, list.length - shown), 0);
  return (
    '<section class="look-here" aria-labelledby="look-here-title"><h3 id="look-here-title">Look here</h3><ul>' +
    hits.flatMap(([why, list]) => list.slice(0, shown).map((hit) => line(why, hit))).join("") + "</ul>" +
    (more ? '<p class="muted">' + (more === 1 ? "1 more entry fits as well." : more + " more entries fit as well.") + "</p>" : "") +
    (none.length ? '<p class="muted"><span>Also checked, without a hit:</span> ' + named(none) + ".</p>" : "") + "</section>"
  );
}
