import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { checkedFigures, rules } from "../web/balances.js";

// Every kind of entry that moves money or a balance, once. All invented.
let order = 0;
const entry = (Kind, Amount, more = {}) => ({ ID: Kind + (more.Label || ""), Kind, Device: "", Revision: 1, Data: { Label: Kind, Date: "2042-05-02", Amount, Method: "Bar", BalanceOrder: ++order, ...more } });
const invoice = entry("sponsorship", 40000, { Label: "Invoice", Fields: { pledge: "Bestätigt" } });
const entries = [
  entry("opening", 100000, { Date: "2042-01-01" }), entry("income", 30000), entry("expense", 4000), entry("bill", 2500), entry("refund", 700),
  entry("donation", 5000), entry("deposit", 1100), entry("deposit-return", 300), entry("transfer", 9000, { To: "bank" }), entry("outlay", 1300),
  entry("reimbursement", 1300), entry("card", 8000), entry("fee", 90), entry("payout", 7900), entry("cashback", 200), entry("presale", 6000),
  entry("supply", 5000), entry("skim", 3000), entry("return", 5000), invoice, entry("payment", 15000, { Reference: invoice.ID }), entry("price", 420),
  { ID: "receipt", Kind: "attachment", Data: { Label: "Receipt", Date: "2042-05-02", Reference: "income" } },
  { ID: "letter", Kind: "original", Data: { Label: "Letter", Date: "2042-05-02" } },
  { ID: "person", Kind: "contact", Data: { Label: "Mira Beispiel", Date: "2042-05-02" } },
];
const { opening, balance } = checkedFigures({ General: true, Accounts: false }, entries);
const counted = [...entries, entry("actual", balance, { Date: "2042-12-31" })];

// Every night, and after each update, BONFIRE compares these figures of the real books with those it noted before. A
// release that calculates one of them differently finds a difference, and nobody can book until an administrator looked
// at it. If one of these tests fails and the change is intended, raise the number of its rule in web/balances.js (for
// "result" eventResultRule in server/book_figures.go), and note the new figure here with its new number.
test("the figures of a fixed book stay as they are, or say that they follow another rule", () => {
  // Income less the refund; a bill counts once it is paid, an outlay when somebody advanced it; what the card provider still owes is in the balance.
  const cashbook = { bookings: [1, 20], receipts: [1, 1], documents: [1, 1], opening: [1, 100000], income: [1, 63300], expenses: [1, 5390], balance: [1, 158710], counted: [1, 158710] };
  assert.deepEqual(Object.fromEntries(Object.entries(checkedFigures({ General: true, Accounts: false }, counted)).map(([figure, n]) => [figure, [rules[figure], n]])), cashbook);
  // An event without an opening balance starts at zero.
  const event = checkedFigures({ General: false, Accounts: false }, entries.slice(1));
  assert.deepEqual([rules.opening, event.opening, rules.balance, event.balance, rules.counted, event.counted], [1, 0, 1, balance - opening, 1, null]);
});

test("what is still open has no figure", () => {
  const book = { General: true, Accounts: false }, none = checkedFigures(book, []);
  assert.deepEqual([none.bookings, none.opening, none.income, none.counted], [0, null, 0, null]);
  const twice = checkedFigures(book, [...entries, entry("opening", 1, { Label: "Second", Date: "2042-01-01" })]);
  assert.deepEqual([twice.opening, twice.balance, twice.income], [null, null, 63300]);
});

test("the server's program gives the same figures", () => {
  const books = [{ General: true, Accounts: false, Rows: counted, Approved: null }, { General: false, Accounts: false, Rows: entries.slice(1), Approved: { Accounts: false, Rows: entries.slice(2) } }];
  const answer = JSON.parse(execFileSync(process.execPath, ["web/book-figures.js"], { input: JSON.stringify(books), env: { TZ: "Europe/Vienna" } }));
  assert.deepEqual(answer, {
    Rules: rules,
    Books: [
      { Figures: checkedFigures({ General: true, Accounts: false }, counted), Approved: null },
      { Figures: checkedFigures({ General: false, Accounts: false }, entries.slice(1)), Approved: checkedFigures({ General: false, Accounts: false }, entries.slice(2)) },
    ],
  });
});
