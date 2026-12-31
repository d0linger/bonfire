import test from "node:test";
import assert from "node:assert/strict";
import contracts from "../web/contracts.json" with { type: "json" };
import {
  cashPayments,
  currentOriginal,
  documentGroups,
  documentKind,
  documentKinds,
  documentRequest,
  issuedOriginals,
  profileIndex,
  replyDay,
  sponsorsToAsk,
  unaskedToday,
  templateGroups,
  templateState,
} from "../web/documents.js";
import { sendingEntry, sendingNotes, sendingState, stillToNote, unsent } from "../web/sending.js";
import { samplePrices, sampleRows, sampleSubject } from "../web/template-samples.js";

const row = (ID, Kind, Data, Revision = 1) => ({ ID, Kind, Revision, Data: { Date: "2026-06-01", ...Data } });
const original = (ID, Number, Reference, more = {}) =>
  row(ID, "original", { Label: "Issue original", Number, Reference, ...more });
const bookings = [
  row("firm", "contact", { Label: "Muster GmbH" }),
  row("donor", "contact", { Label: "Erika Beispiel" }),
  row("bar", "bar", { Label: "Übungsbar" }),
  row("january", "period", { Label: "Jänner", To: "2026-01-31" }),
  row("claim", "sponsorship", { Label: "Übungsbanner", Amount: 10000, Contact: "firm" }),
  row("unpaid", "sponsorship", { Label: "Plakat", Amount: 5000, Contact: "firm" }),
  row("cash-1", "payment", { Label: "Teilzahlung", Amount: 4000, Method: "Bar", Reference: "claim" }),
  row("cash-2", "payment", { Label: "Restzahlung", Amount: 6000, Method: "Bar", Reference: "claim" }),
  row("wire", "payment", { Label: "Überweisung", Amount: 5000, Method: "Überweisung", Reference: "unpaid" }),
  row("gift", "donation", { Label: "Übungsspende", Amount: 5500, Contact: "donor" }),
  row("collection", "donation", { Label: "Sammlung", Amount: 700 }),
  row("count", "count", { Label: "Abend" }),
];

test("the page offers every template once, the two invoices as one document", () => {
  assert.deepEqual(documentGroups, ["Before the event", "Invoices and receipts", "Prices", "Reports"]);
  assert.deepEqual(documentGroups, templateGroups.map(([group]) => group));
  // The letter that asks sponsors (14) has a template, but no original of its own.
  const templates = [...contracts.map((_, i) => i), 14];
  assert.deepEqual(templateGroups.flatMap(([, members]) => members).sort((a, b) => a - b), templates);
  // The payment reminder (13) has no template on the Templates page, like the confirmations.
  const offered = documentKinds.map((kind) => kind.profile).filter((profile) => profile !== undefined && profile !== 13);
  assert.deepEqual([...offered, 0, 1].sort((a, b) => a - b), templates);
  assert.equal(new Set(documentKinds.map((kind) => kind.id)).size, documentKinds.length);
  assert.deepEqual(documentKinds.filter((kind) => kind.original).map((kind) => kind.id), ["invoice", "receipt", "reminder"]);
  assert.equal(documentKind("unknown").id, "invoice");
});

test("a template is found by its reference, the confirmations after the eleven", () => {
  for (const [i, contract] of contracts.entries()) assert.equal(profileIndex(contract.id), i);
  assert.equal(contracts.length, 11);
  assert.equal(profileIndex("payment_confirmation_a4"), 11);
  assert.equal(profileIndex("donation_confirmation_a4"), 12);
  assert.equal(profileIndex("payment_reminder_a4"), 13);
  assert.equal(profileIndex("sponsor_request_a4"), 14);
  assert.equal(profileIndex("unknown"), -1);
});

// Last year's sponsors as the server lists them, with what was paid.
const gave = (ID, Contact, Label, Paid, more = {}) => ({ sponsor: { ID, Contact, ContactLabel: Contact, Label, Paid, Event: " Summer fête ", Date: "2025-05-0" + ID, ...more } });

test("each sponsor of last year gets one letter, about what was paid", () => {
  const rows = [row("alder", "contact", { Label: "Alder", Address: "Yard 3" }), row("birch", "contact", { Label: "Birch", Address: " " }), row("cedar", "contact", { Label: "Cedar", Address: "Yard 5" })];
  const asked = sponsorsToAsk([
    gave("1", "birch", "Poster", 9000),
    // The largest gift comes first.
    gave("2", "alder", "Leaflet", 2500), gave("3", "alder", "Banner", 5000), gave("4", "alder", "Tent", 0), gave("8", "alder", "Advert", 2500),
    // Cedar has agreed for this year already, if only to one of two.
    gave("5", "cedar", "Stage", 7000), { ...gave("6", "cedar", "Sign", 7000), renewed: { ID: "new" } },
    // Goods or services were no support.
    gave("7", "alder", "Tyres", 8000, { ClaimType: "invoice" }),
  ], rows);
  assert.deepEqual(asked.map(({ name, addressed, lacks, gifts }) => [name, addressed, lacks, gifts.map((gift) => [gift.Label, gift.Cents, gift.Event])]), [
    ["Alder", true, "", [["Banner", 5000, "Summer fête"], ["Advert", 2500, "Summer fête"], ["Leaflet", 2500, "Summer fête"]]],
    ["Birch", false, "", [["Poster", 9000, "Summer fête"]]],
  ]);
  // Whom no letter can be written to says why.
  const lacking = sponsorsToAsk([gave("1", "alder", "Pledged only", 0), gave("2", "", "Raffle", 4000, { ContactLabel: "" }), gave("3", "", "Bench", 4000, { ContactLabel: "Old name", Archived: true })], rows);
  assert.deepEqual(lacking.map(({ id, name, lacks }) => [id, name, lacks]), [["alder", "Alder", "Nothing was paid"], ["3", "Old name", "Contact archived"], ["2", "Raffle", "No contact chosen"]]);
  // The list was asked for once: whoever was merged into another since then is that one, and an archived one gets no letter.
  const since = rows.map((r) => ({ ...r, Data: { ...r.Data, ...(r.ID === "birch" && { Retired: true, Fields: { mergedInto: "alder" } }), ...(r.ID === "cedar" && { Retired: true }) } }));
  const now = sponsorsToAsk([gave("1", "birch", "Poster", 9000), gave("2", "alder", "Leaflet", 2500), gave("5", "cedar", "Stage", 7000)], since);
  assert.deepEqual(now.map(({ id, name, lacks, gifts }) => [id, name, lacks, gifts.map((gift) => gift.Label)]), [["alder", "Alder", "", ["Poster", "Leaflet"]], ["5", "cedar", "Contact archived", ["Stage"]]]);
  // Whoever was left out keeps the letter from going to the one merged into, too.
  assert.deepEqual(documentRequest("asking", {}, since, { sponsors: now, occasion: null }).recipients, ["alder"]);
  assert.deepEqual(documentRequest("asking", { unasked: ["birch"] }, since, { sponsors: now, occasion: null }).recipients, []);
  assert.deepEqual(unaskedToday(["birch", "cedar", "gone"], since), ["alder", "cedar", "gone"]);

  const occasion = { ID: "event", Name: "Summer fête", Starts: "2026-06-20", Ends: "2026-06-21", Closed: false };
  const request = documentRequest("asking", { unasked: ["birch"], shown: "birch", until: "2026-04-01" }, rows, { sponsors: [...asked, ...lacking], occasion });
  assert.deepEqual([request.profile, request.recipients, request.subject, request.until], [14, ["alder"], "alder", "2026-04-01"]);
  assert.deepEqual(request.occasion, { Name: "Summer fête", Starts: "2026-06-20", Ends: "2026-06-21" });
  const all = documentRequest("asking", { shown: "birch" }, rows, { sponsors: asked, occasion: null });
  assert.deepEqual([all.recipients, all.subject, all.until, all.occasion], [["alder", "birch"], "birch", "", null]);
});

test("an answer is asked for in four weeks, but before the event", () => {
  assert.equal(replyDay("2026-02-10"), "2026-03-10");
  assert.equal(replyDay("2026-02-10", "2026-06-20"), "2026-03-10");
  assert.equal(replyDay("2026-02-10", "2026-03-10"), "2026-03-09");
  assert.equal(replyDay("2026-02-10", "2026-02-11"), "2026-02-10");
  // An event under way or over sets no day.
  assert.equal(replyDay("2026-02-10", "2026-02-10"), "2026-03-10");
});

test("an invoice by bank transfer names the sponsorship, a receipt its payment", () => {
  assert.deepEqual(documentRequest("invoice", { sponsorship: "claim", method: "transfer" }, bookings), {
    profile: 0, subject: "claim", version: "active",
  });
  assert.deepEqual(cashPayments(bookings, "claim").map((r) => r.ID), ["cash-1", "cash-2"]);
  assert.equal(documentRequest("invoice", { sponsorship: "claim", method: "cash" }, bookings).subject, "cash-1");
  const second = documentRequest("invoice", { sponsorship: "claim", method: "cash", cashPayment: "cash-2" }, bookings);
  assert.deepEqual([second.profile, second.subject], [1, "cash-2"]);
  // A payment of another sponsorship is never taken; one by bank transfer gets
  // its receipt too, worded for the transfer.
  assert.equal(documentRequest("invoice", { sponsorship: "unpaid", method: "cash", cashPayment: "cash-2" }, bookings).subject, "wire");
  assert.equal(documentRequest("invoice", { sponsorship: "gift", method: "cash" }, bookings).subject, "");
  assert.equal(documentRequest("invoice", { sponsorship: "gift", method: "transfer" }, bookings).subject, "");
  // Without a choice of its own, a sponsorship's cash invoice takes its own payment,
  // whatever payment was named for the sponsorship chosen before.
  const rows = [
    ...bookings,
    row("stand", "sponsorship", { Label: "Standplatz", Amount: 3000, Contact: "firm" }),
    row("cash-3", "payment", { Label: "Standgeld", Amount: 3000, Method: "Bar", Reference: "stand" }),
  ];
  assert.equal(documentRequest("invoice", { sponsorship: "stand", method: "cash", cashPayment: "cash-2" }, rows).subject, "cash-3");
});

test("a choice that names no fitting booking falls back to none", () => {
  assert.equal(documentRequest("receipt", { donation: "collection" }, bookings).subject, "collection");
  assert.equal(documentRequest("receipt", { donation: "claim" }, bookings).subject, "");
  // A donation without an addressed donor defaults to the LFK form; the A4
  // letter is chosen on purpose.
  assert.equal(documentRequest("receipt", { donation: "collection" }, bookings).profile, 2);
  assert.equal(documentRequest("receipt", { donation: "collection", receiptForm: "letter" }, bookings).profile, 12);
  const addressed = [...bookings, { ID: "postal", Kind: "contact", Data: { Label: "Donor", Address: "Street 1" } },
    { ID: "named", Kind: "donation", Data: { Label: "Named gift", Contact: "postal", Amount: 100 } }];
  assert.equal(documentRequest("receipt", { donation: "named" }, addressed).profile, 12);
  // An issued original keeps its form, read from its number series even
  // while its details are locked.
  const lfk = [...addressed, { ID: "original:1", Kind: "original", Data: { Reference: "named", Number: 7 } }];
  assert.equal(documentRequest("receipt", { donation: "named" }, lfk).profile, 2);
  const a4 = [...bookings, { ID: "original:2", Kind: "original", Data: { Reference: "collection", Number: 8, Fields: { series: "confirmation" } } }];
  assert.equal(documentRequest("receipt", { donation: "collection" }, a4).profile, 12);
  const letters = documentRequest("letter", { recipients: ["gift", "claim", "gone"] }, bookings);
  assert.deepEqual([letters.profile, letters.recipients, letters.subject], [6, ["gift", "claim"], "gift"]);
  assert.deepEqual(documentRequest("letter", { recipients: "gift" }, bookings).recipients, ["gift"]);
  assert.deepEqual(documentRequest("letter", {}, bookings).recipients, []);
  // A sponsorship is thanked for once it is paid, an outgoing invoice never.
  const thanked = (claim, ...paid) => documentRequest("letter", { recipients: ["banner"] }, [
    row("banner", "sponsorship", { Label: "Banner", Amount: 5000, Contact: "firm", ...claim }),
    ...paid.map((Amount, i) => row("part-" + i, "payment", { Label: "Banner", Amount, Reference: "banner" })),
  ]).recipients;
  assert.deepEqual(thanked({}, 2000, 3000), ["banner"]);
  assert.deepEqual([thanked({}, 4999), thanked({}), thanked({ Fields: { pledge: "Zurückgezogen" } }, 5000), thanked({ Fields: { claimType: "invoice" } }, 5000)], [[], [], [], []]);
  assert.equal(documentRequest("count", { count: "count" }, bookings).subject, "count");
  assert.equal(documentRequest("count", { count: "gift" }, bookings).subject, "");
  assert.equal(documentRequest("statement", { bar: "bar" }, bookings).bar, "bar");
  assert.equal(documentRequest("statement", { bar: "claim" }, bookings).bar, "");
  for (const id of ["reconciliation", "journal"]) {
    assert.equal(documentRequest(id, { period: "january" }, bookings).period, "january");
    assert.equal(documentRequest(id, { period: "bar" }, bookings).period, "");
  }
  // Only the documents that have the choice carry it into the request.
  assert.equal(documentRequest("journal", { bar: "bar" }, bookings).bar, undefined);
  assert.equal(documentRequest("statement", { period: "january" }, bookings).period, undefined);
});

test("price documents carry the price version, the guest list its sheet", () => {
  assert.deepEqual(documentRequest("drinks", { priceVersion: "3" }, bookings), {
    profile: 3, subject: "", version: "active", priceVersion: "3",
  });
  assert.equal(documentRequest("food", {}, bookings).priceVersion, "");
  const guests = documentRequest("guests", { guestCopies: "2", paper: "A4" }, bookings);
  assert.deepEqual([guests.profile, guests.guestCopies, guests.paper], [5, "2", "A4"]);
  const plain = documentRequest("guests", { guestCopies: "9", paper: "A3" }, bookings);
  assert.deepEqual([plain.guestCopies, plain.paper], ["1", ""]);
});

test("issued originals read newest first with recipient, amount and their corrections", () => {
  const rows = [
    ...bookings,
    original("o1", 2000, "claim", { Note: JSON.stringify({ profile: "invoice_transfer_a4" }) }),
    original("o2", 2001, "cash-1", { Note: JSON.stringify({ profile: "invoice_cash_a4" }) }),
    original("o3", 2002, "claim", {
      Note: JSON.stringify({ profile: "invoice_transfer_a4" }),
      Fields: { previous: "2000", reason: "Adresse berichtigt" },
    }),
    original("o4", 2003, "claim", {
      Note: JSON.stringify({ profile: "payment_confirmation_a4" }),
      Fields: { series: "confirmation" },
    }),
    // Details of a donation original are withheld until donor data is unlocked.
    original("o5", 2004, "gift"),
    original("o6", 2005, "gift", { Note: "{", Fields: { series: "confirmation" } }),
    original("o7", 2006, "gone"),
    row("draft", "original", { Label: "Issue original", Reference: "claim" }),
  ];
  const list = issuedOriginals(rows);
  assert.deepEqual(list.map((item) => item.number), [2006, 2005, 2004, 2003, 2002, 2001, 2000]);
  const by = (number) => list.find((item) => item.number === number);
  assert.deepEqual(
    [by(2000).name, by(2000).recipient, by(2000).amount, by(2000).replacedBy, by(2000).previous],
    ["Sponsorship invoice", "Muster GmbH", 10000, 2002, null],
  );
  assert.deepEqual([by(2002).previous, by(2002).reason, by(2002).replacedBy], [2000, "Adresse berichtigt", null]);
  // The cash invoice is issued for the payment and addressed to the sponsor.
  assert.deepEqual([by(2001).profile, by(2001).recipient, by(2001).amount], [1, "Muster GmbH", 4000]);
  // A confirmation is a series of its own: the invoice's correction does not replace it.
  assert.deepEqual([by(2003).profile, by(2003).confirmation, by(2003).replacedBy], [11, true, null]);
  assert.deepEqual([by(2004).profile, by(2004).name, by(2004).recipient], [2, "Donation receipt", "Erika Beispiel"]);
  assert.deepEqual([by(2005).profile, by(2005).name], [12, "Donation confirmation"]);
  assert.deepEqual([by(2006).profile, by(2006).name, by(2006).recipient, by(2006).amount], [-1, "Original", "", null]);
  assert.equal(currentOriginal(rows, "claim").number, 2002);
  assert.equal(currentOriginal(rows, "claim", true).number, 2003);
  assert.equal(currentOriginal(rows, "gift").number, 2004);
  assert.equal(currentOriginal(rows, "unpaid"), null);
  // The original in force is the one no correction replaced, whatever the numbers are.
  const lower = [
    ...bookings,
    original("high", 500, "claim"),
    original("low", 100, "claim", { Fields: { previous: "500", reason: "Nachtrag" } }),
  ];
  assert.equal(currentOriginal(lower, "claim").number, 100);
});

test("an original waits to be sent until it is noted, replaced or followed by a later reminder", () => {
  const reminder = (id, number, round) => original(id, number, "claim", { Fields: { series: "reminder", ...(round && { round: String(round) }) } });
  const rows = [
    ...bookings,
    original("o1", 2000, "claim"),
    original("o2", 2001, "claim", { Fields: { previous: "2000", reason: "Adresse berichtigt" } }),
    reminder("m1", 2002), reminder("m2", 2003, 2), reminder("m3", 2004, 3),
    original("g1", 2005, "gift"), original("g2", 2006, "collection"),
    row("dispatch:g1", "dispatch", { Reference: "g1", Date: "2041-06-01", Status: "Extern versandt", Note: "By post", Fields: { way: "post" } }),
    row("dispatch:g2", "dispatch", { Reference: "g2", Date: "2041-06-01", Status: "Vermerk aufgehoben", Note: "Note removed" }),
  ];
  const list = issuedOriginals(rows), notes = sendingNotes(rows);
  assert.deepEqual(list.filter((item) => item.overtaken).map((item) => item.number), [2003, 2002]);
  assert.deepEqual(list.filter((item) => unsent(item, notes)).map((item) => item.number), [2006, 2004, 2001]);
  const by = (number) => list.find((item) => item.number === number);
  const said = (number, space = { closed: false, writable: true }) => sendingState(by(number), notes, space).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  assert.deepEqual([said(2005), said(2006), said(2000)], ["By post 01/06/2041 Change", "Not sent yet Record sending", ""]);
  // Nothing can be added in a closed workspace, and nothing asks for it.
  assert.deepEqual([said(2005, { closed: true, writable: false }), said(2006, { closed: true, writable: false })], ["By post 01/06/2041", "No dispatch record"]);
  // The next save follows on from the note, one taken back included.
  const [kind, data, target, base] = sendingEntry(by(2006), notes, { way: "hand", date: "2041-06-02" });
  assert.deepEqual([kind, target, base, data.Status, data.Fields, data.Note], ["dispatch", "dispatch:g2", notes.get("g2").Revision, "Extern übergeben", { way: "hand" }, "Handed over in person"]);
  assert.deepEqual([sendingEntry(by(2005), notes, { date: "2041-06-02" })[1].Status, sendingEntry(by(2004), notes, { way: "email", date: "2041-06-02" })[3]], ["Vermerk aufgehoben", 0]);
});

test("a note made elsewhere while the form was open stays, and one that says the same was saved before", () => {
  const items = [2001, 2002, 2003, 2004].map((number) => ({ row: original("n" + number, number, "claim"), number }));
  const given = { way: "post", date: "2041-06-02", text: "" }, note = (item, notes, how, Revision = 1) => {
    const [Kind, Data, ID] = sendingEntry(item, notes, how);
    return { ID, Kind, Revision, Data };
  };
  const opened = sendingNotes([note(items[2], new Map(), { way: "hand", date: "2041-06-01" })]);
  const now = sendingNotes([
    note(items[1], new Map(), { way: "email", date: "2041-06-02" }),
    note(items[2], new Map(), { date: "2041-06-02" }, 2),
    note(items[3], new Map(), given),
  ]);
  const { open, taken } = stillToNote(items, opened, now, given);
  assert.deepEqual([open, taken].map((list) => list.map((item) => item.number)), [[2001], [2002, 2003]]);
  assert.deepEqual(stillToNote(items, opened, opened, given), { open: items, taken: [] });
});

test("the list shows what the archived original says, not the booking as it stands now", () => {
  const archived = (profile, more) => ({ Note: JSON.stringify({ profile, ...more }) });
  const list = issuedOriginals([
    ...bookings,
    original("a1", 2100, "claim", archived("invoice_transfer_a4", {
      context: { "invoice.total_cents": 9000, "recipient.display_name": "Muster GmbH alt" },
    })),
    original("a2", 2101, "cash-1", archived("invoice_cash_a4", {
      context: { "payment.received_cents": 3000, "recipient.display_name": "Muster GmbH alt" },
    })),
    original("a3", 2102, "gift", archived("donation_lfk_a6", {
      context: { "donation.amount_cents": 5000, "donor.given_name": "Erika", "donor.family_name": "Probe" },
    })),
    original("a4", 2103, "claim", {
      ...archived("payment_confirmation_a4", { receivedCents: 4000, tables: { address: ["Muster GmbH alt", "Übungsplatz 3"] } }),
      Fields: { series: "confirmation" },
    }),
    // Details that cannot be read give way to the booking.
    original("a5", 2104, "unpaid", archived("invoice_transfer_a4", { context: { "invoice.total_cents": "viel" } })),
    original("a6", 2105, "collection", { Note: "null" }),
  ]);
  const by = (number) => list.find((item) => item.number === number);
  assert.deepEqual([by(2100).recipient, by(2100).amount], ["Muster GmbH alt", 9000]);
  assert.deepEqual([by(2101).recipient, by(2101).amount], ["Muster GmbH alt", 3000]);
  assert.deepEqual([by(2102).recipient, by(2102).amount], ["Erika Probe", 5000]);
  assert.deepEqual([by(2103).recipient, by(2103).amount], ["Muster GmbH alt", 4000]);
  assert.deepEqual([by(2104).recipient, by(2104).amount], ["Muster GmbH", 5000]);
  // The booking's contact is shown, but no email address is taken from it.
  assert.deepEqual([by(2100).archivedRecipient, by(2104).archivedRecipient], ["Muster GmbH alt", ""]);
  // A confirmation keeps its address as the lines below the name.
  assert.equal(by(2103).address, "Übungsplatz 3");
  assert.deepEqual([by(2105).profile, by(2105).recipient, by(2105).amount], [2, "", 700]);
});

test("a template is standard, approved in a version or open as a draft", () => {
  const approved = row("template:invoice_cash_a4", "template", { Reference: "invoice_cash_a4", Label: "Bar" }, 3);
  assert.deepEqual(templateState("invoice_cash_a4", { entries: [] }), { draft: false, revision: 0, values: {} });
  assert.deepEqual(templateState("invoice_cash_a4", { entries: [approved] }), {
    draft: false, revision: 3, values: approved.Data,
  });
  // The versions pinned for this workspace count, not what another device approved since.
  assert.equal(templateState("invoice_cash_a4", { pinnedTemplates: [], entries: [approved] }).revision, 0);
  const draft = { Reference: "invoice_cash_a4", Label: "Entwurf" };
  assert.deepEqual(templateState("invoice_cash_a4", { entries: [approved], drafts: { invoice_cash_a4: draft } }), {
    draft: true, revision: 3, values: draft,
  });
  assert.equal(templateState("invoice_transfer_a4", { entries: [approved], drafts: { invoice_cash_a4: draft } }).draft, false);
});

test("the sample bookings give every template something to show", () => {
  const day = "2026-06-01",
    rows = sampleRows(day),
    kind = (index) => rows.find((r) => r.ID === sampleSubject[index])?.Kind;
  assert.deepEqual([kind(0), kind(1), kind(2), kind(6)], ["sponsorship", "payment", "donation", "donation"]);
  // The sample invoice by cash and the sample letter are requests the page itself could make.
  assert.equal(
    documentRequest("invoice", { sponsorship: rows.find((r) => r.ID === sampleSubject[1]).Data.Reference, method: "cash" }, rows).subject,
    sampleSubject[1],
  );
  assert.deepEqual(documentRequest("letter", { recipients: [sampleSubject[6]] }, rows).recipients, [sampleSubject[6]]);
  assert.ok(rows.find((r) => r.ID === sampleSubject[6]).Data.Contact);
  assert.ok(rows.every((r) => r.Data.Date === day && r.ID.startsWith("sample:")));
  const prices = samplePrices(day);
  for (const category of ["Getränk", "Essen"])
    assert.ok(prices.some((r) => r.Data.Category === category && r.Data.Status === "Freigegeben"));
});

test("a reminder is offered for an issued invoice still open, and shown overdue once it is due", async () => {
  const { overdueClaims, remindableClaims } = await import("../web/sponsorship.js");
  const at = (ID, Kind, Date, Data) => ({ ID, Kind, Data: { Date, ...Data } });
  // An invoice's archive names the amount it asked for.
  const original = (ID, Reference, Number, Date, series, total) =>
    at(ID, "original", Date, {
      Reference, Number, Note: total == null ? "{}" : JSON.stringify({ context: { "invoice.total_cents": total } }), Fields: series ? { series } : {},
    });
  const rows = [
    at("open", "sponsorship", "2042-01-10", { Amount: 10000 }),
    at("part", "payment", "2042-02-01", { Amount: 4000, Reference: "open" }),
    original("o-open", "open", 5, "2042-01-12", "", 10000),
    at("paid", "sponsorship", "2042-01-10", { Amount: 5000 }),
    at("paid-in", "payment", "2042-01-20", { Amount: 5000, Reference: "paid" }),
    original("o-paid", "paid", 6, "2042-01-12", "", 5000),
    at("never", "sponsorship", "2042-01-10", { Amount: 3000 }),
    at("withdrawn", "sponsorship", "2042-01-10", { Amount: 3000, Fields: { pledge: "Zurückgezogen" } }),
    original("o-withdrawn", "withdrawn", 7, "2042-01-12", "", 3000),
    at("recent", "sponsorship", "2042-03-01", { Amount: 2000 }),
    original("o-recent", "recent", 8, "2042-03-01", "", 2000),
  ];
  const open = remindableClaims(rows);
  assert.deepEqual(open.map((c) => [c.claim.ID, c.outstanding, c.invoice.number]), [["open", 6000, 5], ["recent", 2000, 8]]);
  assert.deepEqual(overdueClaims(rows, "2042-03-10").map((c) => c.claim.ID), ["open"]);
  // The due day agreed with the sponsor decides, earlier or later than the 30
  // days an invoice without one has; it is overdue from the day after.
  const agreed = (id, due) => rows.map((r) => (r.ID === id ? { ...r, Data: { ...r.Data, Fields: { due } } } : r));
  const overdue = (list, day) => overdueClaims(list, day).map((c) => [c.claim.ID, c.due]);
  assert.deepEqual(overdue(rows, "2042-02-11"), []);
  assert.deepEqual(overdue(rows, "2042-02-12"), [["open", "2042-02-11"]]);
  assert.deepEqual(overdue(agreed("recent", "2042-03-08"), "2042-03-08"), [["open", "2042-02-11"]]);
  assert.deepEqual(overdue(agreed("recent", "2042-03-08"), "2042-03-09"), [["open", "2042-02-11"], ["recent", "2042-03-08"]]);
  assert.deepEqual(overdue(agreed("open", "2042-05-01"), "2042-04-10"), [["recent", "2042-03-31"]]);
  // A reminder within the last 30 days holds the invoice back until they pass.
  const reminded = [...rows, original("r-open", "open", 9, "2042-03-01", "reminder")];
  assert.equal(remindableClaims(reminded)[0].reminder.number, 9);
  assert.equal(currentOriginal(reminded, "open").number, 5);
  assert.deepEqual(overdueClaims(reminded, "2042-03-10"), []);
  assert.deepEqual(overdueClaims(reminded, "2042-03-31").map((c) => c.claim.ID), []);
  assert.deepEqual(overdueClaims(reminded, "2042-04-01").map((c) => c.claim.ID), ["open", "recent"]);
  // Each claim says whether it still agrees with its invoice: an invoice's
  // archive names the amount it asked for, and one that does not agrees.
  const { invoiceAgrees, invoicedCents } = await import("../web/documents.js");
  const { remindAgain } = await import("../web/sponsorship.js");
  assert.ok(open.every((c) => c.agrees));
  const asked = original("o-open", "open", 5, "2042-01-12");
  asked.Data.Note = JSON.stringify({ profile: "invoice_transfer_a4", context: { "invoice.total_cents": 8000 } });
  const changed = [...rows.filter((r) => r.ID !== "o-open"), asked];
  assert.equal(invoicedCents(currentOriginal(changed, "open")), 8000);
  assert.deepEqual(remindableClaims(changed).map((c) => [c.claim.ID, c.agrees]), [["open", false], ["recent", true]]);
  assert.deepEqual(overdueClaims(changed, "2042-03-10").map((c) => [c.claim.ID, c.agrees]), [["open", false]]);
  assert.equal(invoiceAgrees(currentOriginal(changed, "open"), 8000), true);
  // An invoice whose archive names no amount agrees with none.
  assert.equal(invoiceAgrees(null, 1), false);
  const unnamed = [...rows.filter((r) => r.ID !== "o-open"), original("o-open", "open", 5, "2042-01-12")];
  assert.equal(invoicedCents(currentOriginal(unnamed, "open")), null);
  assert.deepEqual(remindableClaims(unnamed).map((c) => [c.claim.ID, c.agrees, c.invoiced]), [["open", false, null], ["recent", true, 2000]]);
  // A reminder is sent again once 30 days have passed since the one in force.
  assert.deepEqual([remindAgain(null, "2042-03-10"), remindAgain({ date: "2042-03-01" }, "2042-03-31"), remindAgain({ date: "2042-03-01" }, "2042-04-01")], [true, false, true]);
  const again = [...reminded, original("r-open-2", "open", 10, "2042-04-02", "reminder")];
  again.at(-1).Data.Fields.round = "2";
  assert.equal(remindableClaims(again)[0].reminder.number, 10);
  assert.deepEqual(overdueClaims(again, "2042-04-10").map((c) => c.claim.ID), ["recent"]);
  // Another device's lower number block does not put the earlier round back in force.
  again.at(-1).Data.Number = 3;
  assert.equal(remindableClaims(again)[0].reminder.number, 3);
  assert.deepEqual(overdueClaims(again, "2042-04-10").map((c) => c.claim.ID), ["recent"]);
  // The reminder lists as its own document with the amount open when it was written.
  const letter = original("r-open", "open", 9, "2042-03-01", "reminder");
  letter.Data.Note = JSON.stringify({ profile: "payment_reminder_a4", openCents: 6000 });
  const listed = issuedOriginals([...rows, letter]);
  const item = listed.find((i) => i.number === 9);
  assert.deepEqual([item.profile, item.name, item.amount, item.series], [13, "Payment reminder", 6000, "reminder"]);
  assert.deepEqual(documentRequest("reminder", { sponsorship: "open" }, rows).subject, "open");
  assert.match(documentRequest("reminder", { sponsorship: "open" }, rows).date, /^\d{4}-\d{2}-\d{2}$/);
});

test("the LFK form prints the place before the date, or the date alone when the place does not fit", async () => {
  const { PDFDocument } = await import("pdf-lib");
  const { background, fillBackground } = await import("../web/lfk.js");
  const form = await PDFDocument.create(),
    page = form.addPage([419.528, 297.638]);
  page.drawRectangle({ x: 10, y: 10, width: 399, height: 277, borderWidth: 1 });
  for (const [i, name] of [
    "Spendenbetrag", "Belegnummer", "Genaue Anschrift der Feuerwehr",
    "Name und Anschrift des Spenders", "Geburtsdatum des Spenders", "Ort un Datum der Ausstellung",
  ].entries())
    form.getForm().createTextField(name).addToPage(page, { x: 20, y: 250 - i * 40, width: 200, height: 20 });
  const stored = Buffer.from(await (await background(new Blob([await form.save()]))).arrayBuffer()).toString("base64");
  const printed = async (place) => {
    const pdf = await fillBackground(stored, ["€ 10,00", "Entwurf", "Musterwehr", "Max Muster", "", [place + ", 01.06.2026", "01.06.2026"]]);
    // The page's content streams, inflated: pdf-lib compresses what it draws.
    const raw = Buffer.from(await pdf.arrayBuffer()).toString("latin1");
    const { unzlibSync } = await import("fflate");
    let text = "";
    for (const m of raw.matchAll(/stream\r?\n/g)) {
      const start = m.index + m[0].length;
      try {
        text += Buffer.from(unzlibSync(Buffer.from(raw.slice(start, raw.indexOf("endstream", start)), "latin1"))).toString("latin1");
      } catch {
        // An image or a stream that is not compressed.
      }
    }
    return text;
  };
  // pdf-lib writes the text as hex; the place is found by its letters.
  const hex = (text) => Buffer.from(text, "latin1").toString("hex").toUpperCase();
  assert.ok((await printed("Musterort")).includes(hex("Musterort, 01.06.2026")));
  const long = await printed("Ein sehr langer Ortsname, der niemals in das Feld der Ausstellung passt");
  assert.ok(long.includes(hex("01.06.2026")) && !long.includes(hex("Ein sehr")));
  // A place the font cannot print gives way to the date too.
  const unprintable = await printed("Łódź");
  // "ód" encodes in the font, so a place printed without the "ł" would show it.
  assert.ok(unprintable.includes(hex("01.06.2026")) && !unprintable.includes(hex("ód")));
  await assert.rejects(
    fillBackground(stored, ["€ 10,00", "Entwurf", "Musterwehr", "Max Muster", "", ["x".repeat(200)]]),
    /does not fit the LFK field/,
  );
});
