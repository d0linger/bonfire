// @ts-check
// The general cashbook's overview on a computer: what matters on one screen. Four figures, then on the left what is to be
// done and the last bookings, on the right the months and the accounts; the news are one line at the end. On a phone it is
// workplace.js's short overview.
import { eur, flowKinds, summary } from "./domain.js";
import {
  balanceLines, bookings, bookState, dat, esc, heldByEvents, holding, icon, keepsBooks, ledger, named, openingNote, openMoney, panelHeading, periodPicker, reportingPeriod, resultName, route, sumOf, toDo, trendPanel, waitingWork,
} from "./workplace.js";

/** @typedef {any} Row a booking as the page holds it */
/** @typedef {{ ID: string, Name: string, Starts?: string, Ends?: string, General?: boolean, Closed?: boolean, Accounts?: boolean }} Space */

/**
 * The money of events still open, a line of the accounts: the cashbook does not hold it yet.
 * @param {any[]} events the year's workspaces as the event list states them
 */
export function heldLine(events) {
  const open = holding(events), all = heldByEvents(events);
  if (!open.length) return "";
  const part = (/** @type {any} */ item) => '<button type="button" class="text-button" data-space="' + esc(item.ID) + '">' + named(item) + "</button>" + (open.length > 1 ? " " + esc(eur(item.WaitingCents)) : "") + " · ";
  return '<span>In open events<small>' + open.map(part).join("") + "<span>not in the book balance yet</span></small></span><strong" + (all < 0 ? ' class="negative"' : "") + ">" + esc(eur(all)) + "</strong>";
}

/**
 * @param {Space} e the cashbook
 * @param {Row[]} all its entries
 * @param {{ periodID?: string, role?: string, canAddOpening?: boolean, day?: string, events?: any[], checks?: string, due?: string,
 *   receipts?: any, came?: any, unsent?: any, asked?: string, free?: string, keep?: string, tasks?: { open: number, lines: string } | null, news?: string }} [shown] periodID: the reporting period it is narrowed to. day: for
 *   someone who keeps the books the day what is open is judged by. checks: the accounts as last checked, with the panel's heading. due: the report that
 *   is due, as a line of what is to be done. receipts, came, unsent: as for waitingWork. asked: the line of what an auditor asked. free: how much of the
 *   balance is free to spend; keep: the way to the money with a purpose (free-money.js). tasks: what the cashiers noted to be done (own-tasks.js)
 */
export function cashbookOverview(e, all, { periodID = "", role = "Admin", canAddOpening = false, day = "", events = [], checks = "", due = "", receipts = null, came = null, unsent = "", asked = "", free = "", keep = "", tasks = null, news = "" } = {}) {
  const { periods, period, shown: rows } = reportingPeriod(all, periodID), money = summary(rows), result = money.ear;
  const state = bookState(e, rows, all, period), { opening, duplicate, start, zero, reconciliation } = state, book = reconciliation.book_balance_cents;
  // A figure leads to the entries it counts, or says what it is made of and leads to all of them; a reporting period brings
  // its days.
  const days = period ? { from: period.Data.Date, until: period.Data.To } : {};
  const toList = (/** @type {string} */ inner, filters = {}) =>
    '<button type="button" class="text-button kpi-link" data-page="Journal" data-filters="' + esc(JSON.stringify({ ...filters, ...days })) + '">' + inner + icon("ChevronRight") + "</button>";
  const entries = (/** @type {"income" | "expense"} */ flow) => {
    const n = rows.filter((r) => flowKinds[flow].includes(r.Kind)).length;
    return n ? toList("<span>" + (n === 1 ? "1 booking" : n + " bookings") + "</span>", { flow }) : "";
  };
  // The sum itself is read where the figure has room for it.
  const made = (/** @type {number[]} */ parts, more = "") => toList("<span>Calculated</span>" + ' <span class="kpi-sum"><span translate="no">' + esc(sumOf(...parts)) + "</span>" + more + "</span>");
  const figure = (/** @type {string} */ title, /** @type {number | null} */ cents, look = "", link = "", note = "") =>
    '<div class="kpi ' + look + '"><span>' + title + "</span><strong>" + esc(eur(cents)) + "</strong>" + (note ? "<small>" + note + "</small>" : "") + link + "</div>";
  // What is neither in the opening balance nor in the result is deposits held.
  const deposits = book == null || start == null ? 0 : book - start - result, [name, look] = resultName(money.receipts, result, e.Closed);
  const fresh = !(period ? bookState(e, all, all, null).opening : opening).length;
  const open = [asked, ...(day ? waitingWork(all, day, e, true, receipts, came, unsent) : [])].filter(Boolean), held = period ? "" : heldLine(events);
  return (
    '<div class="page-head"><div><h1>Financial overview</h1><p>' + named(e) + " · " + dat(e.Starts) + " – " + dat(e.Ends) + "</p></div>" + route("Journal", "Open cashbook", "primary", "BookOpen") + "</div>" +
    periodPicker(periods, periodID) +
    '<div class="kpis row">' +
    figure("Book balance", duplicate ? null : book, "featured", book == null || start == null || duplicate ? "" : made([start, result, ...(deposits ? [deposits] : [])], deposits ? " <span>in deposits</span>" : ""),
      openingNote(duplicate, zero, opening.length, canAddOpening, book)) +
    figure("Income", money.receipts, "", entries("income")) +
    figure("Expenses", money.paid, "", entries("expense")) +
    figure(name, result, look, money.receipts || money.paid ? made([money.receipts, -money.paid]) : "") +
    '</div><div class="board"><div>' +
    toDo(open, !e.Closed && fresh && keepsBooks(role), role, canAddOpening, due, tasks) +
    "<section>" + panelHeading("Recent transactions", route("Journal", "All transactions", "text-button")) + ledger(bookings(rows).slice(0, 6), true, true) + "</section></div><div>" +
    free +
    trendPanel(rows, period ? period.Data.Date : e.Starts || "", period ? period.Data.To : e.Ends || "", period ? null : events, null, true) +
    '<section id="balances">' + (checks ? "" : panelHeading("Account balances")) + balanceLines(e, state, null, money.outstanding, checks, false) +
    (period ? "" : '<div id="open-events" class="balance-row held-line"' + (held ? "" : " hidden") + ">" + held + "</div>") + keep + "</section></div></div>" +
    (day ? openMoney(all, day) : "") +
    news
  );
}
