// What the Documents page offers: the documents a person can create, the
// request each choice becomes, the issued originals and the state of a template.
// Nothing here renders a document or touches the page.
import { byName, contactToday, laterDay, today } from "./domain.js";
import { profiles, profileID } from "./export-profiles.js";

// The position of a template in the profile list.
export const profileIndex = (reference) => profiles.findIndex((_, i) => profileID(i) === reference);

// One entry per document on the page. The two invoice templates are one
// document here: the payment method decides which of them is used.
export const documentKinds = [
  { id: "asking", group: "Before the event", name: "Ask sponsors", hint: "A4 · to everyone from last year", profile: 14 },
  { id: "invoice", group: "Invoices and receipts", name: "Sponsorship invoice", hint: "A4 · with receipt number", original: true },
  { id: "receipt", group: "Invoices and receipts", name: "Donation receipt", hint: "A4 or A6 · with receipt number", profile: 2, original: true },
  { id: "reminder", group: "Invoices and receipts", name: "Payment reminder", hint: "A4 · for an open invoice", profile: 13, original: true },
  { id: "letter", group: "Invoices and receipts", name: "Thank-you letter", hint: "A4 · one or several", profile: 6 },
  { id: "drinks", group: "Prices", name: "Drinks price cards", hint: "3 cards per page", profile: 3 },
  { id: "food", group: "Prices", name: "Food price cards", hint: "7 cards per page", profile: 4 },
  { id: "guests", group: "Prices", name: "Guest price list", hint: "To put up for guests", profile: 5 },
  { id: "folder", group: "Reports", name: "Event folder", hint: "All sheets in one PDF" },
  { id: "count", group: "Reports", name: "Cash count sheet", hint: "With denominations", profile: 7 },
  { id: "statement", group: "Reports", name: "Event financial statement", hint: "Whole event or one bar", profile: 8 },
  { id: "reconciliation", group: "Reports", name: "Closing reconciliation", hint: "Expected and actual balance", profile: 9 },
  { id: "journal", group: "Reports", name: "Journal and supporting documents", hint: "All bookings", profile: 10 },
];
// The wallets of an event as its folder lists them.
export const folderWallets = (rows) =>
  rows.filter((r) => r.Kind === "wallet" && !r.Data.Retired).sort((a, b) => byName(a.Data.Label, b.Data.Label));
// The sheets of the event folder (event-folder.js). One that would be empty
// says what it lacks.
export function folderSheets(rows) {
  const wallets = folderWallets(rows).length ? "" : "No wallets yet";
  return [
    { id: "issue", name: "Issue list with signatures", lacks: wallets },
    { id: "counts", name: "Count sheet per wallet, with name and change float", lacks: wallets },
    { id: "prices", name: "Price list", lacks: rows.some((r) => r.Kind === "price" && r.Data.Status === "Freigegeben") ? "" : "No approved prices yet" },
    { id: "forms", name: "Income and expenses to fill in, should the network fail", lacks: "" },
  ];
}
// Whether a donation names a contact with an address, as the A4 letter needs.
const addressedDonor = (rows, donation) => {
  const contact = rows.find((r) => r.ID === rows.find((g) => g.ID === donation)?.Data.Contact && r.Kind === "contact");
  return !!contact?.Data.Address?.trim();
};
// The form a donation receipt takes unless one is chosen: the form of its
// newest original, told by its number series, which stays readable while
// reporting data is locked, so that the original is what the page shows;
// otherwise the A4 letter for a donor with an address and the LFK form for others.
export const receiptForm = (rows, donation) => {
  const issued = rows
    .filter((r) => r.Kind === "original" && r.Data.Reference === donation && Number.isSafeInteger(r.Data.Number))
    .sort((a, b) => b.Data.Number - a.Data.Number)[0];
  if (issued) return seriesOf(issued) === "confirmation" ? "letter" : "lfk";
  return addressedDonor(rows, donation) ? "letter" : "lfk";
};
export const documentKind = (id) => documentKinds.find((kind) => kind.id === id) || documentKind("invoice");
export const documentGroups = [...new Set(documentKinds.map((kind) => kind.group))];
// The templates behind the documents, in the order the Templates page lists them.
export const templateGroups = [
  ["Before the event", [14]],
  ["Invoices and receipts", [0, 1, 2, 6]],
  ["Prices", [3, 4, 5]],
  ["Reports", [7, 8, 9, 10]],
];

// Cash payments recorded against a sponsorship: each can get the cash invoice.
// The payments received for a sponsorship, in cash or otherwise: each can be
// confirmed with a receipt that says how the money came.
export const cashPayments = (rows, sponsorship) =>
  rows.filter((r) => r.Kind === "payment" && r.Data.Reference === sponsorship);

// What a thank-you letter can thank for: the donations, and the sponsorships
// once they are paid.
export const thanksFor = (rows) =>
  rows.filter(({ ID, Kind, Data }) =>
    !Data.Retired &&
    (Kind === "donation" ||
      (Kind === "sponsorship" && Data.Fields?.claimType !== "invoice" && Data.Fields?.pledge !== "Zurückgezogen" && Data.Amount > 0 &&
        cashPayments(rows, ID).reduce((paid, r) => paid + (r.Data.Amount || 0), 0) >= Data.Amount)),
  );

// The invoice in force for a pledge: its own, or one that came with a payment of it.
export function invoiceFor(rows, pledge, originals = issuedOriginals(rows)) {
  const subjects = [pledge.ID, ...cashPayments(rows, pledge.ID).map((r) => r.ID)];
  return originals.find((o) => !o.series && o.replacedBy === null && subjects.includes(o.subject));
}

// The invoices still to be issued, for a run that issues several at once. By
// transfer, the pledges with something open that have none, also not one that
// came with a payment; one received in cash gets it with the payment. For money
// received (cash), its payments, unless the pledge has its invoice or the
// payment a confirmation. Each with whose it is and what it lacks to be issued.
export function invoicesDue(rows, cash) {
  const byID = new Map(rows.map((r) => [r.ID, r])), originals = issuedOriginals(rows);
  const issued = new Set(originals.filter((o) => o.series !== "reminder").map((o) => o.subject));
  return rows
    .filter(({ ID, Kind, Data }) => Kind === "sponsorship" && !Data.Retired && Data.Amount > 0 && Data.Fields?.pledge !== "Zurückgezogen" && !issued.has(ID))
    .flatMap((claim) => {
      const payments = cashPayments(rows, claim.ID), paid = payments.reduce((sum, r) => sum + r.Data.Amount, 0);
      if (cash) return payments.filter((r) => !issued.has(r.ID)).map((row) => ({ row, claim, paid }));
      return paid < claim.Data.Amount && claim.Data.Fields?.settlement !== "cash" && !invoiceFor(rows, claim, originals) ? [{ row: claim, claim, paid }] : [];
    })
    .map((due) => {
      const contact = byID.get(due.claim.Data.Contact || due.row.Data.Contact), name = contact?.Data.Label;
      return { ...due, contact, name: name || due.claim.Data.Label, lacks: !name ? "No contact chosen" : contact.Data.Address?.trim() ? "" : "Address missing" };
    })
    .sort((a, b) => byName(a.name, b.name) || byName(a.claim.Data.Label, b.claim.Data.Label) || (a.row.Data.Date || "").localeCompare(b.row.Data.Date || ""));
}
// The choice among the sponsorships that stands for a run over those due.
export const severalInvoices = "several";

const contactsOf = (rows) => new Map(rows.filter((r) => r.Kind === "contact").map((r) => [r.ID, r.Data]));
// Last year's sponsors, a letter to each contact to ask for support again. One
// taken over for this year has said yes already. The letter names what was paid
// last year, and only a sponsor who paid something is asked "again". list: as
// sponsor-renewals.js lists them; a contact merged or archived since then
// counts as it stands now.
export function sponsorsToAsk(list, rows) {
  const contacts = contactsOf(rows), given = new Map();
  for (const item of list) {
    // An outgoing invoice was for goods or services, not for support.
    if (item.sponsor.ClaimType === "invoice") continue;
    const id = contactToday(contacts, item.sponsor.Contact) || item.sponsor.ID;
    given.set(id, [...(given.get(id) || []), item]);
  }
  return [...given]
    .filter(([, items]) => !items.some((item) => item.renewed))
    .map(([id, items]) => {
      const { Archived, Contact, ContactLabel, Label } = items[0].sponsor, contact = contacts.get(id);
      const gifts = items
        .map((item) => item.sponsor)
        .filter((x) => x.Paid > 0)
        .map((x) => ({ Label: x.Label, Cents: x.Paid, Event: x.Event.trim(), Date: x.Date }))
        .sort((a, b) => b.Cents - a.Cents || byName(a.Label, b.Label));
      return {
        id, name: contact?.Label || ContactLabel || Label, gifts, addressed: !!contact?.Address?.trim(),
        lacks: contact ? (gifts.length ? "" : "Nothing was paid") : Archived || Contact ? "Contact archived" : "No contact chosen",
      };
    })
    .sort((a, b) => byName(a.name, b.name));
}
// The contacts unticked there, as they stand now: one merged since keeps the
// other one from being asked, until that one is ticked again.
export function unaskedToday(ids, rows) {
  const contacts = contactsOf(rows);
  return (ids || []).map((id) => contactToday(contacts, id) || id);
}
// The day an answer is asked for unless another is chosen: in four weeks, but
// before the event begins.
export function replyDay(from, starts = "") {
  const day = laterDay(from, 28);
  return starts > from && starts <= day ? laterDay(starts, -1) : day;
}

// Turns the choices on the page into the request the export understands. A
// choice that names a booking which no longer exists falls back to none.
// asking: last year's sponsors a letter can ask again, which the workspace does
// not hold, and the event support is asked for.
export function documentRequest(id, values, rows, asking = { sponsors: [], occasion: null }) {
  const kind = documentKind(id);
  const known = (value, kinds) => (rows.some((r) => r.ID === value && kinds.includes(r.Kind)) ? value : "");
  const request = { profile: kind.profile, subject: "", version: "active" };
  if (kind.id === "invoice" && values.sponsorship === severalInvoices) {
    // Every invoice due that can be issued, unless it was unticked. One of
    // them is shown.
    const cash = values.method === "cash";
    request.profile = cash ? 1 : 0;
    request.subjects = invoicesDue(rows, cash).filter((due) => !due.lacks && !values.unticked?.includes(due.row.ID)).map((due) => due.row.ID);
    request.subject = request.subjects.includes(values.shown) ? values.shown : request.subjects[0] || "";
  } else if (kind.id === "invoice") {
    const sponsorship = known(values.sponsorship, ["sponsorship"]);
    if (values.method === "cash") {
      const payments = cashPayments(rows, sponsorship);
      request.profile = 1;
      // The page asks which payment only when there are several. A payment
      // named for another sponsorship before gives way to this one's own.
      request.subject = (payments.find((r) => r.ID === values.cashPayment) || payments[0])?.ID || "";
    } else {
      request.profile = 0;
      request.subject = sponsorship;
    }
  }
  // A reminder is about the sponsorship, and is dated the day it is sent.
  if (kind.id === "reminder") {
    request.subject = known(values.sponsorship, ["sponsorship"]);
    request.date = today();
  }
  if (kind.id === "receipt") {
    request.subject = known(values.donation, ["donation"]);
    // The A4 letter thanks the donor as the brigade's own template does and
    // needs the donor's address; the A6 receipt is printed on the LFK form.
    const form = values.receiptForm || receiptForm(rows, request.subject);
    request.profile = form === "letter" ? 12 : 2;
  }
  // An invoice or receipt is dated as chosen on the page, by default the day
  // of its booking.
  if ((kind.id === "invoice" || kind.id === "receipt") && /^\d{4}-\d{2}-\d{2}$/.test(values.issueDate || ""))
    request.date = values.issueDate;
  if (kind.id === "letter") {
    const thanked = new Set(thanksFor(rows).map((r) => r.ID));
    request.recipients = [values.recipients || []].flat().filter((value) => thanked.has(value));
    request.subject = request.recipients.includes(values.shown) ? values.shown : request.recipients[0] || "";
  }
  // Everyone who can be asked, unless unticked. One of the letters is shown.
  if (kind.id === "asking") {
    const unasked = unaskedToday(values.unasked, rows);
    request.asked = asking.sponsors.filter((x) => !x.lacks && !unasked.includes(x.id));
    request.recipients = request.asked.map((x) => x.id);
    request.subject = request.recipients.includes(values.shown) ? values.shown : request.recipients[0] || "";
    request.until = values.until || "";
    request.occasion = asking.occasion && { Name: asking.occasion.Name, Starts: asking.occasion.Starts, Ends: asking.occasion.Ends };
  }
  // Every sheet that has something to show, unless it was unticked.
  if (kind.id === "folder")
    request.sheets = folderSheets(rows).filter((sheet) => !sheet.lacks && !values.leftOut?.includes(sheet.id)).map((sheet) => sheet.id);
  if (kind.id === "count") request.subject = known(values.count, ["count", "plan"]);
  if (kind.id === "statement") request.bar = known(values.bar, ["bar"]);
  if (kind.id === "reconciliation" || kind.id === "journal") request.period = known(values.period, ["period"]);
  if (["drinks", "food", "guests"].includes(kind.id)) request.priceVersion = values.priceVersion || "";
  if (kind.id === "guests") {
    request.guestCopies = values.guestCopies === "2" ? "2" : "1";
    request.paper = values.paper === "A4" ? "A4" : values.paper === "Letter" ? "Letter" : "";
  }
  return request;
}

const originalNames = {
  0: "Sponsorship invoice",
  1: "Sponsorship invoice · cash",
  2: "Donation receipt",
  11: "Payment confirmation",
  12: "Donation confirmation",
  13: "Payment reminder",
};
// The number series a profile issues into, kept apart in the original's key:
// the confirmations and the payment reminder each beside the invoice or receipt.
export const seriesForProfile = (index) =>
  index === 11 || index === 12 ? "confirmation" : index === 13 ? "reminder" : "";
// The number series an original belongs to beside its booking's invoice or
// receipt: "confirmation", "reminder", or "" for the invoice or receipt itself.
const seriesOf = (row) => {
  const series = row.Data.Fields?.series;
  return series === "confirmation" || series === "reminder" ? series : "";
};
// What the archived document itself says, where its details can be read: the
// booking may have been changed since the original was issued.
function archivedDetails(note, profile) {
  const context = note.context || {};
  const amount = {
    0: context["invoice.total_cents"],
    1: context["payment.received_cents"],
    2: context["donation.amount_cents"],
    11: note.receivedCents,
    12: note.receivedCents,
    13: note.openCents,
  }[profile];
  const donor = [context["donor.given_name"], context["donor.family_name"]].filter(Boolean).join(" ");
  return {
    amount: Number.isSafeInteger(amount) ? amount : null,
    recipient: String(context["recipient.display_name"] || donor || note.tables?.address?.[0] || ""),
    // The postal address it was issued to, where the original kept one: in
    // its fields, or as the lines below the name of a letter's address block,
    // where a letter without one says so.
    address: context["recipient.address"] ?? context["donor.address"] ?? addressBlock(note.tables?.address),
  };
}

const addressBlock = (lines) => {
  if (!Array.isArray(lines) || !lines.length) return null;
  const below = lines.slice(1).map(String);
  return below.length === 1 && below[0] === "Adresse offen" ? "" : below.join("\n");
};

// Every issued original with what a person looks for: number, date, document,
// recipient and amount, newest number first. A corrected original names the
// number it replaces, a replaced one the number that took its place.
export function issuedOriginals(rows) {
  const byID = new Map(rows.map((r) => [r.ID, r]));
  const originals = rows.filter((r) => r.Kind === "original" && Number.isSafeInteger(r.Data.Number));
  // A reminder sent again stands in place of the rounds before it.
  const roundOf = (row) => Number(row.Data.Fields?.round) || 1, latest = new Map();
  for (const row of originals)
    if (seriesOf(row) === "reminder") latest.set(row.Data.Reference, Math.max(roundOf(row), latest.get(row.Data.Reference) || 1));
  // The correction that replaced an original, by booking, series and the number it names.
  const series = (row, number) => row.Data.Reference + "\n" + seriesOf(row) + "\n" + number;
  const successors = new Map();
  for (const row of originals) {
    const key = series(row, Number(row.Data.Fields?.previous));
    if (!successors.has(key)) successors.set(key, row);
  }
  return originals
    .map((row) => {
      const subject = byID.get(row.Data.Reference);
      const bill = subject?.Kind === "payment" ? byID.get(subject.Data.Reference) : subject;
      // An original without readable details is still listed by its booking.
      let note;
      try {
        note = JSON.parse(row.Data.Note || "{}");
      } catch {
        note = null;
      }
      note = note && typeof note === "object" ? note : {};
      let profile = profileIndex(note.profile);
      if (profile < 0)
        profile =
          seriesOf(row) === "confirmation"
            ? subject?.Kind === "donation" ? 12 : 11
            : seriesOf(row) === "reminder"
              ? 13
              : ({ sponsorship: 0, payment: 1, donation: 2 })[subject?.Kind] ?? -1;
      const archived = archivedDetails(note, profile);
      const previous = Number(row.Data.Fields?.previous) || null;
      const successor = successors.get(series(row, row.Data.Number));
      return {
        row,
        number: row.Data.Number,
        date: row.Data.Date,
        profile,
        name: originalNames[profile] || "Original",
        subject: row.Data.Reference,
        recipient:
          archived.recipient || byID.get(bill?.Data.Contact || subject?.Data.Contact)?.Data.Label || "",
        amount: archived.amount ?? subject?.Data.Amount ?? null,
        // The recipient as the document recorded it, without the contact's
        // current name in its place.
        archivedRecipient: archived.recipient,
        address: archived.address == null ? null : String(archived.address),
        previous,
        reason: previous ? row.Data.Fields?.reason || "" : "",
        replacedBy: successor?.Data.Number ?? null,
        series: seriesOf(row),
        round: roundOf(row),
        overtaken: seriesOf(row) === "reminder" && roundOf(row) < latest.get(row.Data.Reference),
        confirmation: seriesOf(row) === "confirmation",
      };
    })
    .sort((a, b) => b.number - a.number);
}
// What an issued invoice asked for, as its archived context says: the claim's
// amount when it was issued. Null where the archive does not tell.
export function invoicedCents(invoice) {
  try {
    const total = JSON.parse(invoice?.row?.Data.Note || "{}").context?.["invoice.total_cents"];
    return Number.isSafeInteger(total) ? total : null;
  } catch {
    return null;
  }
}
// A claim agrees with its invoice in force while their amounts match: a
// payment reminder names that invoice, so it can only ask for what it asked.
// An invoice whose archive names no amount agrees with none; every invoice
// this application issues names it.
export const invoiceAgrees = (invoice, amount) => invoicedCents(invoice) === amount;
// The original in force for a booking: the one of its series that no
// correction has replaced. The series is named, or true for the confirmation.
export const currentOriginal = (rows, subject, series = "") => {
  const wanted = series === true ? "confirmation" : series || "";
  const issued = issuedOriginals(rows).filter((item) => item.subject === subject && item.series === wanted);
  // A reminder sent again stands for the rounds before it, whatever number
  // block the device that sent it draws from.
  const standing = issued.filter((item) => item.replacedBy === null);
  return standing.reduce((a, b) => (b.round > a.round ? b : a), standing[0]) || issued[0] || null;
};

// Where a template stands: unchanged, approved in a version, or with a draft
// that this session has not approved yet.
export function templateState(reference, state) {
  const approved = (state.pinnedTemplates || state.entries || []).find(
    (r) => r.Kind === "template" && r.Data.Reference === reference,
  );
  return {
    draft: !!state.drafts?.[reference],
    revision: approved?.Revision ?? 0,
    values: state.drafts?.[reference] || approved?.Data || {},
  };
}
