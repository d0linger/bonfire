// @ts-check
// The pages of an event on a phone, which has no room for a table of five columns: four figures that add up, and one
// line per wallet with what it holds and its next step. On a computer they stay tables (workplace.js, app.js).
import { cashAfterCount, eur, eventStatementSummary, financialLabel, poolCount } from "./domain.js";
import { interfaceLanguage, spokenDay, spokenSpan } from "./document-text.js";
import { verbatim } from "./i18n.js";
import { cashSettlement } from "./wallet-receipts.js";
import { balanceLine, balanceLines, bookingLines, bookings, bookState, changeMoney, esc, foldable, icon, named, onlineEventTabs, openMoney, own, panelHeading, periodPicker, reportingPeriod, route, tabs, task, toDo, waitingWork, walletsByBar } from "./workplace.js";

/** @typedef {{ ID: string, Kind: string, Data: Record<string, any> }} Row */
/** @typedef {ReturnType<typeof cashSettlement> & { wallet: Row | null }} Standing how a wallet stands, or without one all of them, which were counted together */
/** @typedef {{ receipts: number, costs: number, result: number, outstanding: number }} Money */

/** What others entered meanwhile, such as the counts at the other tills. */
export const refreshIcon = '<button type="button" class="secondary icon-button" data-act="sync" aria-label="Refresh entries" title="Refresh entries">' + icon("RefreshCw") + "</button>";
/** How an event's wallets stand, those of a bar together as in the table. @param {Row[]} rows @returns {[string, Standing[]][]} */
export function standings(rows) {
  const of = (/** @type {Row | null} */ wallet) => ({ wallet, ...cashSettlement(rows, wallet ? wallet.ID : "") });
  if (poolCount(rows, "Anfang") || poolCount(rows, "Ende")) return [["", [of(null)]]];
  return [...walletsByBar(rows)].map(([bar, wallets]) => [bar, wallets.map(of)]);
}
const sum = (/** @type {number[]} */ list) => list.reduce((a, b) => a + b, 0);

/**
 * What an event has made so far, with the cash of the wallets counted already, be it posted or handed over by then or
 * not: it counts once. Null while no wallet is counted, and for a closed event that left counted cash unposted: what
 * is booked is its result then.
 * @param {Standing[]} wallets @param {Money} money @param {boolean} closed
 */
export function takingsSoFar(wallets, money, closed) {
  const counted = wallets.filter((w) => w.countedCash != null);
  const cash = sum(counted.map((w) => w.countedCash)), booked = sum(counted.map((w) => w.linked + w.posting));
  return !counted.length || (closed && cash !== booked) ? null : { cash, other: money.receipts - booked, result: money.result + cash - booked };
}
/** @param {Standing[]} wallets @param {Money} money @param {boolean} closed */
function tiles(wallets, money, closed) {
  const tile = (/** @type {string} */ title, /** @type {number} */ cents, /** @type {string[]} */ ...css) => '<div class="' + ["kpi", ...css].join(" ") + '"><span>' + title + "</span><strong>" + esc(eur(cents)) + "</strong></div>";
  const soFar = takingsSoFar(wallets, money, closed), { result } = soFar || money;
  // Costs before the first takings are no shortfall yet.
  const short = result < 0 && (closed || !!soFar || !!money.receipts);
  return '<div class="kpis short">' +
    (soFar ? tile("Cash takings counted", soFar.cash) + tile("Other income", soFar.other) : tile("Income", money.receipts)) +
    // What somebody paid for the event themselves counts from the start, as the result does.
    tile("Expenses", money.costs) + tile(closed ? "Event result" : "Result so far", result, "featured", short ? "negative" : "") + "</div>";
}

/** The way to a wallet's next count. @param {string} phase @param {Row | null} wallet @param {string} text @param {string} [css] */
const countButton = (phase, wallet, text, css = "secondary") => {
  const title = phase === "Ende" ? "Count closing balance" : "Count opening balance";
  return '<button type="button" class="' + css + '" aria-haspopup="dialog" data-wallet-action="count:' + phase + '" data-title="' + title + '"' +
    (wallet ? ' data-count-wallet="' + esc(wallet.ID) + '" aria-label="' + esc((text === "Count" ? title : text) + " · " + verbatim(wallet.Data.Label)) + '"' : "") + ">" + text + "</button>";
};
/** Where the cash of a closing count went since. @param {Row[]} rows @param {Standing} at */
const custody = (rows, { wallet, closing }) => cashAfterCount(rows, closing, new Set(wallet ? [wallet.ID] : rows.filter((r) => r.Kind === "wallet").map((r) => r.ID)));
/** What is known of a wallet, below its name. @param {Row[]} rows @param {Standing} at */
function known(rows, at) {
  const { opening, closing, countedCash, linked, due, posting, remaining } = at;
  if (!closing) return [opening == null ? "No change money counted yet" : "Change money " + eur(opening)];
  const { returned = 0 } = custody(rows, at) || {};
  return [
    "counted " + eur(closing.Amount),
    // Confirmed is what a count is to be; one that is not yet says so, as the closing asks for it.
    closing.Status === "Unbestätigt" && financialLabel(closing.Status),
    opening == null && "opening count missing",
    returned && "returned " + eur(returned),
    linked && linked === due ? "handed over" : countedCash != null && posting && !remaining && "posted",
  ].filter(Boolean);
}
/**
 * One line per wallet: its name, what is known of it, and its next step or what it took. Once it is counted, more about
 * it unfolds, where there is more.
 * @param {Row[]} rows @param {[string, Standing[]][]} groups @param {boolean} countable @param {(at: Standing) => string} [more] @param {Set<string>} [folds] what stays unfolded
 */
function walletLines(rows, groups, countable, more = () => "", folds = new Set()) {
  const signed = (/** @type {number} */ cents) => (cents < 0 ? "− " : "+ ") + eur(Math.abs(cents));
  // The change money is counted first, and once one wallet is counted at the end, the others are too.
  const ending = groups.some(([, list]) => list.some((at) => at.closing));
  const line = (/** @type {Standing} */ at) => {
    const { wallet, opening, closing, countedCash } = at;
    const text = "<span><strong>" + (wallet ? own(wallet.Data.Label) : "All wallets") + "</strong><small>" + esc(known(rows, at).join(" · ")) + "</small></span>";
    const phase = closing ? (opening == null ? "Anfang" : "") : opening != null || ending ? "Ende" : "Anfang";
    const aside = countedCash != null ? '<b class="' + (countedCash < 0 ? "negative" : "gain") + '">' + esc(signed(countedCash)) + "</b>"
      : phase && countable ? countButton(phase, wallet, "Count") : '<span class="unknown">Pending</span>';
    const inner = countedCash == null ? "" : more(at), id = "wallet-" + (wallet ? wallet.ID : "all");
    return "<li>" + (inner ? '<details class="wallet-line" id="' + esc(id) + '"' + (folds.has(id) ? " open" : "") + "><summary>" + text + aside + icon("ChevronDown") + "</summary>" + inner + "</details>" : '<div class="wallet-line">' + text + aside + "</div>") + "</li>";
  };
  const bars = new Map(rows.filter((r) => r.Kind === "bar").map((r) => [r.ID, r.Data.Label]));
  return '<ul class="wallet-lines">' + groups.map(([bar, list]) =>
    (bar ? '<li class="wallet-bar">Bar · ' + own(bars.get(bar) || bar) + "</li>" : "") + list.map(line).join("")).join("") + "</ul>";
}
/**
 * The wallets of an event in one card: how far the counting is and the way to go on with it, then a line for each.
 * @param {Row[]} rows
 * @param {{ countable: boolean, next?: string, more: (at: Standing) => string, folds: Set<string>, foot?: string }} choice next: the step after the last count; more: what
 *   unfolds below a counted wallet; foot: what follows the lines
 */
export function walletCard(rows, { countable, next = "", more, folds, foot = "" }) {
  const groups = standings(rows), all = groups.flatMap(([, list]) => list), left = all.filter((at) => !at.closing), done = all.length - left.length;
  if (!all.length) return "<section>" + panelHeading("Wallets") + '<p class="empty">No wallets recorded yet.</p></section>';
  const cash = all.filter((at) => at.countedCash != null).map((at) => at.countedCash), float = changeMoney(rows);
  const title = !left.length ? (all.length > 1 || !all[0].wallet ? "All wallets are counted" : "The wallet is counted")
    : done ? done + " of " + all.length + " counted" : !all[0].wallet || all.length > 1 ? "Wallets" : "Wallet";
  const note = cash.length ? (left.length ? "Cash so far " : "Cash takings: ") + eur(sum(cash)) : float != null ? "Change money " + eur(float) : "";
  const [first] = left, ready = !!first && (done > 0 || left.every((at) => at.opening != null));
  const held = (/** @type {Standing} */ at) => {
    const cash = custody(rows, at);
    return cash ? '<p class="settle-line">Returned since count <strong>' + esc(eur(cash.returned)) + "</strong> · Still held <strong>" + esc(eur(cash.held)) + "</strong></p>" : "";
  };
  const step = !countable ? "" : ready ? countButton("Ende", first.wallet, done ? "Continue counting" : "Start counting", "primary") : left.length ? "" : next;
  return '<section class="wallet-card"><div class="count-head"><div><h2>' + title + "</h2>" + (note ? "<p>" + esc(note) + "</p>" : "") + "</div>" + step + "</div>" +
    walletLines(rows, groups, countable, (at) => held(at) + more(at), folds) + foot + "</section>";
}

/**
 * The wallets whose cash waits to be counted, once the counting has begun or the event's last day has come. One
 * without change money may not have been used at all.
 * @param {Standing[]} wallets @param {{ Ends: string }} event @param {string} day
 */
export function toCount(wallets, { Ends }, day) {
  const left = wallets.filter((at) => at.wallet && !at.closing && at.opening != null);
  return day >= Ends.slice(0, 10) || wallets.some((at) => at.closing) ? left.map((at) => at.wallet) : [];
}
/** "Saturday 1 May 2027", or the span of several days. @param {{ Starts: string, Ends: string }} event */
export const eventDays = ({ Starts, Ends }) => {
  const [from, until] = [Starts, Ends].map((day) => day.slice(0, 10)), language = interfaceLanguage();
  return from === until ? spokenDay(from, language, true, true) : spokenSpan(from, until, language);
};
/**
 * The overview of an event on a phone.
 * @param {{ Name: string, Starts: string, Ends: string, Closed: boolean, Accounts: boolean, General: boolean }} e @param {Row[]} whole
 * @param {{ role: string, periodID: string, day: string, documented: boolean, address: (page: string) => string, lead: string, tail: string, folds: Set<string>,
 *   handover: number, receipts: string[] | null, came: string[] | null, unsent: string, asked: string }} choice day: today, for someone who may book here; documented: its one result is its
 *   settlement sheet's; lead and tail: what the cashbook or a sheet says of its result, above the wallets or below the rest; handover: the counted cash the cashbook does not hold yet
 */
export function eventOverview(e, whole, { role, periodID, day, documented, address, lead, tail, folds, handover, receipts, came, unsent, asked }) {
  const { periods, period, shown: rows } = reportingPeriod(whole, periodID), money = eventStatementSummary(rows);
  const groups = documented ? [] : standings(rows), wallets = groups.flatMap(([, list]) => list);
  // What is to be done does not depend on the period shown, which may leave out a count.
  const waiting = toCount((period ? standings(whole) : groups).flatMap(([, list]) => list), e, day);
  const work = [asked, ...(!day || documented ? [] : [
    waiting.length ? task("Geldtaschen", "Wallet", waiting.length === 1 ? "Count 1 wallet at the end" : "Count " + waiting.length + " wallets at the end", waiting.map((w) => verbatim(w.Data.Label)).join(", "))
      : handover > 0 && task("Geldtaschen", "BookOpen", "Hand over to the cashbook", eur(handover)),
    ...waitingWork(whole, day, e, true, receipts, came, unsent),
  ])].filter(Boolean);
  const state = bookState(e, rows, whole, period), book = state.duplicate ? null : state.reconciliation.book_balance_cents;
  // Wallets nobody counted say nothing where nobody can count them any more.
  const listed = wallets.length && (day || wallets.some((at) => at.closing || at.opening != null));
  return '<div class="page-head"><div><h1>' + named(e) + "</h1><p>" + own(eventDays(e)) + "</p></div>" + refreshIcon + "</div>" + tabs(onlineEventTabs, "Veranstaltungen", address) + periodPicker(periods, periodID) +
    tiles(wallets, money, e.Closed) + toDo(work, false, role, false) + lead +
    (listed ? "<section>" + panelHeading("Wallets") + walletLines(rows, groups, !!day && !period) + "</section>" : "") +
    (documented ? "" : (day ? openMoney(whole, day) : "") +
      "<section>" + panelHeading("Recent transactions", route("Zahlungen", "All transactions", "text-button")) + bookingLines(bookings(rows).slice(0, 5), whole) + "</section>" +
      foldable("event-balances", "Account balances", balanceLine("BookOpen", "Book balance", eur(book)) + balanceLines(e, state, changeMoney(rows), money.outstanding), folds)) +
    tail + '<div class="actions page-end"></div>';
}
