// The cash audit on record: how it reads on the closing page, in the closing
// report, in the review package and on the protocol the auditors sign.
import assert from "node:assert/strict";
import test from "node:test";
import { strFromU8, unzipSync } from "fflate";
import german from "../web/i18n-de.json" with { type: "json" };
import { auditChanges, auditFacts, auditFingerprint, auditResult, auditSummary, cashAuditSection } from "../web/cash-audit.js";
import { auditProtocol } from "../web/cash-report.js";
import { evidence } from "../web/exchange.js";
import { createTranslator } from "../web/i18n.js";
import { tablesFor } from "../web/layouts.js";
import { lookedAt, stampOf } from "../web/receipt-check.js";

const translated = createTranslator(german), plain = (text) => text.replaceAll("\u00a0", " ");
const row = (ID, Kind, Data = {}, Revision = 1) => ({ ID, Kind, Revision, Data });
const spent = (ID, Date, Label, Amount, Revision) => row(ID, "expense", { Date, Label, Amount }, Revision);
const audit = (more = {}) => ({
  ID: "audit-1", Revision: 1, Day: "2042-12-28", Until: "2042-12-27", Auditors: ["Income Example", "Second Example"], Place: "Station", Result: "recommended", Note: "",
  Compared: 3, Bookings: 3, Asked: 0, Settled: 0, Income: 10000, Spent: 2500, Opening: 500, Fingerprint: "7f3a91c2d04e" + "0".repeat(52), By: "treasurer", At: "2042-12-28T19:00:00Z", ...more,
});
const was = (ID, Number, Date, Label, Amount, Revision = 1, Receipts) => ({ ID, Number, Kind: "expense", Date, Label, Amount, Revision, ...(Receipts ? { Receipts } : {}) });
const entries = [
  spent("a", "2042-02-01", "Cups", 1200), spent("late", "2042-02-02", "Late invoice", 700), spent("b", "2042-03-01", "Hoses", 63000, 2),
  spent("c", "2042-04-02", "Income", 900, 3), spent("d", "2042-05-01", "Lamps", 500, 2), row("in", "income", { Date: "2042-12-29", Label: "After the audit", Amount: 100 }),
];
const changed = {
  Changes: [
    { ID: "b", Was: was("b", 2, "2042-03-01", "Hoses", 36000), Now: was("b", 3, "2042-03-01", "Hoses", 63000, 2), By: "treasurer", At: "2042-12-29T23:30:00Z" },
    { ID: "c", Was: was("c", 3, "2042-04-01", "Expenses", 900, 2, { one: 1, two: 1, three: 1 }), Now: was("c", 4, "2042-04-02", "Income", 900, 3, { two: 2, four: 1, five: 1 }), By: "treasurer", At: "2042-12-29T10:00:00Z" },
    { ID: "d", Was: was("d", 5, "2042-05-01", "Lamps", 500), Now: was("d", 5, "2042-05-01", "Lamps", 500, 2), By: "", At: null },
    { ID: "late", Now: was("late", 2, "2042-02-02", "Late invoice", 700), By: "second <account>", At: "2042-12-30T10:00:00Z" },
    { ID: "gone", Was: was("gone", 4, "2042-04-20", "Expenses", 4500), By: "treasurer", At: "2042-12-30T11:00:00Z" },
  ],
};

test("an audit is told in words, and only its wording is translated", () => {
  const told = (more, to = (text) => text) => Object.fromEntries(auditFacts(audit(more)).map(([name, text]) => [to(name), to(text)]));
  // A person or a place may be called like a word of the interface.
  assert.deepEqual(told({}, translated), {
    Kassenprüfer: "Income Example, Second Example", Ort: "Station", "Buchungen bis": "27.12.2042", "Mit Belegen verglichen": "3 von 3 Buchungen", Rückfragen: "Keine",
  });
  assert.equal(told({ Place: "Expenses", Auditors: ["Income"], Note: "Remarks" }, translated).Ort, "Expenses");
  assert.equal(told({ Auditors: ["Income"] }, translated).Kassenprüfer, "Income");
  assert.equal(told({ Note: "Remarks" }, translated).Anmerkungen, "Remarks");
  assert.equal(told({ Compared: 1, Bookings: 1 }, translated)["Mit Belegen verglichen"], "1 von 1 Buchung");
  assert.deepEqual([[1, 1], [2, 2], [3, 3], [1, 0], [5, 3]].map(([Asked, Settled]) => told({ Asked, Settled }, translated).Rückfragen),
    ["1 gestellt, geklärt", "2 gestellt, beide geklärt", "3 gestellt, alle geklärt", "1 gestellt, 1 noch offen", "5 gestellt, 2 noch offen"]);
  assert.deepEqual(["recommended", "remarks", "withheld"].map((Result) => translated(auditResult({ Result }))),
    ["Entlastung empfohlen", "Entlastung mit Anmerkungen empfohlen", "Entlastung nicht empfohlen"]);
  assert.equal(auditFingerprint(audit()), "7F3A 91C2 D04E");
});

test("each booking changed since is named with what is different, by whom and when", () => {
  const lines = auditChanges(audit(changed), entries).map(({ id, number, label, text }) => [id, translated(number), plain(translated(label)), ...text.map((part) => plain(translated(part)))]);
  assert.deepEqual(lines, [
    // Late in the evening in UTC it is already the next day in Vienna.
    ["b", "Nr. 3, damals Nr. 2", "Hoses", "€ 360,00 → € 630,00", "30.12.2042 von treasurer"],
    ["c", "Nr. 4, damals Nr. 3", "Income", "01.04.2042 → 02.04.2042", "Text vorher: Expenses", "2 Belege hinzugefügt", "2 Belege entfernt", "1 Beleg geändert", "29.12.2042 von treasurer"],
    ["d", "Nr. 5", "Lamps", "andere Angaben geändert"],
    ["late", "Nr. 2", "Late invoice", "seither dazugekommen", "€ 7,00", "30.12.2042 von second <account>"],
    // It is not in the list any more, so there is nothing to open.
    ["", "Damals Nr. 4", "Expenses", "nicht mehr in diesem Kassenbuch", "€ 45,00", "30.12.2042 von treasurer"],
  ]);
  assert.deepEqual(auditChanges(audit(), entries), []);
});

test("the closing page shows the audit, what changed since and who may record it", () => {
  const cashbook = (cashAudits, General = true) => ({ event: { General }, cashAudits });
  const page = (s, may = true) => cashAuditSection(s, entries, may);
  const none = page(cashbook([]));
  assert.match(none, /No cash audit recorded\..*data-cash-audit="record" aria-haspopup="dialog">Record cash audit</);
  assert.ok(!page(cashbook([]), false).includes("<button"), "whoever only reads gets no button");
  assert.ok(!page(cashbook(undefined)).includes("undefined"));
  assert.match(page(cashbook([], false)), /recorded on the closing page of the general cashbook/);
  assert.ok(!page(cashbook([], false)).includes("<button"));

  const quiet = page(cashbook([audit()]));
  assert.match(quiet, /No booking and no receipt of the audited books has changed since\./);
  assert.ok(!quiet.includes("audit-changes") && !quiet.includes("Earlier audits"));
  const found = page(cashbook([audit(changed), audit({ ID: "audit-0", Day: "2042-06-01", Result: "withheld", Note: "Receipts missing" })]));
  assert.match(found, /Changed since the audit: 5 bookings/);
  assert.equal(found.match(/data-cash-audit="show"/g).length, 4);
  assert.match(found, /second &lt;account&gt;/);
  assert.match(found, /<details class="earlier-audits"><summary>Earlier audits \(1\)<\/summary>.*Audited on 01\/06\/2042.*Discharge not recommended/);
  assert.deepEqual(found.match(/data-cash-audit="(?:protocol|edit)" data-audit="[^"]+"/g).length, 4, "both audits have a protocol and can be corrected");
  const reader = page(cashbook([audit(changed)]), false);
  assert.match(reader, /data-cash-audit="protocol"/);
  assert.ok(!/data-cash-audit="(?:edit|record)"/.test(reader));

  // A long list keeps the page readable; one booking is named as one.
  const many = Array.from({ length: 11 }, (_, i) => ({ ID: "m" + i, Was: was("m" + i, i + 1, "2042-02-01", "Item " + i, 100), By: "treasurer", At: "2042-12-30T11:00:00Z" }));
  const long = page(cashbook([audit({ Changes: many })]));
  assert.match(long, /<details><summary>Show 3 more<\/summary>/);
  assert.equal(long.split("<details>")[0].match(/Then No\. /g).length, 8);
  assert.match(page(cashbook([audit({ Changes: many.slice(0, 1) })])), /Changed since the audit: 1 booking</);
});

test("the closing report and the review package name the audit on record", async () => {
  const s = { cashAudits: [audit(changed)] }, day = (iso) => iso;
  assert.equal(translated(auditSummary(s, day)), "2042-12-28 · Income Example, Second Example · Entlastung empfohlen · Seit der Prüfung geändert: 5 Buchungen");
  assert.equal(auditSummary({ cashAudits: [] }, day), "");
  assert.equal(auditSummary({}, day), "");
  const after = (opts) => tablesFor(9, { event: "Practice" }, [], "", opts).after;
  assert.ok(after({ general: true, cashAudit: "28.12.2042 · Example" }).includes("Cash audit: 28.12.2042 · Example"));
  assert.ok(after({ general: true }).includes("Cash audit: not recorded"));
  assert.ok(after({}).includes("Independent review: not recorded"));

  const workspace = { event: { ID: "book", Name: "Practice", General: true, Starts: "2042-01-01", Ends: "2042-12-31" }, closed: true, ops: [], conflicts: [], pending: 0, ...s };
  const reports = Object.fromEntries(["Review-report.pdf", "Review-report.docx", "Document-register.pdf", "Document-register.docx"].map((name) => [name, new Blob(["synthetic"])]));
  const books = [row("start", "opening", { Date: "2042-01-01", Label: "Opening", Amount: 500, BalanceOrder: "1" }), row("seen", "actual", { Date: "2042-12-31", Label: "Counted", Amount: 500, BalanceOrder: "2" })];
  const manifest = JSON.parse(strFromU8(unzipSync(new Uint8Array(await (await evidence(workspace, books, reports)).arrayBuffer()))["manifest.json"]));
  assert.equal(manifest.paketstatus, "Technisch vollständig · Kassenprüfung vom 28.12.2042 erfasst");
  assert.deepEqual(manifest.independentReview, {
    day: "2042-12-28", booksUntil: "2042-12-27", auditors: ["Income Example", "Second Example"], result: "recommended", note: "", bookings: 3, compared: 3,
    queries: 0, queriesSettled: 0, fingerprint: audit().Fingerprint, changedSince: 5,
  });
});

// The texts of each page of a document.
async function printed(pdf) {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({ data: new Uint8Array(await pdf.arrayBuffer()), verbosity: 0 }), read = await task.promise, pages = [];
  for (let n = 1; n <= read.numPages; n++) pages.push((await (await read.getPage(n)).getTextContent()).items.map((item) => plain(item.str)).filter((text) => text.trim()));
  await task.destroy();
  return pages;
}

test("the protocol states the audited figures and leaves room to sign", async () => {
  const sheet = (more, language) => printed(auditProtocol({ audit: audit(more), title: "Protokoll der Kassenprüfung 2042", organization: "Practice brigade", logo: "", entries }, { language }));
  const [first, ...rest] = await sheet({ Note: "Two slips were added on the spot.", Asked: 2, Settled: 2 }, "de");
  assert.equal(rest.length, 0, "one page");
  for (const text of ["Protokoll der Kassenprüfung 2042", "Practice brigade", "Buchungen bis 27.12.2042", "Tag der Prüfung", "28.12.2042", "Income Example, Second Example", "2 gestellt, beide geklärt",
    "Anfangsbestand", "€ 5,00", "Einnahmen", "€ 100,00", "Ausgaben", "Buchbestand", "€ 80,00", "Entlastung empfohlen", "Two slips were added on the spot.", "Station, 28.12.2042", "Income Example", "Second Example"])
    assert.ok(first.includes(text), text + " in " + first.join(" | "));
  assert.ok(first.some((text) => /^-€ 25,00$/.test(text)), "expenses count down: " + first.join(" | "));
  assert.ok(first.some((text) => text.startsWith("Prüfsumme der Bücher: 7F3A 91C2 D04E.")));
  assert.ok(!first.some((text) => text.startsWith("Seit der Prüfung")), "nothing changed, nothing to say");
  assert.ok(!first.includes("Anmerkungen"), "the remarks stand with the result");

  // Without a confirmed opening balance there is no book balance either, and a single auditor signs alone.
  const [bare] = await sheet({ Opening: null, Auditors: ["Income Example"], Place: "" }, "de");
  assert.ok(!bare.includes("Anfangsbestand") && !bare.includes("Buchbestand"));
  assert.ok(bare.filter((text) => text === "Kassenprüfer").length === 1 && !bare.includes("Ort"));

  const later = await sheet({ ...changed, Note: "A long remark that goes on. ".repeat(260) }, "de"), all = later.flat();
  assert.ok(later.length > 1, "long remarks go on on the next page");
  assert.ok(all.some((text) => /^Seit der Prüfung geändert · Stand \d\d\.\d\d\.\d{4}$/.test(text)));
  assert.ok(all.some((text) => text.startsWith("Nr. 3, damals Nr. 2 · Hoses · € 360,00 -> € 630,00")), all.slice(-30).join(" | "));
  const english = (await sheet(changed, "en")).flat();
  assert.ok(english.includes("Discharge recommended") && english.some((text) => text.includes("No. 3, then No. 2 · Hoses")), english.join(" | "));
  assert.ok(!english.some((text) => /[\ue000-\uf8ff]/.test(text)), "no frame of a name is printed");
});

test("what was ticked off in the receipt check counts as compared", () => {
  const rows = [spent("a", "2042-02-01", "Cups", 1200), spent("b", "2042-03-01", "Hoses", 100, 2), spent("c", "2042-04-01", "Lamps", 500), spent("d", "2042-12-31", "Later", 500),
    row("bill", "bill", { Date: "2042-03-01", Label: "Not paid yet", Amount: 900 }), row("file", "attachment", { Reference: "a", Filename: "a.pdf" })];
  const file = [{ file: rows.at(-1), booking: "a" }];
  const marks = new Map([["a", { stamp: stampOf(rows[0], file) }], ["b", { stamp: "1", query: "Which vehicle?" }], ["c", { stamp: "0" }], ["d", { stamp: stampOf(rows[3], []) }], ["bill", { stamp: "1" }]]);
  assert.deepEqual(lookedAt(rows, marks, "2042-12-30"), { queries: 1, compared: 2 });
  assert.deepEqual(lookedAt(rows, marks, "2042-12-31"), { queries: 1, compared: 3 });
  assert.deepEqual(lookedAt(rows, new Map(), "2042-12-31"), { queries: 0, compared: 0 });
});
