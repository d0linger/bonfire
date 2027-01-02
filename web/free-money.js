// @ts-check
// How much of the cashbook's balance can really be spent: without the invoices still to be paid and what members paid
// privately, without money that belongs to others, and without what was given for one purpose only (earmarked-funds.js).
// What is promised and has not come yet is only mentioned. No balance changes by it, and where there is nothing to take off,
// nothing is said.
import { interfaceLanguage, spokenDay } from "./document-text.js";
import { eur, openBills, sum } from "./domain.js";
import { verbatim } from "./i18n.js";
import { sponsorshipStatus } from "./sponsorship.js";
import { esc, icon, own } from "./workplace.js";

/**
 * @typedef {import("./domain.js").Row} Row
 * @typedef {{ ID: string, Purpose: string, Amount: number, Revision: number, Since: string }} Fund money given for a purpose (server/earmarked_funds.go)
 */

const added = (/** @type {number[]} */ amounts) => amounts.reduce((n, cents) => n + cents, 0);

/** @param {Row[]} rows the cashbook's entries @param {number} held its book balance @param {Fund[]} funds */
export function freeMoney(rows, held, funds) {
  const bills = openBills(rows), advanced = Math.max(0, sum(rows, ["outlay"]) - sum(rows, ["reimbursement"]));
  const toPay = added(bills.map(({ open }) => open)) + advanced, foreign = Math.max(0, sum(rows, ["deposit"]) - sum(rows, ["deposit-return"]));
  const tied = added(funds.map(({ Amount }) => Amount)), taken = toPay + foreign + tied;
  const promised = added(sponsorshipStatus(rows).filter(({ claim, outstanding, pledge }) => outstanding > 0 && !claim.Data.Retired && pledge !== "Zurückgezogen").map(({ outstanding }) => outstanding));
  return { bills, advanced, toPay, foreign, tied, taken, promised, free: held - taken };
}

/** How many invoices wait, and the day the first of them is due. @param {ReturnType<typeof openBills>} bills @param {string} day today */
function waiting(bills, day) {
  const [due] = bills.flatMap(({ bill }) => bill.Data.Fields?.due || []).sort(), one = bills.length === 1;
  if (!due) return { text: one ? "1 invoice" : bills.length + " invoices", late: false };
  const on = verbatim(spokenDay(due, interfaceLanguage(), due.slice(0, 4) !== day.slice(0, 4))), late = due < day;
  if (late) return { text: one ? "1 invoice, was due on " + on : bills.length + " invoices, the first was due on " + on, late };
  return { text: one ? "1 invoice, due on " + on : bills.length + " invoices, the first is due on " + on, late };
}

const note = (/** @type {string} */ markup, late = false) => "<small" + (late ? ' class="late"' : "") + ">" + markup + "</small>";
// Of a long list the first few are named.
const named = 3;
/** @param {Fund[]} funds */
const purposes = (funds) => (funds.length === 1 ? note(own(funds[0].Purpose)) : funds.slice(0, funds.length > named + 1 ? named : funds.length)
  .map(({ Purpose, Amount }) => note(own(Purpose) + " <span>" + esc(eur(Amount)) + "</span>")).join("") + (funds.length > named + 1 ? note(esc("and " + (funds.length - named) + " more")) : ""));

/**
 * The card of the cashbook's overview, and the way to the money with a purpose where the card does not show it.
 * @param {Row[]} rows @param {number | null} held null while the cashbook has no opening balance @param {Fund[]} funds @param {string} day today
 * @returns {{ free: string, keep: string }}
 */
export function freePanel(rows, held, funds, day) {
  const money = held == null ? null : freeMoney(rows, held, funds), shown = money && money.taken > 0;
  const keep = shown && funds.length ? "" : '<p class="balance-more"><button type="button" class="text-button" data-act="earmarked" aria-haspopup="dialog">' + (funds.length ? "Money with a purpose" : "Keep money for a purpose") + "</button></p>";
  if (!shown) return { free: "", keep };
  const line = (/** @type {string} */ title, /** @type {string} */ notes, /** @type {number} */ cents, /** @type {[string, string] | undefined} */ way = undefined) =>
    "<li>" + (way ? "<" + way[0] + ' class="free-line" ' + way[1] + ">" : '<div class="free-line">') + "<span><span>" + title + "</span>" + (way ? icon("ChevronRight") : "") + notes + "</span><strong>" + esc("− " + eur(cents)) + "</strong></" + (way ? way[0] : "div") + "></li>";
  const bills = waiting(money.bills, day);
  return {
    keep,
    free: '<section id="free-money" class="free-money" aria-labelledby="free-money-title"><h2 id="free-money-title">How much of it is free</h2><ul>' +
      (money.toPay ? line("Still to be paid", (money.bills.length ? note(esc(bills.text), bills.late) : "") + (money.advanced ? note(esc("Paid privately, not repaid yet: " + eur(money.advanced))) : ""), money.toPay, money.bills.length ? ["a", 'href="#bills"'] : undefined) : "") +
      (money.foreign ? line("Deposits and money of others", note("To be given back"), money.foreign) : "") +
      (funds.length ? line("Given for a purpose", purposes(funds), money.tied, ["button", 'type="button" data-act="earmarked" aria-haspopup="dialog"']) : "") +
      '</ul><p class="free-line total"><span>Free to spend</span><strong' + (money.free < 0 ? ' class="negative"' : "") + ">" + esc(eur(money.free)) + "</strong></p>" +
      (money.promised ? '<p class="muted">' + esc("Promised and not here yet: " + eur(money.promised)) + "</p>" : "") + "</section>",
  };
}
