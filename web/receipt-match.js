// Which booking entered before a waiting receipt belongs to, by the day and the
// amount in its code (receipt-code.js): one of the same amount, on about the
// same day, that has no receipt yet. It is only named; a person attaches it.
import { eur } from "./domain.js";
import { dat, described, esc, icon } from "./workplace.js";

/** @typedef {{ ID: string, Kind: string, Data: Record<string, any> }} Row */
/** A booking and its journal number, where it has one. @typedef {{ row: Row, number?: number }} Fit */

// So many days may lie between them: entered the day after, or when the card was charged.
const mostDays = 3;
const daysApart = (a, b) => Math.abs(Date.parse(a + "T00:00Z") - Date.parse(b + "T00:00Z")) / 864e5;

/**
 * The booking of each receipt, the nearest one where there are several; two just as near say nothing. A booking that
 * several receipts would have belongs to the nearest of them.
 * @param {{ ID: string, Printed?: string, Amount?: number }[]} receipts @param {Row[]} bookings those without a receipt
 * @returns {Map<string, Row>} by the ID of the receipt
 */
export function matches(receipts, bookings) {
  const found = receipts.flatMap(({ ID, Printed, Amount }) => {
    if (!Printed || !Amount) return [];
    const near = bookings.filter((r) => r.Data.Amount === Amount)
      .map((row) => ({ ID, row, days: daysApart(row.Data.Date, Printed.slice(0, 10)) })).filter(({ days }) => days <= mostDays);
    const nearest = Math.min(...near.map(({ days }) => days)), first = near.filter(({ days }) => days === nearest);
    return first.length === 1 ? first : [];
  });
  return new Map(found.filter((x) => !found.some((other) => other.row === x.row && other.days < x.days)).map((x) => [x.ID, x.row]));
}

/** What is said of it, before the button that attaches the receipt. @param {Fit} fit @param {boolean} [attached] */
export const matchText = ({ row, number }, attached = false) =>
  '<div><p class="match-title">' + (attached ? icon("Check") + "<span>Attached to this booking</span>" : "Fits this booking") + "</p><p><strong>" + (number ? esc("No. " + number) + " · " : "") + described(row) +
  '</strong></p><p class="muted">' + esc(dat(row.Data.Date) + " · " + eur(row.Data.Amount)) + "</p></div>";
