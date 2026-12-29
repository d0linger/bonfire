// The check of the cash: what the accounts held on a day beside the bookings
// of that day. Every name and amount here is invented.
import assert from "node:assert/strict";
import test from "node:test";
import { bookOn, checked, checkedBalances } from "../web/balance-check.js";
import { sourceText } from "../web/i18n.js";

const row = (Kind, Date, Amount, PostingOrder = 0) => ({ ID: Kind + Date + Amount, Kind, Data: { Label: Kind, Date, Amount, PostingOrder: String(PostingOrder) } });
const day = "2043-06-15";
const books = [
  row("opening", "2043-01-01", 100000, 1),
  row("income", "2043-03-01", 20000, 2),
  row("bill", "2043-05-01", 99999, 3),
  row("expense", day, 5000, 4),
];
const check = (...amounts) => ({ Day: day, Order: "10", Accounts: amounts.map((Amount, i) => ({ ID: "a" + i, Name: "Account " + i, Amount })) });
const plain = (html) => [...html.matchAll(/(?:^|>)([^<]+)/g)].map(([, part]) => sourceText({ nodeType: 3, data: part }).replaceAll("\u00a0", " ")).join(" | ");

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
    "If a booking is missing, the difference is settled once it is entered with its date. | Open events still hold € 50,00 that is not part of the book balance. | Check the cash again");
  assert.match(card(check(1), [...books, row("income", "2043-06-16", 1), row("income", "2043-06-17", 1)]), /€ 1\.149,99 less than the book balance .* 2 bookings since/);
});
