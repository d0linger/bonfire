// @ts-check
import { fileAvailable } from "./evidence.js";

export const types = {
  account: "Account",
  "import-source": "Import source",
  handover: "Confirmed handover",
  paper: "Record paper receipt",
  organization: "Organization profile",
  // One booking of each: "Einnahme" beside "Ausgabe" in German.
  income: "Income received",
  expense: "Expense",
  bill: "Incoming invoice",
  refund: "Customer refund",
  deposit: "Deposit received",
  "deposit-return": "Deposit returned",
  transfer: "Internal transfer",
  outlay: "Personal advance",
  reimbursement: "Reimbursement",
  card: "Gross card sales",
  cashback: "Cashback to guest",
  fee: "Provider fee",
  payout: "Provider payout",
  presale: "Advance sale",
  opening: "Opening balance",
  actual: "Actual balance",
  period: "Accounting period",
  "source-question": "Source question",
  bar: "Bar",
  wallet: "Wallet",
  shift: "Shift",
  count: "Cash count",
  plan: "Change float plan",
  reserve: "Available change",
  supply: "Change top-up",
  skim: "Cash collection",
  return: "Closing cash return",
  contact: "Contact",
  sponsorship: "Sponsorship receivable",
  payment: "Sponsorship payment",
  donation: "Donation",
  price: "Item price",
  attachment: "Supporting document",
  template: "Template version",
  original: "Original document",
  dispatch: "Document dispatch record",
  "donor-link": "Donor assignment",
};
// Persisted method and count values are shared with older installations.
const financialLabels = {
  Bar: "Cash", Überweisung: "Bank transfer", Karte: "Card",
  Anfang: "Opening", Ende: "Closing", Zwischenstand: "Interim",
  Bestätigt: "Confirmed", Offen: "Open", Freigegeben: "Approved",
  Entwurf: "Draft", Entnommen: "Withdrawn", Zugesagt: "Pledged", Zurückgezogen: "Withdrawn",
  Anonym: "Anonymous", Namentlich: "Named", Unbestätigt: "Unconfirmed", Geprüft: "Reviewed", Exportiert: "Exported", Übermittelt: "Submitted", Korrektur: "Correction",
  "Personendaten unvollständig oder ungültig": "Personal details are incomplete or invalid", "Nicht zu melden": "Not to be reported",
  "Betrag prüfen": "Check the amount",
  "Extern übergeben": "Handed over externally", "Extern versandt": "Sent externally", "Vermerk aufgehoben": "Note revoked",
  "Ohne Versandvermerk": "No dispatch record",
  Getränk: "Drink", Essen: "Food", Angebot: "Offer", Angeboten: "Offered",
};
export const financialLabel = (value) => Object.hasOwn(financialLabels, value) ? financialLabels[value] : value;

// Price lists also allow free-form categories, including words that are used as financial statuses.
export const priceCategoryLabel = (value) =>
  value === "Getränk" || value === "Essen" ? financialLabel(value) : value;

// Names in the order people count: "Kassa 2" before "Kassa 10".
const naturalOrder = new Intl.Collator("de", { numeric: true, sensitivity: "base" });
export const byName = (a, b) => naturalOrder.compare(a || "", b || "");
/**
 * Text cut to at most the given number of characters, as the server counts them.
 * @param {string} text @param {number} most @returns {string}
 */
export const clipText = (text, most) => [...text].slice(0, most).join("");
export const groups = {
  Journal: [
    "income",
    "expense",
    "bill",
    "refund",
    "deposit",
    "deposit-return",
    "transfer",
    "supply",
    "skim",
    "return",
    "outlay",
    "reimbursement",
    "card",
    "fee",
    "payout",
    "cashback",
    "presale",
    "attachment",
    "paper",
  ],
  Geldtaschen: [
    "bar",
    "wallet",
    "shift",
    "plan",
    "reserve",
    "count",
    "supply",
    "skim",
    "return",
  ],
  "Kontakte & Preise": [
    "contact",
    "organization",
    "sponsorship",
    "payment",
    "donation",
    "donor-link",
    "price",
  ],
  Perioden: ["period", "account", "opening", "actual", "source-question"],
};
export const denom = [
  20000, 10000, 5000, 2000, 1000, 500, 200, 100, 50, 20, 10, 5, 2, 1,
];
export const monetary = new Set(
  "income expense bill refund deposit deposit-return transfer outlay reimbursement card fee payout cashback presale opening actual supply skim return sponsorship payment donation price".split(
    " ",
  ),
);
// Amounts are whole cents throughout; only eur() turns them into euros, for display.
/**
 * @typedef {{ Amount?: number | null, Date?: string, Label?: string, Category?: string, Type?: string, [field: string]: any }} RowData
 * @typedef {{ ID: string, Kind: string, Revision?: number, Device?: string, Data: RowData, [field: string]: any }} Row
 * @typedef {{ receipts: number, paid: number, costs: number, ear: number, result: number, outstanding: number }} Summary
 */
/**
 * Whether a booking counts as a donation: one booked as a donation, or an income whose description calls it one, but for
 * what the application books itself. The server tells them the same way (giftSQL in donation_reports.go).
 * @param {{ Kind: string, Data?: RowData }} booking
 */
export const isGift = ({ Kind, Data }) => Kind === "donation" || (Kind === "income" && /spende(?!r)/i.test(Data?.Label || "") && !ownIncome.includes(Data?.Reference));
// By their reference: the cash an event handed over, and the takings of its wallets.
const ownIncome = ["event-handover", "wallet-settlement", "wallet-settlement-total"];
/** @type {(n: number | null | undefined) => string} */
export const eur = (n) =>
  n == null
    ? "Pending"
    : new Intl.NumberFormat("de-AT", {
        style: "currency",
        currency: "EUR",
        // A zero reached by subtraction is no negative amount.
      }).format(n / 100 || 0)
        // The minus sign, not the hyphen a browser writes: the same on every page.
        .replace("-", "−");
/** @param {number} n cents @returns {string} as an amount field holds it */
export const amountInput = (n) => (n / 100).toFixed(2).replace(".", ",");
const noAmount = "Enter an amount in EUR with up to two decimal places.";
/**
 * One plain amount, as an import file or an invoice line holds it. A field a
 * person types into is read by typedCents().
 * @param {string | number} s @returns {number} cents
 */
export function cents(s) {
  const m = /^(\d{1,10})(?:[,.](\d{1,2}))?$/.exec(String(s).trim());
  if (!m) throw Error(noAmount);
  return Number(m[1]) * 100 + Number((m[2] || "").padEnd(2, "0"));
}
/**
 * One amount as people write it: plain, with its thousands set apart by dots,
 * commas or spaces, or in whole euros as "12,-". With nothing after it, a
 * single dot or comma before three digits, as in "1.234", is unclear: it may
 * set thousands apart or be a slip in the decimals.
 * @param {string} text @returns {{ cents: number, unclear: boolean } | null} null for anything else
 */
export function writtenAmount(text) {
  const [, whole, part = ""] =
    /^(\d{1,10}|[1-9]\d{0,2}(?:[ \u00a0\u202f]\d{3})+)(?:[,.](\d{1,2}|[-–—]{1,2}))?$/.exec(text) ||
    /^([1-9]\d{0,2}(?:\.\d{3})+)(?:,(\d{1,2}|[-–—]{1,2}))?$/.exec(text) ||
    /^([1-9]\d{0,2}(?:,\d{3})+)(?:\.(\d{1,2}|[-–—]{1,2}))?$/.exec(text) ||
    [];
  const digits = (whole || "").replace(/\D/g, "");
  if (!digits || digits.length > 10) return null;
  return {
    cents: Number(digits) * 100 + Number(/\d/.test(part) ? part.padEnd(2, "0") : 0),
    unclear: /^\d+[.,]\d{3}$/.test(text),
  };
}
/**
 * An amount as typed into a field: one as people write it, with or without the
 * currency, or several added and subtracted, as "12,50+7,90-2". What can be
 * read in two ways is asked about, never guessed.
 * @param {string | number} s @returns {number} cents
 */
export function typedCents(s) {
  const typed = String(s).trim();
  if (typed.length > 200) throw Error(noAmount);
  // The dash of "12,-" belongs to its amount; any other one subtracts.
  const terms = typed.replace(/([.,])[-–—]{1,2}(?!\s*\d)/g, (_, mark) => mark + "00").split(/([+\-−–])/);
  let total = 0;
  for (let i = 0; i < terms.length; i += 2) {
    const text = terms[i].trim().replace(/^(?:€|EURO?)\s*|\s*(?:€|EURO?)$/gi, "");
    // The first amount may bring its sign, as one copied from a bank does.
    if (!i && !text && terms.length > 1) continue;
    const amount = writtenAmount(text);
    if (!amount) throw Error(noAmount);
    if (amount.unclear)
      throw Error('"' + text + '" can be read in two ways. Write ' + text.replace(/\D/g, "") + " for whole euros, or an amount with two decimal places.");
    total += i && terms[i - 1] !== "+" ? -amount.cents : amount.cents;
  }
  if (total < 0) throw Error("The amount comes out below zero. Check the signs.");
  if (total > 999999999999) throw Error(noAmount);
  return total;
}
/** @param {Record<string, number>} p pieces per denomination in cents @returns {number} cents */
export function totalPieces(p) {
  return Object.entries(p).reduce((sum, [k, n]) => {
    if (String(+k) !== k || !denom.includes(+k) || !Number.isSafeInteger(n) || n < 0 || n > 1000000)
      throw Error("Enter whole-number quantities.");
    return sum + n * +k;
  }, 0);
}
export function visible(s) {
  const m = new Map(s.entries.map((r) => [r.ID, r]));
  // The organization profile is the installation's: the server sends the one
  // saved last, in whichever workspace. This workspace's own profile keeps its
  // revision, on which a change made here is based; Version names the profile
  // shown, so a change in another workspace counts as a change too.
  if (s.organization) {
    const own = m.get("organization");
    m.set("organization", {
      ID: "organization",
      Kind: "organization",
      Revision: own?.Revision || 0,
      Device: own?.Device,
      Version: s.organizationVersion,
      Data: s.organization,
    });
  }
  for (const o of s.ops) {
    if (o.Kind === "attachment-file") {
      const record = m.get(o.Data.Reference);
      if (
        record &&
        String(record.Revision) === o.Data.Fields.revision &&
        record.Data.Fields?.sha256 === o.Data.Fields.sha256
      )
        m.set(record.ID, {
          ...record,
          Data: { ...record.Data, File: o.Data.File, uploadPending: true },
        });
    } else if (o.Kind !== "template")
      m.set(o.Target, {
        ID: o.Target,
        Revision: o.Base + 1,
        Kind: o.Kind,
        Device: s.device,
        Data: o.Data,
      });
  }
  return [...m.values()];
}
/** @param {Row[]} rows @param {string[]} kinds @returns {number} cents */
export function sum(rows, kinds) {
  return rows
    .filter((r) => kinds.includes(r.Kind))
    .reduce((n, r) => n + (r.Data.Amount ?? 0), 0);
}
/** @param {Row[]} rows @returns {Summary} */
export function summary(rows) {
  const receipts =
    sum(rows, ["income", "donation", "payment", "presale", "card"]) -
    sum(rows, ["refund"]);
  const paid = sum(rows, ["expense", "reimbursement", "fee"]);
  const costs = sum(rows, ["expense", "outlay", "fee"]);
  return {
    receipts,
    paid,
    costs,
    ear: receipts - paid,
    result: receipts - costs,
    outstanding: sum(rows, ["outlay"]) - sum(rows, ["reimbursement"]),
  };
}
// The kinds the income and the expense tile count, as summary() does.
/** @type {Record<string, string[]>} */
export const flowKinds = { income: ["income", "donation", "payment", "presale", "card", "refund"], expense: ["expense", "reimbursement", "fee"] };
const tileKinds = Object.values(flowKinds).flat();
// A day's month as a number, so that months are counted, not spelled out.
const monthOf = (/** @type {string} */ day) => {
  const found = /^(\d{4})-(0[1-9]|1[0-2])/.exec(day);
  return found ? Number(found[1]) * 12 + Number(found[2]) - 1 : null;
};
// The months of a range, its first and last included; 0 without both ends.
/** @param {string} [from] @param {string} [to] @returns {number} */
export function monthCount(from = "", to = "") {
  const first = monthOf(from), last = monthOf(to);
  return first === null || last === null ? 0 : Math.max(0, last - first + 1);
}
// Income and expenses per month, counted as the overview's tiles count them,
// so the months add up to the tiles: each month from `from` to `to`
// (YYYY-MM-DD), and any other month a counted booking falls in.
/** @param {Row[]} rows @param {string} [from] @param {string} [to] @returns {{ month: string, receipts: number, paid: number, count: number }[]} */
export function monthlySummary(rows, from = "", to = "") {
  const counted = rows.filter((r) => tileKinds.includes(r.Kind));
  const months = new Set(counted.map((r) => (r.Data.Date || "").slice(0, 7)));
  // Every month of the range, however many years it spans; months are
  // counted as numbers, so the loop ends at the last one, also past 9999.
  const first = monthOf(from), last = monthOf(to);
  if (first !== null && last !== null)
    for (let n = first; n <= last; n++) months.add(String(Math.floor(n / 12)).padStart(4, "0") + "-" + String((n % 12) + 1).padStart(2, "0"));
  return [...months].sort().map((month) => {
    const booked = counted.filter((r) => (r.Data.Date || "").slice(0, 7) === month);
    const { receipts, paid } = summary(booked);
    return { month, receipts, paid, count: booked.length };
  });
}
// Cashbook bookings assigned to an event, as rows of the event. Their kind
// "assigned" keeps them out of every cashbook sum and balance; only the event
// result counts them, by the kind they have in the cashbook.
/** @param {{ ID: string, Kind: string, SourceRevision: number, Date: string, Label: string, Category?: string, Amount: number }[]} list @returns {Row[]} */
export function assignedRows(list = []) {
  return list.map((b) => ({
    ID: "assigned:" + b.ID,
    Kind: "assigned",
    Revision: b.SourceRevision,
    Data: { Type: b.Kind, Date: b.Date, Label: b.Label, Category: b.Category, Amount: b.Amount },
  }));
}
// The result of an event's settlement sheet, as an income and an expense row.
// It stands for an event without bookings, so it is the event's one result;
// like an assigned booking, it counts only in the event result.
/** @param {{ Source: string, Receipts: number, Costs: number } | null | undefined} documented @returns {Row[]} */
export function sheetRows(documented) {
  if (!documented) return [];
  const row = (part, Type, Amount) => ({
    ID: "sheet:" + part,
    Kind: "sheet",
    Revision: 0,
    Data: { Type, Label: documented.Source, Amount },
  });
  return [row("receipts", "income", documented.Receipts), row("costs", "expense", documented.Costs)];
}
// Everything an event's result counts besides its own bookings.
export const eventResultRows = (s) => [...assignedRows(s.assigned), ...sheetRows(s.documented)];
// The amount an assigned booking adds to the event result: negative for refunds, expenses and fees.
/** @type {(r: Row) => number} */
export const assignedAmount = (r) =>
  ({ income: 1, donation: 1, payment: 1, refund: -1, expense: -1, fee: -1 })[r.Data.Type] * (r.Data.Amount ?? 0) || 0;
/** @param {Row[]} rows @returns {{ receipts: number, costs: number, result: number }} */
export function assignedSummary(rows) {
  const by = (kinds) =>
    rows
      .filter((r) => (r.Kind === "assigned" || r.Kind === "sheet") && kinds.includes(r.Data.Type))
      .reduce((n, r) => n + (r.Data.Amount ?? 0), 0);
  const receipts = by(["income", "donation", "payment"]) - by(["refund"]);
  const costs = by(["expense", "fee"]);
  return { receipts, costs, result: receipts - costs };
}
const outflow = new Set([
  "expense",
  "refund",
  "reimbursement",
  "fee",
  "deposit-return",
]);
// Money leaving the cashbook: shown with a minus sign and in the journal's Out column.
/** @type {(r: Row) => boolean} */
export const outgoing = (r) => outflow.has(r.Kind);
// An amount with the direction it moves money in.
/** @type {(r: Row) => string} */
export const signedEur = (r) => eur(outgoing(r) && r.Data.Amount ? -r.Data.Amount : r.Data.Amount);
/** @param {Row[]} rows @returns {Summary} */
export function eventStatementSummary(rows) {
  const s = summary(rows);
  const attributed = sum(rows, ["wallet-link"]);
  const assigned = assignedSummary(rows);
  const receipts = attributed + assigned.receipts;
  return {
    ...s,
    receipts: s.receipts + receipts,
    paid: s.paid + assigned.costs,
    costs: s.costs + assigned.costs,
    ear: s.ear + receipts - assigned.costs,
    result: s.result + receipts - assigned.costs,
  };
}
export function availableNumbers(s) {
  if (
    ![s.first, s.nextNumber, s.limit].every(Number.isSafeInteger) ||
    s.first <= 0 ||
    s.nextNumber < s.first ||
    s.nextNumber > s.limit ||
    s.limit - s.first >= 1000
  )
    return 0;
  return s.limit - s.nextNumber + 1;
}
// Incoming invoices not yet paid in full, the earliest due first: what each
// asks for, what expenses naming it have paid and what is still open.
/** @param {Row[]} rows */
export function openBills(rows) {
  const paid = new Map();
  for (const r of rows)
    if (r.Kind === "expense" && !r.Data.Retired && r.Data.Fields?.bill)
      paid.set(r.Data.Fields.bill, (paid.get(r.Data.Fields.bill) || 0) + (r.Data.Amount ?? 0));
  return rows
    .filter((r) => r.Kind === "bill" && !r.Data.Retired)
    .map((bill) => ({ bill, paid: paid.get(bill.ID) || 0, open: (bill.Data.Amount ?? 0) - (paid.get(bill.ID) || 0) }))
    .filter((b) => b.open > 0)
    .sort((a, b) => (a.bill.Data.Fields?.due || a.bill.Data.Date || "").localeCompare(b.bill.Data.Fields?.due || b.bill.Data.Date || ""));
}
// Personal advances not yet repaid in full and what is open of each, counted
// as the server does when it takes a repayment. Correcting one, its own share
// is open again, and what it names stays listed.
/** @param {Row[]} rows @param {Row | null} [correcting] */
export function openAdvances(rows, correcting = null) {
  const shares = (r) => r.Data.Allocations || (r.Data.Reference ? { [r.Data.Reference]: r.Data.Amount ?? 0 } : {});
  const repaid = new Map();
  for (const r of rows)
    if (r.Kind === "reimbursement" && r.ID !== correcting?.ID)
      for (const [id, amount] of Object.entries(shares(r))) repaid.set(id, (repaid.get(id) || 0) + amount);
  const named = correcting ? shares(correcting) : {};
  return rows
    .filter((r) => r.Kind === "outlay")
    .map((advance) => ({ advance, open: (advance.Data.Amount ?? 0) - (repaid.get(advance.ID) || 0) }))
    .filter((a) => a.open > 0 || Object.hasOwn(named, a.advance.ID));
}
// A contact merged into another is that one, wherever the former is still
// named: a merge leaves the bookings of a closed period as they are.
/** @param {Map<string, Record<string, any>>} contacts the contacts' data by ID @param {string} id */
export function mergedContact(contacts, id) {
  const seen = new Set();
  for (let next = id; next && !seen.has(next); next = contacts.get(next)?.Retired && contacts.get(next)?.Fields?.mergedInto) {
    seen.add(next);
    id = next;
  }
  return id;
}
// The contact an entry of another workspace means today: one merged into
// another is that one, any other archived one is none.
/** @param {Map<string, Record<string, any>>} contacts @param {string} id */
export function contactToday(contacts, id) {
  const kept = mergedContact(contacts, id);
  return contacts.get(kept)?.Retired ? "" : kept || "";
}
// A text as it is compared: lower case, with single spaces.
export const sameWords = (t) => String(t || "").toLocaleLowerCase("de").replace(/\s+/g, " ").trim();
// The email address an issued original may be sent to: the contact's, only
// while it still carries the name and postal address the original records.
// An original that does not record both, or a contact renamed or moved
// since, gets none.
/**
 * @param {{ archivedRecipient?: string, address?: string | null }} item
 * @param {{ Data: Record<string, any> } | undefined} contact
 * @returns {{ address: string, unrecorded: boolean, changed: boolean }}
 */
export function mailRecipient(item, contact) {
  const unrecorded = !item.archivedRecipient || item.address == null;
  const changed = !!contact && (unrecorded || sameWords(contact.Data.Label) !== sameWords(item.archivedRecipient) ||
    sameWords(contact.Data.Address) !== sameWords(item.address));
  return { address: changed ? "" : String(contact?.Data.Fields?.email || "").trim(), unrecorded, changed };
}
// Bookings that look like the one about to be saved: the same kind and
// amount within three days, with the same description or the same contact.
// Entering a pile of receipts makes the same one twice easy to type.
/** @param {Row[]} rows @param {{ Kind: string, Data: Record<string, any> }} candidate @returns {Row[]} */
export function likelyDuplicates(rows, candidate, days = 3) {
  const words = sameWords;
  const day = (d) => Date.parse(String(d) + "T00:00:00Z");
  const { Data: c } = candidate;
  if (c.Amount == null || !Number.isFinite(day(c.Date))) return [];
  return rows.filter(
    (r) =>
      r.Kind === candidate.Kind &&
      !r.Data.Retired &&
      r.Data.Amount === c.Amount &&
      Math.abs(day(r.Data.Date) - day(c.Date)) <= days * 86400000 &&
      ((words(c.Label) !== "" && words(r.Data.Label) === words(c.Label)) || (!!c.Contact && r.Data.Contact === c.Contact)),
  );
}
// The same among bookings already entered and still valid: each that looks like
// one entered for the three days before it or the same day, with that one.
/** @param {Row[]} rows @returns {Map<Row, Row>} */
export function enteredTwice(rows, days = 3) {
  const day = (r) => Date.parse(r.Data.Date + "T00:00:00Z"), place = (r) => Number(r.Data.PostingOrder || 0), last = new Map(), twice = new Map();
  for (const r of [...rows].sort((a, b) => day(a) - day(b) || place(a) - place(b)))
    for (const same of [sameWords(r.Data.Label), r.Data.Contact]) {
      if (!same) continue;
      const key = JSON.stringify([r.Kind, r.Data.Amount, same]), before = last.get(key);
      if (before && day(r) - day(before) <= days * 86400000) twice.set(r, before);
      last.set(key, r);
    }
  return twice;
}
// How each booking is documented: by a file, a receipt or an issued original; by a substitute receipt; or by nothing, as
// none is needed for it (server/own_receipts.go). One that is not among them lacks its receipt.
/** @typedef {"file" | "own" | "none"} Documented */
/** @param {Row[]} entries @returns {Map<string, Documented>} */
export function documentedBookings(entries) {
  /** @type {Map<string, Documented>} */
  const found = new Map();
  for (const { ID, Own } of entries) if (Own) found.set(ID, Own.Proof);
  for (const { Kind, Data } of entries)
    // A receipt whose file has not arrived yet documents nothing so far.
    if (["attachment", "original"].includes(Kind) && fileAvailable(Data) && Data.Reference) found.set(Data.Reference, "file");
  return found;
}
/** What a filter asks of that. @type {Record<string, (how: Documented | undefined) => boolean>} */
const documentedAs = { missing: (how) => !how, present: (how) => how === "file", stated: (how) => how === "own" || how === "none" };
// The documents a booking list shows with their booking, by a paperclip and
// in its details, and not in a line of their own: those whose file is there
// and whose booking the list shows. The others stay in sight.
/** @param {Row[]} entries @param {(row: Row) => boolean} listed whether the list, as filtered, shows an entry @returns {Map<string, string>} the booking of each document */
export function documentsOnBookings(entries, listed) {
  const bookings = new Set(entries.filter((r) => monetary.has(r.Kind) && listed(r)).map((r) => r.ID));
  /** @type {Map<string, string>} */
  const held = new Map();
  for (const { ID, Kind, Data } of entries)
    if (Kind === "attachment" && fileAvailable(Data) && Data.Reference && bookings.has(Data.Reference)) held.set(ID, Data.Reference);
  return held;
}
/** @param {Row} row @param {Record<string, string>} filters @param {Map<string, Documented>} [documented] how the bookings are @param {(row: Row) => string} [partner] whom a booking is with, asked when a partner is filtered */
export function journalMatches(row, filters, documented = new Map(), partner = () => "") {
  const data = row.Data;
  return (
    (!filters.flow || flowKinds[filters.flow]?.includes(row.Kind)) &&
    (!filters.min || (data.Amount != null && data.Amount >= Number(filters.min))) &&
    (!filters.max || (data.Amount != null && data.Amount <= Number(filters.max))) &&
    (!filters.partner || partner(row) === filters.partner) &&
    // Only money bookings carry a supporting document; the documents themselves
    // and the opening balance, which needs none, never match.
    (!filters.document || (monetary.has(row.Kind) && row.Kind !== "opening" && documentedAs[filters.document]?.(documented.get(row.ID)))) &&
    (!filters.from || data.Date >= filters.from) &&
    (!filters.until || data.Date <= filters.until) &&
    (!filters.kind || row.Kind === filters.kind || (filters.kind === "donation" && isGift(row))) &&
    (!filters.category || data.Category === filters.category) &&
    (!filters.method || data.Method === filters.method) &&
    (!filters.account || data.Account === filters.account) &&
    (!filters.bar || data.Bar === filters.bar)
  );
}
/** The filters that list the expenses without a receipt or an issued original. */
export const bareExpenses = { kind: "expense", document: "missing" };
/** Those expenses, as the booking list counts them under these filters. @param {Row[]} rows all of a workspace */
export function undocumented(rows) {
  const documented = documentedBookings(rows);
  return rows.filter((r) => journalMatches(r, bareExpenses, documented));
}
// Whether the filters in force hold all a quick filter sets.
/** @param {Record<string, string>} preset @param {Record<string, string>} filters */
export const presetSet = (preset, filters) => Object.entries(preset).every(([key, value]) => filters[key] === value);
// The quick filters a booking list offers: each for which the list holds an
// entry, and any that is set, so that it can be taken back. The test is the
// list's own, the kinds it holds, receipts and papers among them, and
// journalMatches, on all its rows: the choice does not change with the other
// filters in force. Those narrow the list further, as they do for a filter
// set in the filter box, and the chips name and remove them.
/** @param {[string, Record<string, string>][]} presets @param {Row[]} rows @param {string[]} kinds the kinds the list holds @param {Record<string, string>} filters the filters in force */
export function offeredPresets(presets, rows, kinds, filters) {
  const documented = documentedBookings(rows), listed = rows.filter((r) => kinds.includes(r.Kind));
  return presets.filter(([, preset]) => presetSet(preset, filters) || listed.some((r) => journalMatches(r, preset, documented)));
}
// A booking moves a wallet's cash when it names the wallet, or has it as its
// account; a reimbursement or a fee carries no payment method. Without either,
// only cash counts, for all wallets. The server's cashAdjustment does the same.
function cashAdjustment({ Kind, Data: v }, includes, pooled = false) {
  if (v.Amount == null || (v.Method && v.Method !== "Bar")) return 0;
  if (["supply", "skim", "transfer", "cashback", "payout"].includes(Kind)) {
    const from = Kind === "skim" || Kind === "cashback" ? v.Wallet : v.Account;
    const to = Kind === "supply" ? v.Wallet : v.To;
    return v.Amount * (Number(includes(from)) - Number(includes(to)));
  }
  const assigned = v.Wallet
    ? includes(v.Wallet)
    : includes(v.Account) || (pooled && !v.Account && v.Method === "Bar");
  if (!assigned) return 0;
  if (["expense", "refund", "deposit-return", "reimbursement", "fee"].includes(Kind)) return v.Amount;
  if (["income", "payment", "donation", "presale", "deposit"].includes(Kind))
    return -v.Amount;
  return 0;
}
/**
 * The share of a count's takings the event's own bookings used up: the cash its
 * wallet paid out, less the cash booked into it. It stays in the event; a
 * handover finds only the cash that is left. The server's paidFromTakings
 * says why every payment counts, and decides the same.
 * @param {any[]} rows @param {string} wallet empty for all wallets together @param {number} takings
 */
export function paidFromTakings(rows, wallet, takings) {
  const wallets = new Set(rows.filter((r) => r.Kind === "wallet" && (!wallet || r.ID === wallet)).map((r) => r.ID));
  const paid = rows
    .filter((r) => !["supply", "skim", "transfer", "cashback", "payout"].includes(r.Kind) && r.ID !== "settlement-total" && !r.ID?.startsWith("settlement:"))
    .reduce((n, r) => n + cashAdjustment(r, (id) => wallets.has(id), !wallet), 0);
  return Math.max(0, Math.min(paid, takings));
}
/** Whether a booking counts in the cash takings of any of the wallets, also one between two of them. @param {any} row @param {string[]} wallets */
export const movesCash = (row, wallets) => wallets.some((wallet) => cashAdjustment(row, (id) => id === wallet, true) !== 0);
function withinCount(movement, closing) {
  if (!closing?.Date || movement.Date !== closing.Date)
    return !closing?.Date || movement.Date < closing.Date;
  return !movement.PostingOrder || !closing.PostingOrder ||
    BigInt(movement.PostingOrder) <= BigInt(closing.PostingOrder);
}
function unknownOrder(movement, boundary) {
  return !!boundary?.Date && movement.Date === boundary.Date && (!movement.PostingOrder || !boundary.PostingOrder || BigInt(movement.PostingOrder) === 0n || BigInt(boundary.PostingOrder) === 0n);
}
function afterOpening(movement, opening) {
  if (!opening?.Date || movement.Date !== opening.Date) return !opening?.Date || movement.Date > opening.Date;
  return !movement.PostingOrder || !opening.PostingOrder || BigInt(movement.PostingOrder) > BigInt(opening.PostingOrder);
}
// The count is a historical observation. Only later physical movements change custody.
export function cashAfterCount(rows, cutoff, wallets, returnGroup = wallets) {
  if (cutoff?.Amount == null) return null;
  const includes = id => !!id && wallets.has(id);
  let returned = 0, held = cutoff.Amount;
  for (const r of rows) {
    const v = r.Data;
    if (r.ID === "settlement-total" || r.ID?.startsWith("settlement:")) continue;
    const from = r.Kind === "return" && includes(v.Wallet);
    const to = r.Kind === "return" && includes(v.To);
    const delta = r.Kind === "return" ? ((to ? 1 : 0) - (from ? 1 : 0)) * (v.Amount || 0)
      : -cashAdjustment(r, includes, !cutoff.Wallet);
    if (!delta) continue;
    if (unknownOrder(v, cutoff)) return null;
    if (withinCount(v, cutoff)) continue;
    held += delta;
    if (from && !returnGroup.has(v.To)) returned += v.Amount;
  }
  return {returned, held};
}
export function counted(rows, wallet) {
  const list = rows.filter(
    (r) =>
      r.Data.Wallet === wallet && (!r.Data.Method || r.Data.Method === "Bar"),
  );
  const count = (p) =>
    list.find((r) => r.Kind === "count" && r.Data.Phase === p)?.Data.Amount;
  const opening = list.find(r => r.Kind === "count" && r.Data.Phase === "Anfang")?.Data;
  const cutoff=list.find(r=>r.Kind==="count" && r.Data.Phase==="Ende")?.Data;
  const start = count("Anfang"),
    end = count("Ende");
  if (start == null || end == null) return null;
  let total = end - start;
  for (const r of rows) {
    if (!afterOpening(r.Data, opening) || !withinCount(r.Data, cutoff)) continue;
    const adjustment = cashAdjustment(r, id => id === wallet);
    if (adjustment && (unknownOrder(r.Data, opening) || unknownOrder(r.Data, cutoff))) return null;
    total += adjustment;
  }
  return total;
}
// The cash the closing counts found: the count of all wallets, or the sum of
// each wallet's closing count. Unknown while a wallet's closing count is missing.
export function closingCountTotal(rows) {
  const pooled = poolCount(rows, "Ende");
  if (pooled) return pooled.Data.Amount ?? null;
  const ends = rows.filter(
    (r) => r.Kind === "count" && r.Data.Phase === "Ende" && r.Data.Wallet && r.Data.Amount != null,
  );
  const counted = new Set(ends.map((r) => r.Data.Wallet));
  if (rows.some((r) => r.Kind === "wallet" && !counted.has(r.ID))) return null;
  return ends.length ? ends.reduce((n, r) => n + r.Data.Amount, 0) : null;
}
const raising = ["opening", "income", "payment", "donation", "presale", "card", "deposit"];
const lowering = ["expense", "reimbursement", "fee", "deposit-return", "refund"];
const moving = ["transfer", "return", "skim", "supply", "payout", "cashback"];
// A period closing needs an opening and an observed balance of its own, so a
// year closed in parts holds several for the same account. The first opening
// balance and the last observed one stand for the whole span; those within it
// repeat the book balance of their day and add nothing. The server closes by
// the same rule (balance_span.go). Two of the same day both stand.
export function standingBalances(rows, accounts) {
  const span = new Map(), key = (r) => (accounts ? r.Data.Account || "" : "");
  const day = (r) => r.Data.Date || "";
  const balances = rows.filter((r) => (r.Kind === "opening" || r.Kind === "actual") && r.Data.Amount != null);
  for (const r of balances) {
    const seen = span.get(key(r)) || {};
    const first = r.Kind === "opening" ? "opening" : "observed";
    if (seen[first] == null || day(r) < seen[first]) seen[first] = day(r);
    if (r.Kind === "actual" && (seen.last == null || day(r) > seen.last)) seen.last = day(r);
    span.set(key(r), seen);
  }
  const within = new Set(balances.filter((r) => {
    const seen = span.get(key(r));
    return r.Kind === "actual" ? day(r) < seen.last
      : day(r) > seen.opening || (seen.observed != null && day(r) > seen.observed);
  }));
  return within.size ? rows.filter((r) => !within.has(r)) : rows;
}
// The balances within the span that differ from the book balance of their day.
// The server closes nothing before they are corrected (repeatsBook), so no page
// takes such a book for settled.
export function differingBalances(rows, accounts) {
  const standing = new Set(standingBalances(rows, accounts));
  const key = (id) => (accounts ? id || "" : "");
  return rows.filter((r) => {
    if (standing.has(r)) return false;
    let book = 0;
    for (const { Kind, Data: v } of standing) {
      if (v.Amount == null || !((v.Date || "") < r.Data.Date || (r.Kind === "actual" && v.Date === r.Data.Date))) continue;
      const account = key(r.Data.Account);
      if (raising.includes(Kind) && key(v.Account) === account) book += v.Amount;
      if ((lowering.includes(Kind) || (accounts && moving.includes(Kind))) && key(v.Account) === account) book -= v.Amount;
      if (accounts && moving.includes(Kind) && key(v.To) === account) book += v.Amount;
    }
    return book !== r.Data.Amount;
  });
}
// What keeps a price from being approved, by the server's rule (price.go). The
// browser says so first: an approval refused later would hold up the outbox of
// a device that recorded it offline.
export function priceIssue(price) {
  const [a, b, reason] = ["unitA", "unitB", "unitReason"].map((name) => (price.Fields?.[name] || "").trim());
  const unit = price.Unit?.trim();
  if (!unit || !price.Category) return "Confirm the unit and product range before approval.";
  const conflicting = /\b0[.,]02\s*cl\b/i.test(unit) || (a && b && a.toLowerCase() !== b.toLowerCase());
  return conflicting && ((!a && !b) || reason.length < 5 || unit.includes("/"))
    ? "Record the conflicting sources separately, select the unit to use and explain the decision."
    : "";
}
// The postings an observed balance no longer covers: dated after it, or
// recorded after it was confirmed. The server refuses to close while there are
// any, with the same rule; the observed balance is then confirmed again.
export function latePostings(rows, accounts) {
  rows = standingBalances(rows, accounts);
  const order = (v) => Number(v.BalanceOrder) || 0;
  const actual = new Map();
  for (const r of rows)
    if (r.Kind === "actual" && r.Data.Amount != null) actual.set(accounts ? r.Data.Account : "", r);
  const late = [];
  for (const r of rows) {
    const v = r.Data;
    if (v.Amount == null) continue;
    const keys = raising.includes(r.Kind) || lowering.includes(r.Kind)
      ? [accounts ? v.Account : ""]
      : accounts && moving.includes(r.Kind)
        ? [v.Account, v.To]
        : [];
    for (const key of keys) {
      const observed = actual.get(key);
      if (!observed || order(observed.Data) <= 0) continue;
      if (v.Date > observed.Data.Date || order(v) <= 0 || order(v) >= order(observed.Data)) {
        late.push({ row: r, actual: observed });
        break;
      }
    }
  }
  return late.sort((a, b) => (a.row.Data.Date || "").localeCompare(b.row.Data.Date || ""));
}
// An observed balance of a period stays with it: postings after the period need
// an observed balance of their own. Each period names its first and last day.
export function staysInPeriod(observed, day, periods) {
  return periods.some((p) => p.Starts <= observed.Data.Date && observed.Data.Date <= p.Ends && day > p.Ends);
}
// An observed balance recorded before the order of postings was traced. The
// server asks for it to be confirmed again before the workspace closes.
export function untracedObservation(rows, accounts) {
  return standingBalances(rows, accounts).find((r) => r.Kind === "actual" && r.Data.Amount != null && !(Number(r.Data.BalanceOrder) > 0));
}
export function poolCount(rows, phase) {
  return rows.find(
    (r) =>
      r.Kind === "count" &&
      r.Data.Fields?.countScope === "all" &&
      r.Data.Phase === phase,
  );
}
export function pooledRevenue(rows) {
  const wallets = new Set(
    rows.filter((r) => r.Kind === "wallet").map((r) => r.ID),
  );
  const separate = rows.filter((r) => r.Kind === "count" && r.Data.Wallet);
  const closing = poolCount(rows, "Ende")?.Data;
  const end = closing?.Amount;
  const opening = poolCount(rows, "Anfang")?.Data;
  let start = opening?.Amount;
  if (
    end == null ||
    separate.some((r) => r.Data.Phase === "Ende") ||
    rows.some((r) => r.ID?.startsWith("settlement:"))
  )
    return null;
  const openings = separate.filter((r) => r.Data.Phase === "Anfang");
  if (start == null) {
    if (
      !wallets.size ||
      [...wallets].some((id) => !openings.some((r) => r.Data.Wallet === id))
    )
      return null;
    start = openings.reduce((n, r) => n + r.Data.Amount, 0);
  } else if (openings.length) return null;
  const perWallet = new Map(openings.map(r => [r.Data.Wallet, r.Data]));
  let total = end - start;
  for (const r of rows) {
    if (r.ID === "settlement-total" || !withinCount(r.Data, closing) || !afterOpening(r.Data, opening)) continue;
    let unassigned = true;
    if (!opening && !r.Data.Wallet && !r.Data.Account && cashAdjustment(r, () => false, true)) {
      if (openings.some(o => unknownOrder(r.Data, o.Data))) return null;
      const active = openings.filter(o => afterOpening(r.Data, o.Data)).length;
      if (active && active < openings.length) return null;
      unassigned = active === openings.length;
    }
    let uncertain = false;
    const adjustment = cashAdjustment(r, id => {
      if (!wallets.has(id)) return false;
      if (unknownOrder(r.Data, perWallet.get(id)) && cashAdjustment(r, candidate => candidate === id)) uncertain = true;
      return afterOpening(r.Data, perWallet.get(id));
    }, unassigned);
    if (uncertain || adjustment && (unknownOrder(r.Data, opening) || unknownOrder(r.Data, closing))) return null;
    total += adjustment;
  }
  return total;
}
// The targets whose last restore test failed. The scheduled test opens one target
// at a time, so a failure counts until a test of the same target passes, not only
// until the other one had its turn. A target without a schedule has no turn.
export function failedTests(answer) {
  return (answer?.testTurn || []).filter((target) => answer.tests?.[target]?.failed);
}
// How a backup target stands, for the overview and the system status alike: its
// last run failed, it is late by more than the 15 minutes the alert rules allow,
// or its last run ended with a note; a schedule is not needed for the first and
// the last. S3 without its settings runs no more, so its last run says nothing
// now; it still shows when its schedule is overdue.
export function backupState(answer, target) {
  const health = answer?.[target];
  const runs = target !== "s3" || answer?.s3Configured !== false;
  if (runs && (health?.outcome === "failed" || (target === "probe" && failedTests(answer).length))) return "failed";
  if ((Number(health?.overdue) || 0) > 15 * 60) return "overdue";
  return runs && health?.outcome === "warning" ? "warning" : "";
}
// What holds for all targets at once: no key that fits the backups is there, a
// restore is not settled yet, nothing makes backups, the ones in S3 were not
// tested for long, no seal of the audit log got there for days, the storage for
// backups fills up, or the operator's copy of the key was not checked for long.
export function backupNotices(answer, now = Date.now()) {
  const notices = [];
  if (answer?.keyMissing) notices.push("The backup key is missing, damaged or not the one of the archives here. Backups and restores wait until the right copy is in place.");
  if (answer?.restorePending) notices.push("A restore is still being completed.");
  if (answer?.unprotected) notices.push("No backup was made for more than a week, and no schedule is set up.");
  const untested = answer?.tests?.s3?.untested;
  if (untested) notices.push("No restore test has passed with the S3 backup for " + untested + " days. Test it by hand.");
  if (answer?.logSeals?.late) notices.push("No seal of the audit log has reached the S3 storage for more than three days.");
  const space = answer?.space;
  if (space?.low) {
    const days = space.full ? Math.floor((Date.parse(space.full) - now) / 86400000) : NaN;
    notices.push(
      (days > 1
        ? "The storage for backups lasts for about " + days + " more days."
        : days === 1
          ? "The storage for backups lasts for about one more day."
          : space.full
            ? "The storage for backups lasts for less than a day."
            : "The storage for backups has no room for three more backups.") + " Make room or shorten the retention.");
  }
  if (answer?.keyCopy?.due)
    notices.push(answer.keyCopy.at
      ? "The last check of your copy of the backup key is more than 180 days old. Check it again."
      : "Check your own copy of the backup key. Without it nobody can open the backups once this host is lost.");
  return notices;
}
// What the checks of the audit log say, the newest first: broken is the last
// completed one where lines were altered or are missing, which holds until a later
// one finds the log intact; unfinished tells that the newest did not come to an end.
// altered is the time of the first seal in the S3 storage that the log does not match
// (server/log_seals.go), which the checks of the log alone cannot find.
export function auditLogState(checks, seals = null) {
  const last = (checks || []).find((check) => check.Outcome !== "unfinished");
  return { broken: last?.Outcome === "broken" ? last : null, altered: seals?.altered || "", unfinished: checks?.[0]?.Outcome === "unfinished" };
}
// What an administrator reads about it wherever the log is not in order.
export function auditLogNotice({ broken, altered, unfinished }) {
  if (broken) return "Something is wrong with the audit log: lines were altered or are missing. Found by the check of " + clockTime(broken.At) + ".";
  if (altered) return "Something is wrong with the audit log: lines were altered or are missing. It does not match its seal of " + clockTime(altered) + " in the S3 storage.";
  return unfinished ? "The weekly check of the audit log could not be completed. BONFIRE tries again by itself." : "";
}
export async function countID(kind, wallet, phase) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(wallet + "|" + phase),
  );
  return (
    kind +
    ":" +
    Array.from(new Uint8Array(bytes).slice(0, 16), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("")
  );
}
// The change money the wallet list suggests for a wallet, as its event keeps
// it: the amount and, where they were given, the pieces it is made of.
export function floatSuggestion(fields) {
  if (!/^\d+$/.test(fields?.suggestedFloatCents || "")) return null;
  let pieces = null;
  try {
    pieces = JSON.parse(fields.suggestedPieces || "null");
  } catch {
    // Older event records can have a free-text suggestion.
  }
  const known = denom.filter((cent) => Number.isSafeInteger(pieces?.[cent]) && pieces[cent] > 0);
  return {
    Amount: Number(fields.suggestedFloatCents),
    Pieces: known.length ? Object.fromEntries(known.map((cent) => [cent, pieces[cent]])) : null,
  };
}
export function denominationNeeds(rows) {
  const stock = rows.find((r) => r.Kind === "reserve")?.Data.Pieces;
  const plans = rows.filter(
    (r) => r.Kind === "plan" && r.Data.Phase === "Anfang",
  );
  const withCounts = [
    ...plans,
    ...rows.filter(
      (r) =>
        r.Kind === "count" &&
        r.Data.Phase === "Anfang" &&
        !plans.some((p) => p.Data.Wallet === r.Data.Wallet) &&
        (!plans.length || r.Data.Fields?.countScope !== "all"),
    ),
  ];
  return denom.map((cent) => {
    const need = withCounts.reduce(
      (sum, r) => sum + (r.Data.Pieces?.[cent] || 0),
      0,
    );
    return {
      cent,
      need,
      stock: stock ? stock[cent] || 0 : null,
      missing: stock ? Math.max(0, need - (stock[cent] || 0)) : null,
    };
  });
}
export function today(moment = new Date()) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Vienna" }).format(moment);
}
/** @param {string} day as "2027-06-19" @param {number} days */
export const laterDay = (day, days) => new Date(Date.parse(day + "T00:00:00Z") + days * 86400000).toISOString().slice(0, 10);
// A moment as the pages show it: on the clock of Vienna like the audit log, so
// times can be compared wherever the browser is set.
export const clockTime = (moment, seconds = false) =>
  new Date(moment).toLocaleString("en-GB", { dateStyle: "short", timeStyle: seconds ? "medium" : "short", timeZone: "Europe/Vienna" });

export function bookingDate(scope, kind, phase, day = today()) {
  if (!scope) return day;
  if (kind === "opening" || (kind === "count" && phase === "Anfang")) return scope.Starts;
  if (kind === "actual" || (kind === "count" && phase === "Ende")) return scope.Ends;
  if (day >= scope.Starts && day <= scope.Ends) return day;
  // An event's booking entered before or after it takes its nearest day; a
  // day outside the general cashbook's year is chosen by the person.
  if (!scope.General && scope.Starts && scope.Ends) return day < scope.Starts ? scope.Starts : scope.Ends;
  return "";
}
// renewedSponsors pairs last year's sponsors with this year's receivables,
// each receivable renewing at most one. A receivable created from last year's
// names it and renews that one alone, also with a contact chosen for it where
// last year's has none or an archived one. Given to another contact, it is
// matched like one entered by hand: a sponsor renews with a receivable of its
// contact and the same text, or, as the only one of its contact last year,
// with any receivable of that contact. One without a contact renews by its
// text; one whose contact was archived without a merge, only with a receivable
// without a contact. The same text for the same event is paired first, then
// the same text, then the contact alone; an earlier choice is changed when
// that lets one more sponsor count as renewed. The result names the receivable
// that renewed each sponsor.
export function renewedSponsors(sponsors, current) {
  const perContact = new Map();
  for (const x of sponsors) perContact.set(x.Contact, (perContact.get(x.Contact) || 0) + 1);
  const byID = new Map(sponsors.map((x) => [x.ID, x])), pairs = new Map();
  const receivables = current.filter((r) => {
    const x = r.Data.Renews && byID.get(r.Data.Renews);
    if (!x || (x.Contact && x.Contact !== r.Data.Contact)) return true;
    if (!pairs.has(x)) pairs.set(x, r);
    return false;
  }).map((r) => ({ r, label: sameWords(r.Data.Label), event: sameWords(r.Data.Event) }));
  // The receivables that may renew a sponsor, the nearest first.
  const candidates = sponsors.map((sponsor) => {
    if (pairs.has(sponsor)) return [];
    const label = sameWords(sponsor.Label), event = sameWords(sponsor.Event), alone = sponsor.Contact && perContact.get(sponsor.Contact) === 1;
    return receivables
      .filter((x) => (sponsor.Contact ? x.r.Data.Contact === sponsor.Contact : !sponsor.Archived || !x.r.Data.Contact) && (alone || x.label === label))
      .map((x) => ({ r: x.r, near: x.label !== label ? 0 : x.event === event ? 2 : 1 }))
      .sort((a, b) => b.near - a.near);
  });
  const holder = new Map(), renewed = new Set();
  // One nobody holds first, so an earlier choice is changed only where it has to be.
  const assign = (i, least, visited) =>
    [false, true].some((held) => candidates[i].some(({ r, near }) => {
      if (near < least || visited.has(r.ID) || holder.has(r.ID) !== held) return false;
      visited.add(r.ID);
      if (held && !assign(holder.get(r.ID), least, visited)) return false;
      holder.set(r.ID, i);
      return true;
    }));
  // Sponsors with a contact first, so a receivable of theirs goes to them.
  for (const contact of [true, false])
    for (const least of [2, 1, 0])
      for (const [i, x] of sponsors.entries())
        // A sponsor once renewed stays so, whichever receivable it is left with.
        if (!!x.Contact === contact && !renewed.has(i) && assign(i, least, new Set())) renewed.add(i);
  for (const { r } of receivables) if (holder.has(r.ID)) pairs.set(sponsors[holder.get(r.ID)], r);
  return pairs;
}
