// The check of the cash: what the accounts held on a day beside the bookings
// of that day. Every name and amount here is invented.
import assert from "node:assert/strict";
import test from "node:test";
import { causes } from "../web/balance-causes.js";
import { bookOn, checked as compared, checkedBalances } from "../web/balance-check.js";
import { enteredTwice, likelyDuplicates } from "../web/domain.js";
import { sourceText } from "../web/i18n.js";

const row = (Kind, Date, Amount, PostingOrder = 0) => ({ ID: Kind + Date + Amount, Kind, Data: { Label: Kind, Date, Amount, PostingOrder: String(PostingOrder) } });
const day = "2043-06-15";
const books = [
  row("opening", "2043-01-01", 100000, 1),
  row("income", "2043-03-01", 20000, 2),
  row("bill", "2043-05-01", 99999, 3),
  row("expense", day, 5000, 4),
];
// Without the entries themselves, whose number says enough here.
const checked = (...of) => Object.fromEntries(Object.entries(compared(...of)).filter(([key]) => key !== "compared"));
const check = (...amounts) => ({ Day: day, Order: "10", Accounts: amounts.map((Amount, i) => ({ ID: "a" + i, Name: "Account " + i, Amount })) });
const plain = (html) => [...html.matchAll(/(?:^|>)([^<]+)/g)].map(([, part]) => sourceText({ nodeType: 3, data: part }).replaceAll("\u00a0", " ").trim()).filter(Boolean).join(" | ");

test("the book balance of a day counts the bookings up to it, however entered", () => {
  assert.deepEqual(["2043-02-28", "2043-06-14", day, "2043-12-31"].map((d) => bookOn(books, d)), [100000, 120000, 115000, 115000]);
  assert.equal(bookOn(books.slice(1), day), null);
});

test("a check compares the sum of the accounts with the bookings entered before it", () => {
  assert.deepEqual(checked(check(100000, 15000), books), { held: 115000, book: 115000, difference: 0, since: 0 });
  assert.deepEqual(checked(check(100000, 14000), books), { held: 114000, book: 115000, difference: -1000, since: 0 });
  // Without an opening balance there is no book balance to compare with.
  assert.deepEqual(checked(check(1), books.slice(1)), { held: 1, book: null, difference: null, since: 0 });
  const late = [row("expense", "2043-04-02", 300, 12), row("expense", "2043-04-03", 200, 13)];
  for (const held of [0, 15000, -300]) assert.deepEqual(checked(check(held), [...books.slice(1), ...late]), { held, book: null, difference: null, since: 0 });
});

test("a booking entered later settles a difference, and a new one makes none", () => {
  const missing = row("expense", day, 1000, 11), earlier = row("expense", "2043-04-01", 1000, 12), next = row("income", "2043-06-16", 7000, 13);
  // The one that was missing, entered with the day of the check or an earlier one.
  assert.deepEqual(checked(check(114000), [...books, missing]), { held: 114000, book: 114000, difference: 0, since: 0 });
  assert.deepEqual(checked(check(114000), [...books, earlier]), { held: 114000, book: 114000, difference: 0, since: 0 });
  // Of two that were missing, the first leaves the rest of the difference.
  assert.deepEqual(checked(check(113000), [...books, earlier]), { held: 113000, book: 114000, difference: -1000, since: 0 });
  assert.deepEqual(checked(check(113000), [...books, earlier, missing]), { held: 113000, book: 113000, difference: 0, since: 0 });
  // The same ones after a check that agreed are new, whatever day they state.
  assert.deepEqual(checked(check(115000), [...books, missing, earlier, next]), { held: 115000, book: 115000, difference: 0, since: 3 });
  // One of the same day that does not settle the difference is new as well.
  assert.deepEqual(checked(check(114500), [...books, missing, next]), { held: 114500, book: 115000, difference: -500, since: 2 });
  // Once settled it stays so: what follows is new, of the same day or an earlier one.
  const more = row("expense", day, 300, 13), older = row("expense", "2043-05-02", 300, 14), settled = { held: 114000, book: 114000, difference: 0 };
  const half = [row("expense", "2043-05-02", 400, 13), row("expense", "2043-05-03", 600, 14)], unpaid = row("bill", "2043-05-20", 99999, 11);
  for (const [entered, since] of [[[missing, more], 1], [[earlier, older], 1], [[missing, more, older, next], 3], [[row("expense", day, 300, 11), earlier], 1], [[missing, ...half], 2], [[unpaid, earlier, older], 1]]) {
    assert.deepEqual(checked(check(114000), [...books, ...entered]), { ...settled, since });
    assert.deepEqual(checked(check(114000), [...entered, ...books].reverse()), { ...settled, since });
  }
  // A booking corrected or deleted after the check changes what it is compared with.
  assert.deepEqual(checked(check(115000), books.slice(0, -1)), { held: 115000, book: 120000, difference: -5000, since: 0 });
  // An opening balance entered anew is no booking since.
  const anew = [row("opening", "2043-01-01", 100000, 15), ...books.slice(1)];
  assert.deepEqual(checked(check(115000), anew), { held: 115000, book: 115000, difference: 0, since: 0 });
  assert.deepEqual(checked(check(115000), [...anew, next]), { held: 115000, book: 115000, difference: 0, since: 1 });
});

test("many bookings entered after a check do not hold the overview up", () => {
  const late = Array.from({ length: 4000 }, (_, i) => row("expense", "2043-04-01", 2, 20 + i)), start = performance.now();
  assert.deepEqual(checked(check(1), [...books, ...late]), { held: 1, book: 107000, difference: -106999, since: 0 });
  assert.ok(performance.now() - start < 1000);
});

test("the overview names the accounts, and what the check found", () => {
  const Accounts = check(0, 0).Accounts;
  const card = (Check, rows = books, more = {}) => plain(checkedBalances({ Accounts, Check }, rows, { opening: 100000, mayCheck: true, ...more }));
  // Nothing is offered without accounts or without an opening balance.
  assert.equal(plain(checkedBalances({ Accounts: [], Check: null }, books, { opening: 100000, mayCheck: true })), "Opening balance | € 1.000,00");
  assert.equal(card(null), "Opening balance | € 1.000,00 | Check the cash");
  assert.equal(card(null, books, { mayCheck: false }), "Opening balance | € 1.000,00");
  assert.equal(card(null, books.slice(1), { opening: null }), "Opening balance | Pending");
  assert.equal(card(check(100000, 15000)), "Account 0 | € 1.000,00 | Account 1 | € 150,00 | Total | € 1.150,00 | Matches the book balance | checked on 15/06/2043 | Check the cash again");
  assert.equal(card(check(100000, 16000), [...books, row("income", "2043-06-16", 1)], { waiting: 5000 }),
    "Account 0 | € 1.000,00 | Account 1 | € 160,00 | Total | € 1.160,00 | € 10,00 more than the book balance | checked on 15/06/2043 | 1 booking since | book balance then € 1.150,00 | " +
    "If a booking is missing, the difference is settled once it is entered with its date. | Open events still hold € 50,00 that is not part of the book balance. | " +
    "No entry explains just this amount; several things at once may. Checked: | open receivables | , | entered twice | , | expenses of this amount | , | digits swapped | , | income instead of expense | . | Check the cash again");
  assert.match(card(check(1), [...books, row("income", "2043-06-16", 1), row("income", "2043-06-17", 1)]), /€ 1\.149,99 less than the book balance .* 2 bookings since/);
});

// One entry, of any kind, with an ID of its own.
let last = 0;
const entry = (Kind, Label, Amount, Date = "2043-04-10", more = {}) => ({ ID: "e" + ++last, Kind, Data: { Label, Date, Amount, PostingOrder: String(last), ...more } });
const found = (rows, difference, booked = rows) => Object.fromEntries(causes(rows, booked, difference, day).map(([why, list]) => [why, list.map(({ row: r, amount, other }) => [r.Data.Label, amount, ...(other == null ? [] : [other.Data?.Label ?? other])].join(" "))]));
// The reasons with a hit only.
const fitting = (...of) => Object.fromEntries(Object.entries(found(...of)).filter(([, list]) => list.length));

test("less cash than booked: what would explain just that amount", () => {
  const bill = entry("bill", "Radio service", 21500), rows = [
    entry("opening", "Opening balance", 21500), bill, entry("income", "Membership fees", 21500), entry("expense", "Fuel", 21500), entry("income", "Collection", 20000),
  ];
  assert.deepEqual(found(rows, -21500), { bill: ["Radio service 21500"], twice: [], income: ["Membership fees 21500"], digits: [], asIncome: [] });
  // Paid in part, it is what is still open that counts; paid in full, withdrawn or of a later day it explains nothing.
  const part = entry("expense", "Radio service, first half", 10000, "2043-04-12", { Fields: { bill: bill.ID } });
  assert.deepEqual(fitting([...rows, part], -11500), { bill: ["Radio service 11500"] });
  assert.deepEqual(fitting([...rows, part], -21500), { income: ["Membership fees 21500"] });
  for (const more of [{ Retired: true }, { Date: "2043-06-16" }]) assert.deepEqual(found([{ ...bill, Data: { ...bill.Data, ...more } }], -21500).bill, []);
  // One day more or less decides, the day of the check included.
  assert.deepEqual(found([entry("bill", "Paint", 700, day)], -700).bill, ["Paint 700"]);
  // An expense typed in as income takes twice its amount from the cash.
  assert.deepEqual(fitting([...rows, entry("income", "Tyres", 10750)], -21500), { bill: ["Radio service 21500"], income: ["Membership fees 21500"], asIncome: ["Tyres 10750"] });
});

test("more cash than booked: the same the other way round", () => {
  const claim = entry("sponsorship", "Banner", 21500, "2043-04-01", { Fields: {} }), rows = [claim, entry("expense", "Fuel", 21500), entry("income", "Collection", 21500), entry("expense", "Raffle", 10750), entry("bill", "Radio service", 21500)];
  assert.deepEqual(found(rows, 21500), { claim: ["Banner 21500"], twice: [], expense: ["Fuel 21500"], digits: [], asExpense: ["Raffle 10750"] });
  const paid = entry("payment", "Banner, first half", 11500, "2043-04-05", { Reference: claim.ID });
  assert.deepEqual(found([...rows, paid], 10000).claim, ["Banner 10000"]);
  assert.deepEqual(found([...rows, paid], 21500).claim, []);
  for (const more of [{ Retired: true }, { Date: "2043-06-16" }, { Fields: { pledge: "Zurückgezogen" } }]) assert.deepEqual(found([{ ...claim, Data: { ...claim.Data, ...more } }], 21500).claim, []);
});

test("of several that fit the newest come first", () => {
  const dates = ["2043-02-01", "2043-05-01", "2043-03-01", "2043-04-01"], inOrder = [...dates].sort().reverse().map((date) => date + " 700");
  assert.deepEqual(found(dates.map((date) => entry("bill", date, 700, date)), -700).bill, inOrder);
  assert.deepEqual(found(dates.map((date) => entry("sponsorship", date, 700, date, { Fields: {} })), 700).claim, inOrder);
  assert.deepEqual(found(dates.map((date) => entry("income", date, 700, date)), -700).income, inOrder);
});

test("a booking entered twice stands there once, not as two of that amount", () => {
  const first = entry("expense", "Oil  change", 6930, "2043-05-03"), second = entry("expense", "oil change", 6930, "2043-05-05"), other = entry("expense", "Tickets", 6930, "2043-05-04");
  assert.deepEqual(fitting([second, other, first], 6930), { twice: ["oil change 6930 Oil  change"], expense: ["Tickets 6930"] });
  // More in the books than in the cash: income entered twice. Less: an expense.
  assert.deepEqual(fitting([first, second], -6930), {});
  const gifts = [entry("donation", "Donation", 5000, "2043-05-01", { Contact: "c1" }), entry("donation", "Thanks", 5000, "2043-05-01", { Contact: "c1" }), entry("income", "Donation", 5000, "2043-05-01")];
  assert.deepEqual(fitting(gifts, -5000), { twice: ["Thanks 5000 Donation"], income: ["Donation 5000"] });
  // Four days apart they are two, as when a booking is entered; three days apart they are not.
  assert.deepEqual(fitting([first, entry("expense", "Oil change", 6930, "2043-05-07")], 6930), { expense: ["Oil change 6930", "Oil  change 6930"] });
  assert.deepEqual(fitting([first, entry("expense", "Oil change", 6930, "2043-05-06")], 6930), { twice: ["Oil change 6930 Oil  change"] });
});

test("the whole list is searched for duplicates as one booking is while it is entered", () => {
  // Always the same mixture of days, words, contacts and kinds.
  const words = ["Fee", "fee ", "Fuel", ""], rows = Array.from({ length: 160 }, (_, i) => entry(i % 5 ? "expense" : "income", words[(i * 7) % 4], 100 * (1 + (i % 2)), "2043-05-" + String(1 + ((i * 11) % 28)).padStart(2, "0"), i % 3 ? {} : { Contact: "c" + ((i * 5) % 4) }));
  const twice = enteredTwice(rows), before = (a, b) => a.Data.Date < b.Data.Date || (a.Data.Date === b.Data.Date && Number(a.Data.PostingOrder) < Number(b.Data.PostingOrder));
  for (const r of rows) assert.equal(twice.has(r), likelyDuplicates(rows, r).some((one) => before(one, r)), JSON.stringify(r));
  for (const [r, one] of twice) assert.ok(before(one, r) && likelyDuplicates(rows, r).includes(one));
  assert.ok(twice.size > 20 && twice.size < 140, String(twice.size));
});

test("two digits typed the wrong way round are named with the amount they were meant to be", () => {
  const rows = [entry("expense", "Fuel", 6930), entry("income", "Collection", 45120), entry("expense", "Stamps", 990), entry("expense", "Rent", 100500)];
  // 69,30 was 96,30: 27 euros less in the cash. 451,20 was 415,20: 36 less.
  assert.deepEqual(fitting(rows, -2700), { digits: ["Fuel 6930 9630"] });
  assert.deepEqual(fitting(rows, -3600), { digits: ["Collection 45120 41520"] });
  assert.deepEqual(fitting(rows, 2700), {});
  // Across the comma too: 451,20 was 452,10.
  assert.deepEqual(fitting(rows, 90), { digits: ["Collection 45120 45210"] });
  // Only neighbours: 39,60 is no such slip of 69,30, though the difference is a multiple of nine as well.
  assert.deepEqual(fitting(rows, 6930 - 3960), {});
  // An amount never begins with a zero.
  assert.deepEqual(fitting(rows, 100500 - 10500), {});
});

test("only what the compared balance holds is searched, however much there is", () => {
  const known = entry("income", "Membership fees", 700), later = entry("income", "Membership fees", 700, "2043-06-20");
  assert.deepEqual(fitting([known, later], -700, [known]), { income: ["Membership fees 700"] });
  // Of one day, the one entered last comes first.
  assert.deepEqual(fitting([known, entry("income", "Collection", 700)], -700), { income: ["Collection 700", "Membership fees 700"] });
  assert.deepEqual(fitting([later], -700, []), {});
  assert.deepEqual(fitting([{ ...known, Data: { ...known.Data, Retired: true } }], -700), {});
  const many = Array.from({ length: 4000 }, (_, i) => entry("income", "Fee " + (i % 3 ? i : "of a member"), 900, day)), start = performance.now();
  assert.equal(causes(many, many, -900, day).reduce((n, [, list]) => n + list.length, 0) > 3990, true);
  assert.ok(performance.now() - start < 1000);
});

test("the overview lists what fits, with the way to it", () => {
  const Accounts = check(0, 0).Accounts, bill = entry("bill", "Radio <service>", 2000, "2043-05-02"), claim = entry("sponsorship", "Banner", 2000, "2043-05-02", { Fields: {} }), fuel = entry("expense", "Fuel", 2000);
  const card = (held, rows, more = {}) => checkedBalances({ Accounts, Check: { ...check(held), Order: String(last) } }, [...books, ...rows], { opening: 100000, mayCheck: true, ...more });
  const less = card(113000, [bill]);
  assert.match(plain(less), /Look here \| Radio &lt;service&gt; \| · 02\/05\/2043 · € 20,00 \| Open invoice of just this amount\. Already paid, but not entered here yet\? \| Pay \| Also checked, without a hit: \| entered twice \| , \| income of this amount/);
  // Its payment starts with the day of the check.
  assert.ok(less.includes('data-pay-bill="' + bill.ID + '" data-day="' + day + '"') && less.includes("Radio &lt;service&gt;") && !less.includes("<service>"));
  // Where nothing can be entered, it opens instead.
  assert.match(card(113000, [bill], { mayBook: false }), new RegExp('data-show-booking="' + bill.ID + '" aria[^>]*>Open entry<'));
  const more = card(115000, [claim, fuel]);
  assert.ok(more.includes('data-pay-claim="' + claim.ID + '" data-day="' + day + '"') && more.includes('data-show-booking="' + fuel.ID + '" aria'));
  // Of many that fit the newest three stand there, and how many more there are.
  const fees = (n) => Array.from({ length: n }, (_, i) => entry("income", "Fee " + i, 1500, "2043-05-1" + i));
  const listed = (n) => plain(card(115000 + n * 1500 - 1500, fees(n)));
  assert.match(listed(5), /Fee 4 \|.* Fee 3 \|.* Fee 2 \|.* 2 more entries fit as well\./);
  assert.doesNotMatch(listed(5), /Fee [01] /);
  assert.match(listed(4), /1 more entry fits as well\./);
  assert.doesNotMatch(listed(3), /fits? as well/);
  // One of a day after the check cannot explain what was missing then.
  const [before, after] = ["2043-06-14", "2043-06-16"].map((date) => entry("income", "Raffle of " + date, 1500, date));
  const income = plain(card(115000, [before, after]));
  assert.match(income, /Raffle of 2043-06-14 \|/);
  assert.doesNotMatch(income, /Raffle of 2043-06-16/);
  // Agreeing, there is nothing to look for.
  assert.doesNotMatch(card(115000, []), /look-here/);
});
