// The closing counts of an event's wallets, one after the other: which wallet
// comes next, what the title, the line after a save and the summary say.
import assert from "node:assert/strict";
import test from "node:test";
import { countSummary, countTitle, nextWallet, savedCount } from "../web/closing-counts.js";
import { sourceText } from "../web/i18n.js";
import { uncountedWallets, walletTable } from "../web/workplace.js";

const day = "2041-08-01";
const row = (Kind, Data, ID = Kind + Math.random()) => ({ ID, Kind, Data: { Date: day, ...Data } });
const wallet = (ID, Label, Bar = "") => row("wallet", { Label, Bar }, ID);
const count = (Wallet, Phase, Amount, Date = day) => row("count", { Wallet, Phase, Amount, Date, Fields: { countScope: Wallet ? "wallet" : "all" } });
// Names are framed so that the German interface leaves them as written.
const said = (text) => sourceText({ nodeType: 3, data: text }).replaceAll("\u00a0", " ");
// Each row as the text of each of its cells, an empty one too.
const text = (html) => [...html.matchAll(/(?:^|>)([^<]+)/g)].map(([, part]) => said(part)).join("");
const cells = (html) => [...html.matchAll(/<tr>(.*?)<\/tr>/g)].map(([, tr]) => [...tr.matchAll(/<t[hd]\b[^>]*>(.*?)<\/t[hd]>/g)].map(([, cell]) => text(cell)));

// By name, "Till 10" comes after "Till 9"; a bar's wallets stand together.
const tills = [wallet("c", "Till 10", "north"), wallet("a", "Till 2", "north"), wallet("d", "Desk"), wallet("b", "Till 9", "south")];

test("the next wallet follows the table and starts over at its end", () => {
  assert.deepEqual(uncountedWallets(tills).map((w) => w.ID), ["d", "a", "c", "b"]);
  assert.equal(nextWallet(tills, "d").ID, "a");
  // One counted in between, here or by someone else, is passed over.
  assert.equal(nextWallet([...tills, count("a", "Ende", 100)], "d").ID, "c");
  assert.equal(nextWallet([...tills, count("b", "Ende", 100)], "b").ID, "d");
  assert.equal(nextWallet([...tills, ...["a", "b", "c", "d"].map((id) => count(id, "Ende", 1))], "b"), undefined);
  // An interim count leaves the closing count to do.
  assert.equal(uncountedWallets([...tills, count("d", "Zwischenstand", 1)]).length, 4);
  // Counted together, no wallet is counted on its own.
  for (const phase of ["Anfang", "Ende"]) assert.deepEqual(uncountedWallets([...tills, count("", phase, 100)]), []);
});

test("the title names the wallet and how far the counting is", () => {
  const title = (rows, id) => said(countTitle(rows, id));
  assert.equal(title(tills, "a"), "Count closing balance · Till 2 · 1 of 4 wallets");
  assert.equal(title([...tills, count("d", "Ende", 1), count("a", "Ende", 1)], "c"), "Count closing balance · Till 10 · 3 of 4 wallets");
  // No wallet chosen yet, a single wallet, and nothing left to count.
  assert.equal(title(tills, ""), "Count closing balance · 1 of 4 wallets");
  assert.equal(title([wallet("only", "Till")], "only"), "Count closing balance · Till");
  assert.equal(title([...tills, ...["a", "b", "c", "d"].map((id) => count(id, "Ende", 1))], "a"), "Count closing balance · Till 2");
});

test("a saved count says what it took, and says nothing where that is not known", () => {
  const counted = [...tills, count("a", "Anfang", 10000, "2041-07-31"), count("a", "Ende", 25050, "2041-08-02"), row("supply", { Wallet: "a", Amount: 2000, Account: "safe", To: "a" })];
  // € 20,00 of change delivered during the event are no takings.
  assert.equal(said(savedCount(counted, "a")), "Saved: Till 2 · Closing count: € 250,50 · Cash takings: € 130,50");
  assert.equal(said(savedCount([...tills, count("d", "Ende", 500)], "d")), "Saved: Desk · Closing count: € 5,00");
});

test("the summary adds up, and stays open where an opening count is missing", () => {
  const two = [wallet("a", "Till 2"), wallet("b", "Till 10"), count("a", "Anfang", 10000), count("a", "Ende", 25000), count("b", "Ende", 8000)];
  assert.deepEqual(cells(countSummary(two)).slice(1), [
    ["All wallets", "€ 330,00", "Pending", "Pending"],
    ["Till 2", "€ 250,00", "€ 100,00", "€ 150,00"],
    ["Till 10", "€ 80,00", "Pending", "Pending"],
  ]);
  // Less than was there at the start is shown as what it is.
  assert.deepEqual(cells(countSummary([...two, count("b", "Anfang", 9000)])).slice(1).map((r) => r.slice(1)), [
    ["€ 330,00", "€ 190,00", "€ 140,00"],
    ["€ 250,00", "€ 100,00", "€ 150,00"],
    ["€ 80,00", "€ 90,00", "-€ 10,00"],
  ]);
  assert.equal(countSummary([wallet("only", "Till"), count("only", "Ende", 100)]), "");
  // Nor is there one before every wallet is counted on its own.
  assert.equal(countSummary(two.filter((r) => r.Data.Wallet !== "b")), "");
  assert.equal(countSummary([...tills, count("", "Ende", 100)]), "");
});

test("a pending closing count opens its form where counts can be entered", () => {
  const rows = [...tills, count("a", "Ende", 100), row("bar", { Label: "North" }, "north")];
  const buttons = (html) => [...html.matchAll(/data-count-wallet="(\w)" aria-label="([^"]*)"/g)].map(([, id, name]) => id + " " + said(name));
  assert.deepEqual(buttons(walletTable(rows)), []);
  assert.deepEqual(buttons(walletTable(rows, "", true)), [
    // In the sentence on what is missing, then each in its own row.
    "d Count closing balance · Desk", "c Count closing balance · Till 10", "b Count closing balance · Till 9",
    "d Pending · Count closing balance · Desk", "c Pending · Count closing balance · Till 10", "b Pending · Count closing balance · Till 9",
  ]);
  assert.deepEqual(buttons(walletTable([...tills, count("", "Anfang", 100)], "", true)), []);
  // A name is never markup.
  assert.doesNotMatch(walletTable([wallet("x", '"><img src=x>'), wallet("y", "Y")], "", true), /<img/);
});
