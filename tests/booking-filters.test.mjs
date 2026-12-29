import test from "node:test";
import assert from "node:assert/strict";
import {
  addressQuery, bookingPartners, boundToSpace, keepFilters, keptAtMost, keptFilters, keptNameProblem, knownFilters, listQuery, partnerOf, queriedList, sameList,
} from "../web/booking-filters.js";
import { eur, flowKinds, journalMatches, mergedContact, summary } from "../web/domain.js";
import { overview, recordKinds } from "../web/workplace.js";

const row = (ID, Kind, Data = {}) => ({ ID, Kind, Data: { Label: ID, Date: "2043-03-05", ...Data } });
const firm = "11111111-2222-4333-8444-555555555555", hall = "aaaaaaaa-2222-4333-8444-555555555555";

test("only known filters with a value they can have are read", () => {
  assert.deepEqual(
    knownFilters({
      kind: "bill", flow: "income", from: "2043-01-01", until: "31.12.2043", min: "10000", max: "1,5", document: "missing", category: "Fire & rescue",
      account: "", bar: null, method: 7, event: "x".repeat(501), partner: firm, filter: "hose", constructor: "x",
    }),
    { partner: firm, min: "10000", from: "2043-01-01", kind: "bill", flow: "income", category: "Fire & rescue", document: "missing" },
  );
  for (const wrong of [{ kind: "toString" }, { kind: "cash" }, { flow: "both" }, { document: "yes" }, { min: "-5" }, { from: "2043-99-99" }, { until: "2043-02-30" }, { from: "12043-01-01" }, null, undefined, "kind", ["bill"]]) assert.deepEqual(knownFilters(wrong), {});
});

test("an address carries the filters, and neither the search nor a typed name", () => {
  const list = { search: "87,50 & more?", filters: { kind: "expense", category: "Öl & Treibstoff", document: "missing" } };
  const query = listQuery(list);
  assert.deepEqual(queriedList(query), { search: list.search, filters: list.filters });
  assert.equal(listQuery({ search: "", filters: { kind: "", bar: "" } }), "");
  assert.deepEqual(queriedList(""), { search: "", filters: {} });
  assert.deepEqual(queriedList(undefined), { search: "", filters: {} });
  // A search comes back whole, however long: it stays the one in force.
  assert.equal(queriedList(listQuery({ search: "x".repeat(900), filters: {} })).search.length, 900);
  assert.deepEqual(queriedList(addressQuery(query)), { search: "", filters: list.filters });
  assert.equal(addressQuery("?search=hofer"), "");
  assert.equal(addressQuery(listQuery({ filters: { partner: "anna hofer", min: "500" } })), "?min=500");
  assert.equal(addressQuery(listQuery({ filters: { partner: firm } })), "?partner=" + firm);
  // Nor does an account that was typed as a source: it can name a person too.
  assert.equal(addressQuery(listQuery({ filters: { account: "Hofer's account", max: "500" } })), "?max=500");
  assert.equal(addressQuery(listQuery({ filters: { account: hall } })), "?account=" + hall);
  // The order they were set in makes no difference.
  assert.ok(sameList({ search: "", filters: { kind: "bill", from: "2043-01-01" } }, { search: "", filters: { from: "2043-01-01", kind: "bill", bar: "" } }));
  assert.ok(!sameList({ search: "x", filters: {} }, { search: "", filters: {} }));
});

test("a booking is with the contact it names, that of what it settles, or whom was typed", () => {
  const rows = [
    row(firm, "contact", { Label: "Pump Works Ltd" }),
    row(hall, "contact", { Label: "Town hall", Retired: true }),
    row("claim", "sponsorship", { Contact: firm }),
    row("paid", "payment", { Reference: "claim" }),
    row("bill", "bill", { Contact: firm, Reference: "R-7" }),
    row("settled", "expense", { Fields: { bill: "bill" } }),
    row("typed", "expense", { Fields: { issuer: " pump works  LTD " } }),
    row("dues", "income", { Fields: { payer: "Anna Example" } }),
    row("again", "income", { Fields: { payer: "anna example" } }),
    row("rent", "expense", { Fields: { issuer: "Town Hall" } }),
    row("gift", "donation", { Status: "Anonym", Contact: hall }),
    row("slip", "attachment", { Reference: "bill" }),
  ];
  const partner = partnerOf(rows), of = (id) => partner(rows.find((r) => r.ID === id));
  assert.deepEqual(["claim", "paid", "bill", "settled", "typed"].map(of), Array(5).fill(firm));
  assert.deepEqual(["dues", "again", "rent", "gift", "slip"].map(of), ["anna example", "anna example", hall, "", ""]);
  // Of two contacts with one name, the one in use counts.
  const twins = [row("old", "contact", { Label: "Bakery", Retired: true }), row("new", "contact", { Label: "bakery" }), row("older", "contact", { Label: "Bakery", Retired: true })];
  assert.equal(partnerOf(twins)(row("x", "expense", { Fields: { issuer: "Bakery" } })), "new");
  const kinds = recordKinds("Journal", true);
  assert.deepEqual(bookingPartners(rows, kinds), [
    { key: "anna example", name: "Anna Example", count: 2 },
    { key: firm, name: "Pump Works Ltd", count: 5 },
    { key: hall, name: "Town hall", count: 1 },
  ]);
  // The number is what the list with this filter alone shows.
  for (const { key, count } of bookingPartners(rows, kinds))
    assert.equal(rows.filter((r) => kinds.includes(r.Kind) && journalMatches(r, { partner: key }, undefined, partner)).length, count);
});

test("a contact merged into another is that one, also in closed periods", () => {
  // One merged into another that was merged in its turn, and one archived without a merge.
  const rows = [
    row(firm, "contact", { Label: "Pump Works Ltd" }),
    row("former", "contact", { Label: "Pump Works", Retired: true, Fields: { mergedInto: hall } }),
    row(hall, "contact", { Label: "Pumps and more", Retired: true, Fields: { mergedInto: firm } }),
    row("gone", "contact", { Label: "Old bakery", Retired: true }),
    row("bill", "bill", { Contact: "former" }),
    row("settled", "expense", { Fields: { bill: "bill" } }),
    row("statement", "import-source"),
    row("imported", "expense", { Reference: "statement", Fields: { bill: "bill" } }),
    row("typed", "expense", { Fields: { issuer: "pump works" } }),
    row("today", "expense", { Contact: firm }),
    row("bread", "expense", { Contact: "gone" }),
    row("lost", "expense", { Contact: "unknown" }),
  ];
  const partner = partnerOf(rows);
  assert.deepEqual(["bill", "settled", "imported", "typed", "today", "bread", "lost"].map((id) => partner(rows.find((r) => r.ID === id))), [firm, firm, firm, firm, firm, "gone", "unknown"]);
  assert.deepEqual(bookingPartners(rows, recordKinds("Journal", true)).find(({ key }) => key === firm), { key: firm, name: "Pump Works Ltd", count: 5 });
  // The partner of a filter kept before a merge, or before the typed name became a contact's.
  assert.deepEqual(["former", hall, firm, "pump works ltd", "anna example", "gone"].map((Contact) => partner({ Data: { Contact } })), [firm, firm, firm, firm, "anna example", "gone"]);
  // However many merges came one after another; two that name each other end all the same.
  const merged = (mergedInto) => ({ Retired: true, Fields: { mergedInto } });
  const chain = new Map([...Array.from({ length: 40 }, (_, i) => ["c" + i, merged("c" + (i + 1))]), ["c40", {}]]);
  assert.equal(mergedContact(chain, "c0"), "c40");
  assert.equal(mergedContact(new Map([["a", merged("b")], ["b", merged("a")]]), "a"), "b");
});

test("amounts and what a booking counts as narrow the list", () => {
  const rows = [row("a", "income", { Amount: 10000 }), row("b", "expense", { Amount: 9999 }), row("c", "refund", { Amount: 25000 }), row("d", "paper"), row("e", "transfer", { Amount: 12000 })];
  const found = (filters) => rows.filter((r) => journalMatches(r, filters)).map((r) => r.ID).join("");
  assert.equal(found({ min: "10000" }), "ace");
  assert.equal(found({ max: "10000" }), "ab");
  assert.equal(found({ min: "10000", max: "12000" }), "ae");
  assert.equal(found({ flow: "income" }), "ac");
  assert.equal(found({ flow: "expense" }), "b");
});

test("saved filters stay with their account and are read with care", () => {
  const held = new Map(), storage = { getItem: (key) => held.get(key) ?? null, setItem: (key, value) => held.set(key, String(value)) };
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
  try {
    assert.deepEqual(keptFilters("anna"), []);
    const mine = [{ name: "Open bills", space: "", search: "", filters: { kind: "bill" } }, { name: "Spring", space: "ledger", search: "fuel", filters: { from: "2043-03-01", until: "2043-05-31" } }];
    keepFilters("anna", mine);
    assert.deepEqual(keptFilters("anna"), mine);
    assert.deepEqual(keptFilters("ben"), []);
    held.set("bonfire-filters:anna", JSON.stringify([null, 5, { name: "x" }, { name: " ", query: "" }, { name: "n".repeat(90), query: "?kind=cash&bar=till", space: 4 }, ...Array(30).fill({ name: "y", query: "?kind=bill" })]));
    const read = keptFilters("anna");
    assert.equal(read.length, keptAtMost);
    assert.deepEqual(read[0], { name: "n".repeat(40), space: "", search: "", filters: { bar: "till" } });
    for (const broken of ["{", "null", '{"name":"x"}', "7"]) {
      held.set("bonfire-filters:anna", broken);
      assert.deepEqual(keptFilters("anna"), []);
    }
    storage.setItem = () => { throw new DOMException("full"); };
    assert.throws(() => keepFilters("anna", mine), /could not be saved/);
  } finally {
    delete globalThis.localStorage;
  }
  assert.deepEqual([boundToSpace({ kind: "bill", partner: firm, min: "1" }), boundToSpace({ bar: "till" }), boundToSpace({ from: "2043-01-01" })], [false, true, true]);
  assert.equal(keptNameProblem("Bills", ["Fuel"]), "");
  assert.match(keptNameProblem("", []), /Enter a name/);
  // The last place may have been taken in another tab meanwhile.
  assert.match(keptNameProblem("Bills", Array.from({ length: keptAtMost }, (_, i) => "Filter " + i)), /the most there can be/);
  assert.match(keptNameProblem("open  bills", ["Open Bills"]), /exists already/);
});

test("a figure of the overview leads to the entries it counts", () => {
  const ledger = { ID: "c", Name: "Cashbook", General: true, Starts: "2043-01-01", Ends: "2043-12-31" };
  const every = [...flowKinds.income, ...flowKinds.expense].map((kind, i) => row(kind, kind, { Date: "2043-0" + (1 + (i % 9)) + "-10", Amount: 1000 * (i + 1) + 7 }));
  const rows = [
    row("start", "opening", { Date: "2043-01-01", Amount: 842000 }), ...every, row("more", "income", { Amount: 100000 }), row("ink", "expense", { Amount: 1200 }), row("pens", "expense", { Amount: 300 }),
    row("move", "transfer", { Amount: 5000 }), row("bill", "bill", { Amount: 9900 }), row("advance", "outlay", { Amount: 100 }),
  ];
  const kinds = recordKinds("Journal", true);
  // The list holds every kind the figures count, else its sum would be another.
  assert.ok(every.every((r) => kinds.includes(r.Kind)));
  const shown = (list, period = "", online = true, e = ledger) => overview(e, list, 0, 0, true, false, "Admin", period, online, false, {});
  const links = (html) => [...html.matchAll(/<div class="kpi [^"]*"><span>(.*?)<\/span>.*?<\/div>/g)].map(([tile, title]) => {
    const link = /class="text-button kpi-link" data-page="Journal" data-filters="([^"]*)"><span>(.*?)<\/span>/.exec(tile);
    return [title, link && JSON.parse(link[1].replaceAll("&quot;", '"')), link?.[2]];
  });
  const plain = (n) => eur(Math.abs(n)).replace(/[^\d.,]/g, "");
  const check = (list, period) => {
    const within = period ? list.filter((r) => r.Data.Date >= period.from && r.Data.Date <= period.until) : list, money = summary(within);
    const [book, income, expenses, result] = links(shown(list, period && "part"));
    for (const [[title, filters, text], flow, sum] of [[income, "income", money.receipts], [expenses, "expense", money.paid]]) {
      assert.deepEqual(filters, { flow, ...period }, title);
      const listed = list.filter((r) => kinds.includes(r.Kind) && journalMatches(r, filters)), { receipts, paid } = summary(listed);
      assert.equal(flow === "income" ? receipts : paid, sum);
      assert.equal(text, "Show " + listed.length + " bookings");
    }
    assert.deepEqual(result.slice(1), [{ ...period }, "Calculated: " + plain(money.receipts) + " − " + plain(money.paid)]);
    return book;
  };
  const { ear } = summary(rows);
  assert.ok(ear > 0);
  assert.deepEqual(check(rows).slice(1), [{}, "Calculated: 8.420,00 + " + plain(ear)]);
  // Deposits held are in the balance and in no result: the sum names them.
  const held = [...rows, row("cups", "deposit", { Amount: 15000 }), row("back", "deposit-return", { Amount: 4000 })];
  assert.deepEqual(check(held).slice(1), [{}, "Calculated: 8.420,00 + " + plain(ear) + " + 110,00 in deposits"]);
  // More spent than taken in is subtracted.
  const loss = [rows[0], row("pump", "expense", { Amount: 50000 })];
  assert.equal(links(shown(loss))[0][2], "Calculated: 8.420,00 − 500,00");
  assert.equal(links(shown(loss))[2][2], "Show 1 booking");
  assert.deepEqual(links(shown(loss))[1].slice(1), [null, undefined]);
  // A reporting period without the opening balance has no balance to explain.
  const part = [...rows, row("part", "period", { Date: "2043-03-01", To: "2043-03-31" })];
  assert.deepEqual(check(part, { from: "2043-03-01", until: "2043-03-31" }).slice(1), [null, undefined]);
  // Nothing booked yet, an event and the offline device have no such links.
  assert.deepEqual(links(shown([rows[0]])).map((one) => one[2]), ["Calculated: 8.420,00 + 0,00", undefined, undefined, undefined]);
  assert.ok(links(shown(rows, "", false)).every((one) => !one[1]));
  assert.ok(links(shown(rows, "", true, { ...ledger, General: false })).every((one) => !one[1]));
});
