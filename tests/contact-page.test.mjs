// What the contacts page works out from the bookings of all years: whose they
// are, what is open of them, and what can be done next.
import test from "node:test";
import assert from "node:assert/strict";
import { contactBook, contactBookings, contactHead, contactLines, contactsFound, nextInvoice, nextThanks } from "../web/contact-page.js";

const row = (ID, Kind, Data = {}, more = {}) => ({ ID, Kind, ...more, Data: { Date: "2041-01-01", Label: ID, ...Data } });
const space = (ID, YearName, Entries, more = {}) => ({ ID, Name: "Cashbook", General: true, Closed: false, Year: "y" + YearName, YearName, Entries, ...more });
const contacts = [
  row("firm", "contact", { Label: "Example Works", Address: "Yard 1\n1111 Exampleton", Category: "Traders", Fields: { email: "works@example.invalid" } }),
  row("old", "contact", { Label: "Example Works Ltd", Retired: true, Fields: { mergedInto: "firm" } }),
  row("giver", "contact", { Label: "Erika Example", Fields: { distinct: "the elder" } }),
];
const plain = (html) => html.replace(/<svg.*?<\/svg>/g, "").replace(/<[^>]+>/g, " ").replace(/[\s\u00a0]+/g, " ").trim();

test("bookings of every year are put to their contact, and what settles them is counted, not listed", () => {
  const book = contactBook([
    space("late", "2042", [
      row("banner", "sponsorship", { Amount: 40000, Contact: "firm", Date: "2042-05-01" }),
      row("part", "payment", { Amount: 15000, Reference: "banner", Date: "2042-06-01" }),
      row("hoses", "bill", { Amount: 9000, Contact: "firm", Date: "2042-02-01", Fields: { due: "2042-03-01" } }),
      row("paid", "expense", { Amount: 4000, Date: "2042-02-20", Fields: { bill: "hoses" } }),
      row("lent", "outlay", { Amount: 3000, Contact: "giver" }),
      row("back", "reimbursement", { Amount: 3000, Allocations: { lent: 3000 }, Date: "2042-03-03" }),
    ]),
    space("early", "2041", [
      // Named by a contact merged since, and by its name as typed.
      row("logo", "sponsorship", { Amount: 10000, Contact: "old" }),
      row("whole", "payment", { Amount: 10000, Reference: "logo", Date: "2041-04-04" }),
      row("nails", "expense", { Amount: 1200, Fields: { issuer: " example  WORKS " } }),
      row("gone", "sponsorship", { Amount: 99000, Contact: "firm", Fields: { pledge: "Zurückgezogen" } }),
      row("gift", "donation", { Amount: 5000, Contact: "giver" }),
      row("someone", "expense", { Amount: 100, Fields: { issuer: "Nobody known" } }),
    ]),
  ], contacts);
  const firm = book.get("firm"), giver = book.get("giver"), told = (items) => items.map((i) => [i.row.ID, i.open, i.settled]);
  assert.deepEqual(told(firm.claims), [["banner", 25000, "2042-06-01"], ["gone", 0, ""], ["logo", 0, "2041-04-04"]]);
  assert.deepEqual([told(firm.bills), told(firm.others), firm.due, firm.owed], [[["hoses", 5000, "2042-02-20"]], [["nails", 0, ""]], 25000, 5000]);
  assert.deepEqual([told(giver.donations), told(giver.others), giver.due, giver.owed], [[["gift", 0, ""]], [["lent", 0, "2042-03-03"]], 0, 0]);
  assert.deepEqual(book.get("old"), { claims: [], donations: [], bills: [], others: [], due: 0, owed: 0 });
  // A withdrawn pledge is listed and counts for nothing; the first year is that of the oldest that counts.
  const page = plain(contactBookings(firm, true));
  assert.match(page, /^Pledged since \S*2041\S* € 500,00 Paid € 250,00 Outstanding € 250,00 To pay € 50,00 Sponsorship /);
  assert.match(page, /2042 banner 01\/05\/2042 € 400,00 € 250,00 open € 150,00 paid · no invoice yet /);
  assert.match(page, /gone 01\/01\/2041 € 990,00 withdrawn /);
  assert.match(page, /logo 01\/01\/2041 € 100,00 paid 04\/04\/2041 /);
  assert.match(page, /Incoming invoices .* hoses 01\/02\/2042 € 90,00 € 50,00 to pay € 40,00 paid · Due 01\/03\/2042 /);
  assert.match(page, /Other bookings .* nails 01\/01\/2041 € 12,00 Expense No donations\. /);
  assert.match(plain(contactBookings(giver, false)), /^Donated since \S*2041\S* € 50,00 Donations .* no receipt issued Other bookings .* Personal advance No sponsorships and no incoming invoices\.$/);
  assert.equal(plain(contactBookings(book.get("old"), true)), "Nothing is recorded for this contact yet.");
});

test("the next invoice is the oldest still open without one, and thanks go to what was received", () => {
  const original = (ID, Reference, more = {}) => row(ID, "original", { Reference, Number: 7, ...more });
  const claim = (ID, Date, more = {}) => row(ID, "sponsorship", { Amount: 1000, Contact: "firm", Date, ...more });
  const paid = (Reference) => row("pays-" + Reference, "payment", { Amount: 1000, Reference });
  const known = (rows, more) => contactBook([space("s", "2041", rows, more)], contacts).get("firm");
  const next = (pick, rows, more) => pick(known(rows, more))?.row.ID;
  const claims = [claim("a", "2041-01-01"), claim("b", "2041-02-01"), claim("c", "2041-03-01")];
  assert.equal(next(nextInvoice, claims), "a");
  assert.equal(next(nextInvoice, [...claims, original("o", "a"), paid("b")]), "c");
  // One paid in cash gets its invoice with the payment, a closed workspace issues none.
  assert.equal(next(nextInvoice, [claim("a", "2041-01-01", { Fields: { settlement: "cash" } })]), undefined);
  assert.equal(next(nextInvoice, claims, { Closed: true }), undefined);
  // The invoice that came with a payment is the pledge's too; a payment confirmation is no invoice.
  const part = row("part", "payment", { Amount: 400, Reference: "a" });
  assert.equal(next(nextInvoice, [claims[0], part, original("o", "part", { Fields: { series: "confirmation" } })]), "a");
  assert.equal(next(nextInvoice, [claims[0], part, original("o", "part")]), undefined);
  assert.match(plain(contactBookings(known([claims[0], part, original("o", "part")]), true)), /€ 6,00 open € 4,00 paid · Invoice No\. 7 /);
  assert.equal(next(nextThanks, claims), undefined);
  assert.equal(next(nextThanks, [...claims, paid("a"), paid("b")]), "b");
  const gift = (more) => row("gift", "donation", { Amount: 500, Contact: "firm", Date: "2041-05-05" }, more);
  assert.equal(next(nextThanks, [...claims, paid("a"), gift()]), "gift");
  // An income called a donation is listed as one. No document thanks for it.
  const income = row("income", "income", { Amount: 300, Contact: "firm", Label: "Spende", Date: "2041-06-06" });
  assert.equal(next(nextThanks, [...claims, paid("a"), income]), "a");
  assert.match(plain(contactBookings(known([income]), true)), /^Donated since \S*2041\S* € 3,00 Donations .* Spende 06\/06\/2041 € 3,00 booked as income No sponsorships and no incoming invoices\.$/);
  // The letter reads its recipient from the booking: a donor assigned later is not in it.
  assert.equal(next(nextThanks, [...claims, paid("a"), gift({ Donor: true })]), "a");
  const buttons = (issues) => contactBookings(known([...claims, paid("a")]), issues).match(/data-contact-act="\w+" data-booking="\w+"/g);
  assert.deepEqual([buttons(true), buttons(false)], [['data-contact-act="invoice" data-booking="b"', 'data-contact-act="letter" data-booking="a"'], null]);
  assert.match(plain(contactBookings(known([claims[0], original("o", "a")]), true)), /open Invoice No\. 7 /);
});

test("the list has the contacts in use by name, with what is open, and folds the archived ones", () => {
  const book = contactBook([space("s", "2041", [
    row("banner", "sponsorship", { Amount: 40000, Contact: "firm" }),
    row("hoses", "bill", { Amount: 9000, Contact: "firm" }),
  ])], contacts);
  const html = contactLines(contacts, book, "firm");
  assert.equal(plain(html), "Erika Example the elder Address missing Example Works 1111 Exampleton € 400,00 open € 90,00 to pay Archived (1) Example Works Ltd");
  assert.match(html, /data-contact="firm" aria-current="true"/);
  assert.match(html, /<details class="contact-archive"><summary>/);
  assert.match(contactLines(contacts, null, "old"), /<details class="contact-archive" open>/);
  // Before the answer has come the list stands without figures.
  assert.ok(!contactLines(contacts, null, "").includes("€"));
  const found = (query) => [...contactsFound(contacts, query)];
  assert.deepEqual([found("exampleton"), found("traders 1111"), found("elder erika"), found("works@"), found("111"), found("ltd")], [["firm"], ["firm"], ["giver"], ["firm"], [], ["old"]]);
});

test("the head says who a contact is and where a merged one went", () => {
  assert.equal(plain(contactHead(contacts[0], "")), "Example Works Yard 1, 1111 Exampleton · works@example.invalid · Traders");
  assert.equal(plain(contactHead(contacts[1], "", contacts[0])), "Example Works Ltd Archived · merged into Example Works");
  assert.match(contactHead(contacts[1], "", contacts[0]), /data-contact="firm"/);
  // What the user typed is never read as markup.
  assert.ok(!contactHead(row("x", "contact", { Label: "<img src=x>", Address: "<b>1</b>", Category: "<i>" }), "").match(/<(img|b|i)\b/));
});

test("of a long table the latest ten show, the others on request", () => {
  const many = Array.from({ length: 12 }, (_, i) => row("fuel-" + i, "expense", { Amount: 100, Contact: "firm", Date: "2041-01-" + String(i + 1).padStart(2, "0") }));
  const html = contactBookings(contactBook([space("s", "2041", many)], contacts).get("firm"), true);
  assert.equal(html.match(/<tr hidden>/g).length, 2);
  assert.ok(html.indexOf("fuel-11") < html.indexOf("<tr hidden>") && html.indexOf("fuel-1<") > html.indexOf("<tr hidden>"));
  assert.match(html, /data-contact-all>Show all 12 entries</);
});
