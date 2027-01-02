// The check of the cash: what the accounts held on a day, read from the
// statement or counted, beside the general cashbook of that day. The server
// keeps only what was stated (server/balance_checks.go), so a booking that was
// missing settles the difference once it is entered.
import { closure } from "./context.js";
import { causes, whereToLook } from "./balance-causes.js";
import { reportable } from "./booking-rows.js";
import { eur } from "./domain.js";
import { verbatim } from "./i18n.js";
import { balanceLine, dat, esc, icon, panelHeading } from "./workplace.js";

// The book balance of a cashbook kept as a total, as its overview states it;
// null without an opening balance.
const bookOf = (rows) => closure(rows, false, false)["report.closing"].book_balance_cents;
// What one entry adds to it.
const effectOf = (row) => closure([row], false, false, [row], undefined, true)["report.closing"].book_balance_cents;
export const bookOn = (rows, day) => bookOf(rows.filter((r) => !r.Data.Date || r.Data.Date <= day));

// check: { Day, Order, Accounts: [{ Amount }] }. A check that agreed with the
// bookings entered by then stays so: one entered later for an earlier day is
// new. Otherwise that one counts, as it was missing; one of the same day only
// where it settles the difference, since it may as well be new. The later ones
// are added in turn, and the first to settle the difference is the last to
// count. The opening balance always counts, also one entered anew. since: the
// bookings the compared balance does not hold; compared: the entries it holds.
export function checked({ Day, Order, Accounts }, rows) {
  const held = Accounts.reduce((n, account) => n + account.Amount, 0);
  const place = ({ Data }) => Number(Data.PostingOrder || 0), missing = (r) => r.Data.Date < Day;
  const all = rows.filter(({ Data }) => !Data.Date || Data.Date <= Day).sort((a, b) => place(a) - place(b));
  const known = (r) => r.Kind === "opening" || place(r) <= Number(Order);
  const entered = all.filter(known), later = all.filter((r) => !known(r));
  const start = bookOf(entered);
  let compared = start === held ? entered : [...entered, ...later.filter(missing)];
  // What is left of the difference with those of earlier days, and with all.
  // Without an opening balance there is none to settle.
  let left = held - start, leftOfAll = left;
  for (let i = 0; start != null && left && leftOfAll && i < later.length; i++) {
    const effect = effectOf(later[i]);
    leftOfAll -= effect;
    if (missing(later[i])) left -= effect;
    if (!left || !leftOfAll) compared = [...entered, ...later.slice(0, i + 1).filter((r) => left || missing(r))];
  }
  const book = bookOf(compared);
  return {
    held,
    book,
    difference: book == null ? null : held - book,
    since: rows.filter(reportable).length - compared.filter(reportable).length,
    compared,
  };
}

// What open events hold, in cents, which the book balance does not know yet.
export const waitingNote = (waiting) => (waiting > 0 ? "Open events still hold " + eur(waiting) + " that is not part of the book balance." : "");
// What the overview says below the accounts.
function verdict({ held, book, difference, since }, day, waiting) {
  const when = "<small><span>checked on " + dat(day) + "</span>" + (since ? "<span>" + (since === 1 ? "1 booking since" : since + " bookings since") + "</span>" : "");
  if (difference == null) return '<div class="cash-check"><div>' + when + "</small></div></div>";
  if (!difference) return '<div class="cash-check agrees">' + icon("Check") + "<div><strong>Matches the book balance</strong>" + when + "</small></div></div>";
  return (
    '<div class="cash-check differs">' + icon("CircleAlert") + "<div><strong>" + esc(eur(Math.abs(difference)) + (held < book ? " less" : " more") + " than the book balance") + "</strong>" +
    when + "<span>book balance then " + esc(eur(book)) + "</span></small>" +
    "<p>If a booking is missing, the difference is settled once it is entered with its date.</p>" +
    '<p id="cash-waiting">' + esc(waitingNote(waiting)) + "</p></div></div>"
  );
}
// Whether there is something to check now.
export const canCheck = ({ Accounts }, { opening, mayCheck }) => mayCheck && opening != null && Accounts.length > 0;
// The accounts part of the overview's balances. Accounts: those to check;
// Check: the latest one, null before the first. opening: the cashbook's
// opening balance. mayBook: whether bookings can be entered here. headed: with
// the panel's heading, which has the button beside it; otherwise it comes last.
export function checkedBalances({ Accounts, Check }, rows, { opening, mayCheck, mayBook = mayCheck, waiting = 0, headed = false }) {
  const button = canCheck({ Accounts }, { opening, mayCheck })
    ? '<button type="button" class="' + (headed ? "text-button" : "secondary") + '" data-act="checkCash" aria-haspopup="dialog">' + (Check ? "Check the cash again" : "Check the cash") + "</button>"
    : "";
  const head = headed ? panelHeading("Account balances", button) : "", ask = headed || !button ? "" : '<div class="actions">' + button + "</div>";
  if (!Check) return head + balanceLine("Landmark", "Opening balance", eur(opening)) + ask;
  const found = checked(Check, rows);
  return (
    head + Check.Accounts.map((account) => balanceLine("Landmark", verbatim(account.Name), eur(account.Amount))).join("") +
    '<div class="balance-row total"><span>Total</span><strong>' + esc(eur(found.held)) + "</strong></div>" +
    verdict(found, Check.Day, waiting) + (found.difference ? whereToLook(causes(rows, found.compared, found.difference, Check.Day), Check.Day, mayBook) : "") + ask
  );
}
