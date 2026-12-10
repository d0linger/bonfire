// What the Documents page offers: the documents a person can create, the
// request each choice becomes, the issued originals and the state of a template.
// Nothing here renders a document or touches the page.
import contracts from "./contracts.json" with { type: "json" };

const confirmations = ["payment_confirmation_a4", "donation_confirmation_a4"];
// The position of a template in the profile list; 11 and 12 are the two confirmations.
export const profileIndex = (reference) => {
  const confirmation = confirmations.indexOf(reference);
  return confirmation < 0 ? contracts.findIndex((c) => c.id === reference) : 11 + confirmation;
};

// One entry per document on the page. The two invoice templates are one
// document here: the payment method decides which of them is used.
export const documentKinds = [
  { id: "invoice", group: "Invoices and receipts", name: "Sponsorship invoice", hint: "A4 · with receipt number", original: true },
  { id: "receipt", group: "Invoices and receipts", name: "Donation receipt", hint: "A4 or A6 · with receipt number", profile: 2, original: true },
  { id: "letter", group: "Invoices and receipts", name: "Thank-you letter", hint: "A4 · one or several", profile: 6 },
  { id: "drinks", group: "Prices", name: "Drinks price cards", hint: "3 cards per page", profile: 3 },
  { id: "food", group: "Prices", name: "Food price cards", hint: "7 cards per page", profile: 4 },
  { id: "guests", group: "Prices", name: "Guest price list", hint: "To put up for guests", profile: 5 },
  { id: "count", group: "Reports", name: "Cash count sheet", hint: "With denominations", profile: 7 },
  { id: "statement", group: "Reports", name: "Event financial statement", hint: "Whole event or one bar", profile: 8 },
  { id: "reconciliation", group: "Reports", name: "Closing reconciliation", hint: "Expected and actual balance", profile: 9 },
  { id: "journal", group: "Reports", name: "Journal and supporting documents", hint: "All bookings", profile: 10 },
];
// Whether a donation names a contact with an address, as the A4 letter needs.
const addressedDonor = (rows, donation) => {
  const contact = rows.find((r) => r.ID === rows.find((g) => g.ID === donation)?.Data.Contact && r.Kind === "contact");
  return !!contact?.Data.Address?.trim();
};
// The form a donation receipt takes unless one is chosen: the form of its
// issued original, so that the original is what the page shows; otherwise the
// A4 letter for a donor with an address and the LFK form for others.
export const receiptForm = (rows, donation) => {
  for (const r of rows) {
    if (r.Kind !== "original" || r.Data.Reference !== donation) continue;
    let profile = "";
    try {
      profile = JSON.parse(r.Data.Note || "{}").profile || "";
    } catch {
      /* An unreadable note names no form. */
    }
    if (profile === "donation_lfk_a6") return "lfk";
    if (profile === "donation_confirmation_a4") return "letter";
  }
  return addressedDonor(rows, donation) ? "letter" : "lfk";
};
export const documentKind = (id) => documentKinds.find((kind) => kind.id === id) || documentKinds[0];
export const documentGroups = [...new Set(documentKinds.map((kind) => kind.group))];
// The templates behind the documents, in the order the Templates page lists them.
export const templateGroups = [
  ["Invoices and receipts", [0, 1, 2, 6]],
  ["Prices", [3, 4, 5]],
  ["Reports", [7, 8, 9, 10]],
];

// Cash payments recorded against a sponsorship: each can get the cash invoice.
// The payments received for a sponsorship, in cash or otherwise: each can be
// confirmed with a receipt that says how the money came.
export const cashPayments = (rows, sponsorship) =>
  rows.filter((r) => r.Kind === "payment" && r.Data.Reference === sponsorship);

// Turns the choices on the page into the request the export understands. A
// choice that names a booking which no longer exists falls back to none.
export function documentRequest(id, values, rows) {
  const kind = documentKind(id);
  const known = (value, kinds) => (rows.some((r) => r.ID === value && kinds.includes(r.Kind)) ? value : "");
  const request = { profile: kind.profile, subject: "", version: "active" };
  if (kind.id === "invoice") {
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
    request.recipients = [values.recipients || []].flat().filter((value) => known(value, ["donation"]));
    request.subject = request.recipients[0] || "";
  }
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
};
const isConfirmation = (row) => row.Data.Fields?.series === "confirmation";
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
  }[profile];
  const donor = [context["donor.given_name"], context["donor.family_name"]].filter(Boolean).join(" ");
  return {
    amount: Number.isSafeInteger(amount) ? amount : null,
    recipient: String(context["recipient.display_name"] || donor || note.tables?.address?.[0] || ""),
  };
}

// Every issued original with what a person looks for: number, date, document,
// recipient and amount, newest number first. A corrected original names the
// number it replaces, a replaced one the number that took its place.
export function issuedOriginals(rows) {
  const byID = new Map(rows.map((r) => [r.ID, r]));
  const originals = rows.filter((r) => r.Kind === "original" && Number.isSafeInteger(r.Data.Number));
  // The correction that replaced an original, by booking, series and the number it names.
  const series = (row, number) => row.Data.Reference + "\n" + isConfirmation(row) + "\n" + number;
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
        profile = isConfirmation(row)
          ? subject?.Kind === "donation" ? 12 : 11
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
        previous,
        reason: previous ? row.Data.Fields?.reason || "" : "",
        replacedBy: successor?.Data.Number ?? null,
        confirmation: isConfirmation(row),
      };
    })
    .sort((a, b) => b.number - a.number);
}
// The original in force for a booking: the one of its series that no correction has replaced.
export const currentOriginal = (rows, subject, confirmation = false) => {
  const series = issuedOriginals(rows).filter(
    (item) => item.subject === subject && item.confirmation === confirmation,
  );
  return series.find((item) => item.replacedBy === null) || series[0] || null;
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
