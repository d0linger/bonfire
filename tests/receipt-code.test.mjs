// The square code of a till receipt: what is taken from it, what is not, and
// that it is found on a photo beside other codes. Every value is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { epcPayload } from "../web/epc.js";
import { codesIn, readInvoice, receiptCode, tillCode, tillCodeOf } from "../web/receipt-code.js";
import { squares, tillText as code } from "./till-receipt.mjs";

const now = "2026-12-30";
const tillCodeIn = async (image) => tillCodeOf(await codesIn(image), now);

test("the day, the time and the sum of the five amounts are taken from the code", () => {
  assert.deepEqual(tillCode(code(), now), { Printed: "2026-12-29T17:42", Amount: 6930, Text: code() });
  // Each of the five counts, whole cents all along.
  assert.equal(tillCode(code({ sums: ["0,10", "0,20", "1000,00", "20,07", "3,00"] }), now).Amount, 102337);
  // Goods brought back are taken off.
  assert.equal(tillCode(code({ sums: ["20,00", "-4,50", "0,00", "0,00", "0,00"] }), now).Amount, 1550);
  // Another provider's certificate, a till without one, and an underscore in the till's name.
  for (const other of [{ begins: "R1-AT0" }, { begins: "R1-AT3", till: "74/04", number: "TN56" }, { till: "BAR_2" }, { rest: ["VFJB", "20f2ed", "Zz==", "U2ljaGVyaGVpdHNlaW5yaWNodHVuZyBhdXNnZWZhbGxlbg=="] }])
    assert.equal(tillCode(code(other), now).Amount, 6930);
});

test("what the code cannot say for sure is left out", () => {
  // A refund and a receipt without a sum are no amount to book.
  for (const sums of [["-51,40", "0,00", "0,00", "0,00", "0,00"], ["0,00", "0,00", "0,00", "0,00", "0,00"]])
    assert.deepEqual(tillCode(code({ sums }), now), { Printed: "2026-12-29T17:42", Amount: 0, Text: code({ sums }) });
  // A till whose clock is ahead, far behind or not set, or shows a day or a time there is none of.
  for (const at of ["2026-12-31T08:00:00", "2001-01-01T00:00:00", "2026-02-30T10:00:00", "2026-12-29T25:10:00", "2026-00-10T10:00:00"])
    assert.deepEqual(tillCode(code({ at }), now), { Printed: "", Amount: 6930, Text: code({ at }) }, at);
  // With neither it is a receipt all the same, and beside another one of the two.
  const nothing = code({ at: "2001-01-01T00:00:00", sums: Array(5).fill("0,00") });
  assert.deepEqual(tillCode(nothing, now), { Printed: "", Amount: 0, Text: nothing });
  assert.deepEqual(tillCode(code({ at: "2026-12-30T23:59:59" }), now).Printed, "2026-12-30T23:59");
});

test("any other code is none of a till", () => {
  for (const text of ["", "https://example.org/survey?r=1", "BCD\n002\n1\nSCT\n\nMuster\nAT611904300234573201\nEUR69.30", code().slice(1), code() + "_x", " " + code(),
    code({ sums: ["51,40", "17,90", "0,00", "0,00"] }), code({ sums: ["51.40", "17.90", "0.00", "0.00", "0.00"] }), code({ sums: ["1.051,40", "0,00", "0,00", "0,00", "0,00"] }),
    code({ sums: ["51,4", "17,90", "0,00", "0,00", "0,00"] }), code({ at: "29.12.2026 17:42" }), code({ rest: ["a", "b", "c"] })])
    assert.equal(tillCode(text, now), null, text);
});

// Codes as a camera sees them: on grey paper, turned, with some noise.
function picture(codes, { module = 4, turn = 0.2, width = 1100, height = 700 } = {}) {
  const data = new Uint8ClampedArray(width * height * 4), dark = [];
  for (const [i, text] of codes.entries()) {
    const qr = squares(text), n = qr.getModuleCount(), cx = ((i + 0.5) * width) / codes.length, cy = height / 2;
    dark.push((x, y) => {
      const dx = x - cx, dy = y - cy, row = Math.floor((dy * Math.cos(turn) - dx * Math.sin(turn)) / module + n / 2), column = Math.floor((dx * Math.cos(turn) + dy * Math.sin(turn)) / module + n / 2);
      return row >= 0 && row < n && column >= 0 && column < n && qr.isDark(row, column);
    });
  }
  for (let y = 0, at = 0; y < height; y++)
    for (let x = 0; x < width; x++, at += 4) {
      data[at] = data[at + 1] = data[at + 2] = (dark.some((is) => is(x, y)) ? 60 : 205) + ((x * 7 + y * 13) % 11);
      data[at + 3] = 255;
    }
  return { width, height, data };
}

test("the till's code is found on a photo, turned and beside a code of the shop", async () => {
  assert.deepEqual(await tillCodeIn(picture([code()])), tillCode(code(), now));
  for (const codes of [["https://example.org/survey?receipt=48213", code()], [code(), "https://example.org/survey?receipt=48213"]])
    assert.equal((await tillCodeIn(picture(codes, { turn: -0.3 })))?.Amount, 6930);
  assert.equal(await tillCodeIn(picture(["https://example.org/survey?receipt=48213"])), null);
  // Two receipts on one photo: neither says anything, also where one of them could not anyway.
  for (const other of [code({ number: "48214", sums: ["9,00", "0,00", "0,00", "0,00", "0,00"] }), code({ at: "2001-01-01T00:00:00", sums: Array(5).fill("0,00") })]) {
    const { Text, ...rest } = await tillCodeIn(picture([code(), other]));
    assert.deepEqual([rest, Text.split("\n").sort()], [{ Printed: "", Amount: 0 }, [code(), other].sort()]);
  }
  assert.equal(await tillCodeIn(picture([])), null);
});

test("the codes on all pages of a scanned invoice count, whichever comes first", async () => {
  const pay = (cents, iban = "AT611904300234573201") => epcPayload({ name: "Muster GmbH", iban, cents, reference: "Rechnung 4711" });
  // Pages drawn with their codes, without a text unless one says something.
  const scanned = (...pages) => {
    let closed = 0;
    const drawn = (codes) => ({ canvas: { width: 1100, height: 700, getContext: () => ({ getImageData: () => picture(codes) }) } });
    const pdf = { pages: pages.length, text: async (page) => ({ items: [pages[page - 1].says].filter(Boolean).map((str) => ({ str, width: 200, transform: [10, 0, 0, 10, 40, 740] })), view: [1, 0, 0, -1, 0, 800] }), print: async (page) => drawn(pages[page - 1]), close: async () => void closed++ };
    return readInvoice([{ name: "scan.pdf", type: "application/pdf" }], [], async () => pdf).then((found) => ({ ...found, closed }));
  };
  const { invoice, closed } = await scanned([], [pay(48600)]);
  assert.deepEqual([invoice.iban, invoice.cents, invoice.number, closed], ["AT611904300234573201", 48600, "4711", 1]);
  // One with the discount on the first page and the whole amount on the last: which one is right, nobody can say here.
  const both = (await scanned([pay(47628)], [], [], [], [pay(48600)])).invoice;
  assert.deepEqual([both.iban, both.cents], ["AT611904300234573201", 0]);
  assert.equal((await scanned([pay(48600)], [pay(48600, "DE89370400440532013000")])).invoice, null);
  // The fourth page of five is not looked at. What may stand there leaves the amount open, unless the text names it.
  const long = (says) => scanned(Object.assign([pay(47628)], { says }), [], [], [pay(48600)], []).then(({ invoice }) => [invoice.iban, invoice.cents]);
  assert.deepEqual([await long(""), await long("Rechnungsbetrag 476,28")], [["AT611904300234573201", 0], ["AT611904300234573201", 47628]]);
  assert.equal((await scanned([code()], [], [], [], [])).till, null);
  // Neither does a file that cannot be opened say what is on it.
  const drawn = { canvas: { width: 1100, height: 700, getContext: () => ({ getImageData: () => picture([pay(47628)]) }) } }, one = { pages: 1, text: async () => ({ items: [], view: [1, 0, 0, -1, 0, 800] }), print: async () => drawn, close: async () => {} };
  const opened = async (...names) => (await readInvoice(names.map((name) => ({ name, type: "application/pdf" })), [], async ({ name }) => (name === "torn.pdf" ? Promise.reject(Error("torn")) : one))).invoice.cents;
  assert.deepEqual([await opened("whole.pdf"), await opened("whole.pdf", "torn.pdf")], [47628, 0]);
  // Nor does a photo. Both are tried again the next time.
  const files = [{ name: "whole.pdf", type: "application/pdf" }, { name: "second.jpg", type: "image/jpeg" }], tries = [];
  globalThis.createImageBitmap = (photo) => (tries.push(photo.name), Promise.reject(Error("torn")));
  try {
    for (const times of [1, 2]) assert.deepEqual([(await readInvoice(files, [], async () => one)).invoice.cents, tries.length], [0, times]);
    assert.equal(await receiptCode(files[1]), null);
  } finally {
    delete globalThis.createImageBitmap;
  }
  // The receipts of two tills say neither day nor amount, one says both.
  const { Printed, Amount } = (await scanned([code()], [code({ number: "48214" })])).till;
  assert.deepEqual([Printed, Amount], ["", 0]);
  assert.equal((await scanned([code()], [])).till.Amount, 6930);
  // One paid at a till names day and amount in its code alone, and an account in its text.
  const paid = (await scanned(Object.assign([code()], { says: "IBAN AT61 1904 3002 3457 3201" }))).invoice;
  assert.deepEqual([paid.iban, paid.cents, paid.day], ["AT611904300234573201", 6930, tillCode(code(), now).Printed.slice(0, 10)]);
  // Of several totals in its text it says which one it is, and where it is none of them, none counts.
  const said = async (...lines) => (await scanned(Object.assign([code()], { says: lines.join(" ") }))).invoice.cents;
  assert.deepEqual([await said("Gesamtbetrag 80,00", "Rechnungsbetrag 69,30"), await said("Gesamtbetrag 80,00", "Rechnungsbetrag 70,00"), await said("Zu zahlen 0,00")], [6930, 0, 6930]);
});
