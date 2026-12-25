// @ts-check
// The search of bookings. Every word of a query has to be found, in any field
// of the booking and in any order. Beside its own text a word can mean:
//
//   87,50  1.234,56  87,-   the amount
//   >500  <=20              a larger or a smaller amount
//   12.3.  12.03.2041       the date, also 12/03/2041, 2041-03-12 and 3.2041
//   57                      a whole number: the journal, receipt or reference
//                           number, whole euros, or that number in a text,
//                           never some digits of a longer one. A dot or a
//                           comma sets numbers apart, as in a date or in
//                           "receipts 71,72": rather one hit too many than
//                           a receipt that is not found
//   2041                    beside another word the year as well
//
// server/search_words.go searches all workspaces by the same rules, and
// tests/search-vectors.json holds both to them.
import { writtenAmount } from "./domain.js";

/** What a search field shows as an example of what it takes. */
export const searchExample = "Drinks 87,50 · 12.3. · >500";

/**
 * A booking as the search reads it, its texts resolved to what its details show, or a contact with its name, group and address.
 * @typedef {{Label?: string, Date?: string, Amount?: number | null, Category?: string, Payer?: string, Issuer?: string,
 *   Contact?: string, Bar?: string, Reference?: string, Receipt?: string, Note?: string, Number?: number, Group?: string, Address?: string}} SearchedBooking
 */
/** The fields whose texts are searched, in the order a word is looked for in them. @type {(keyof SearchedBooking)[]} */
const texts = ["Label", "Category", "Payer", "Issuer", "Contact", "Bar", "Reference", "Receipt", "Note", "Group", "Address"];

/** @param {string} word @returns {((cents: number) => boolean) | null} */
function amountRule(word) {
  const [, sign, number] = /^([<>]=?|[≤≥]?)[-−–]?(?:€|eur)?(.*?)(?:€|eur)?$/.exec(word) || [];
  const cents = writtenAmount(number)?.cents;
  if (cents == null) return null;
  if (sign === ">") return (n) => n > cents;
  if (sign === "<") return (n) => n < cents;
  if (sign === ">=" || sign === "≥") return (n) => n >= cents;
  if (sign === "<=" || sign === "≤") return (n) => n <= cents;
  return (n) => n === cents;
}
/** @param {string} word @returns {((date: string) => boolean) | null} */
function dateRule(word) {
  let year, month, day = "", m;
  if ((m = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(word))) [, year, month, day = ""] = m;
  else if ((m = /^(\d{1,2})[./](\d{4})$/.exec(word))) [, month, year] = m;
  else if ((m = /^(\d{1,2})[./](\d{1,2})(?:[./](\d{4}|\d{2})?)?$/.exec(word))) [, day, month, year = ""] = m;
  else return null;
  if (Number(month) < 1 || Number(month) > 12 || Number(day) > 31) return null;
  const start = year && (year.length === 2 ? "20" + year : year) + "-";
  const rest = "-" + month.padStart(2, "0") + (day && "-" + day.padStart(2, "0"));
  return (date) => date.startsWith(start) && date.slice(4).startsWith(rest);
}
/**
 * A text as it is compared, the same as lowered in server/search_words.go: in
 * lower case, where JavaScript alone would give "İ" a second dot, with one
 * sigma for both forms.
 * @param {unknown} text @returns {string}
 */
const lower = (text) => String(text ?? "").replace(/İ/g, "i").toLowerCase().replace(/ς/g, "σ");
/** Whether a text holds the number as a whole. @param {string} text @param {string} number */
const holdsNumber = (text, number) => new RegExp("(^|\\D)" + number + "(\\D|$)").test(text);

/**
 * @param {string} query
 * @returns {(booking: SearchedBooking) => (keyof SearchedBooking)[] | null} null for a booking the query does not
 *   find, else the fields its words were found in that a list of bookings does not show: neither the description,
 *   the date nor the amount
 */
export function bookingSearch(query) {
  const words = lower(query).split(/\s+/).filter(Boolean);
  // The sign of a copied amount stands for itself: "€ 87,50" is one amount.
  const said = words.filter((word) => word !== "€" && word !== "eur");
  const rules = (said.length ? said : words).map((word, _, all) => {
    const number = /^\d+$/.test(word), amount = amountRule(word), date = dateRule(word);
    const year = number && word.length === 4 && all.length > 1;
    return (/** @type {SearchedBooking} */ booking) => {
      if (amount && booking.Amount != null && amount(booking.Amount)) return "";
      if (booking.Date && (date?.(booking.Date) || (year && booking.Date.startsWith(word + "-")))) return "";
      if (number && String(booking.Number ?? "") === word) return "";
      const field = texts.find((name) => {
        const text = lower(booking[name]);
        return number ? holdsNumber(text, word) : text.includes(word);
      });
      return field === "Label" ? "" : (field ?? null);
    };
  });
  return (booking) => {
    const fields = /** @type {Set<keyof SearchedBooking>} */ (new Set());
    for (const rule of rules) {
      const field = rule(booking);
      if (field === null) return null;
      if (field) fields.add(field);
    }
    return [...fields];
  };
}
