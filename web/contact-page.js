// @ts-check
// The contacts page: one line per contact, and beside the list everything
// BONFIRE knows about the one chosen, from all years and events: what a
// sponsor pledged and paid, what a donor gave, what a supplier billed.
import { partnerOf } from "./booking-filters.js";
import { bookingSearch } from "./booking-search.js";
import { issuedOriginals, thanksFor } from "./documents.js";
import { byName, eur, openAdvances, openBills, types } from "./domain.js";
import { verbatim } from "./i18n.js";
import { sponsorshipStatus } from "./sponsorship.js";
import { dat, described, esc, icon, named, own } from "./workplace.js";

/**
 * @typedef {{ID: string, Kind: string, Event?: string, Donor?: boolean, Data: Record<string, any>}} Entry a booking or a contact;
 *   Donor: the contact was assigned to the donation later, which names none itself
 * @typedef {{ID: string, Name: string, General: boolean, Closed: boolean, Year: string, YearName: string, Entries: Entry[]}} Space
 *   a workspace with its bookings of the contacts, as the server gives them
 * @typedef {{space: Space, row: Entry, open: number, settled: string}} Item a booking: what is open of it, and the
 *   day something was last paid for it
 * @typedef {{claims: Item[], donations: Item[], bills: Item[], others: Item[], due: number, owed: number}} Known
 *   what is known of a contact, the newest first: due is what it still owes, owed what is owed to it
 */

/** @param {Item} item */
const withdrawn = ({ row }) => row.Data.Fields?.pledge === "Zurückgezogen";
/** @param {Item[]} items @param {(item: Item) => number} of */
const sum = (items, of) => items.reduce((total, item) => total + of(item), 0);
/** @param {Item} item */
const amount = ({ row }) => row.Data.Amount ?? 0;

/**
 * What the workspaces hold about each contact. Whom a booking is with is
 * decided as for the filter of a booking list, and what is open of it as on
 * the pages that list open sponsorships, invoices and advances.
 * @param {Space[]} spaces @param {Entry[]} contacts @returns {Map<string, Known>}
 */
export function contactBook(spaces, contacts) {
  /** @type {Map<string, Known>} */
  const book = new Map(contacts.map((r) => [r.ID, { claims: [], donations: [], bills: [], others: [], due: 0, owed: 0 }]));
  for (const space of spaces) {
    const rows = space.Entries, partner = partnerOf([...contacts, ...rows]), held = new Set(rows.map((r) => r.ID));
    const open = new Map(/** @type {[string, number][]} */ ([
      ...sponsorshipStatus(rows).map((c) => [c.claim.ID, c.outstanding]),
      ...openBills(rows).map((b) => [b.bill.ID, b.open]),
      ...openAdvances(rows).map((a) => [a.advance.ID, a.open]),
    ]));
    // What a payment settles: it belongs to that booking and is no entry of its own.
    const settles = ({ Kind, Data }) =>
      (Kind === "payment" ? [Data.Reference] : Kind === "expense" ? [Data.Fields?.bill] : Kind === "reimbursement" ? Object.keys(Data.Allocations || { [Data.Reference]: 0 }) : [])
        .filter((id) => held.has(id));
    const settled = new Map();
    for (const row of rows) for (const id of settles(row)) if ((row.Data.Date || "") > (settled.get(id) || "")) settled.set(id, row.Data.Date);
    for (const row of rows) {
      const known = book.get(partner(row));
      if (!known || row.Kind === "original" || settles(row).length) continue;
      const item = { space, row, open: 0, settled: settled.get(row.ID) || "" };
      if (!withdrawn(item)) item.open = Math.max(0, open.get(row.ID) || 0);
      if (row.Kind === "sponsorship") {
        known.claims.push(item);
        known.due += item.open;
      } else {
        (row.Kind === "donation" ? known.donations : row.Kind === "bill" ? known.bills : known.others).push(item);
        known.owed += item.open;
      }
    }
  }
  for (const { claims, donations, bills, others } of book.values())
    for (const list of [claims, donations, bills, others])
      list.sort((a, b) => (b.row.Data.Date || "").localeCompare(a.row.Data.Date || "") || byName(a.row.Data.Label, b.row.Data.Label));
  return book;
}

/** The lines of an address. @param {Entry} contact */
const addressLines = ({ Data }) => String(Data.Address || "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
// Where a contact is at home, the last line of its address, and what else tells
// two of one name apart.
const apart = (contact) => [addressLines(contact).pop(), contact.Data.Fields?.distinct].filter(Boolean).map(own).join(" · ");
const addressMissing = '<span class="st warn">' + icon("TriangleAlert") + "Address missing</span>";

/** What is open with a contact, as its line in the list shows it. @param {Known | undefined} known */
export const openFigures = (known) =>
  [[known?.due, "open"], [known?.owed, "to pay"]]
    .filter(([cents]) => cents)
    .map(([cents, what]) => '<span><strong>' + esc(eur(Number(cents))) + "</strong> <small>" + what + "</small></span>")
    .join("");

/**
 * The contacts by name, those in use before the archived ones, which fold.
 * @param {Entry[]} contacts @param {Map<string, Known> | null} book @param {string} chosen
 */
export function contactLines(contacts, book, chosen) {
  const line = (r) =>
    '<li data-contact-line="' + esc(r.ID) + '"><button type="button" class="contact-line" data-contact="' + esc(r.ID) + '"' + (r.ID === chosen ? ' aria-current="true"' : "") + ">" +
    '<span class="contact-who"><strong>' + described(r) + "</strong>" +
    (apart(r) ? "<small>" + apart(r) + "</small>" : "") + (r.Data.Retired || addressLines(r).length ? "" : addressMissing) +
    '</span><span class="contact-open">' + openFigures(book?.get(r.ID)) + "</span></button></li>";
  const list = (retired) => contacts.filter((r) => !!r.Data.Retired === retired).sort((a, b) => byName(a.Data.Label, b.Data.Label));
  const archived = list(true);
  return '<ul class="contact-lines">' + list(false).map(line).join("") + "</ul>" +
    (archived.length
      ? '<details class="contact-archive"' + (archived.some((r) => r.ID === chosen) ? " open" : "") + "><summary>" + esc("Archived (" + archived.length + ")") + '</summary><ul class="contact-lines">' + archived.map(line).join("") + "</ul></details>"
      : "");
}
/**
 * The contacts a search finds by what the page shows of them, by the rules of
 * the search over all workspaces.
 * @param {Entry[]} contacts @param {string} query
 */
export function contactsFound(contacts, query) {
  const holds = bookingSearch(query);
  return new Set(contacts
    .filter(({ Data }) => holds({ Label: Data.Label, Group: Data.Category, Address: [Data.Address, Data.Fields?.email, Data.Fields?.distinct].filter(Boolean).join("\n") }))
    .map((r) => r.ID));
}

/** The name of the fiscal year a booking belongs to, else the year of its day. @param {Item} item */
const yearOf = ({ space, row }) => space.YearName || (row.Data.Date || "").slice(0, 4);
// The number of the original issued for a booking and still in force: its
// invoice, or either form of a donation's receipt.
/** @param {Item} item */
const documentOf = ({ space, row }) =>
  issuedOriginals(space.Entries).find((o) => o.subject === row.ID && o.replacedBy === null && (o.series === "" || (o.series === "confirmation" && row.Kind === "donation")));
/** A state in one word, and in small print below it what goes with it. @param {string} tone @param {string} word @param {unknown[]} [more] */
const state = (tone, word, more = []) =>
  '<span class="contact-state ' + tone + '">' + esc(word) + "</span>" + (more.filter(Boolean).length ? "<small>" + esc(more.filter(Boolean).join(" · ")) + "</small>" : "");
/** @param {Item} item @param {string} wholly @param {string} partly */
const openState = (item, wholly, partly, more) =>
  item.open === amount(item) ? state("due", wholly, more) : state("due", eur(item.open) + partly, [eur(amount(item) - item.open) + " paid", ...more]);
const dueOn = ({ row }) => row.Data.Fields?.due && "Due " + dat(row.Data.Fields.due);

/** @param {Item} item */
function claimState(item) {
  if (withdrawn(item)) return state("", "withdrawn");
  if (!item.open) return state("ok", "paid", [item.settled && dat(item.settled)]);
  const invoice = documentOf(item);
  return openState(item, "open", " open", [invoice ? "Invoice No. " + invoice.number : "no invoice yet", dueOn(item)]);
}
const billState = (item) => (item.open ? openState(item, "to pay", " to pay", [dueOn(item)]) : state("ok", "paid", [item.settled && dat(item.settled)]));
function donationState(item) {
  const receipt = documentOf(item);
  return "<small>" + (receipt ? esc("Donation receipt No. " + receipt.number) : "no receipt issued") + "</small>";
}
const otherState = (item) => state("", types[item.row.Kind] || item.row.Kind, [item.open && (item.open === amount(item) ? "to repay" : eur(item.open) + " to repay")]);

// Of a long table the latest bookings show, and a button the others.
const latest = 10;
/** @param {string} title @param {Item[]} items @param {(item: Item) => string} of its state @param {string} [head] the title of the last column */
function bookings(title, items, of, head = "State") {
  if (!items.length) return "";
  return (
    "<h3>" + title + '</h3><div class="list contact-bookings"><table><thead><tr><th scope="col">Year</th><th scope="col">What for</th><th scope="col" class="num">Amount</th><th scope="col">' + head + "</th></tr></thead><tbody>" +
    items.map((item, i) => {
      const { space, row } = item, event = space.General ? row.Event || row.Data.Fields?.event : "";
      return (
        "<tr" + (i < latest ? "" : " hidden") + '><td class="contact-year">' + own(yearOf(item)) + '</td><td><button type="button" class="text-button" data-contact-booking="' + esc(row.ID) + '" data-space="' + esc(space.ID) + '">' + described(row) + "</button><small>" +
        [dat(row.Data.Date), space.General ? event && own(event) : named(space), row.Data.Fields?.claimType === "invoice" && "Outgoing invoice"].filter(Boolean).join(" · ") +
        '</small></td><td class="num">' + esc(eur(amount(item))) + "</td><td>" + of(item) + "</td></tr>"
      );
    }).join("") +
    "</tbody></table></div>" +
    (items.length > latest ? '<button type="button" class="text-button" data-contact-all>' + esc("Show all " + items.length + " entries") + "</button>" : "")
  );
}
/** @param {Known} known */
function nothingOf({ claims, donations, bills, others }) {
  const missing = (claims.length ? 0 : 1) + (donations.length ? 0 : 2) + (bills.length ? 0 : 4);
  if (missing === 7) return others.length ? "" : "Nothing is recorded for this contact yet.";
  return ["", "No sponsorships.", "No donations.", "No sponsorships and no donations.", "No incoming invoices.", "No sponsorships and no incoming invoices.", "No donations and no incoming invoices."][missing];
}

// The invoice to issue next: the oldest pledge still open that has none, in a
// workspace that still takes entries. One paid in cash gets its invoice with
// the payment.
/** @param {Known} known @returns {Item | undefined} */
export const nextInvoice = ({ claims }) =>
  claims.findLast((item) => item.open > 0 && !item.space.Closed && item.row.Data.Fields?.settlement !== "cash" && !documentOf(item));
// What to thank for: the latest donation, or sponsorship once it is paid. The
// letter takes its recipient from the booking itself.
/** @param {Known} known @returns {Item | undefined} */
export const nextThanks = ({ claims, donations }) =>
  [...claims.filter((item) => thanksFor(item.space.Entries).includes(item.row)), ...donations.filter((item) => !item.row.Donor)]
    .sort((a, b) => (b.row.Data.Date || "").localeCompare(a.row.Data.Date || ""))[0];

/**
 * Everything known of a contact: its sums, its bookings from every year and
 * what can be done next. issues: this account may issue documents.
 * @param {Known} known @param {boolean} issues
 */
export function contactBookings(known, issues) {
  const { claims, donations, bills, others } = known, counted = claims.filter((item) => !withdrawn(item));
  const figure = (title, cents, tone = "") => "<div" + (tone && ' class="' + tone + '"') + "><dt>" + esc(title) + "</dt><dd>" + esc(eur(cents)) + "</dd></div>";
  const first = (items) => verbatim(yearOf(items[items.length - 1]));
  const figures =
    (counted.length
      ? figure("Pledged since " + first(counted), sum(counted, amount)) + figure("Paid", sum(counted, (item) => amount(item) - item.open)) + figure("Outstanding", known.due, known.due ? "due" : "")
      : "") +
    (donations.length ? figure("Donated since " + first(donations), sum(donations, amount)) : "") +
    (known.owed ? figure("To pay", known.owed, "due") : "");
  const invoice = issues && nextInvoice(known), thanks = issues && nextThanks(known), nothing = nothingOf(known);
  const act = (name, item, text, cl = "") =>
    '<button type="button"' + cl + ' data-contact-act="' + name + '" data-booking="' + esc(item.row.ID) + '" data-space="' + esc(item.space.ID) + '">' + esc(text) + "</button>";
  return (
    (figures ? '<dl class="contact-figures">' + figures + "</dl>" : "") +
    bookings("Sponsorship", claims, claimState) +
    bookings("Donations", donations, donationState) +
    bookings("Incoming invoices", bills, billState) +
    bookings("Other bookings", others, otherState, "Transaction") +
    (nothing ? '<p class="muted">' + nothing + "</p>" : "") +
    (invoice || thanks
      ? '<div class="actions">' + (invoice ? act("invoice", invoice, "Issue the invoice for " + verbatim(yearOf(invoice))) : "") + (thanks ? act("letter", thanks, "Thank-you letter", ' class="secondary"') : "") + "</div>"
      : "")
  );
}

/**
 * Who a contact is, above its bookings.
 * @param {Entry} contact @param {string} actions its buttons @param {Entry} [kept] the contact it was merged into
 */
export const contactHead = (contact, actions, kept) => {
  const { Data } = contact;
  const about = [
    Data.Retired ? "<span>Archived</span>" : "",
    kept ? '<span>merged into</span> <button type="button" class="text-button" data-contact="' + esc(kept.ID) + '">' + own(kept.Data.Label) + "</button>" : "",
    addressLines(contact).length ? own(addressLines(contact).join(", ")) : Data.Retired ? "" : addressMissing,
    ...[Data.Fields?.email, Data.Category, Data.Fields?.distinct].map(own),
  ].filter(Boolean).join(" · ");
  return '<div class="contact-head"><div><h2>' + own(Data.Label) + "</h2><p>" + about + "</p></div>" + (actions ? '<div class="actions">' + actions + "</div>" : "") + "</div>";
};
