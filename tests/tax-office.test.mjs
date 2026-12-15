// The files the page builds for the tax office: the federation's sheet, the
// register lookup and the reading of its result. Names and amounts are invented.
import test from "node:test";
import assert from "node:assert/strict";
import { unzipSync, strFromU8, zipSync, strToU8 } from "fflate";
import { excelDay, federationSheet, readRegisterResult, registerLookup } from "../web/tax-office.js";

const person = (Vorname, Nachname, Geburtsdatum, extra = {}) => ({ Vorname, Nachname, Geburtsdatum, PLZ: "4020", Ort: "Linz", ...extra });
const lines = [
  { Vorgang: "g1", Kontakt: "c-b", BetragCent: 5000, Person: person("Bea", "Zettl", "1980-01-01") },
  { Vorgang: "g2", Kontakt: "c-a", BetragCent: 1234, Person: person("Alf", "Ameis", "1975-06-30", { VBPK: "x".repeat(172) }) },
  { Vorgang: "g3", Kontakt: "c-b", BetragCent: 2500, Person: person("Bea", "Zettl", "1980-01-01") },
];

test("the federation sheet has the template's sheet, headers and one line per donor", () => {
  assert.equal(excelDay("1980-01-01"), 29221);
  assert.equal(excelDay("1900-03-01"), 61);
  // Before March 1900 Excel counts from 1, with its 29 February 1900 after.
  assert.equal(excelDay("1900-01-01"), 1);
  assert.equal(excelDay("1900-02-28"), 59);
  const files = unzipSync(federationSheet(lines));
  assert.match(strFromU8(files["xl/workbook.xml"]), /<sheet name="Tabelle1"/);
  const sheet = strFromU8(files["xl/worksheets/sheet1.xml"]);
  for (const header of ["Spender Vorname", "Spender Nachname", "Spender Geb.Datum", "PLZ (optional!)", "Ort  (optional!)", "Jahresbetrag"])
    assert.ok(sheet.includes("<t>" + header + "</t>"), header);
  assert.match(sheet, /<row r="2"><c r="A2" t="inlineStr"><is><t>Alf<\/t><\/is><\/c><c r="B2" t="inlineStr"><is><t>Ameis<\/t><\/is><\/c><c r="C2" s="1"><v>27575<\/v><\/c>/);
  assert.match(sheet, /<row r="3">.*<t>Zettl<\/t>.*<c r="C3" s="1"><v>29221<\/v><\/c>.*<c r="F3" s="2"><v>75.00<\/v><\/c><\/row>/);
  assert.equal((sheet.match(/<row /g) || []).length, 3);
  assert.match(strFromU8(files["xl/styles.xml"]), /<xf numFmtId="14"/);
  // A merged duplicate shares the identifier: one line with both gifts.
  const merged = unzipSync(federationSheet([...lines, { Vorgang: "g4", Kontakt: "c-a2", BetragCent: 100, Person: person("Alf", "Ameis", "1975-06-30", { VBPK: "x".repeat(172) }) }]));
  const twice = strFromU8(merged["xl/worksheets/sheet1.xml"]);
  assert.equal((twice.match(/<row /g) || []).length, 3);
  assert.match(twice, /<c r="F2" s="2"><v>13.34<\/v><\/c>/);
});

test("the register lookup asks for the donors without an identifier", () => {
  const file = registerLookup(lines, { contact: "Kassier; 0664 000", email: "kassa@example.invalid", vkz: "XFW-123", period: "2025" });
  assert.equal(file.name, "BPK_XFW-123_2025.csv");
  assert.equal(file.count, 1);
  const rows = file.text.split("\r\n");
  assert.deepEqual(rows.slice(0, 4), ["KONTAKT=Kassier 0664 000", "EMAIL=kassa@example.invalid", "REFERENZ=Spendenmeldung 2025 nach § 18 EStG", "VKZ=XFW-123"]);
  assert.ok(rows.includes("VERSCHLÜSSELTEBPK=BMF+SA") && rows.includes("MEHRFACHTREFFER=FALSE") && rows.includes("DATUMSFORMAT=TT.MM.JJJJ"));
  assert.deepEqual(rows.slice(8, 11), ["", "LAUFNR;NACHNAME;VORNAME;GEBDATUM;PLZ", "c-b;Zettl;Bea;01.01.1980;4020"]);
  assert.throws(() => registerLookup(lines, { contact: "x", email: "y", vkz: "", period: "2025" }), /VKZ/);
  assert.throws(() => registerLookup(lines.slice(1, 2), { contact: "x", email: "y", vkz: "X1", period: "2025" }), /already/);
});

test("the register result is read from its CSV or its ZIP", () => {
  const key = "A".repeat(171) + "=";
  const csv = "﻿KONTAKT=x\r\nVERSCHLÜSSELTEBPK=BMF+SA\r\nLAUFNR;NACHNAME;VORNAME;GEBDATUM;PLZ;REGISTER;VBPK_FÜR=BMF+SA;ZUSATZINFO\r\n" +
    "c-b;Zettl;Bea;01.01.1980;4020;ZMR;" + key + ";\r\nc-x;Without;Answer;01.01.1990;;ZMR;;\r\n";
  const bea = { Kontakt: "c-b", VBPK: key, Geburtsdatum: "1980-01-01", Vorname: "Bea", Nachname: "Zettl" };
  assert.deepEqual(readRegisterResult(strToU8(csv)), [bea]);
  const zip = zipSync({ "BPK_X_2025_20260201-101010_VERSCHL_BPK.csv": strToU8(csv), "BPK_X_2025_20260201-101010_STATISTIK.csv": strToU8("x") });
  assert.deepEqual(readRegisterResult(zip), [bea]);
  // Two result files in one ZIP: neither is taken for the other's lookup.
  const two = zipSync({ "A_VERSCHL_BPK.csv": strToU8(csv), "B_VERSCHL_BPK.csv": strToU8(csv) });
  assert.throws(() => readRegisterResult(two), /several files/);
  // 172 characters without padding are 129 bytes: the whole file is refused.
  assert.throws(() => readRegisterResult(strToU8(csv.replace(key, "A".repeat(172)))), /invalid line/);
  // An answered line whose date cannot be read is not dropped silently.
  assert.throws(() => readRegisterResult(strToU8(csv.replace("01.01.1980", "1.01.1980"))), /invalid line/);
  // A day that is not in the calendar, or a line number no contact can
  // have, refuses the file before any batch is stored.
  assert.throws(() => readRegisterResult(strToU8(csv.replace("01.01.1980", "31.02.1980"))), /invalid line/);
  assert.throws(() => readRegisterResult(strToU8(csv.replace("01.01.1980", "29.02.1981"))), /invalid line/);
  assert.deepEqual(readRegisterResult(strToU8(csv.replace("01.01.1980", "29.02.1980")))[0].Geburtsdatum, "1980-02-29");
  assert.throws(() => readRegisterResult(strToU8(csv.replace("c-b;", "c b;"))), /invalid line/);
  assert.throws(() => readRegisterResult(strToU8("LAUFNR;NACHNAME\r\n1;x\r\n")), /BMF\+SA/);
  assert.throws(() => readRegisterResult(strToU8("no lookup")), /not a result file/);
});

test("the federation sheet leaves out characters XML does not allow", () => {
  const odd = [{ Vorgang: "g9", Kontakt: "c-z", BetragCent: 100, Person: person("Zoe", "Ze\u0001ller", "1990-01-01", { Ort: "Li\u000bnz" }) }];
  const sheet = strFromU8(unzipSync(federationSheet(odd))["xl/worksheets/sheet1.xml"]);
  assert.ok(!sheet.includes("\u0001") && !sheet.includes("\u000b"));
  assert.match(sheet, /Zeller/);
  assert.match(sheet, /Linz/);
});
