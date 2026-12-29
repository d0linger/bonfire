// An account number is checked by the page as by the server, both along the
// table tests/iban-vectors.json; the payment box says what a code still lacks
// and whether the account is the one paid before. Every name is invented.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { epcPayload, epcPNG } from "../web/epc.js";
import { codeIBAN, groupedIBAN, plainIBAN, possibleIBAN } from "../web/iban.js";
import { payBox, payCheck } from "../web/pay-code.js";

const vectors = JSON.parse(await readFile(new URL("./iban-vectors.json", import.meta.url), "utf8"));
const pay = { name: "Synthetic Hoses", iban: "AT611904300234573201", cents: 48000, reference: "R-2041-17" };
const text = (markup) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

test("an IBAN is checked along the common table", () => {
  assert.ok(vectors.length > 50);
  for (const { iban, possible, code } of vectors) assert.deepEqual([possibleIBAN(iban), codeIBAN(iban)], [possible, code], iban);
  // Typed or pasted as it stands on the invoice.
  for (const typed of ["AT61 1904 3002 3457 3201", " at611904300234573201 ", "IBAN: AT61 1904 3002 3457 3201", "IBAN AT611904300234573201", "IBAN: IBAN: AT61 1904 3002 3457 3201"]) {
    assert.equal(plainIBAN(typed), "AT611904300234573201", typed);
    assert.ok(possibleIBAN(typed), typed);
  }
  assert.equal(groupedIBAN("AT611904300234573201"), "AT61 1904 3002 3457 3201");
  assert.equal(groupedIBAN("DE89370400440532013000"), "DE89 3704 0044 0532 0130 00");
  assert.equal(groupedIBAN(undefined) + plainIBAN(null), "");
});

test("the payment box carries the code of what it says", () => {
  const box = payBox(pay);
  assert.ok(box.picture.includes('src="data:image/png;base64,' + epcPNG(epcPayload(pay)) + '"'));
  assert.match(text(box.facts), /Recipient Synthetic Hoses Amount € 480,00 Purpose of payment R-2041-17 /);
  assert.match(box.hint, /^BONFIRE moves no money/);
  // A transfer takes 70 characters of a name: the box shows the ones its code carries.
  const long = { ...pay, name: "Synthetic association for the upkeep of historic fire engines and hand pumps" }, carried = epcPayload(long).split("\n")[5];
  assert.equal(carried, long.name.slice(0, 70));
  assert.ok(text(payBox(long).facts).includes(" Recipient " + carried + " Amount "));
  // Names and references are the user's words, never markup.
  assert.ok(!payBox({ ...pay, name: "<b>Hoses</b>", reference: '"><i>' }).facts.match(/<b>|<i>/));
});

test("without a code the box says what is missing", () => {
  const told = (change) => {
    const box = payBox({ ...pay, ...change });
    assert.equal(box.picture, "", JSON.stringify(change));
    return box.hint;
  };
  assert.match(told({ name: "" }), /choose the recipient as the contact/);
  assert.match(told({ iban: "" }), /enter the IBAN from the invoice/);
  assert.match(told({ iban: "AT6119043002345" }), /not complete yet or has a typing error/);
  assert.match(told({ cents: 0 }), /enter the amount/);
  for (const change of [{ iban: "CH9300762011623852957" }, { reference: "R".repeat(141) }, { cents: 99999999999 + 1 }])
    assert.match(told(change), /cannot be put into a code/);
});

test("a changed account is named beside the one paid before", () => {
  const same = { iban: pay.iban, date: "2041-03-12" }, other = { iban: "AT021234500000000061", date: "2041-03-12" };
  assert.match(text(payCheck(pay.iban, same)), /Same IBAN as in the last payment on 12\/03\/2041/);
  const warned = payCheck(pay.iban, other);
  assert.match(warned, /class="note warn"/);
  assert.match(text(warned), /Payment on 12\/03\/2041 AT02 1234 5000 0000 0061 This invoice AT61 1904 3002 3457 3201/);
  assert.match(text(payCheck(pay.iban, { iban: "", date: "" })), /No earlier payment/);
  assert.match(text(payCheck(pay.iban, null)), /could not be looked up/);
  // Before the first payment, and where it cannot be asked for, the contact's own account counts.
  const none = { iban: "", date: "" };
  for (const last of [none, null]) {
    const differs = payCheck(pay.iban, last, other.iban);
    assert.match(differs, /class="note warn"/);
    assert.match(text(differs), /The IBAN differs from the contact's Contact AT02 1234 5000 0000 0061 This invoice AT61 1904 3002 3457 3201/);
  }
  assert.match(text(payCheck(pay.iban, none, pay.iban)), /No earlier payment/);
  assert.match(text(payCheck(pay.iban, none, "AT0212345")), /No earlier payment/);
  assert.match(text(payCheck(pay.iban, same, other.iban)), /Same IBAN as in the last payment/);
  // Nothing is said of a number still being typed.
  assert.equal(payCheck("AT6119", other), "");
});
