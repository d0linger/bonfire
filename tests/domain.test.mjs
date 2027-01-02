import { settlementLabel } from "../web/wallet-receipts.js";
import test from "node:test";
import assert from "node:assert/strict";
import { fiscalRange } from "../web/fiscal-picker.js";
import {
  documentedBookings,
  documentsOnBookings,
  visible,
  cents,
  clockTime,
  bookingDate,
  totalPieces,
  counted,
  cashAfterCount,
  isGift,
  pooledRevenue,
  summary,
  monthCount, monthlySummary,
  journalMatches,
  offeredPresets,
  openAdvances,
  openBills,
  renewedSponsors,
  eur,
  paidFromTakings,
} from "../web/domain.js";
import { pickOrder } from "../web/booking-picker.js";
import { news, newsCard } from "../web/news.js";
import { newsEdition } from "../web/news-edition.js";
import { cashbookOverview, heldLine } from "../web/cashbook-overview.js";
import { openEventsMoney, overview, pageIcon, recordKinds, titleOf, trendEvents, trendPanel, walletTable } from "../web/workplace.js";
test("an account is told what is new since the edition it confirmed, the newest first", () => {
  const editions = news.map((item) => item.edition), told = (seen) => (newsCard(seen, "Journal").match(/<li>/g) || []).length;
  assert.deepEqual(editions, [...editions].sort((a, b) => b - a));
  assert.equal(editions[0], newsEdition, "web/news-edition.js names the last edition");
  assert.deepEqual([told(0), told(1), told(newsEdition), newsCard(newsEdition, "Journal")], [news.length, editions.filter((edition) => edition > 1).length, 0, ""]);
  // Those of the last edition are seen at once, older ones wait under their number.
  const [now, before] = newsCard(0, "Journal").split('<details id="older-news">'), count = (html) => (html.match(/<li>/g) || []).length;
  const latest = editions.filter((edition) => edition === newsEdition).length;
  assert.deepEqual([count(now), count(before)], [latest, news.length - latest]);
  assert.ok(before.startsWith("<summary>Older changes (" + (news.length - latest) + ")</summary>"));
  assert.doesNotMatch(newsCard(newsEdition - 1, "Journal"), /older-news/);
  assert.match(newsCard(0, "Journal", null, true), /<details id="older-news" open>/);
});
test("cash custody preserves the closing observation and distinguishes later returns", () => {
  const wallet=new Set(["blue"]), closing={Date:"2026-09-30",PostingOrder:"7",Amount:15000};
  const movement=(order,amount,kind="return")=>({Kind:kind,Data:{Date:closing.Date,PostingOrder:order,Amount:amount,Wallet:"blue",Account:"blue",To:"main"}});
  assert.deepEqual(cashAfterCount([movement("4",3000,"skim"),movement("8",4000)], closing,wallet),{returned:4000,held:11000});
  assert.deepEqual(cashAfterCount([movement("8",15000)], closing,wallet),{returned:15000,held:0});
  assert.equal(cashAfterCount([movement("",4000)],closing,wallet),null);
  assert.equal(cashAfterCount([],null,wallet),null);
  assert.equal(closing.Amount,15000);
});
test("unassigned cash after a pooled count changes only pooled custody", () => {
  const cutoff = {Date:"2026-09-30",PostingOrder:"7",Amount:15000,Wallet:"",Fields:{countScope:"all"}};
  const expense = {Kind:"expense",Data:{Date:cutoff.Date,PostingOrder:"8",Amount:3000,Method:"Bar"}};
  const wallets = new Set(["blue","red"]);
  assert.deepEqual(cashAfterCount([expense],cutoff,wallets), {returned:0,held:12000});
  assert.deepEqual(cashAfterCount([expense],{...cutoff,Wallet:"blue"},new Set(["blue"])), {returned:0,held:15000});
});
test("subtotal returns count cash leaving the group across distinct wallet cutoffs", () => {
  const day = "2026-09-30";
  const wallet = id => ({ID:id,Kind:"wallet",Data:{Label:id,Bar:"bar"}});
  const count = (id,order,amount) => ({Kind:"count",Data:{Date:day,PostingOrder:order,Wallet:id,Phase:"Ende",Amount:amount}});
  const handback = (from,to,order,amount) => ({Kind:"return",Data:{Date:day,Wallet:from,Account:from,To:to,PostingOrder:order,Amount:amount}});
  const html=walletTable([
    {ID:"bar",Kind:"bar",Data:{Label:"Main"}},wallet("a"),wallet("b"),count("a","3",5000),count("b","5",4000),
    handback("a","b","4",1000),handback("a","main","6",500),
  ]);
  const figures = label => html.split('scope="row">'+label+'</th>')[1].split('</tr>')[0]
    .match(/€\s*[\d,.]+/g).map(v=>v.replace(/\s/g,""));
  // Names the brigade chose are marked as its own wording; the table's own headings are not.
  const mine = name => '<span translate="no">'+name+'</span>';
  assert.deepEqual(figures(mine("a")),["€50,00","€15,00","€35,00"]);
  assert.deepEqual(figures(mine("b")),["€40,00","€0,00","€40,00"]);
  for(const group of ["Bar · "+mine("Main"),"All wallets"]) assert.deepEqual(figures(group),["€90,00","€5,00","€75,00"]);
});
test("posting dates respect a cross-calendar workspace and balance boundaries", () => {
  const scope = {Starts: "2025-11-01", Ends: "2026-09-30", General: true};
  for (const day of [scope.Starts, "2026-01-01", scope.Ends]) {
    assert.equal(bookingDate(scope, "expense", "", day), day);
  }
  for (const day of ["2025-10-31", "2026-10-01"]) {
    assert.equal(bookingDate(scope, "income", "", day), "");
    assert.equal(bookingDate(scope, "count", "Anfang", day), scope.Starts);
    assert.equal(bookingDate(scope, "actual", "", day), scope.Ends);
  }
  // An event's booking entered before or after it takes the event's nearest day.
  const event = {Starts: "2026-06-12", Ends: "2026-06-14"};
  assert.equal(bookingDate(event, "income", "", "2026-06-13"), "2026-06-13");
  assert.equal(bookingDate(event, "income", "", "2026-06-20"), event.Ends);
  assert.equal(bookingDate(event, "expense", "", "2026-05-01"), event.Starts);
});
const r = (Kind, Amount, Phase = "") => ({
  Kind,
  Data: { Amount, Phase, Wallet: "Nord" },
});
test("Jahresauswahl kürzt jedes Datum nur bei eindeutigem Bezugsjahr", () => {
  const period = (Name, Starts, Ends) => fiscalRange({ Name, Starts, Ends });
  assert.equal(
    period("Geschäftsjahr 2027", "2026-11-01", "2027-12-31"),
    "01.11.2026 – 31.12.",
  );
  assert.equal(
    period("2027", "2027-04-01", "2028-03-31"),
    "01.04. – 31.03.2028",
  );
  assert.equal(period("2026", "2026-01-01", "2026-10-31"), "01.01. – 31.10.");
  for (const label of ["Rumpfjahr", "2026/2027"]) {
    assert.equal(
      period(label, "2026-11-01", "2027-12-31"),
      "01.11.2026 – 31.12.2027",
    );
  }
});
test("Centbeträge und Stückelung", () => {
  assert.equal(cents("0,29"), 29);
  assert.throws(() => cents("0.009"));
  assert.equal(totalPieces({ 5000: 1, 2: 3 }), 5006);
  assert.throws(() => totalPieces({ 5: 0.1 }));
});
test("Later top-ups do not change an earlier closing count", () => {
  const rows = [r("count", 1000, "Anfang"), r("count", 1500, "Ende"), r("supply", 200)];
  rows.forEach((entry,i) => {entry.Data.Date = i === 2 ? "2026-05-02" : "2026-05-01";});
  assert.equal(counted(rows,"Nord"),500);
});
test("Geldtasche mit Rückgabe und bereits erfasster Spende", () => {
  const list = [
    r("count", 30000, "Anfang"),
    r("count", 42000, "Ende"),
    r("supply", 10000),
    r("skim", 65000),
    r("expense", 5000),
    r("return", 42000),
  ];
  assert.equal(counted(list, "Nord"), 72000);
  assert.equal(counted([...list, r("donation", 10000)], "Nord"), 62000);
  assert.equal(counted([], "Nord"), null);
});
test("Börsen einer Bar ergeben nur bei vollständiger Zählung eine Barsumme", () => {
  const entries = [
    { Kind: "bar", ID: "bar1", Data: { Label: "Getränke" } },
    ...["Nord", "Süd"].map((ID) => ({
      Kind: "wallet",
      ID,
      Data: { Label: ID, Bar: "bar1" },
    })),
    r("count", 2000, "Anfang"),
    r("count", 9100, "Ende"),
    { Kind: "count", Data: { Wallet: "Süd", Phase: "Anfang", Amount: 3500 } },
  ];
  const barRow = (rows) =>
    walletTable(rows).match(
      /<tr><th scope="row">Bar · <span translate="no">Getränke<\/span>[\s\S]*?<\/tr>/,
    )[0];
  assert.match(barRow(entries), /55,00/);
  assert.match(barRow(entries), /Pending/);
  assert.doesNotMatch(barRow(entries), /91,00/);
  entries.push({
    Kind: "count",
    Data: { Wallet: "Süd", Phase: "Ende", Amount: 12100 },
  });
  assert.match(barRow(entries), /212,00/);
  assert.match(barRow(entries), /157,00/);
  entries.splice(
    3,
    entries.length - 3,
    r("count", 2000, "Anfang"),
    { Kind: "count", Data: { Wallet: "Süd", Phase: "Anfang", Amount: 3500 } },
    {
      Kind: "count",
      Data: { Phase: "Ende", Amount: 21200, Fields: { countScope: "all" } },
    },
  );
  assert.match(barRow(entries), /Combined count only/);
  assert.doesNotMatch(barRow(entries), /212,00/);
  assert.equal(pooledRevenue(entries), 15700);
});
test("Pfand, Kundenerstattung und Kartenzahlung am selben Stand", () => {
  const list = [
    r("count", 10000, "Anfang"),
    r("count", 26000, "Ende"),
    r("deposit", 9000),
    r("deposit-return", 4000),
    r("refund", 2000),
    {
      Kind: "donation",
      Data: { Amount: 3000, Wallet: "Nord", Method: "Karte" },
    },
  ];
  assert.equal(counted(list, "Nord"), 13000);
  const report = summary([...list, r("income", 13000)]);
  assert.equal(report.receipts, 14000);
  assert.equal(report.costs, 0);
  assert.equal(report.ear, 14000);
});
test("Journalfilter kombinieren Zeitraum, Kategorie, Konto, Bar und Zahlungsart", () => {
  const row = {
    Kind: "expense",
    Data: {
      Date: "2026-04-01",
      Category: "Einkauf",
      Account: "Kassa",
      Bar: "Nord",
      Method: "Bar",
    },
  };
  const filters = {
    kind: "expense",
    from: "2026-04-01",
    until: "2026-04-01",
    category: "Einkauf",
    account: "Kassa",
    bar: "Nord",
    method: "Bar",
  };
  assert.equal(journalMatches(row, filters), true);
  // The opening balance needs no document, so neither choice lists it.
  for (const document of ["missing", "present"])
    assert.equal(journalMatches({ ...row, Kind: "opening" }, { document }, new Map(document === "present" ? [[row.ID, "file"]] : [])), false);
  for (const key of Object.keys(filters))
    assert.equal(
      journalMatches(row, {
        ...filters,
        [key]: key === "until" ? "2026-03-31" : "zzz",
      }),
      false,
    );
});
test("an income whose description calls it a donation counts as one, and stays an income", () => {
  const income = (Label, Reference) => ({ ID: "x", Kind: "income", Data: { Label, Reference, Date: "2026-04-01" } });
  for (const label of ["Mira Beispiel (04.05.1980) — Spende", "GELDSPENDE", "Spenden Haussammlung", "von Mira gespendet", "Spende Raiffeisen"]) assert.equal(isGift(income(label)), true, label);
  for (const label of ["Seifenspender", "SPENDER für Papier", "Mitgliedsbeitrag", "", undefined]) assert.equal(isGift(income(label)), false, label);
  // What the application books itself is none: an event's own donations would count twice with what it hands over.
  for (const [label, reference, gift] of [["Spende", "source:synthetic", true], ["Handover Spendenlauf", "event-handover", false], ["Bar settlement Spendenkassa", "wallet-settlement", false], ["Spende", "wallet-settlement-total", false]])
    assert.equal(isGift(income(label, reference)), gift, reference);
  assert.equal(isGift({ Kind: "donation" }), true);
  assert.equal(isGift({ ...income("Spende an den Nachbarverein"), Kind: "expense" }), false);
  const listed = (label, kind) => journalMatches(income(label), { kind });
  assert.deepEqual([listed("Spende", "donation"), listed("Spende", "income"), listed("Getränke", "donation"), listed("Spende", "expense")], [true, true, false, false]);
});
test("Erstattung und interne Umbuchung zählen einmal", () => {
  const s = summary([
    r("income", 15000),
    r("outlay", 8000),
    r("reimbursement", 8000),
    r("transfer", 30000),
    r("payout", 5000),
  ]);
  assert.equal(s.ear, 7000);
  assert.equal(s.result, 7000);
  assert.equal(s.outstanding, 0);
});

test("R01 gemeinsame Referenzzählungen", async () => {
  const { readFile } = await import("node:fs/promises");
  const cases = JSON.parse(await readFile(new URL("./cash-vectors.json", import.meta.url)));
  for (const vector of cases) {
    if (vector.valid) assert.equal(totalPieces(vector.pieces), vector.amount, vector.name);
    else assert.throws(() => totalPieces(vector.pieces), undefined, vector.name);
  }
});

test("R03–R06 shared cash settlement vectors", async () => {
  const {readFile} = await import("node:fs/promises");
  const cases = JSON.parse(await readFile(new URL("./settlement-vectors.json", import.meta.url)));
  for (const c of cases) {
    const movements = Object.entries({
      supply:c.supply, skim:c.skim, expense:c.expense, donation:c.donation,
      refund:c.refund, deposit:c.deposit, "deposit-return":c.depositReturn,
    }).filter(([,amount])=>amount !== undefined).map(([kind,amount])=>r(kind,amount));
    const entries = [r("count",c.opening,"Anfang"), ...movements, r("count",c.closing,"Ende")];
    if (c.returned) entries.push(r("return",c.returned));
    assert.equal(counted(entries,"Nord"),c.unbooked,c.name);
    for (const wallet of ["Nord", ""])
      assert.equal(paidFromTakings([{ ID: "Nord", Kind: "wallet", Data: {} }, ...entries], wallet, c.unbooked), c.paid, c.name);
    assert.equal(summary([...entries,r("income",c.unbooked)]).receipts,c.net,c.name);
  }
});

test("the description of a settlement holds a wallet name of any length", () => {
  assert.equal(settlementLabel("Nord"), "Bar settlement Nord");
  assert.equal([...settlementLabel("🔥".repeat(200))].length, 200);
});

test("a till's payments are found by wallet, by account and without either, and its own settlement offsets none", () => {
  const paid = (Kind, Amount, more) => ({ ID: Kind + Amount, Kind, Data: { Amount, ...more } });
  const rows = [
    { ID: "a", Kind: "wallet", Data: {} }, { ID: "b", Kind: "wallet", Data: {} },
    paid("expense", 100, { Method: "Bar", Wallet: "a", Account: "a" }),
    paid("fee", 20, { Account: "a" }),
    paid("expense", 3, { Method: "Bar" }),
    paid("expense", 4000, { Method: "Überweisung" }),
    paid("supply", 500, { Wallet: "a" }),
    { ID: "settlement:a", Kind: "income", Data: { Amount: 120, Method: "Bar", Wallet: "a", Account: "a" } },
  ];
  assert.equal(paidFromTakings(rows, "a", 1000), 120);
  assert.equal(paidFromTakings(rows, "a", 70), 70);
  assert.equal(paidFromTakings(rows, "b", 1000), 0);
  assert.equal(paidFromTakings(rows, "", 1000), 123);
});

test("same-day top-ups outside the count window are excluded at both scopes", () => {
  const movement = (kind, amount, order, phase = "") => ({
    Kind: kind,
    Data: { Amount: amount, Wallet: "Nord", PostingOrder: String(order), Date: "2026-07-02", Phase: phase },
  });
  const closing = movement("count", 2000, 12, "Ende");
  const rows = [
    { ID: "Nord", Kind: "wallet", Data: {} },
    movement("count", 1000, 10, "Anfang"),
    movement("supply", 400, 9),
    movement("supply", 300, 13),
    closing,
    movement("supply", 200, 11),
  ];
  assert.equal(counted(rows, "Nord"), 800);
  closing.Data.Wallet = "";
  closing.Data.Fields = { countScope: "all" };
  assert.equal(pooledRevenue(rows), 800);
});

test("a pooled transfer adjusts only the wallet whose opening count preceded it", () => {
  const move = (Kind, PostingOrder, fields) => ({ Kind, Data: { Date: "2026-06-01", PostingOrder, ...fields } });
  const rows = [
    {ID:"a",Kind:"wallet",Data:{}}, {ID:"b",Kind:"wallet",Data:{}},
    move("count",2,{Wallet:"a",Phase:"Anfang",Amount:0}),
    move("count",4,{Wallet:"b",Phase:"Anfang",Amount:0}),
    move("transfer",3,{Account:"a",To:"b",Amount:100}),
    move("count",5,{Phase:"Ende",Amount:0,Fields:{countScope:"all"}}),
  ];
  assert.equal(pooledRevenue(rows),100);
  rows.push(move("donation",3,{Method:"Bar",Amount:100}));
  assert.equal(pooledRevenue(rows),null);
});

test("historical cash on a boundary date needs a known posting order", () => {
  for (const date of ["2026-05-01","2026-05-03"]) {
    const count = (phase, day, order) => ({Kind:"count",Data:{ Phase:phase, Date:day, PostingOrder:order, Wallet:"w", Amount:100 }});
    const rows = [{ID:"w",Kind:"wallet",Data:{}},count("Anfang","2026-05-01",1),count("Ende","2026-05-03",3),
      {Kind:"supply",Data:{Date:date,Wallet:"w",Amount:100}}];
    assert.equal(counted(rows,"w"),null);
    rows[2].Data.Wallet=""; rows[2].Data.Fields={countScope:"all"};
    assert.equal(pooledRevenue(rows),null);
    rows[1].Data.Wallet=""; rows[1].Data.Fields={countScope:"all"};
    assert.equal(pooledRevenue(rows),null);
    rows[3].Data.Date="2026-05-02";
    assert.equal(pooledRevenue(rows),-100);
  }
});

test("the organization profile shown is the installation's, based on the workspace's own revision", () => {
  const own = { ID: "organization", Kind: "organization", Revision: 2, Device: "d", Data: { Label: "Older name" } };
  const installation = { Label: "Synthetic brigade", Address: "Fixture Street 1" };
  const shown = visible({ entries: [own], ops: [], organization: installation, organizationVersion: "other:5" });
  const profile = shown.find((r) => r.Kind === "organization");
  assert.deepEqual(profile.Data, installation);
  assert.equal(profile.Revision, 2);
  assert.equal(profile.Version, "other:5");
  // A workspace without a profile of its own changes it from revision 0.
  const fresh = visible({ entries: [], ops: [], organization: installation, organizationVersion: "other:5" });
  assert.equal(fresh.find((r) => r.Kind === "organization").Revision, 0);
  // A change waiting in this workspace is newer than the one the server sent.
  const pending = visible({
    entries: [own],
    ops: [{ Kind: "organization", Target: "organization", Base: 2, Data: { Label: "New name" } }],
    organization: installation,
    organizationVersion: "other:5",
    device: "d",
  });
  assert.equal(pending.find((r) => r.Kind === "organization").Data.Label, "New name");
  // Without an installation profile the workspace shows its own.
  assert.equal(visible({ entries: [own], ops: [] }).find((r) => r.Kind === "organization").Data.Label, "Older name");
});

test("a zero reached by subtraction prints without a sign", async () => {
  const { eur } = await import("../web/domain.js");
  assert.equal(eur(-0), eur(0));
  assert.ok(!eur(-0).startsWith("-"));
});

test("the cashbook's monthly chart adds up to its income and expense tiles", () => {
  const r = (Kind, Amount, Date) => ({ ID: Kind + Date, Kind, Revision: 1, Data: { Amount, Date, Label: "Synthetic " + Kind } });
  const rows = [
    r("account", 50000, "2026-10-01"),
    r("income", 12000, "2026-10-04"),
    r("expense", 3000, "2026-11-12"),
    r("refund", 500, "2027-01-03"),
    r("donation", 2500, "2027-01-20"),
    r("outlay", 700, "2027-02-02"),
    r("fee", 150, "2027-02-02"),
    r("payment", 900, "2027-10-02"),
  ];
  const ledger0 = { ID: "c", Name: "Cashbook", General: true };
  const months = monthlySummary(rows, "2026-10-01", "2027-09-30");
  // Twelve months of the fiscal year and the month of the booking after it.
  assert.deepEqual(months.map((m) => m.month).slice(0, 2), ["2026-10", "2026-11"]);
  assert.equal(months.length, 13);
  const tiles = summary(rows);
  assert.equal(months.reduce((n, m) => n + m.receipts, 0), tiles.receipts);
  assert.equal(months.reduce((n, m) => n + m.paid, 0), tiles.paid);
  assert.deepEqual(months.find((m) => m.month === "2027-01"), { month: "2027-01", receipts: 2000, paid: 0, count: 2 });
  // A range of many years lists each of its months, booked or not.
  const long = monthlySummary([], "2015-01-01", "2026-12-31").map((m) => m.month);
  assert.deepEqual([long.length, long[0], long.at(-1)], [144, "2015-01", "2026-12"]);
  assert.deepEqual(monthlySummary([], "2026-13-01", "2027-01-31"), []);
  // Thirteen years are drawn month by month; a range of thousands of years
  // is measured before its months are counted, and not drawn.
  assert.deepEqual(
    [monthCount("2015-01-01", "2027-12-31"), monthCount("0001-01-01", "9999-12-31"), monthCount("2026-13-01", "2027-01-31"), monthCount("2027-02-01", "2027-01-31")],
    [156, 119988, 0, 0],
  );
  const chart = (e, list = rows, events = [], brief = false) => trendPanel(list, e.Starts, e.Ends, events, null, brief);
  const decade = { ...ledger0, Starts: "2015-01-01", Ends: "2027-12-31" };
  assert.equal([...chart(decade).matchAll(/<tr><th scope="row">/g)].length, 156);
  const ages = { ...ledger0, Starts: "0001-01-01", Ends: "9999-12-31" };
  assert.doesNotMatch(chart(ages), /trend-months/);

  // The overview's table for screen readers carries the same months and sums.
  const ledger = { ID: "c", Name: "Cashbook", General: true, Starts: "2026-10-01", Ends: "2027-09-30" };
  const fair = { ID: "f", Name: "Fair", General: false, Starts: "2027-05-01", ReceiptsCents: 9000, PaidCents: 2000, OutstandingCents: 500 };
  const html = chart(ledger, rows, [ledger, fair]);
  const money = (text) => Math.round(Number(text.replace("−", "-").replace(/[^\d,-]/g, "").replace(",", ".")) * 100);
  const cell = '<td class="num">(.*?)<\\/td>';
  const table = [...html.matchAll(new RegExp('<tr><th scope="row">.*?<\\/th>' + cell.repeat(5) + "<\\/tr>", "g"))];
  assert.equal(table.length, 13);
  assert.equal(table.reduce((n, m) => n + money(m[1]), 0), tiles.receipts);
  assert.equal(table.reduce((n, m) => n + money(m[2]), 0), tiles.paid);
  // Net and bookings, which the chart shows on hover, are in the table too.
  assert.ok(table.every((m) => money(m[3]) === money(m[1]) - money(m[2])));
  assert.ok(table.reduce((n, m) => n + Number(m[4]), 0) > 0);
  // The last month's net so far is the year's net.
  assert.equal(money(table.at(-1)[5]), tiles.receipts - tiles.paid);
  // Each event's result as the event list counts it; the cashbook is no event.
  assert.match(html, /<span class="trend-name">.*Fair.*<\/span>.*€\s65,00/);
  assert.doesNotMatch(html, /trend-name">[^<]*Cashbook/);
  // An event's own overview and an empty cashbook draw no chart.
  assert.doesNotMatch(overview(fair, rows, 0, 0, true, true, "Admin", "", true), /class="trend"/);
  assert.doesNotMatch(cashbookOverview(ledger, [rows[0]]), /class="trend"/);
  // Bookings that net to zero are still bookings: their month is drawn.
  const even = [r("income", 500, "2026-10-04"), r("refund", 500, "2026-10-05")];
  assert.match(cashbookOverview(ledger, even), /class="trend"/);
  // Beside the other panels the chart leaves out the empty months still to come, but not within the first half of the year,
  // and its figures and the events stand behind one line.
  const early = { ...ledger, Starts: "2094-01-01", Ends: "2095-03-31" }, brief = (...days) => chart(early, days.map((d) => r("income", 500, d)), [early, fair], true);
  const bars = (page) => [...page.matchAll(/<li data-month="\d+"/g)].length;
  assert.deepEqual([bars(brief("2094-02-04")), bars(brief("2094-02-04", "2094-09-30")), bars(chart(early, [r("income", 500, "2094-02-04")]))], [6, 9, 15]);
  assert.match(brief("2094-02-04"), /<h2 id="trend-title">Per month<\/h2>.*<summary>Figures per month and event<\/summary>.*<h3 id="trend-events">Event results<\/h3>.*<\/details><\/section>$/);
  assert.match(html, /<h2 id="trend-title">Income and expenses per month<\/h2>.*<\/details><div class="trend-results">/);
  // A cashbook without bookings of its own still lists the events' results.
  // With none to list, their place stays, hidden, for the results loaded later.
  const quiet = cashbookOverview(ledger, [], { events: [ledger, fair] });
  assert.doesNotMatch(quiet, /trend-months/);
  assert.match(quiet, /<section class="trend trend-alone" aria-labelledby="trend-events"><div class="trend-results"><h3 id="trend-events">/);
  assert.match(quiet, /<span class="trend-name">.*Fair.*<\/span>.*€\s65,00/);
  assert.match(
    cashbookOverview(ledger, [], { events: [ledger] }),
    /<section class="trend trend-alone" aria-labelledby="trend-events" hidden><div class="trend-results"><\/div><\/section>/,
  );
  // The money of open events is named once the server has said what they hold:
  // not for the cashbook, a closed event or a reporting period.
  const place = (events, period = "") => overview(ledger, rows, 0, 0, true, false, "Admin", period, true, false, { events, folds: new Set() })
    .match(/<section id="open-events"[^>]*>.*?<\/section>/)?.[0];
  assert.match(place([ledger, fair]), / hidden><\/section>$/);
  const holding = { ...fair, WaitingCents: 15000 }, closed = { ...fair, ID: "g", Closed: true, WaitingCents: 700 };
  assert.match(place([ledger, holding, closed]), /data-space="f".*Fair.*<strong>€\s150,00<\/strong><\/section>$/);
  assert.doesNotMatch(place([ledger, holding, closed]), /hidden|data-space="g"/);
  assert.match(place([ledger, { ...fair, WaitingCents: 0 }]), / hidden><\/section>$/);
  // Several events are named, each with its part.
  const several = (n) => openEventsMoney(Array.from({ length: n }, (_, i) => ({ ...fair, ID: "e" + i, WaitingCents: i ? 1000 : -500 })));
  assert.equal([...several(3).matchAll(/data-space=/g)].length, 3);
  assert.match(several(3), /<span class="held"><button[^>]*data-space="e0".*?<\/button> −€\s5,00 ·<\/span>.*<strong>€\s15,00<\/strong>/);
  assert.equal([...several(9).matchAll(/data-space=/g)].length, 9);
  assert.equal(openEventsMoney([ledger, closed]), "");
  // On a computer it is a line of the accounts.
  const line = (events) => cashbookOverview(ledger, rows, { events }).match(/<div id="open-events"[^>]*>.*?<\/div>/)[0];
  assert.match(line([ledger, holding, closed]), /^<div id="open-events" class="balance-row held-line"><span>In open events<small>.*data-space="f".*Fair.*<span>not in the book balance yet<\/span>.*<strong>€\s150,00<\/strong><\/div>$/);
  assert.match(line([ledger, closed]), / hidden><\/div>$/);
  const both = heldLine([{ ...fair, WaitingCents: -500 }, { ...fair, ID: "h", WaitingCents: 300 }]);
  assert.match(both, /data-space="f".*<\/button> −€\s5,00 · .*data-space="h".*<\/button> €\s3,00 · .*<strong class="negative">−€\s2,00<\/strong>$/);
  // Income below zero hangs below a zero line instead of looking like no income.
  const refunded = [r("income", 3000, "2027-03-01"), r("refund", 1000, "2027-04-01")];
  const signed = chart(ledger, refunded, [ledger]);
  const tall = [...signed.matchAll(/<rect class="trend-in" x="1" y="(\d+)" width="8" height="(\d+)">/g)].map((m) => m.slice(1).map(Number));
  const [march, april] = [tall[5], tall[6]];
  assert.deepEqual(march, [0, 75]);
  assert.deepEqual(april, [75, 25]);
  assert.match(signed, /<rect class="trend-axis" x="0" y="74.5" width="20" height="1">/);
  // The month chart's zero line shows only where a month needs it.
  assert.doesNotMatch(html, /trend-axis" x="0" y="[\d.]+" width="20"/);
});

test("event result bars share one zero line, at the left while no result is a loss", () => {
  const event = (Name, receipts, paid) => ({ ID: Name, Name, Starts: "2027-05-01", ReceiptsCents: receipts, PaidCents: paid, OutstandingCents: 0 });
  const gains = trendEvents([event("Fair", 5000, 0), event("Dinner", 20000, 0)]);
  assert.equal([...gains.matchAll(/<rect class="trend-axis" x="0" y="0" width="1" height="10">/g)].length, 2);
  assert.match(gains, /<rect class="trend-in" x="0" y="1" width="200" height="8">/);
  assert.match(gains, /<rect class="trend-in" x="0" y="1" width="50" height="8">/);
  const mixed = trendEvents([event("Fair", 5000, 0), event("Dinner", 0, 10000)]);
  assert.equal([...mixed.matchAll(/<rect class="trend-axis" x="99.5" y="0" width="1" height="10">/g)].length, 2);
  assert.match(mixed, /<rect class="trend-out" x="0" y="1" width="100" height="8">/);
  assert.match(mixed, /<rect class="trend-in" x="100" y="1" width="50" height="8">/);
  const losses = trendEvents([event("Fair", 0, 5000)]);
  assert.match(losses, /<rect class="trend-axis" x="199" y="0" width="1" height="10">/);
  assert.match(losses, /<rect class="trend-out" x="0" y="1" width="200" height="8">/);
});

test("the overdue invoices count every payment, also one after the chosen reporting period", () => {
  const at = (ID, Kind, Date, Data = {}) => ({ ID, Kind, Data: { Date, ...Data } });
  const ledger = { ID: "c", Name: "Cashbook", General: true, Starts: "2042-01-01", Ends: "2042-12-31" };
  const rows = [
    at("january", "period", "2042-01-01", { To: "2042-01-31", Label: "January" }),
    at("claim", "sponsorship", "2042-01-05", { Amount: 5000, Label: "Practice banner" }),
    at("invoice", "original", "2042-01-06", { Reference: "claim", Number: 4, Note: JSON.stringify({ context: { "invoice.total_cents": 5000 } }), Fields: {} }),
    at("paid", "payment", "2042-02-10", { Amount: 5000, Reference: "claim" }),
  ];
  const on = (list, periodID = "") => cashbookOverview(ledger, list, { periodID, day: "2042-03-31" }), panel = (periodID) => on(rows, periodID);
  assert.doesNotMatch(panel(""), /class="overdue"/);
  // January alone does not hold the February payment, and the invoice is still paid.
  assert.doesNotMatch(panel("january"), /class="overdue"/);
  // Without the payment it is overdue in both views.
  const open = rows.slice(0, 3);
  assert.match(on(open, "january"), /class="overdue"/);
  // A claim raised since its invoice is listed with the way to correct the
  // invoice, not to a reminder that could not name what is owed.
  assert.match(on(open), /data-doc="reminder"[^>]*>Payment reminder</);
  const invoiced = { ...open[2], Data: { ...open[2].Data, Note: JSON.stringify({ profile: "invoice_transfer_a4", context: { "invoice.total_cents": 4000 } }) } };
  const changed = on([open[0], open[1], invoiced]);
  assert.match(changed, /Amount changed since the invoice/);
  assert.match(changed, /data-doc="invoice" data-sponsorship="claim">Correct invoice</);
  assert.doesNotMatch(changed, /Payment reminder</);
  // An invoice whose archive names no amount is corrected first as well.
  const unnamed = { ...open[2], Data: { ...open[2].Data, Note: "{}" } };
  const unknown = on([open[0], open[1], unnamed]);
  assert.match(unknown, /The invoice names no amount/);
  assert.match(unknown, /data-doc="invoice" data-sponsorship="claim">Correct invoice</);
});
test("an incoming invoice counts in no total until an expense pays it", () => {
  const bill = (id, amount, due) => ({ ID: id, Kind: "bill", Data: { Date: "2042-02-01", Label: id, Amount: amount, Fields: { due } } });
  const pay = (bill, amount, extra = {}) => ({ ID: "pay-" + bill + amount, Kind: "expense", Data: { Date: "2042-02-10", Label: "Pay", Amount: amount, Fields: { bill }, ...extra } });
  const rows = [bill("late", 48000, "2042-03-31"), bill("soon", 12000, "2042-02-15"), bill("done", 5000, "2042-02-20"),
    pay("late", 30000), pay("done", 5000), pay("late", 9999, { Retired: true })];
  assert.deepEqual(openBills(rows).map((b) => [b.bill.ID, b.paid, b.open]), [["soon", 0, 12000], ["late", 30000, 18000]]);
  const figures = summary(rows.filter((r) => r.Kind === "bill"));
  assert.equal(figures.receipts + figures.paid + figures.costs, 0);
});

test("what is to be done stands right below the figures, counted, and leads to it", () => {
  const ledger = { ID: "c", Name: "Cashbook", General: true, Starts: "2043-01-01", Ends: "2043-12-31" };
  const row = (ID, Kind, Date, Data = {}) => ({ ID, Kind, Data: { Date, Label: ID, ...Data } });
  const rows = [
    row("late", "bill", "2043-02-01", { Amount: 48000, Fields: { due: "2043-03-01" } }),
    row("soon", "bill", "2043-02-01", { Amount: 12000, Fields: { due: "2043-04-15" } }),
    row("banner", "sponsorship", "2043-03-01", { Amount: 50000, Fields: { settlement: "transfer", due: "2043-03-20" } }),
    row("fuel", "expense", "2043-03-05", { Amount: 4500 }),
    row("hose", "expense", "2043-03-06", { Amount: 9900 }),
    row("slip", "attachment", "2043-03-06", { Reference: "hose", FileAvailable: true }),
    row("dues", "income", "2043-03-07", { Amount: 20000 }),
    row("start", "opening", "2043-01-01", { Amount: 100000 }),
  ];
  const fair = { ID: "f", Name: "Fair", General: false }, ball = { ID: "b", Name: "Ball", General: false, Closed: true };
  const shown = (extra = {}, e = ledger, list = rows, role = "Admin", periodID = "") => cashbookOverview(e, list, { role, periodID, day: "2043-03-31", events: [ledger, fair, ball], ...extra });
  const phone = overview(ledger, rows, 0, 0, true, false, "Admin", "", true, false, { remindDay: "2043-03-31", events: [ledger, fair, ball], folds: new Set() });
  // The figures' own links are tests/booking-filters.test.mjs's.
  const filters = (html) => [...html.matchAll(/class="(?!text-button kpi-link)[^"]*"[^>]* data-page="Journal" data-filters="([^"]*)"/g)].map((m) => JSON.parse(m[1].replaceAll("&quot;", '"')));
  const html = shown();
  // Income and expenses each have a tile of their own beside the balance and the result.
  assert.deepEqual([...html.matchAll(/<div class="kpi [^"]*"><span>(.*?)<\/span><strong>(.*?)<\/strong>/g)].map((m) => [m[1], m[2]]).slice(1, 3),
    [["Income", eur(20000)], ["Expenses", eur(14400)]]);
  assert.match(html, /<div class="kpis row">/);
  // What is open comes before the last bookings, on a phone too, with the number of its lines.
  const parts = (page) => [...page.matchAll(/<h2[^>]*>(.*?)<\/h2>(?:<span class="muted">(\d+ open)<\/span>)?/g)].map((m) => m[1] + (m[2] ? " " + m[2] : "")).slice(0, 2);
  assert.deepEqual([parts(html), parts(phone)], [["To do 3 open", "Recent transactions"], ["To do 3 open", "Recent transactions"]]);
  // On a computer the report that is due is one of these lines, once the server has said so; until then its place is empty.
  assert.match(html, /<div class="tasks"><div id="donors-due"><\/div><a class="task" href="#transfers">/);
  const report = shown({ due: '<button class="task">Donation report</button>' });
  assert.deepEqual([parts(report)[0], report.includes('<div id="donors-due"><button class="task">Donation report</button></div>')], ["To do 4 open", true]);
  // The receipts waiting for their booking come first, with what is known of them.
  const receipts = shown({ receipts: ["2 receipts are waiting for their booking", "Day and amount are read already"], unsent: "1 is still on this phone" });
  assert.deepEqual([...receipts.matchAll(/class="task"[^>]*>.*?<strong>(.*?)<\/strong><small>(.*?)<\/small>/g)].map((m) => m.slice(1, 3)).slice(0, 2),
    [["2 receipts are waiting for their booking", "Day and amount are read already"], ["Receipts not sent yet", "1 is still on this phone"]]);
  assert.deepEqual(parts(receipts)[0], "To do 5 open");
  // Nothing open shows nothing: the closing and the events are in the menu.
  const calm = shown({}, ledger, rows.filter((r) => ["start", "dues", "hose", "slip"].includes(r.ID)));
  assert.doesNotMatch(calm, /class="task"|Next steps/);
  assert.match(calm, /<section id="to-do" hidden>/);
  assert.equal(parts(calm)[1], "Recent transactions");
  // A cashbook without an opening balance names the steps of its setup first, which nobody counts.
  const fresh = shown({}, ledger, rows.filter((r) => r.ID !== "start"));
  assert.deepEqual([...fresh.matchAll(/class="task"[^>]*>.*?<strong>(.*?)<\/strong>/g)].map((m) => m[1]),
    ["Organization profile", "Treasury accounts", "Contacts", "Expected bank transfers", "Incoming invoices to pay", "Expenses without a document"]);
  assert.equal(parts(fresh)[0], "Next steps");
  // That one is set up, also while a period after its opening balance is shown.
  const spring = row("spring", "period", "2043-03-01", { To: "2043-03-31" });
  assert.equal(parts(shown({}, ledger, [...rows, spring], "Admin", "spring"))[0], "To do 3 open");
  assert.equal(parts(shown({}, ledger, [...rows.filter((r) => r.ID !== "start"), spring], "Admin", "spring"))[0], "Next steps");
  assert.doesNotMatch(shown({ day: "" }, ledger, rows.filter((r) => r.ID !== "start"), "Read"), /class="task"/);
  // Each list of open cases has a line with its number, sum and late ones, leading to the list.
  assert.match(html, /<section id="bills" class="overdue"/);
  assert.ok(html.includes('<a class="task" href="#bills">') && html.includes("2 open · " + eur(60000) + " · 1 overdue"));
  assert.match(html, /<section id="transfers" class="overdue"/);
  assert.ok(html.includes('<a class="task" href="#transfers">') && html.includes("1 open · " + eur(50000) + " · 1 overdue"));
  assert.doesNotMatch(html, /href="#overdue"/);
  // The expense with a receipt is not counted; the line opens the cashbook on the others.
  assert.ok(html.includes("<strong>Expenses without a document</strong><small>1 booking · " + eur(4500) + "</small>"));
  assert.deepEqual(filters(html).filter((f) => f.kind), [{ kind: "expense", document: "missing" }]);
  assert.equal(rows.filter((r) => journalMatches(r, { kind: "expense", document: "missing" }, documentedBookings(rows))).length, 1);
  // Without the right to issue originals no case is listed, and a closed cashbook asks for no receipts.
  assert.doesNotMatch(shown({ day: "" }), /class="task" href="#|Expenses without a document/);
  assert.doesNotMatch(shown({}, { ...ledger, Closed: true }), /Expenses without a document/);
  // A month with bookings leads to them, in the line under the bars and in
  // the table; a month without bookings leads nowhere.
  const march = { from: "2043-03-01", until: "2043-03-31" };
  assert.deepEqual(filters(html).filter((f) => f.from), [march, march]);
  assert.match(html, /<button type="button" class="text-button" tabindex="-1" data-page="Journal" data-filters="[^"]*">Show bookings<\/button><\/div>/);
  assert.match(html, /<tr><th scope="row"><button type="button" class="text-button" data-page="Journal" data-filters="[^"]*"><span>Mar<\/span> 2043 <span class="visually-hidden">Show bookings<\/span><\/button><\/th>/);
  // With a reporting period the month is cut to the period's days.
  const within = [...rows, row("week", "period", "2043-03-04", { To: "2043-03-06" })];
  assert.deepEqual(filters(shown({}, ledger, within, "Admin", "week")).filter((f) => f.from), [{ from: "2043-03-04", until: "2043-03-06" }, { from: "2043-03-04", until: "2043-03-06" }]);
});

test("a receipt whose file has not arrived documents no booking yet", () => {
  const rows = [
    { ID: "a1", Kind: "attachment", Data: { Reference: "b1", FileAvailable: true } },
    { ID: "a2", Kind: "attachment", Data: { Reference: "b2", FileAvailable: false } },
    // An issued document as the page reads it, as the evidence package holds it,
    // and a donation's, which who may not see the donor gets without its file.
    { ID: "o1", Kind: "original", Data: { Reference: "b3", FileAvailable: true } },
    { ID: "o2", Kind: "original", Data: { Reference: "b4", PDF: "x", DOCX: "y" } },
    { ID: "o3", Kind: "original", Data: { Reference: "b5" } },
    { ID: "e1", Kind: "expense", Data: { Reference: "b6", FileAvailable: true } },
  ];
  assert.deepEqual([...documentedBookings(rows).keys()].sort(), ["b1", "b3", "b4"]);
});

test("renewals pair each receivable with one sponsor, the same text first", () => {
  const claim = (ID, Label, Contact = "") => ({ ID, Data: { Label, Contact } });
  // Last year Acme had the banner; the programme had no contact. This year
  // Acme has both: the programme still renews the contactless one.
  const acme = { Contact: "acme", Label: "Banner" }, programme = { Contact: "", Label: "Programme" };
  const pairs = renewedSponsors([programme, acme], [claim("p", "Programme", "acme"), claim("b", "Banner", "acme")]);
  // Each names the receivable that renewed it.
  assert.deepEqual([...pairs].map(([x, r]) => x.Label + " " + r.ID).sort(), ["Banner b", "Programme p"]);
  // Row order does not leave a renewal open: the first pairing is taken back.
  const two = renewedSponsors([programme, acme], [claim("b", "Banner", "acme"), claim("p", "Programme", "acme")]);
  assert.equal(two.size, 2);
  // An archived sponsor merged into none renews only with a receivable without a contact.
  const archived = { Contact: "", Label: "Banner", Archived: true };
  assert.equal(renewedSponsors([archived], [claim("x", "Banner", "other")]).size, 0);
  assert.equal(renewedSponsors([archived], [claim("y", "Banner")]).size, 1);
  // A sponsor with several receivables renews each by its text.
  const tent = { Contact: "acme", Label: "Tent" };
  assert.deepEqual([...renewedSponsors([acme, tent], [claim("t", "Tent", "acme")]).keys()], [tent]);
});

test("a receivable renews the one of last year it was created from, and no other one", () => {
  const alike = ["1", "2"].map((ID) => ({ ID, Contact: "acme", Label: "Banner" }));
  const from = (ID, Renews, Contact = "acme") => ({ ID, Data: { Label: "Banner", Contact, Renews } });
  const renewed = (...current) => [...renewedSponsors(alike, current)].map(([x, r]) => x.ID + r.ID).sort();
  assert.deepEqual(renewed(from("r", "2")), ["2r"]);
  // Two created from the same leave the other one open.
  assert.deepEqual(renewed(from("r", "2"), from("s", "2")), ["2r"]);
  // One entered by hand takes what is left.
  assert.deepEqual(renewed(from("r"), from("s", "1")), ["1s", "2r"]);
  // Given to another contact, it renews none. One whose source is gone is matched.
  assert.deepEqual(renewed(from("r", "2", "other")), []);
  assert.deepEqual(renewed(from("r", "gone")), ["1r"]);
  // Last year's contact is archived, and another was chosen for the new one.
  const archived = { ID: "3", Contact: "", Label: "Banner", Archived: true };
  assert.deepEqual([...renewedSponsors([archived], [from("r", "3", "new")]).keys()], [archived]);
});

test("of the same text for two events, the event asked for counts as renewed, in whichever workspace", async () => {
  const { renewalList } = await import("../web/sponsor-renewals.js");
  const names = ["Fair", "Ball"], sponsors = names.map((Event) => ({ ID: Event, Here: true, Contact: "acme", Label: "Banner", Event }));
  const claim = (ID, Data) => ({ ID, Kind: "sponsorship", Data: { Contact: "acme", Label: "Banner", ...Data } });
  const renewed = (others, entries, scope, assignments) =>
    renewalList({ sponsors, others }, entries, scope, assignments).filter((x) => x.renewed).map((x) => x.sponsor.Event + " " + x.renewed.ID);
  const books = { General: true, Name: "Books" };
  // Here in the cashbook, here in the event, and in another workspace.
  assert.deepEqual(renewed([], [claim("r", { Fields: { event: " ball" } })], books), ["Ball r"]);
  assert.deepEqual(renewed([], [claim("r", {})], { Name: "Ball" }), ["Ball r"]);
  assert.deepEqual(renewed([{ ID: "r", Contact: "acme", Label: "Banner", Event: "Ball" }], [], books), ["Ball r"]);
  // Both asked: each by its own, in any order. One for no event renews one of them.
  assert.deepEqual(renewed([], [claim("b", { Fields: { event: "Ball" } }), claim("f", { Fields: { event: "Fair" } })], books), ["Fair f", "Ball b"]);
  assert.equal(renewed([], [claim("r", {}), claim("b", { Fields: { event: "Ball" } })], books).join(), "Fair r,Ball b");
  // The fair keeps its own where the ball can take one for another event.
  for (const order of [["f", "x"], ["x", "f"]])
    assert.deepEqual(renewed([], order.map((ID) => claim(ID, { Fields: { event: ID === "f" ? "Fair" : "Market" } })), books), ["Fair f", "Ball x"]);
  // One naming no event was for the event a payment of it is assigned to.
  const payment = { ID: "p", Kind: "payment", Data: { Reference: "r" } };
  assert.deepEqual(renewed([], [claim("r", {}), payment], books, { p: { Event: "e", Name: "Ball" } }), ["Ball r"]);
  assert.deepEqual(renewed([], [claim("r", { Fields: { event: "Fair" } }), payment], books, { p: { Event: "e", Name: "Ball" } }), ["Fair r"]);
  // Paid in parts for two events, it was for the one with the first ID, as the
  // server has it, whichever payment came last and whichever name comes first.
  const fair = { Event: "1c", Name: "Fair" }, ball = { Event: "2a", Name: "Ball" };
  for (const [p, q] of [[fair, ball], [ball, fair]])
    assert.deepEqual(renewed([], [claim("r", {}), payment, { ...payment, ID: "q" }], books, { p, q }), ["Fair r"]);
  // A receivable left with a duplicate counts for the contact kept, as the
  // server says it for other workspaces; one of an archived contact for none.
  const contact = (ID, Data) => ({ ID, Kind: "contact", Data });
  const twice = [contact("old", { Retired: true, Fields: { mergedInto: "older" } }), contact("older", { Retired: true, Fields: { mergedInto: "acme" } }), contact("acme", {})];
  assert.deepEqual(renewed([], [...twice, claim("r", { Contact: "old", Fields: { event: "Ball" } })], books), ["Ball r"]);
  assert.deepEqual(renewed([], [contact("old", { Retired: true }), claim("r", { Contact: "old", Fields: { event: "Ball" } })], books), []);
});

test("a renewed receivable is last year's, with the amount entered and an event of this year", async () => {
  const { renewalList, renewalPanel, renewedReceivable, renewedReceivables } = await import("../web/sponsor-renewals.js");
  const line = (Description, QuantityMilli, UnitCents) => ({ Description, QuantityMilli, UnitCents });
  const sponsor = (ID, Label, Amount, more = {}) => ({ ID, Label, Amount, Contact: "c-" + ID, ContactLabel: "Sponsor " + ID, ClaimType: "", Here: true, Event: "", ...more });
  const board = sponsor("a", "Board", 10000, { ClaimType: "invoice", Lines: [line("Board", 1000, 10000)] });
  const many = sponsor("b", "Tyres", 7000, { Lines: [line("Tyres", 2000, 2500), line("Page", 1000, 2000)] });
  const pack = sponsor("c", "Crates", 6000, { Lines: [line("Crate", 3000, 2000)] });
  const prizes = sponsor("d", "Prizes", 4000, { General: true, Named: true, Event: "Summer  Fete" });
  const form = { elements: Object.fromEntries([["Date", { value: "2041-02-01" }], ...["112,50", "70,00", "60,00", "15+5"].map((value, i) => ["amount-" + i, { value }])]) };
  const cashbook = { General: true }, events = [{ Name: "Books", General: true }, { Name: "summer fete" }];
  const made = renewedReceivables(form, [board, many, pack, prizes], cashbook, events);
  assert.deepEqual(made.map((d) => [d.Label, d.Amount, d.Contact, d.Date, d.Fields.claimType, d.Fields.pledge, d.Fields.event]), [
    ["Board", 11250, "c-a", "2041-02-01", "invoice", "Offen", undefined],
    ["Tyres", 7000, "c-b", "2041-02-01", "sponsor", "Offen", undefined],
    ["Crates", 6000, "c-c", "2041-02-01", "sponsor", "Offen", undefined],
    // The event is named as it is called this year.
    ["Prizes", 2000, "c-d", "2041-02-01", "sponsor", "Offen", "summer fete"],
  ]);
  // The one line item of a single piece takes the amount; others keep theirs,
  // so that the items always add up to the amount.
  assert.deepEqual(made[0].Lines, [line("Board", 1000, 11250)]);
  assert.deepEqual([made[1].Lines, made[2].Lines, made[3].Lines], [many.Lines, pack.Lines, undefined]);
  for (const d of made.slice(0, 3)) assert.equal(d.Lines.reduce((n, l) => n + (l.QuantityMilli * l.UnitCents) / 1000, 0), d.Amount);
  // Without an event of that name this year, and within an event, none is named.
  assert.equal(renewedReceivable(prizes, cashbook, []).Fields.event, undefined);
  assert.equal(renewedReceivable(prizes, { General: false }, events).Fields.event, undefined);
  // Of two alike the one chosen is renewed, though only a payment, not the
  // document, says it was for the fete.
  const twins = [sponsor("f", "Banner", 5000), sponsor("g", "Banner", 5000, { Contact: "c-f", Event: "Summer Fete" })];
  assert.deepEqual(renewalList({ sponsors: twins, others: [] }, [{ ID: "r", Kind: "sponsorship", Data: renewedReceivable(twins[1], cashbook, events) }], cashbook)
    .map((x) => x.renewed?.ID), [undefined, "r"]);

  // One renewed in another workspace names it, and only the open ones can be ticked.
  const other = { ID: "z", Label: "Board", Contact: "c-a", Space: "Autumn <fete>", General: false };
  const away = sponsor("e", "Elsewhere", 1, { Here: false });
  const list = renewalList({ sponsors: [board, many, away], others: [other] }, [{ ID: "y", Kind: "sponsorship", Data: { Label: "Old", Contact: "c-b", Retired: true } }], cashbook);
  assert.deepEqual(list.map((x) => [x.sponsor.ID, x.renewed?.ID]), [["a", "z"], ["b", undefined]]);
  const html = renewalPanel("2040", list, new Set(["b"]), false);
  assert.match(html, /Renewed<\/span> <small>.*Autumn &lt;fete&gt;/);
  assert.deepEqual([...html.matchAll(/data-renew="(\w)"( checked)?/g)].map((m) => m[1] + (m[2] || "")), ["b checked"]);
  // With all renewed the list folds, as nothing is left to do.
  assert.match(html, /<details open>/);
  assert.match(renewalPanel("2040", list.slice(0, 1), new Set(), false), /<details>/);
});

test("an issued original suggests an email only while its recorded recipient matches", async () => {
  const { mailRecipient } = await import("../web/domain.js");
  const contact = { Data: { Label: "Muster GmbH", Address: "Übungsplatz 3\n1111 Probeort", Fields: { email: "office@example.invalid" } } };
  const issued = { archivedRecipient: "Muster  GmbH", address: "Übungsplatz 3 1111 Probeort" };
  assert.equal(mailRecipient(issued, contact).address, "office@example.invalid");
  // A name without a postal address is not enough: another contact of that
  // name would get the document.
  assert.deepEqual(mailRecipient({ archivedRecipient: "Muster GmbH", address: null }, contact), { address: "", unrecorded: true, changed: true });
  assert.deepEqual(mailRecipient({ archivedRecipient: "", address: "Übungsplatz 3" }, contact), { address: "", unrecorded: true, changed: true });
  assert.equal(mailRecipient({ ...issued, address: "Elsewhere 1" }, contact).address, "");
  assert.equal(mailRecipient({ ...issued, archivedRecipient: "Other GmbH" }, contact).address, "");
  // Recorded without an address, and still without one, it matches.
  const bare = { Data: { Label: "Muster GmbH", Fields: { email: "office@example.invalid" } } };
  assert.equal(mailRecipient({ archivedRecipient: "Muster GmbH", address: "" }, bare).address, "office@example.invalid");
});

test("the top bar's mark is the icon the navigation shows for the page", () => {
  // A page of the navigation, a tab of a section, an administration page with
  // its own entry, one without, and the pages the navigation does not list.
  assert.deepEqual(
    ["Übersicht", "Journal", "Zahlungen", "Vorlagen", "Benutzer", "Geschäftsjahre", "Konto und Sicherheit", "Anmeldung"].map(pageIcon),
    ["LayoutDashboard", "BookOpen", "CalendarDays", "Files", "Users", "Settings2", "Settings2", "Landmark"],
  );
  // Every administration page with an entry of its own is named beside the
  // mark, not by its section a second time.
  for (const page of ["Wallet list", "Feuerwehrkonten", "Backup", "Benutzer", "Audit-Log", "Systemstatus", "Erscheinungsbild"])
    assert.notEqual(titleOf(page), "Administration", page);
});

test("a quick filter is offered while the list has an entry for it, or while it is set", () => {
  const row = (ID, Kind, Data = {}) => ({ ID, Kind, Data: { Date: "2031-04-10", Amount: 1000, ...Data } });
  const presets = [
    ["This month", { from: "2031-04-01", until: "2031-04-30" }],
    ["Expenses without a document", { kind: "expense", document: "missing" }],
    ["Incoming invoices", { kind: "bill" }],
    ["Donations", { kind: "donation" }],
  ];
  // The kinds the online cashbook lists: bookings, and receipts and papers as entries of their own.
  const kinds = recordKinds("Journal", true);
  assert.ok(["income", "expense", "bill", "donation", "attachment", "paper"].every((kind) => kinds.includes(kind)));
  const offered = (rows, filters = {}, held = kinds) => offeredPresets(presets, rows, held, filters).map(([name]) => name);
  // The test is the list's own: with no other filter in force, a filter is offered exactly when the list it opens is not empty.
  const listed = (rows, filters) => rows.filter((r) => kinds.includes(r.Kind) && journalMatches(r, filters, documentedBookings(rows))).length;
  // An income-only list of another month has nothing for any of them.
  assert.deepEqual(offered([row("a", "income", { Date: "2031-02-01" })]), []);
  // A booking of the month; the expense has its receipt, so none is without a document.
  const receipt = row("r", "attachment", { Reference: "b", File: "x" });
  assert.deepEqual(offered([row("a", "income"), row("b", "expense", { Date: "2031-02-01" }), receipt]), ["This month"]);
  // A receipt of the month is an entry the cashbook lists under these dates,
  // as it does when they are set in the filter box; it is no expense without
  // a document, since only money bookings carry one.
  const receiptOnly = [row("b", "expense", { Date: "2031-02-01" }), receipt];
  assert.deepEqual(offered(receiptOnly), ["This month"]);
  assert.deepEqual(presets.map(([, preset]) => listed(receiptOnly, preset)), [1, 0, 0, 0]);
  // The same receipt in another month brings none.
  assert.deepEqual(offered([row("b", "expense", { Date: "2031-02-01" }), row("r", "attachment", { Reference: "b", File: "x", Date: "2031-02-02" })]), []);
  // An expense without one, an invoice and a donation each bring their filter.
  const mixed = [row("b", "expense", { Date: "2031-02-01" }), row("c", "bill", { Date: "2031-02-02" }), row("d", "donation", { Date: "2031-02-03" })];
  assert.deepEqual(offered(mixed), ["Expenses without a document", "Incoming invoices", "Donations"]);
  // A kind the list does not hold brings none.
  assert.deepEqual(offered(mixed, {}, ["income", "expense"]), ["Expenses without a document"]);
  // Other filters in force hide none: the choice reads the whole list and
  // stays as it is while the list is narrowed.
  assert.deepEqual(offered(mixed, { category: "Fest", from: "2031-05-01" }), ["Expenses without a document", "Incoming invoices", "Donations"]);
  // One that is set stays, with or without an entry, so that it can be taken back.
  assert.deepEqual(offered([row("a", "income", { Date: "2031-02-01" })], { kind: "bill" }), ["Incoming invoices"]);
  assert.deepEqual(offered([row("a", "income", { Date: "2031-02-01" })], { kind: "expense" }), []);
});

test("payments from a wallet named as the account lower its cash, with or without a method", () => {
  const Date = "2026-07-01";
  const rows = (Kind, Method, pooled) => [
    { ID: "w", Kind: "wallet", Data: {} },
    { Kind: "count", Data: { Wallet: "w", Phase: "Anfang", Date, PostingOrder: "1", Amount: 10000 } },
    { ID: "x", Kind, Data: { Wallet: "", Account: "w", Method, Date, PostingOrder: "2", Amount: 1500 } },
    { Kind: "count", Data: { Wallet: pooled ? "" : "w", Phase: "Ende", Date, PostingOrder: "3", Amount: 28500, ...(pooled ? { Fields: { countScope: "all" } } : {}) } },
  ];
  for (const [kind, method, want] of [
    ["reimbursement", "", 20000], ["fee", "", 20000], ["expense", "", 20000], ["expense", "Bar", 20000],
    ["income", "", 17000], ["expense", "Karte", 18500], ["outlay", "", 18500],
  ]) {
    assert.equal(counted(rows(kind, method, false), "w"), want, kind + " " + method);
    assert.equal(pooledRevenue(rows(kind, method, true)), want, "pooled " + kind + " " + method);
  }
  const payout = rows("payout", "", false);
  Object.assign(payout[2].Data, { Account: "terminal", To: "w" });
  assert.equal(counted(payout, "w"), 17000);
  const unnamed = rows("reimbursement", "", true);
  unnamed[2].Data.Account = "";
  assert.equal(pooledRevenue(unnamed), 18500);
});

test("the state of a backup target counts its last run with or without a schedule", async () => {
  const { backupState } = await import("../web/domain.js");
  const state = (health, more = {}, target = "s3") => backupState({ [target]: health, ...more }, target);
  for (const enabled of [true, false]) {
    assert.deepEqual(["failed", "warning", "ok", undefined].map((outcome) => state({ enabled, outcome })), ["failed", "warning", "", ""]);
    // Late counts beyond the alert's 15 minutes, and before a note.
    assert.deepEqual([900, 901].map((overdue) => state({ enabled, outcome: "warning", overdue })), ["warning", "overdue"]);
  }
  // S3 without its settings runs no more, but its schedule still falls overdue.
  const removed = { s3Configured: false };
  assert.deepEqual([{ outcome: "failed" }, { outcome: "warning" }, { outcome: "failed", overdue: 7200 }].map((health) => state(health, removed)), ["", "", "overdue"]);
  assert.equal(state({ outcome: "failed" }, removed, "local"), "failed");
  assert.deepEqual([backupState(null, "local"), backupState({}, "local")], ["", ""]);
});

test("a failed restore test counts until one of the same target passes", async () => {
  const { backupNotices, backupState, failedTests } = await import("../web/domain.js");
  const at = "2827-03-01T04:00:00Z", ok = { passed: at }, bad = { passed: at, failed: at };
  const answer = (local, s3, turn = ["local", "s3"], probe = "ok") => ({ probe: { outcome: probe }, testTurn: turn, tests: { local, s3 } });
  for (const [state, failed, shown] of [
    [answer(ok, ok), [], ""],
    // The local one passed since; the failure in S3 stays.
    [answer(ok, bad), ["s3"], "failed"],
    [answer(bad, bad), ["local", "s3"], "failed"],
    // A target without a schedule gets no turn that could settle an old failure.
    [answer(ok, bad, ["local"]), [], ""],
    [answer(ok, ok, undefined, "failed"), [], "failed"],
    [{ probe: { outcome: "ok" } }, [], ""],
  ]) assert.deepEqual([failedTests(state), backupState(state, "probe")], [failed, shown], JSON.stringify(state));
  assert.deepEqual([null, {}].map((state) => failedTests(state)), [[], []]);
  assert.equal(backupState(answer(ok, bad), "s3"), "");
  const told = (s3) => backupNotices({ tests: { s3 } });
  assert.deepEqual([told(ok), told({ untested: 36 })], [[], ["No restore test has passed with the S3 backup for 36 days. Test it by hand."]]);
});

test("an altered audit log stays reported until a later check finds it intact", async () => {
  const { auditLogNotice, auditLogState } = await import("../web/domain.js");
  const check = (Outcome) => ({ Outcome, At: "2826-12-27T03:00:00Z" });
  for (const [outcomes, broken, unfinished] of [
    [[], false, false],
    [["intact", "broken"], false, false],
    [["broken", "intact"], true, false],
    // A check that did not come to an end takes nothing back.
    [["unfinished", "unfinished", "broken", "intact"], true, true],
    [["unfinished", "intact", "broken"], false, true],
    [["unfinished"], false, true],
  ]) {
    const state = auditLogState(outcomes.map(check));
    assert.deepEqual([Boolean(state.broken), state.unfinished], [broken, unfinished], outcomes.join());
    const notice = auditLogNotice(state);
    assert.equal(notice.startsWith("Something is wrong"), broken);
    assert.equal(notice.startsWith("The weekly check"), unfinished && !broken);
  }
  assert.equal(auditLogNotice(auditLogState(undefined)), "");
  assert.equal(auditLogNotice({ broken: check("broken") }), "Something is wrong with the audit log: lines were altered or are missing. Found by the check of 27/12/2826, 04:00.");
});

test("a seal in the S3 storage tells an altered log that is right in itself", async () => {
  const { auditLogNotice, auditLogState, backupNotices } = await import("../web/domain.js");
  const check = (Outcome) => ({ Outcome, At: "2826-12-27T03:00:00Z" }), altered = "2826-12-24T03:20:04Z";
  const told = (checks, seals) => auditLogNotice(auditLogState(checks.map(check), seals));
  const sealed = "Something is wrong with the audit log: lines were altered or are missing. It does not match its seal of 24/12/2826, 04:20 in the S3 storage.";
  assert.equal(told(["intact"], { altered }), sealed);
  // No check of the log alone settles it; what one found itself names the line and comes first.
  assert.equal(told(["unfinished", "intact"], { altered }), sealed);
  assert.match(told(["broken"], { altered }), /Found by the check of 27\/12\/2826, 04:00\.$/);
  for (const seals of [null, undefined, {}, { at: altered, since: altered, altered: null, late: false }]) assert.equal(told(["intact"], seals), "");
  assert.deepEqual([{ late: true }, { late: false }, null].map((logSeals) => backupNotices({ logSeals }).length), [1, 0, 0]);
});

test("a missing key and a restore not settled hold for all backup targets", async () => {
  const { backupNotices } = await import("../web/domain.js");
  const key = "The backup key is missing, damaged or not the one of the archives here. Backups and restores wait until the right copy is in place.";
  const restore = "A restore is still being completed.";
  assert.deepEqual(backupNotices({ keyMissing: true, restorePending: true }), [key, restore]);
  assert.deepEqual([{ keyMissing: true }, { restorePending: true }].map(backupNotices), [[key], [restore]]);
  assert.deepEqual([null, undefined, {}, { keyMissing: false, restorePending: false, unprotected: false, space: null, keyCopy: { due: false } }].flatMap((answer) => backupNotices(answer)), []);
});

test("no backups, a disk filling up and an unchecked copy of the key are told for the installation", async () => {
  const { backupNotices } = await import("../web/domain.js");
  const now = Date.parse("2026-03-04T12:00:00Z"), told = (answer) => backupNotices(answer, now);
  const space = (hours) => ({ space: { low: true, free: 1, full: hours === null ? undefined : new Date(now + hours * 3600000).toISOString() } });
  assert.deepEqual([space(null), space(5), space(30), space(24 * 23 + 5)].map((answer) => told(answer)[0].split(". ")[0]), [
    "The storage for backups has no room for three more backups",
    "The storage for backups lasts for less than a day",
    "The storage for backups lasts for about one more day",
    "The storage for backups lasts for about 23 more days",
  ]);
  assert.deepEqual(told({ space: { low: false, free: 1 } }), []);
  assert.match(told({ unprotected: true })[0], /^No backup was made/);
  assert.match(told({ keyCopy: { due: true } })[0], /^Check your own copy/);
  assert.match(told({ keyCopy: { due: true, at: "2025-01-01T00:00:00Z" } })[0], /more than 180 days old/);
});

test("an advance stays open until it is repaid, alone or as a share", () => {
  const row = (Kind, ID, Data) => ({ ID, Kind, Data });
  const advances = [row("outlay", "a", { Amount: 1000 }), row("outlay", "b", { Amount: 2000 }), row("outlay", "c", { Amount: 3000 })];
  const alone = row("reimbursement", "r1", { Reference: "a", Amount: 1000 });
  const shared = row("reimbursement", "r2", { Amount: 2500, Allocations: { b: 500, c: 2000 } });
  const open = (rows, correcting) => openAdvances(rows, correcting).map((x) => [x.advance.ID, x.open]);
  assert.deepEqual(open(advances), [["a", 1000], ["b", 2000], ["c", 3000]]);
  assert.deepEqual(open([...advances, alone, shared]), [["b", 1500], ["c", 1000]]);
  // Correcting one, its own share is open again; what others repaid stays out.
  assert.deepEqual(open([...advances, alone, shared], shared), [["b", 2000], ["c", 3000]]);
  assert.deepEqual(open([...advances, alone, shared], alone), [["a", 1000], ["b", 1500], ["c", 1000]]);
  // An advance the corrected entry names stays listed, also with nothing open.
  const twice = row("reimbursement", "r3", { Reference: "a", Amount: 500 });
  assert.deepEqual(open([advances[0], alone, twice], twice), [["a", 0]]);
});

test("a time of day is Vienna's wherever the browser is set", () => {
  const zone = process.env.TZ;
  try {
    for (const TZ of ["America/New_York", "Asia/Tokyo", "Europe/Vienna"]) {
      process.env.TZ = TZ;
      assert.equal(clockTime("2026-07-01T22:30:05Z"), "02/07/2026, 00:30");
      assert.equal(clockTime("2026-01-01T22:30:05Z", true), "01/01/2026, 23:30:05");
    }
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

test("a document goes with its booking only where the list shows that booking", () => {
  const doc = (ID, Reference, Data) => ({ ID, Kind: "attachment", Data: { Reference, FileAvailable: true, ...Data } });
  const entries = [
    { ID: "november", Kind: "expense", Data: { Date: "2043-11-30" } },
    { ID: "contact", Kind: "contact", Data: {} },
    doc("invoice", "november", { Date: "2043-12-01" }),
    doc("pending", "november", { FileAvailable: false }),
    doc("loose", "", {}), doc("on-contact", "contact", {}), doc("lost", "gone", {}),
  ];
  assert.deepEqual([...documentsOnBookings(entries, () => true)], [["invoice", "november"]]);
  // Left out by a filter, the booking leaves its document in sight.
  assert.deepEqual([...documentsOnBookings(entries, (r) => r.Data.Date >= "2043-12-01")], []);
});
test("a document is filed under a booking without one first, the newest on top", () => {
  const row = (ID, Kind, Data) => ({ ID, Kind, Data: { Label: ID, ...Data } });
  const paper = (ID, Reference, Data = {}) => row(ID, "attachment", { Reference, File: "x", ...Data });
  const rows = [
    row("firm", "contact", {}),
    row("start", "opening", { Date: "2031-01-01", Amount: 1 }),
    row("old", "expense", { Date: "2031-02-01", Amount: 1 }),
    row("slip", "income", { Date: "2031-03-01", Amount: 1 }),
    row("first", "expense", { Date: "2031-03-04", Amount: 1, PostingOrder: "9" }),
    row("second", "expense", { Date: "2031-03-04", Amount: 1, PostingOrder: "10" }),
    row("till", "wallet", {}),
    row("gone", "wallet", { Retired: true }),
    paper("a", "slip"),
    // Its file has not arrived, so the booking still lacks one.
    paper("b", "old", { File: "" }),
    row("sent", "dispatch", {}),
  ];
  assert.deepEqual(pickOrder(rows).map(({ row, missing }) => row.ID + (missing ? "!" : "")), ["second!", "first!", "old!", "slip", "start", "till"]);
  // The entry a document belongs to stays offered.
  assert.deepEqual(pickOrder(rows, "gone").map(({ row }) => row.ID).slice(-3), ["start", "till", "gone"]);
});
