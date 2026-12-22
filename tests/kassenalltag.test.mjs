import assert from "node:assert/strict";
import test from "node:test";
import { festivalStatement } from "../web/festabrechnung.js";
import { guestSheets } from "../web/guest-sheets.js";
import { bulkWalletFields } from "../web/wallet-batch.js";
import { PDFDocument } from "pdf-lib";
import { unzipSync, strFromU8 } from "fflate";

test("Einzel- und Sammelzählung ergeben denselben Reingewinn mit Spende, Vorverkauf und Bankomat", () => {
  const entry = (ID, Kind, Amount, more = {}) => ({
    ID,
    Kind,
    Data: { Label: ID, Amount, ...more },
  });
  const rows = [
    entry("w", "wallet"),
    entry("start", "count", 10000, { Wallet: "w", Phase: "Anfang" }),
    entry("top", "supply", 2000, { Account: "k", Wallet: "w", To: "w" }),
    entry("barspende", "donation", 1000, { Wallet: "w", Method: "Bar" }),
    entry("vor", "presale", 4000, { Method: "Überweisung" }),
    entry("zusage", "sponsorship", 50000),
    entry("zahlung", "payment", 3000, {
      Method: "Überweisung",
      Reference: "zusage",
    }),
    entry("gast", "cashback", 5000, {
      Wallet: "w",
      Account: "w",
      To: "terminal",
    }),
    entry("bank", "payout", 4900, { Account: "terminal", To: "bank" }),
    entry("gebühr", "fee", 100, { Account: "terminal" }),
    entry("material", "expense", 1200, { Method: "Überweisung" }),
  ];
  const end = entry("ende", "count", 18000, { Wallet: "w", Phase: "Ende" });
  const a = festivalStatement([...rows, end]);
  const b = festivalStatement([
    ...rows,
    {
      ...end,
      Data: { ...end.Data, Wallet: "", Fields: { countScope: "all" } },
    },
  ]);
  assert.equal(a.result[0].value, 10000);
  assert.equal(a.total, 16700);
  assert.equal(b.total, a.total);
  assert.equal(
    festivalStatement([
      ...rows,
      end,
      entry("settlement:w", "income", 10000, { Wallet: "w", Method: "Bar" }),
    ]).total,
    a.total,
  );
  assert.equal(festivalStatement(rows).total, null);
  // Every booking that counts in the takings is listed with them.
  const fee = entry("leihgebühr", "fee", 1500, { Account: "w" }), payout = entry("kasse", "payout", 700, { Account: "terminal", To: "w" });
  const [takings] = festivalStatement([...rows, fee, payout, end]).result;
  assert.equal(takings.value, 10800);
  assert.ok([fee, payout].every((r) => takings.details.includes(r)));
  assert.ok(!takings.details.some((r) => ["bank", "gebühr", "material"].includes(r.ID)));
  // A combined count covers a wallet retired since, so its bookings are listed too.
  const retired = entry("altgebühr", "fee", 1500, { Account: "alt" });
  const all = { ...end, Data: { ...end.Data, Wallet: "", Fields: { countScope: "all" } } }, float = entry("alt-start", "count", 0, { Wallet: "alt", Phase: "Anfang" });
  const [pooled] = festivalStatement([...rows, entry("alt", "wallet", null, { Retired: true }), float, retired, all]).result;
  assert.equal(pooled.value, 11500);
  assert.ok(pooled.details.includes(retired));
  // A payout from one wallet into another counts for each of them.
  const between = entry("umbuchung", "payout", 1500, { Account: "w", To: "w2" });
  assert.ok(festivalStatement([...rows, entry("w2", "wallet"), between, end]).result[0].details.includes(between));
});

test("Zwei Gästepreislisten je Blatt behalten auf Folgeseiten jeden Artikel in beiden Fassungen", async () => {
  for (const [width, height] of [
    [210, 297],
    [215.9, 279.4],
  ]) {
    const rows = Array.from({ length: 55 }, (_, i) => [
      "Probeartikel " + String(i).padStart(3, "0"),
      "Portion",
      "2,50 EUR",
    ]);
    const files = await guestSheets({
      title: "Preisliste",
      event: "Übungsfest",
      font: "helvetica",
      width,
      height,
      tables: { blocks: [{ headers: ["Essen"], rows }] },
    });
    const pdf = await PDFDocument.load(await files.pdf.arrayBuffer());
    assert.ok(pdf.getPageCount() >= 3);
    const parts = unzipSync(new Uint8Array(await files.docx.arrayBuffer())),
      xml = strFromU8(parts["word/document.xml"]);
    for (const [name] of rows) assert.equal(xml.split(name).length, 3);
  }
});

test("opening counts entered in bulk start on the event's first day", () => {
  const days = [];
  const field = (name, _title, type, _required, value) => {
    if (type === "date") days.push([name, value]);
    return "";
  };
  bulkWalletFields({ Starts: "2020-07-01", Ends: "2999-07-03" }, [], () => "", field);
  assert.deepEqual(days, [["Date", "2020-07-01"]]);
});
