import test from "node:test";
import assert from "node:assert/strict";
import { cents } from "../web/domain.js";
import { csv, preview } from "../web/exchange.js";
import { sumsOtherRows } from "../web/historical.js";
import { mergeText } from "../web/templates.js";

test("generated receipt amounts, CSV labels and template values round-trip", async () => {
  // Reproducible synthetic cases include delimiters, quotes, newlines and Unicode.
  let seed = 7301;
  function next() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed;
  }
  const alphabet = ['"', ";", " ", "€", "\n", "Z", "{", "}", "ß", "'"];
  const rows = [];
  for (let i = 0; i < 256; i++) {
    const amount = next();
    const integer = Math.floor(amount / 100);
    const fraction = String(amount % 100).padStart(2, "0");
    assert.equal(cents(integer + (i % 2 ? "," : ".") + fraction), amount);
    const label = "Fixture " + i + Array.from({ length: next() % 23 }, () => alphabet[next() % alphabet.length]).join("");
    assert.equal(mergeText("Receipt {{label}} ({{amount}})", { label, amount }), "Receipt " + label + " (" + amount + ")");
    rows.push({ Kind: "income", Data: { Amount: amount, Label: label, Date: "2026-07-17" } });
  }
  const actual = await preview(new File([csv(rows)], "synthetic.csv"), []);
  assert.deepEqual(actual.map((r) => [r.amount, r.label]), rows.map((r) => [r.Data.Amount, r.Data.Label]));
  assert.throws(() => mergeText("{{missing}}", {}));
});

test("journal CSV escaping preserves spreadsheet-safe labels and real dates", async () => {
  const labels = ["- Main gate", "'- Main gate", "=1+1", "'ordinary", "@desk"];
  const rows = labels.map((Label) => ({ Kind: "income", Data: { Label, Date: "2028-02-29", Amount: 400 } }));
  const bad = { Kind: "income", Data: { Label: "Invalid date", Date: "2026-02-30", Amount: 100 } };
  const data = csv([...rows, bad]);
  assert.match(await data.text(), /"'=1\+1"/);
  const parsed = await preview(new File([data], "journal.csv"), rows);
  assert.deepEqual(parsed.slice(0, -1).map((r) => r.label), labels);
  assert.ok(parsed.slice(0, -1).every((r) => r.status === "Possible duplicate"));
  assert.equal(parsed.at(-1).status, "Needs review");
  const invalidKind = await preview(new File([csv([{ ...rows[0], Kind: "constructor" }])], "journal.csv"), []);
  assert.equal(invalidKind[0].status, "Needs review");
  assert.throws(() => mergeText("{{constructor}}", {}));
});

test("historical German journal headers retain their amount units", async () => {
  for (const [column, value] of [["Betrag_Cent", "305"], ["Betrag_EUR", "3,05"]]) {
    const source = `Datum;Art;Bezeichnung;${column}\n2026-11-26;income;Donation;${value}`;
    const rows = await preview(new File([source], "journal.csv"), []);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].amount, 305);
    assert.equal(rows[0].label, "Donation");
  }
  const mixed = new File(["Datum;Art;Description;Amount_Cents"], "journal.csv");
  await assert.rejects(preview(mixed, []), /Expected columns/);
});

test("a historical sum is a total when it reaches beyond its own row", () => {
  const sheet = "Buchungen Mai";
  for (const [formula, total] of [
    ["SUM(C2:C7)", true],
    ["SUM(Kassabuch!C:C)", true],
    ["SUM($C:$C)", true],
    ["SUM(2:9)", true],
    ["SUM(Januar:Kassabuch!D8)", true],
    ["SUM([Book.xlsx]Kassabuch!D8)", true],
    ["SUM(INDIRECT(\"C8\"))", true],
    ["SUM(2,3)", false],
    ["SUM(C8:E8)", false],
    ["SUM('Buchungen Mai'!B8:B8,2,IF(1=1,3,\"A:A\"))", false],
    ["SUM(IF(1=1,2,\"!\"),3)", false],
    ["SUM(IF(1=1,2,\"INDIRECT(\"),3)", false],
    ["SUM(Tabelle1[Betrag])", true],
    ["SUM(Tabelle1[[#This Row],[Betrag]],2)", false],
    ["SUM(Tabelle1[@Betrag],C8)", false],
    ["SUM(Tab1[@[Betrag netto]])", false],
    ["SUM(Tabelle1[[#This Row],[Netto]:[Steuer]])", false],
    ["SUM(Tabelle1[@[Netto]:[Steuer]])", false],
    ["SUM(Tabelle1[[#Data],[Netto]:[Steuer]])", true],
    ["C2+C3", false],
    ["SUMIF(C2:C7,\">0\",C2:C7)", true],
    ["SUMMEWENN(C2:C7;\">0\")", true],
    ["SUMIFS(D:D,B:B,\"Fest\")", true],
    ["SUMPRODUCT(C2:C7,D2:D7)", true],
    ["_xlfn.AGGREGATE(9,6,C2:C7)", true],
    ["DSUM(A1:D7,\"Betrag\",F1:F2)", true],
    ["SUMIFS(C8:E8,B8:D8,\">0\")", false],
    ["SUMPRODUCT(C8:E8,C8:E8)", false],
    // In a plain formula a factor outside the sum leaves a sum within the row
    // a calculation; what the sum itself reaches still decides.
    ["SUMPRODUCT(C8:E8)*$J$1", false],
    ["ROUND(SUM(C8:E8)*Kurs!B1,2)", false],
    ["$J$1*SUM(C2:C7)", true],
    ["SUM(C8,SUM(C2:C7))", true],
    ["SUM(C8,MAX(C2:C7))", true],
    // A factor from a table or a quoted sheet keeps the row blocked.
    ["SUM(C8:E8)*Tabelle1[Kurs]", true],
    ["SUM(C8:E8,Tabelle1[Betrag])", true],
    // Quoted sheet names and table references are judged as a whole.
    ["SUM('FY)2026'!C2:C7)", true],
    ["SUM('Q(1'!C8)", true],
    ["SUM('It''s (Mai)'!C8)", true],
    ["SUM('Buchungen Mai'!C8:E8)*'Kurs (EUR)'!B1", true],
    ["SUM('Buchungen Mai'!C8:E8)*$J$1", false],
    ["DeptSales['#OfItems]*SUM(C2:C7)", true],
    ["SUM(DeptSales['#OfItems])", true],
    ["SUM(C8:E8)*Tab[Kurs (EUR)]", true],
    ["SUM(Tab[Betrag (netto)])", true],
  ]) assert.equal(sumsOtherRows(formula, 8, sheet), total, formula);
  // Unclosed and deeply nested sums are read quickly.
  const nested = "SUM(".repeat(20000) + "C8";
  const begun = performance.now();
  assert.equal(sumsOtherRows(nested, 8, sheet), false);
  assert.ok(performance.now() - begun < 250, "nested sums must be read quickly");
  const deep = "SUM(".repeat(20000) + "C8" + ")".repeat(20000);
  const read = performance.now();
  assert.equal(sumsOtherRows(deep, 8, sheet), false);
  assert.ok(performance.now() - read < 250, "closed nested sums must be read in one pass");
  // A long name is read once, not again from each of its characters: the
  // scan stays well below a second, where it once took seconds.
  const long = "SUM(" + "A".repeat(32768) + ")";
  const started = performance.now();
  assert.equal(sumsOtherRows(long, 8, sheet), false);
  assert.ok(performance.now() - started < 250, "a long name must not be scanned again from each character");
});
