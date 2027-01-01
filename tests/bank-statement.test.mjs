import assert from "node:assert/strict";
import test from "node:test";
import { csvLines, csvRows, emptyMark, guessMapping, lineMarks, mappingByContent, readStatement, statementCents, statementDate, statementText, textParts } from "../web/bank-statement.js";

test("bank amounts read in the ways banks write them", () => {
  const cases = {
    "1.234,56": 123456, "-1.234,56": -123456, "1234.56": 123456, "1,234.56": 123456, "12,5": 1250,
    "1.234": 123400, "+50,00": 5000, "1.234,56-": -123456, "(12,00)": -1200, "1 234,56 €": 123456,
    "1 234,56": 123456, "EUR 7,00": 700, "0,01": 1, "1.234.567,89": 123456789, "1'234.50": 123450,
  };
  for (const [raw, cents] of Object.entries(cases)) assert.equal(statementCents(raw), cents, raw);
  for (const raw of ["abc", "1.234.56", "1,2,3", "12,345,6", "-5,00-", "(-5,00)", "+5,00-", "--5,00", "-", "99999999999,00", "9".repeat(400)]) assert.throws(() => statementCents(raw), /Unreadable amount/, raw);
  assert.throws(() => statementCents(" "), /^Error: Missing amount$/);
  assert.ok(Object.is(statementCents("-0,00"), 0), "a zero has no sign");
});

test("bank dates read as ISO dates and impossible days are refused", () => {
  assert.equal(statementDate("2026-12-31"), "2026-12-31");
  assert.equal(statementDate("2026-12-31T10:15:00+01:00"), "2026-12-31");
  assert.equal(statementDate("2026-12-31T10:15:00"), "2026-12-31");
  assert.equal(statementDate("2026-12-31 23:59"), "2026-12-31");
  assert.equal(statementDate("2026-12-31+01:00"), "2026-12-31");
  // A moment counts on the day it was in Vienna.
  assert.equal(statementDate("2026-12-31T23:30:00Z"), "2027-01-01");
  assert.equal(statementDate("2026-06-30T22:30:00.123Z"), "2026-07-01");
  assert.equal(statementDate("2026-12-31T23:30:00,500Z"), "2027-01-01");
  assert.equal(statementDate("2026-12-31T23:30:00+0000"), "2027-01-01");
  assert.equal(statementDate("2026-12-31 23:30:00Z"), "2027-01-01");
  assert.equal(statementDate("2026-12-31 23:30:00"), "2026-12-31");
  assert.equal(statementDate("31.12.2026"), "2026-12-31");
  assert.equal(statementDate("1.2.26"), "2026-02-01");
  assert.equal(statementDate("05/03/2026"), "2026-03-05");
  for (const raw of ["", "31.02.2026", "2026-13-01", "12/2026", "2026-12-311", "2026-12-31x", "2026-02-31T23:30:00Z", "2026-02-29T10:00:00+01:00", "2026-12-31T25:00:00Z"]) assert.throws(() => statementDate(raw), /Unreadable date/, raw);
});

test("a CSV export reads with its separator, quotes and line breaks", () => {
  const text = '﻿Datum;Betrag;Text;"Name"\r\n01.03.2026;"-1.234,56";"Miete; März";"Synthetic ""Landlord"""\r\n\r\n02.03.2026;50,00;"two\nlines";Sponsor\n';
  const rows = csvRows(text);
  assert.deepEqual(rows, [
    ["Datum", "Betrag", "Text", "Name"],
    ["01.03.2026", "-1.234,56", "Miete; März", 'Synthetic "Landlord"'],
    ["02.03.2026", "50,00", "two\nlines", "Sponsor"],
  ]);
  assert.deepEqual(csvRows("a,b\n1,2"), [["a", "b"], ["1", "2"]]);
  // A quote left open would swallow the lines after it: the file is refused.
  assert.throws(() => csvRows('Datum;Betrag;Text\n01.03.2026;5,00;"open\n02.03.2026;7,00;Later\n'), /^Error: The statement ends inside a quoted field\.$/);
  assert.deepEqual(csvRows("a\tb\n1\t2"), [["a", "b"], ["1", "2"]]);
  const lines = csvLines(rows, { date: 0, amount: 1, text: 2, party: 3 });
  assert.deepEqual(lines.map((l) => [l.n, l.date, l.cents, l.party]), [[1, "2026-03-01", -123456, 'Synthetic "Landlord"'], [2, "2026-03-02", 5000, "Sponsor"]]);
  // Separate credit and debit columns.
  const split = csvLines([["d", "in", "out"], ["01.03.2026", "", "20,00"], ["02.03.2026", "30,00", ""]], { date: 0, amount: -1, credit: 1, debit: 2 });
  assert.deepEqual(split.map((l) => l.cents), [-2000, 3000]);
  // A bank that writes 0,00 in the other direction's column: what came in less what went out.
  const zeros = csvLines([["d", "in", "out"], ["03.03.2026", "0,00", "12,34"], ["04.03.2026", "5,00", "0,00"]], { date: 0, amount: -1, credit: 1, debit: 2 });
  assert.deepEqual(zeros.map((l) => l.cents), [-1234, 500]);
  assert.throws(() => csvLines([["d", "in", "out"], ["05.03.2026", "", ""]], { date: 0, amount: -1, credit: 1, debit: 2 }), /^Error: Missing amount in line 2$/);
  // A refusal names the line as the file counts it.
  assert.throws(() => csvLines([["d", "a"], ["01.03.2026", "1,00"], ["31.02.2026", "1,00"]], { date: 0, amount: 1 }), /Unreadable date: 31\.02\.2026 in line 3/);
  // A row without any day, such as the closing balance, is no line, but it is named.
  const left = [];
  assert.equal(csvLines([["d", "a", "t"], ["01.03.2026", "1,00", "Fee"], ["", "1.234,00", "Closing balance"], ["Endsaldo", "5,00", ""]], { date: 0, amount: 1, text: 2 }, { left }).length, 1);
  assert.deepEqual(left, ["1.234,00 · Closing balance", "Endsaldo · 5,00"]);
  // Where no row has a day there, the column is the wrong one.
  assert.throws(() => csvLines([["d", "a"], ["Fee", "1,00"]], { date: 0, amount: 1 }), /^Error: Unreadable date: Fee in line 2$/);
});

test("a bank's CSV reads with the columns its header names, in either encoding", () => {
  assert.deepEqual(guessMapping(["Buchungsdatum", "Valutadatum", "Auftraggeber/Empfänger", "IBAN", "Verwendungszweck", "Betrag"]),
    { date: 0, amount: 5, credit: -1, debit: -1, text: 4, party: 2, iban: 3, reference: -1, currency: -1 });
  // A line in another currency is not read as euros; a euro column reads.
  const foreign = readStatement(new TextEncoder().encode("Datum;Betrag;Währung\n02.03.2026;5,00;EUR\n03.03.2026;50,00;USD\n"), "export.csv");
  assert.equal(foreign.lines, null);
  assert.equal(foreign.error, "Only amounts in EUR can be read: USD in line 3");
  assert.deepEqual(readStatement(new TextEncoder().encode("Datum;Betrag;Währung\n02.03.2026;5,00;eur\n"), "export.csv").lines.map((l) => l.cents), [500]);
  assert.equal(guessMapping(["Valuta", "Soll", "Haben", "Text"]).date, 0);
  // Windows-1252, as many banks still write: "Müller" with a single byte for ü.
  const latin = Uint8Array.from([..."Datum;Betrag;Name\n02.03.2026;-12,50;M"].map((c) => c.charCodeAt(0)).concat([0xfc], [..."ller\n"].map((c) => c.charCodeAt(0))));
  const read = readStatement(latin, "statement.csv");
  assert.deepEqual(read.lines.map((l) => [l.date, l.cents, l.party]), [["2026-03-02", -1250, "Müller"]]);
  // Without a date or an amount column the header waits for the user's choice.
  const unnamed = readStatement(new TextEncoder().encode("A;B;C\n02.03.2026;5,00;\n03.03.2026;;7,00\n"), "export.csv");
  assert.deepEqual([unnamed.lines, unnamed.error], [null, ""]);
  assert.deepEqual(unnamed.columns, [{ name: "A", sample: "02.03.2026" }, { name: "B", sample: "5,00" }, { name: "C", sample: "7,00" }]);
  assert.deepEqual(readStatement(new TextEncoder().encode("A;B;C\n02.03.2026;5,00;\n03.03.2026;;7,00\n"), "export.csv", { date: 0, amount: -1, credit: 1, debit: 2 }).lines.map((l) => l.cents), [500, -700]);
  // A guessed column that does not read keeps the file's columns and says why,
  // so that the credit and debit columns can be chosen instead.
  const empty = readStatement(new TextEncoder().encode("Datum;Betrag;Haben;Soll\n02.03.2026;;5,00;\n"), "export.csv");
  assert.equal(empty.lines, null);
  assert.deepEqual(empty.columns.map(({ name }) => name), ["Datum", "Betrag", "Haben", "Soll"]);
  assert.match(empty.error, /^Missing amount in line 2$/);
  assert.deepEqual(readStatement(new TextEncoder().encode("Datum;Betrag;Haben;Soll\n02.03.2026;;5,00;\n"), "export.csv", { date: 0, amount: -1, credit: 2, debit: 3 }).lines.map((l) => l.cents), [500]);
});

const firstMarks = async (lines, account) => (await lineMarks(lines, account)).map(([mark]) => mark);

test("a line has the same mark in every statement that holds it", async () => {
  const line = (n, date, cents, text = "Synthetic payment", bankRef = "") => ({ n, date, cents, text, reference: "", party: "Sample club", iban: "", bankRef });
  const lines = [line(1, "2026-03-02", 2500), line(2, "2026-03-02", 2500), line(3, "2025-12-31", -900), line(4, "2026-04-01", -1200, "Fee", "B-1"), line(5, "2026-04-01", -1200, "Fee", "B-1"), line(6, "2026-04-01", -700, "Fee", "B-1")];
  const marks = await firstMarks(lines);
  // The same transfer on two accounts is two lines; without accounts the mark stays the line's own.
  const [onA, onB] = [await firstMarks(lines, "account-a"), await firstMarks(lines, "account-b")];
  assert.ok(onA.every((mark, i) => mark !== onB[i] && mark !== marks[i]));
  // Two equal lines in one file keep apart; a later file covering the same days marks them alike.
  assert.equal(new Set(marks).size, 6);
  assert.deepEqual(await firstMarks(lines.slice(0, 2)), marks.slice(0, 2));
  // So do those with one reference, such as the parts of a collective order, and each is known in a file that has it alone.
  assert.deepEqual(await firstMarks(lines.slice(5)), marks.slice(5));
  // Of parts with the same amount, what each says tells it, whichever of them another file has and in whatever order.
  const [anna, berta, more] = ["Allowance Anna", "Allowance Berta", "Allowance Anna"].map((text, i) => line(i + 1, "2026-05-02", -2000, text, "B-2")), known = await firstMarks([anna, berta, more]);
  assert.equal(new Set(known).size, 3);
  assert.deepEqual([await firstMarks([berta, anna, more]), await firstMarks([anna, more, berta]), await firstMarks([berta])], [[1, 0, 2], [0, 2, 1], [1]].map((order) => order.map((i) => known[i])));
  // Two that say the same are told by the bank's own references.
  assert.equal(new Set(await firstMarks(["B-3", "B-4"].map((ref) => line(1, "2026-05-02", -2000, "Allowance", ref)))).size, 2);
  // What may have been recorded before counts as well: without the account, and by the bank's reference where one line of the file has it.
  const alone = line(7, "2026-04-03", -300, "Fee", "B-9"), [older, plain] = [await lineMarks([...lines, alone], "account-a"), await lineMarks([...lines, alone])];
  assert.deepEqual(older.map(([, before]) => before), plain.map(([mark]) => mark));
  assert.deepEqual([older, plain].map((all) => all.map((each) => each.filter((mark) => mark.startsWith("ref:")).join(" ")).filter(Boolean)), [["ref:account-a:B-9 ref:B-9"], ["ref:B-9"]]);
  // These stand in cashbooks by now: another way of making them would offer every line of a CSV for booking once more.
  const csv = new TextEncoder().encode("Buchungsdatum;Betrag;Buchungstext;Auftraggeber;IBAN;Zahlungsreferenz\n02.03.2026;25,00;Synthetic payment;Sample club;AT022050302101023600;R-1\n" +
    "02.03.2026;25,00;Synthetic payment;Sample club;AT022050302101023600;R-1\n03.03.2026;-9,00;Fee;;;\n");
  assert.deepEqual(await lineMarks(readStatement(csv, "export.csv").lines, "giro"), [
    ["line:36c0e120933612577560a81e829ec7d2", "line:38b1e6a32f00407853a0d92fd287d0ef"], ["line:fa5c3906eed0c5aa6cf79e354ed255ea", "line:f9f65f6a9d64f7f13497049f97de81eb"],
    ["line:7909f55bb9a897dfe19c733c04b54200", "line:f6a0852cd953f867f7584fd672fa1174"],
  ]);
});

const read = (text, mapping = null, name = "export.csv") => readStatement(new TextEncoder().encode(text), name, mapping);
const said = ({ date, cents, party, text, reference, iban }) => [date, cents, party, text, reference, iban].join(" | ");

test("an export without names of columns reads from its first line", async () => {
  // As ELBA writes it: day, one text, value date, amount, currency, moment. The latest comes first.
  const elba = read("31.12.2026;Entgelt Kontoführung 4. Quartal;31.12.2026;-21,90;EUR;31.12.2026 23:59:59:123\r\n" +
    "15.12.2026;Auftraggeber: Synthetic Giver Verwendungszweck: Spende Herbst IBAN Auftraggeber: AT022050302101023600 BIC Auftraggeber: SPKUAT22XXX;15.12.2026;100,00;EUR;15.12.2026 10:11:12:001\r\n" +
    "06.10.2026;Empfänger: Sample Fuels Zahlungsreferenz: Rechnung 2026-1187 IBAN Empfänger: AT483200000012345864;06.10.2026;-112,60;EUR;06.10.2026 08:00:00:000\r\n");
  assert.deepEqual([elba.error, ...elba.lines.map(said)], ["", "2026-12-31 | -2190 |  | Entgelt Kontoführung 4. Quartal |  | ",
    "2026-12-15 | 10000 | Synthetic Giver | Spende Herbst |  | AT022050302101023600", "2026-10-06 | -11260 | Sample Fuels | Rechnung 2026-1187 | Rechnung 2026-1187 | AT483200000012345864"]);
  // As easybank and BAWAG write it: the brigade's own account first, the partner at the end of the text.
  const easy = read("AT611904300234573201;Mitgliedsbeitrag FE/000001234 GIBAATWWXXX AT022050302101023600 Synthetic Member;15.12.2026;15.12.2026;+20,00;EUR\n" +
    "AT611904300234573201;Bezahlung Karte MC/000012345 POS 1234 K001 01.12. 14:05 SAMPLE SHOP;02.12.2026;01.12.2026;-48,73;EUR\n");
  assert.deepEqual(easy.lines.map(said), ["2026-12-15 | 2000 | Synthetic Member | Mitgliedsbeitrag |  | AT022050302101023600",
    "2026-12-02 | -4873 |  | Bezahlung Karte MC/000012345 POS 1234 K001 01.12. 14:05 SAMPLE SHOP |  | "]);
  // No line is numbered 0, and none like another.
  assert.deepEqual(easy.lines.map(({ n }) => n), [2, 1]);
  // A line keeps its mark, however its text is taken apart one day.
  const [whole] = easy.lines, marks = await lineMarks([whole]);
  assert.deepEqual(await lineMarks([{ ...whole, party: "", text: "Otherwise read", iban: "" }]), marks);
  // What a column of its own says counts before the text, which goes on telling the rest.
  const beside = read("Datum;Text;Betrag;IBAN;Referenz\n15.12.2026;Auftraggeber: Synthetic Giver Zahlungsreferenz: Gift 7 IBAN Auftraggeber: AT022050302101023600;100,00;AT61 1904 3002 3457 3201;R-9\n" +
    "16.12.2026;Auftraggeber: Synthetic Giver Zahlungsreferenz: Gift 8 IBAN Auftraggeber: AT022050302101023600;100,00;;\n");
  assert.deepEqual(beside.lines.map(({ party, iban, reference }) => [party, iban, reference]), [["Synthetic Giver", "AT611904300234573201", "R-9"], ["Synthetic Giver", "AT022050302101023600", "Gift 8"]]);
  // An amount may come without cents, on the first line too.
  const plain = read("31.12.2026;Gift;500\n30.12.2026;Fee;-21,90\n29.12.2026;Rent;-100,00\n");
  assert.deepEqual([plain.lines.map(({ cents }) => cents), plain.left], [[50000, -2190, -10000], []]);
  // What stands above the first line is named, except for the names of the columns.
  const above = read("Sample brigade;31.12.2026\nDay;What;How much\n31.12.2026;Gift;500\n30.12.2026;Fee;-21,90\n");
  assert.deepEqual([above.lines.map(({ cents }) => cents), above.left, above.columns.map(({ name }) => name)], [[50000, -2190], ["Sample brigade · 31.12.2026"], ["Day", "What", "How much"]]);
});

test("a statement may bring 2000 lines, whatever else the file holds", () => {
  const file = (lines, before = "") => before + "Datum;Text;Betrag\n" + Array.from({ length: lines }, (_, i) => "02.03.2026;Line " + (i + 1) + ";1,00").join("\n") + "\n;Endsaldo;5,00\n";
  assert.equal(read(file(2000, "Kontoauszug\nSample brigade\n")).lines.length, 2000);
  assert.throws(() => read(file(2001)), /^Error: The statement has more than 2000 lines\.$/);
  // One that is far too long is not read to its end.
  assert.throws(() => csvRows("a;b\n".repeat(4002)), /^Error: The statement has more than 2000 lines\.$/);
});

test("the lines above the names, a running balance and other separators do not confuse", () => {
  const above = read("Kontoauszug;Sample brigade\r\nKontostand per;31.12.2026;1.234,56;EUR\r\n\r\nDatum;Text;Soll;Haben;Saldo\r\n30.12.2026;Gift; ;50,00;1.284,56\r\n31.12.2026;Fee;21,90;;1.262,66\r\n;Endsaldo;;;1.262,66\r\n");
  assert.deepEqual([above.lines.map(({ date, cents, text }) => [date, cents, text]), above.left], [[["2026-12-30", 5000, "Gift"], ["2026-12-31", -2190, "Fee"]], ["Endsaldo · 1.262,66"]]);
  // Two columns with amounts: the one that the other adds up, in whichever order the days come.
  const balance = ["30.12.2026;Gift;50,00;1.284,56", "31.12.2026;Fee;-21,90;1.262,66", "31.12.2026;Rent;-100,00;1.162,66"];
  for (const rows of [balance, [...balance].reverse()]) assert.deepEqual(read(rows.join("\n")).lines.map(({ cents }) => cents).sort((a, b) => a - b), [-10000, -2190, 5000]);
  assert.equal(mappingByContent(balance.map((row) => row.split(";"))).amount, 2);
  // Two that do not add up are for the person to tell.
  assert.equal(read("30.12.2026;Gift;50,00;1,00\n31.12.2026;Fee;-21,90;2,00\n31.12.2026;Rent;-100,00;3,00\n").lines, null);
  // Money in and money out in columns of their own: the balance says which is which, and is none of the amounts itself.
  const apart = ["30.12.2026;Gift;;50,00;1.284,56", "31.12.2026;Fee;21,90;;1.262,66", "31.12.2026;Rent;100,00;;1.162,66"], cents = (rows) => read(rows.join("\n")).lines?.map((each) => each.cents);
  assert.deepEqual([cents(apart), cents([...apart].reverse())], [[5000, -2190, -10000], [-10000, -2190, 5000]]);
  assert.deepEqual(cents(apart.map((row) => row.replace(";;", ";0,00;").replace(/;$/, ""))), [5000, -2190, -10000]);
  assert.deepEqual(cents(apart.map((row) => row.replace(/;(21,90|100,00);/, ";-$1;"))), [5000, -2190, -10000]);
  assert.deepEqual(cents(apart.map((row) => row.replace(/^(.*);(.*);(.*);(.*)$/, "$1;$3;$2;$4"))), [5000, -2190, -10000]);
  // One that fills a single column, with a last row that only states the balance, whichever way the money went.
  assert.deepEqual(read([apart[1], apart[2], "31.12.2026;Shop;10,00;;1.152,66", ";Endsaldo;;;1.152,66"].join("\n")).lines.map((each) => each.cents), [-2190, -10000, -1000]);
  const gifts = ["30.12.2026;Gift;21,90;1.262,66", "31.12.2026;Fee;100,00;1.362,66", "31.12.2026;Rent;10,00;1.372,66", ";Endsaldo;;1.372,66"];
  assert.deepEqual([gifts, gifts.map((row) => row.replace(/^(.*);(.*);(.*);/, "$1;$2;;$3;"))].map((rows) => read(rows.join("\n")).lines.map((each) => each.cents)), [[2190, 10000, 1000], [2190, 10000, 1000]]);
  // So few lines that the column of what went out could be the balance of what came in: it is not where it does not stand in each of them.
  const few = ["30.12.2026;Fee;;-10,00;100,00", "31.12.2026;Gift;10,00;;110,00", "31.12.2026;Endsaldo;;;110,00"];
  assert.deepEqual([few, few.map((row) => row.replaceAll(/;(?=;)/g, ";0,00"))].map((rows) => mappingByContent(rows.map((row) => row.split(";")))).map(({ amount, credit, debit }) => [amount, credit, debit]), [[-1, 2, 3], [-1, -1, -1]]);
  // Without the balance, where it does not follow them, or with a single line, the person says which it is. So it is with any other figures, and
  // where either of two columns could be the balance of the other.
  for (const rows of [
    apart.map((row) => row.replace(/;[^;]*$/, "")), apart.map((row) => row.replace(/[^;]*$/, "5,00")), [apart[1], ";Endsaldo;;;1.262,66"], balance.map((row, i) => row + (i ? ";" : ";0,35")),
    ["30.12.2026;Gift;100,00;50,00", "31.12.2026;Fee;75,00;-25,00", "31.12.2026;Rent;25,00;-50,00"],
  ]) assert.equal(cents(rows), undefined, rows[0]);
  assert.deepEqual(cents(apart.slice(0, 2)), [5000, -2190]);
  // What went out without a minus, where the column of what came in is empty, wherever it stands, or another one says so.
  for (const rows of [["30.12.2026;;Fee;10,00"], ["30.12.2026;Fee;10,00;S", "31.12.2026;Gift;20,00;H"], ["30.12.2026;Fee;10,00;100", "31.12.2026;Rent;20,00;80", "31.12.2026;Fee;5,00;75"]]) assert.equal(cents(rows), undefined, rows[0]);
  // One of nothing in the column that is empty otherwise.
  assert.deepEqual(cents(["30.12.2026;Gift;10,00;;110,00", "31.12.2026;Gift;20,00;;130,00", "31.12.2026;Zero;;0,00;130,00"]), [1000, 2000, 0]);
  // An amount without cents in the first line, in a column that the others leave empty. Amounts without cents beside a balance with them.
  assert.deepEqual(cents(["30.12.2026;Gift;;4", "31.12.2026;Fee;-63,61;"]), [400, -6361]);
  assert.deepEqual(cents(["30.12.2026;Fee;-10;100,00", "31.12.2026;Gift;20;120,00", "31.12.2026;Fee;-5;115,00"]), [-1000, 2000, -500]);
  assert.deepEqual(read('Datum,Name,Betrag\n31.12.2026,"Sample, Eva","1.050,00"\n30.12.2026,Brunner,"-12,50"\n').lines.map(({ party, cents }) => [party, cents]), [["Sample, Eva", 105000], ["Brunner", -1250]]);
  assert.deepEqual(read("Date\tAmount\tDescription\tPayee\n2026-12-31\t-5.00\tfee, yearly\tBank\n").lines.map(said), ["2026-12-31 | -500 | Bank | fee, yearly |  | "]);
  // Names nobody thought of: what stands below them tells.
  assert.deepEqual(read("Fecha;Concepto;Importe\n31.12.2026;Cuota;5,00\n").lines.map(said), ["2026-12-31 | 500 |  | Cuota |  | "]);
  // UTF-16, as some exports come, and words that are no statement.
  const text = "Buchungsdatum,Partnername,Betrag\n31.12.2026,Müller,\"1,00\"\n", wide = new Uint8Array(new Uint16Array([0xfeff, ...[...text].map((c) => c.charCodeAt(0))]).buffer);
  assert.equal(statementText(wide), text);
  assert.deepEqual([read("only text\nwithout anything\n").lines, read("").lines], [null, null]);
});

test("who a line is with depends on its direction where the bank names both", () => {
  const both = read("Buchungsdatum;Betrag;Auftraggebername;Auftraggeberkonto;Empfaengername;Empfaengerkonto;Zahlungsgrund\n" +
    "15.12.2026;100,00;Synthetic Giver;AT02;Sample brigade;AT61;Gift\n06.10.2026;-112,60;Sample brigade;AT61;Sample Fuels;AT48;Invoice 1187\n");
  assert.deepEqual(both.lines.map(({ party }) => party), ["Synthetic Giver", "Sample Fuels"]);
  // The brigade's own account is no column of the day or the partner.
  const own = guessMapping(["Auftragskonto", "Buchungstag", "Valutadatum", "Buchungstext", "Verwendungszweck", "Beguenstigter/Zahlungspflichtiger", "Kontonummer/IBAN", "Betrag", "Waehrung"]);
  assert.deepEqual([own.date, own.text, own.party, own.iban, own.amount, own.currency], [1, 4, 5, 6, 7, 8]);
  assert.deepEqual(textParts("A purpose without any partner"), { text: "A purpose without any partner" });
});

test("whatever the layout of a file without names, its amounts are read right or the person chooses the columns", () => {
  let seed = 7, sure = 0;
  const any = (n) => Math.floor(((seed = (seed * 48271) % 2147483647) / 2147483647) * n), coin = () => any(2) === 1;
  for (let n = 0; n < 6000; n++) {
    const [split, minus, zeros, swapped, between, balanceFirst, latestFirst, closes, short, shortBalance, numbered] = Array.from({ length: 11 }, coin), balanced = any(4) > 0, way = any(3) - 1, unit = coin() ? 1000 : 1;
    // Money that only went out, with neither a minus nor a balance nor a column for what came in, looks like money that came in.
    if (!split && way < 0 && !minus && !balanced) continue;
    // A table that was saved again may have dropped the zeros at the end: "50" and "21,9".
    const figure = (cents, cut = short) => (cents < 0 ? "-" : "") + Math.floor(Math.abs(cents) / 100) + ("," + String(Math.abs(cents) % 100).padStart(2, "0")).replace(cut ? /,?0+$/ : "", ""), none = zeros ? figure(0) : "";
    let balance = any(30) * (coin() ? 100 : 5);
    const row = (day, text, money, state, i) => {
      const words = between && split ? [money[0], text, money[1]] : [text, ...money];
      return [day, ...(numbered ? [String(117 + i)] : []), ...(!balanced ? words : balanceFirst ? [state, ...words] : [...words, state])].join(";");
    };
    const lines = Array.from({ length: 1 + any(6) }, (_, i) => {
      const moved = any(12) ? (way || (coin() ? 1 : -1)) * (1 + any(unit > 1 ? 3 : 20000)) * unit : 0, out = figure(minus ? moved : Math.abs(moved)), side = moved || (coin() ? 1 : -1), apart = [side > 0 ? figure(moved) : none, side < 0 ? out : none];
      balance += moved;
      return { moved, row: row("3" + (i % 2) + ".12.2026", "Text", split ? (swapped ? apart.reverse() : apart) : [moved < 0 && way ? out : figure(moved)], figure(balance, shortBalance), i) };
    });
    const end = figure(balance, shortBalance);
    if (latestFirst) lines.reverse();
    const file = [...lines.map((each) => each.row), ...(closes ? [row("", "Endsaldo", split ? ["", ""] : [""], end, "")] : [])].join("\n"), told = read(file).lines;
    if (!told) continue;
    sure++;
    assert.deepEqual(told.map(({ cents }) => cents), lines.map(({ moved }) => moved), file);
  }
  assert.ok(sure > 2000, sure + " read");
});
test("a statement line's error reads German with its line number", async () => {
  const { createTranslator } = await import("../web/i18n.js");
  const translate = createTranslator(await (await import("../ops/i18n-catalogue.mjs")).wordings());
  const map = { date: 0, amount: 1, currency: 2 };
  for (const [line, wording] of [
    [["32.13.2026", "5,00", "EUR"], "Unlesbares Datum: 32.13.2026 in Zeile 2"],
    [["02.03.2026", "5x", "EUR"], "Unlesbarer Betrag: 5x in Zeile 2"],
    [["02.03.2026", "", "EUR"], "Betrag fehlt in Zeile 2"],
    [["02.03.2026", "5,00", "USD"], "Nur Beträge in EUR sind lesbar: USD in Zeile 2"],
  ]) {
    let message = "";
    try {
      csvLines([["Datum", "Betrag", "Währung"], line], map);
    } catch (err) {
      message = /** @type {Error} */ (err).message;
    }
    assert.equal(translate(message), wording);
  }
});

test("a line keeps its mark when its moment counts on the day in Vienna", async () => {
  const read = (date) => readStatement(new TextEncoder().encode("Datum;Betrag;Text\n" + date + ";5,00;Synthetic\n"), "export.csv").lines;
  const [late] = read("2026-06-30T22:30:00Z"), [plain] = read("2026-06-30");
  assert.deepEqual([late.date, plain.date, "written" in plain], ["2026-07-01", "2026-06-30", false]);
  assert.deepEqual(await lineMarks([late]), await lineMarks([plain]));
  assert.equal("written" in read("30.06.2026")[0], false);
});

test("a mark made of the word for a missing reference names no line", () => {
  const account = "0b6f2c1e-1111-4222-8333-444455556666";
  for (const mark of ["ref:NOTPROVIDED", "ref:" + account + ":NotProvided"]) assert.equal(emptyMark(mark), true, mark);
  // A bank's own reference may begin or end with the word.
  for (const mark of [undefined, "ref:SYN-1", "ref:NOTPROVIDED:SYN-1", "ref:SYN:NOTPROVIDED", "ref:" + account + ":SYN:NOTPROVIDED", "ref:SYN:" + account + ":NOTPROVIDED", "line:NOTPROVIDED"])
    assert.equal(emptyMark(mark), false, mark);
  // A match names the account its line was read for, or none.
  const word = "ref:NOTPROVIDED", named = "ref:" + account + ":NOTPROVIDED";
  assert.deepEqual([[word, ""], [named, account], [named, ""], [word, account]].map(([mark, readFor]) => emptyMark(mark, readFor)), [true, true, false, false]);
});
