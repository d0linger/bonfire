// @ts-check
// All reports of a fiscal year on one page: what is shown to others, and what the cashier needs. Each row opens what made
// that report before; the years stand above them, each with a cashbook of its own.
import { esc, own, taskBody } from "./workplace.js";

/** @typedef {{ ID: string, Name: string, Starts: string, Ends: string }} Year */
/** The tax office expects a calendar year's donations by the end of the next February. @param {number} year */
const reportedUntil = (year) => new Date(Date.UTC(year + 1, 2, 0)).toISOString().slice(0, 10);
/** The calendar year whose donations are reported next, of those the fiscal year reaches into: the first still in time, else the last. @param {Pick<Year, "Starts" | "Ends">} year @param {string} day today */
export function donationYear({ Starts, Ends }, day) {
  let year = Number(Starts.slice(0, 4));
  while (year < Number(Ends.slice(0, 4)) && reportedUntil(year) < day) year++;
  return year;
}
/** The newest years, the one shown among them. A year is mostly named by its number alone. @param {Year[]} years @param {Year} shown */
function yearChoice(years, shown) {
  const known = [...years].sort((a, b) => (a.Starts < b.Starts ? -1 : 1)), newest = known.slice(-4);
  if (known.length < 2) return "";
  return '<div class="presets" role="group" aria-label="Fiscal year">' + (newest.includes(shown) ? newest : [shown, ...newest.slice(1)]).map((year) =>
    '<button type="button" class="preset" data-year="' + esc(year.ID) + '" data-year-page="Berichte" aria-pressed="' + (year === shown) + '">' + (/^\d{4}$/.test(year.Name) ? "Year " + year.Name : own(year.Name)) + "</button>").join("") + "</div>";
}

/** The page of a fiscal year's reports. @param {{ years: Year[], year: Year, day: string, events: boolean, donors?: boolean }} shown day: today, events: whether the year has any, donors: whether this account reports them */
export function reportsPage({ years, year, day, events, donors = true }) {
  const row = (/** @type {string} */ opens, /** @type {string} */ glyph, /** @type {string} */ title, /** @type {string} */ text) => '<button type="button" class="task" ' + opens + ">" + taskBody(glyph, title, text) + "</button>";
  const card = (/** @type {string} */ title, /** @type {(string | false)[]} */ rows) => "<section><h2>" + title + "</h2>" + rows.filter(Boolean).join("") + "</section>";
  const donations = donationYear(year, day), runs = day >= year.Starts && day <= year.Ends, dialog = ' aria-haspopup="dialog"';
  return yearChoice(years, year) + '<div class="report-cards">' +
    card("To present", [
      row("data-assembly-report" + dialog, "ChartColumn", "For the general assembly", "Where the money came from and what it was spent on"),
      row('data-cash-report="audit"' + dialog, "SquareCheckBig", "For the cash auditors", "Every booking, with room for the signatures"),
      row("data-year-package" + dialog, "Briefcase", "Review package for the whole year", events ? "The cashbook and every event, with all receipts" : "The cashbook with all receipts"),
      donors && row('data-act="donationReport" data-period="' + donations + '"', "HeartHandshake", "Donation report to the tax office", "Donations of " + donations + ", by " + reportedUntil(donations).slice(8) + " February " + (donations + 1)),
    ]) +
    card("For you", [
      row('data-cash-report="yearly"' + dialog, "Sheet", "Yearly report as an Excel file", "Each booking on a line, with sums"),
      row('data-cash-report="status"' + dialog, "Clock", runs ? "Where we stand today" : "Balance at the end of the year", "All bookings up to a day, with the balance before and after"),
    ]) + "</div>";
}
