// An event's pages on a phone: the figures that add up before and after the takings are posted or handed over, each
// wallet's line with its next step, and what is still to count. All names and amounts are invented.
import assert from "node:assert/strict";
import test from "node:test";
import { eventStatementSummary } from "../web/domain.js";
import { eventDays, eventOverview, standings, takingsSoFar, toCount, walletCard } from "../web/event-phone.js";
import { sourceText } from "../web/i18n.js";

const day = "2041-08-01";
let order = 0;
// Booked one after the other, as the server numbers them.
const row = (Kind, Data, ID = Kind + ++order) => ({ ID, Kind, Data: { Date: day, PostingOrder: String(++order), ...Data } });
const wallet = (ID, Label, Bar = "") => row("wallet", { Label, Bar }, ID);
const count = (Wallet, Phase, Amount, more) => row("count", { Wallet, Phase, Amount, Fields: { countScope: Wallet ? "wallet" : "all" }, ...more });
const said = (text) => sourceText({ nodeType: 3, data: text }).replaceAll("\u00a0", " ");
const text = (html) => [...html.matchAll(/(?:^|>)([^<]+)/g)].map(([, part]) => said(part)).join(" ").replace(/\s+/g, " ").trim();
const lines = (html) => [...html.matchAll(/<li(?: class="wallet-bar")?>(.*?)<\/li>/g)].map(([, li]) => text(li.replace(/<\/summary>.*$/, "")));
const card = (rows, choice = {}) => walletCard(rows, { countable: true, more: () => "<p>More</p>", folds: new Set(), ...choice });
const all = (rows) => standings(rows).flatMap(([, list]) => list);
const soFar = (rows, closed = false) => {
  const money = eventStatementSummary(rows), found = takingsSoFar(all(rows), money, closed);
  // What is shown adds up, whatever was posted by then: takings, other income, less the costs.
  if (found) assert.equal(found.cash + found.other - money.costs, found.result);
  return found;
};

const tills = [wallet("bar", "Bar"), wallet("grill", "Grill"), wallet("entry", "Entry", "north"), row("bar", { Label: "North gate" }, "north")];
const change = [count("bar", "Anfang", 30000), count("grill", "Anfang", 20000), count("entry", "Anfang", 10000)];
const books = [row("income", { Label: "Stand fee", Amount: 48000 }), row("expense", { Label: "Drinks", Amount: 150000 })];
const evening = [...tills, ...change, ...books];

test("the takings count once, before and after they are posted or handed over", () => {
  assert.equal(soFar(evening), null);
  const one = [...evening, count("entry", "Ende", 120000)];
  assert.deepEqual(soFar(one), { cash: 110000, other: 48000, result: 8000 });
  const two = [...one, count("grill", "Ende", 95000)], shown = { cash: 185000, other: 48000, result: 83000 };
  assert.deepEqual(soFar(two), shown);
  const posted = row("income", { Label: "Bar settlement Entry", Amount: 110000, Wallet: "entry" }, "settlement:entry");
  const handed = row("wallet-link", { Wallet: "grill", Amount: 75000 });
  for (const more of [[posted], [handed], [posted, handed], [row("wallet-link", { Wallet: "grill", Amount: 25000 })]]) assert.deepEqual(soFar([...two, ...more]), shown);
  // A till that paid for the event hands over what is left of its takings.
  const paid = [...evening, row("expense", { Label: "Ice", Amount: 4000, Wallet: "entry", Method: "Bar" }), count("entry", "Ende", 116000)];
  assert.deepEqual(soFar(paid), { cash: 110000, other: 48000, result: 4000 });
  assert.deepEqual(soFar([...paid, row("wallet-link", { Wallet: "entry", Amount: 106000 })]), { cash: 110000, other: 48000, result: 4000 });
  // Closed with cash that was never posted, what is booked is the result.
  assert.equal(soFar(two, true), null);
  assert.deepEqual(soFar([...two, posted, handed], true), shown);
});

test("the figures of the overview add up with what somebody paid for the event themselves", () => {
  const event = { ID: "fair", Name: "Example fair", Starts: day, Ends: day, Closed: false, Accounts: false, General: false };
  const seen = { role: "Read", periodID: "", day: "", documented: false, address: () => "#", lead: "", tail: "", folds: new Set(), handover: 0, receipts: null, came: null, unsent: "" };
  const figures = (rows) => [...eventOverview(event, rows, seen).matchAll(/<div class="kpi[^"]*"><span>(.*?)<\/span><strong>(.*?)<\/strong>/g)].map(([, name, sum]) => name + " " + said(sum));
  const rows = [...tills, row("income", { Label: "Stand fee", Amount: 48000 }), row("outlay", { Label: "Ice", Amount: 10000 }, "ice")], sums = ["Income € 480,00", "Expenses € 100,00", "Result so far € 380,00"];
  assert.deepEqual(figures(rows), sums);
  // Paying it back costs the event nothing more.
  assert.deepEqual(figures([...rows, row("reimbursement", { Label: "Ice", Amount: 4000, Reference: "ice" })]), sums);
});

test("narrowed to a period, the overview still asks for what is to be done in the whole event", () => {
  const event = { ID: "fair", Name: "Example fair", Starts: day, Ends: "2041-08-02", Closed: false, Accounts: false, General: false };
  const seen = { role: "Write", periodID: "first", day: "2041-08-02", documented: false, address: () => "#", lead: "", tail: "", folds: new Set(), handover: 0, receipts: null, came: null, unsent: "" };
  const shown = (rows, more) => eventOverview(event, [row("period", { Label: "First day", To: day }, "first"), ...rows], { ...seen, ...more });
  const nextDay = { Date: "2041-08-02" }, left = [...evening, count("bar", "Ende", 50000, nextDay), count("grill", "Ende", 60000, nextDay)], done = [...left, count("entry", "Ende", 110000, nextDay)];
  // Counted on the day after, no wallet is asked for again. The page that counts shows the whole event, so the way there is the to-do.
  assert.doesNotMatch(shown(done), /data-wallet-action|to be counted|at the end/);
  assert.match(text(shown(done)), /Bar Change money € 300,00 Pending /);
  assert.match(text(shown(left)), /Count 1 wallet at the end Entry /);
  assert.doesNotMatch(shown(left), /data-wallet-action/);
  assert.match(shown(left, { periodID: "" }), /data-wallet-action="count:Ende"[^>]*data-count-wallet="entry"/);
});

test("a wallet's line says what is known of it and offers its next count", () => {
  assert.deepEqual(lines(card(tills)), ["Bar No change money counted yet Count", "Grill No change money counted yet Count", "Bar · North gate", "Entry No change money counted yet Count"]);
  const steps = (html) => [...html.matchAll(/data-wallet-action="count:(\w+)"[^>]*?data-count-wallet="(\w+)"/g)].map(([, phase, id]) => phase + " " + id);
  assert.deepEqual(steps(card(tills)), ["Anfang bar", "Anfang grill", "Anfang entry"]);
  // With all change money counted the card leads through the wallets, in the order of its lines.
  assert.deepEqual(steps(card(evening)), ["Ende bar", "Ende bar", "Ende grill", "Ende entry"]);
  assert.match(text(card(evening)), /^Wallets Change money € 600,00 Start counting Bar Change money € 300,00 Count /);
  const begun = [...evening, count("bar", "Ende", 28000, { Status: "Unbestätigt" }), count("entry", "Ende", 120000, { Status: "Bestätigt" })];
  assert.match(text(card(begun)), /^2 of 3 counted Cash so far € 1\.080,00 Continue counting /);
  assert.deepEqual(steps(card(begun)), ["Ende grill", "Ende grill"]);
  assert.deepEqual(lines(card(begun)), ["Bar counted € 280,00 · Unconfirmed − € 20,00", "Grill Change money € 200,00 Count", "Bar · North gate", "Entry counted € 1.200,00 + € 1.100,00"]);
  // Once one is counted at the end, one nobody gave change money is counted at the end too.
  const odd = [...tills, change[0], count("bar", "Ende", 40000), count("entry", "Ende", 9000)];
  assert.deepEqual(steps(card(odd)), ["Ende grill", "Ende grill", "Anfang entry"]);
  assert.equal(lines(card(odd)).at(-1), "Entry counted € 90,00 · opening count missing Count");
});

test("a counted wallet says where its cash went, and unfolds to the rest", () => {
  const counted = [...evening, count("bar", "Ende", 50000), count("grill", "Ende", 60000), count("entry", "Ende", 110000)];
  const after = [
    ...counted, row("income", { Label: "Bar settlement", Amount: 20000, Wallet: "bar" }, "settlement:bar"), row("wallet-link", { Wallet: "grill", Amount: 40000 }),
    row("return", { Wallet: "entry", Amount: 110000 }),
  ];
  const html = card(after, { next: "<button>Hand over to the cashbook</button>", folds: new Set(["wallet-grill"]) });
  assert.match(text(html), /^All wallets are counted Cash takings: € 1\.600,00 Hand over to the cashbook /);
  assert.deepEqual(lines(html), [
    "Bar counted € 500,00 · posted + € 200,00", "Grill counted € 600,00 · handed over + € 400,00", "Bar · North gate", "Entry counted € 1.100,00 · returned € 1.100,00 + € 1.000,00",
  ]);
  assert.deepEqual([...html.matchAll(/<details class="wallet-line" id="wallet-(\w+)"( open)?>/g)].map(([, id, open]) => id + (open || "")), ["bar", "grill open", "entry"]);
  assert.match(text(html), /Returned since count € 1\.100,00 · Still held € 0,00 More$/);
  // Reading access sees how the wallets stand, without a step to take.
  const read = card([...evening, count("bar", "Ende", 50000)], { countable: false, next: "<button>Hand over to the cashbook</button>" });
  assert.ok(!read.includes("<button"));
  assert.deepEqual(lines(read).slice(0, 2), ["Bar counted € 500,00 + € 200,00", "Grill Change money € 200,00 Pending"]);
});

test("wallets counted together are one line", () => {
  const opened = [...tills, count("", "Anfang", 60000)];
  assert.match(text(card(opened)), /^Wallets Change money € 600,00 Start counting All wallets Change money € 600,00 Count$/);
  const closed = [...opened, ...books, count("", "Ende", 200000)];
  assert.deepEqual(lines(card(closed)), ["All wallets counted € 2.000,00 + € 1.400,00"]);
  assert.match(text(card(closed)), /^All wallets are counted Cash takings: € 1\.400,00 /);
  assert.deepEqual(soFar(closed), { cash: 140000, other: 48000, result: 38000 });
  assert.deepEqual(toCount(all(opened), { Ends: day }, day), []);
  assert.equal(text(card([])), "Wallets No wallets recorded yet.");
  assert.match(text(card([wallet("one", "Till"), count("one", "Anfang", 100), count("one", "Ende", 300)])), /^The wallet is counted Cash takings: € 2,00 /);
});

test("wallets are to be counted from the event's last day on, or once one is counted", () => {
  const event = { Ends: "2041-08-02T00:00:00Z" }, left = (rows, today) => toCount(all(rows), event, today).map((w) => w.ID);
  assert.deepEqual(left(evening, day), []);
  assert.deepEqual(left(evening, "2041-08-02"), ["bar", "grill", "entry"]);
  assert.deepEqual(left([...evening, count("bar", "Ende", 50000)], day), ["grill", "entry"]);
  // One without change money may not have been used at all.
  assert.deepEqual(left(tills, "2041-08-03"), []);
});

test("an event's days are spoken, with the weekday where it is one", () => {
  // Browsers differ in the comma after the weekday.
  const days = (Starts, Ends = Starts) => eventDays({ Starts: Starts + "T00:00:00Z", Ends }).replace(",", "");
  assert.equal(days("2027-05-01"), "Saturday 1 May 2027");
  assert.equal(days("2027-06-13", "2027-06-14"), "13 to 14 June 2027");
});
