// How much of the balance is free to spend: what is taken off it, and what is only mentioned. Every name and amount here
// is invented.
import assert from "node:assert/strict";
import test from "node:test";
import { freeMoney, freePanel } from "../web/free-money.js";
import { createTranslator, sourceText } from "../web/i18n.js";
import { wordings } from "../ops/i18n-catalogue.mjs";

const day = "2043-06-15", german = createTranslator(await wordings());
let n = 0;
const row = (Kind, Amount, Fields = {}, more = {}) => ({ ID: Kind + ++n, Kind, Data: { Label: Kind, Date: "2043-05-02", Amount, Fields, ...more } });
const fund = (Purpose, Amount) => ({ ID: "fund" + ++n, Purpose, Amount, Revision: 1, Since: "2043-05-01" });
const shown = (lang) => { globalThis.document = lang ? { documentElement: { lang } } : undefined; };
test.beforeEach(() => shown("en"));
test.afterEach(() => shown(""));
const texts = (html) => [...html.matchAll(/(?:^|>)([^<]+)/g)].map(([, part]) => sourceText({ nodeType: 3, data: part }).replaceAll("\u00a0", " ").trim()).filter(Boolean);
const card = (rows, held, funds = []) => texts(freePanel(rows, held, funds, day).free).join(" | ");

test("what is promised to others is taken off the balance, and what is promised to us is not added", () => {
  const bill = row("bill", 50000, { due: "2043-06-25" }), part = row("expense", 20000, { bill: bill.ID });
  const claim = row("sponsorship", 90000, { pledge: "Zugesagt" }), paid = row("payment", 30000, {}, { Reference: claim.ID });
  const rows = [
    row("opening", 1000000), bill, part, row("bill", 8000), claim, paid,
    row("sponsorship", 70000, { pledge: "Zurückgezogen" }), row("sponsorship", 60000, {}, { Retired: true }),
    row("outlay", 5000), row("reimbursement", 2000), row("deposit", 10000), row("deposit-return", 4000),
  ];
  const { bills, ...money } = freeMoney(rows, 1000000, [fund("Synthetic spreader", 50000), fund("Synthetic camp", 1000)]);
  assert.deepEqual(bills.map(({ open }) => open).sort(), [30000, 8000]);
  // 300 + 80 to pay and 30 advanced, 60 of others, 510 for a purpose.
  assert.deepEqual(money, { advanced: 3000, toPay: 41000, foreign: 6000, tied: 51000, taken: 98000, promised: 60000, free: 902000 });
  // More paid back than was advanced or taken in adds nothing to what is free.
  const back = freeMoney([row("reimbursement", 2000), row("deposit-return", 4000)], 100, []);
  assert.deepEqual([back.taken, back.free], [0, 100]);
});

test("the card names each amount, and is there only where something is taken off", () => {
  const due = (on, amount = 124000) => row("bill", amount, { due: on });
  assert.equal(card([due("2043-06-25")], 1000000, [fund("Synthetic spreader", 50000)]),
    "How much of it is free | Still to be paid | 1 invoice, due on 25 June | − € 1.240,00 | Given for a purpose | Synthetic spreader | − € 500,00 | Free to spend | € 8.260,00");
  for (const [rows, said] of [
    [[due("2043-06-15")], "1 invoice, due on 15 June"], [[due("2043-06-14")], "1 invoice, was due on 14 June"], [[due("2044-01-02")], "1 invoice, due on 2 January 2044"], [[row("bill", 100)], "1 invoice"],
    [[due("2043-07-01"), due("2043-06-20")], "2 invoices, the first is due on 20 June"], [[due("2043-07-01"), due("2042-12-31"), row("bill", 1)], "3 invoices, the first was due on 31 December 2042"], [[row("bill", 1), row("bill", 2)], "2 invoices"],
  ]) assert.ok(card(rows, 1000000).includes("| " + said + " |"), card(rows, 1000000));
  // Nothing to take off, or a balance nobody knows yet: no card, and a way to keep money for a purpose.
  for (const [rows, held, funds] of [[[], 1000000, []], [[row("sponsorship", 90000)], 1000000, []], [[due("2043-06-25")], null, []], [[], null, [fund("Synthetic spreader", 50000)]]]) {
    const { free, keep } = freePanel(rows, held, funds, day);
    assert.deepEqual([free, texts(keep)], ["", [funds.length ? "Money with a purpose" : "Keep money for a purpose"]]);
  }
  // Where the card leads to the list, no second way does.
  assert.equal(freePanel([], 1000000, [fund("Synthetic spreader", 50000)], day).keep, "");
  assert.deepEqual(texts(freePanel([due("2043-06-25")], 1000000, [], day).keep), ["Keep money for a purpose"]);
  // More is promised than there is.
  const short = freePanel([due("2043-06-25"), row("sponsorship", 90000)], 100000, [], day).free;
  assert.ok(short.includes('<strong class="negative">−€\u00a0240,00</strong>') && texts(short).at(-1) === "Promised and not here yet: € 900,00", short);
});

test("of many purposes the first are named, each with its amount", () => {
  const funds = ["One", "Two", "Three", "Four", "Five"].map((name, i) => fund("Synthetic " + name, 100 * (i + 1)));
  const named = (list) => card([], 1000000, list).split(" | ").slice(2, -3).join(" ");
  assert.equal(named(funds.slice(0, 2)), "Synthetic One € 1,00 Synthetic Two € 2,00");
  assert.equal(named(funds.slice(0, 4)), "Synthetic One € 1,00 Synthetic Two € 2,00 Synthetic Three € 3,00 Synthetic Four € 4,00");
  assert.equal(named(funds), "Synthetic One € 1,00 Synthetic Two € 2,00 Synthetic Three € 3,00 and 2 more");
  // A purpose is somebody's own words.
  const { free } = freePanel([], 1000000, [fund('<b>Spreader</b> "free"', 100)], day);
  assert.ok(free.includes("&lt;b&gt;Spreader&lt;/b&gt;") && !free.includes("<b>"), free);
});

test("the card is there in German", () => {
  shown("de");
  const said = texts(freePanel([row("bill", 124000, { due: "2043-06-25" }), row("outlay", 500)], 1000000, [fund("Spende", 50000)], day).free).map(german).join(" | ").replaceAll("\u00a0", " ");
  assert.equal(said, "Was davon frei ist | Noch zu zahlen | 1 Rechnung, fällig am 25. Juni | Privat ausgelegt, noch nicht erstattet: € 5,00 | − € 1.245,00 | Zweckgebunden | Spende | − € 500,00 | Frei verfügbar | € 8.255,00");
});
