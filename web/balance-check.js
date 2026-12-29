// The check of the cash: what the accounts held on a day, read from the
// statement or counted, beside the general cashbook of that day. The server
// keeps only what was stated (server/balance_checks.go), so a booking that was
// missing settles the difference once it is entered.
import { closure } from "./context.js";
import { reportable } from "./booking-rows.js";
import { eur } from "./domain.js";
import { verbatim } from "./i18n.js";
import { balanceLine, dat, esc, icon } from "./workplace.js";

// The book balance of a cashbook kept as a total, as its overview states it;
// null without an opening balance.
const bookOf = (rows) => closure(rows, false, false)["report.closing"].book_balance_cents;
export const bookOn = (rows, day) => bookOf(rows.filter((r) => !r.Data.Date || r.Data.Date <= day));

// check: { Day, Order, Accounts: [{ Amount }] }. A check that agreed with the
// bookings entered by then stays so: one entered later for an earlier day is
// new. Otherwise that one counts, as it was missing; one of the same day only
// where it settles the difference, since it may as well be new. since: the
// bookings the compared balance does not hold.
export function checked({ Day, Order, Accounts }, rows) {
  const held = Accounts.reduce((n, account) => n + account.Amount, 0);
  const all = rows.filter(({ Data }) => !Data.Date || Data.Date <= Day);
  const entered = ({ Data }) => Number(Data.PostingOrder || 0) <= Number(Order);
  const balances = [all.filter(entered), all.filter((r) => entered(r) || r.Data.Date < Day), all];
  const compared = balances.find((part) => bookOf(part) === held) || balances[1], book = bookOf(compared);
  return {
    held,
    book,
    difference: book == null ? null : held - book,
    since: rows.filter(reportable).length - compared.filter(reportable).length,
  };
}

// What the overview says below the accounts. waiting: cents open events hold.
function verdict({ held, book, difference, since }, day, waiting) {
  const when = "<small><span>checked on " + dat(day) + "</span>" + (since ? "<span>" + (since === 1 ? "1 booking since" : since + " bookings since") + "</span>" : "");
  if (difference == null) return '<div class="cash-check"><div>' + when + "</small></div></div>";
  if (!difference) return '<div class="cash-check agrees">' + icon("Check") + "<div><strong>Matches the book balance</strong>" + when + "</small></div></div>";
  return (
    '<div class="cash-check differs">' + icon("CircleAlert") + "<div><strong>" + esc(eur(Math.abs(difference)) + (held < book ? " less" : " more") + " than the book balance") + "</strong>" +
    when + "<span>book balance then " + esc(eur(book)) + "</span></small>" +
    "<p>If a booking is missing, the difference is settled once it is entered with its date.</p>" +
    (waiting > 0 ? "<p>" + esc("Open events still hold " + eur(waiting) + " that is not part of the book balance.") + "</p>" : "") + "</div></div>"
  );
}
// The accounts part of the overview's balances. known: the server's answer,
// null until it is here. opening: the cashbook's opening balance.
export function checkedBalances(known, rows, { opening, mayCheck, waiting = 0 }) {
  const { accounts = [], check = null } = known || {};
  const ask = mayCheck && opening != null && accounts.length
    ? '<div class="actions"><button type="button" class="secondary" data-act="checkCash" aria-haspopup="dialog">' + (check ? "Check the cash again" : "Check the cash") + "</button></div>"
    : "";
  if (!check) return balanceLine("Landmark", "Opening balance", eur(opening)) + ask;
  const found = checked(check, rows);
  return (
    check.Accounts.map((account) => balanceLine("Landmark", verbatim(account.Name), eur(account.Amount))).join("") +
    '<div class="balance-row total"><span>Total</span><strong>' + esc(eur(found.held)) + "</strong></div>" +
    verdict(found, check.Day, waiting) + ask
  );
}
