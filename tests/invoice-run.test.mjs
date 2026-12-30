// Several invoices issued in one run: who is due one, what is asked for, how it
// is said, and the one PDF of those issued.
import test from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import { documentRequest, invoicesDue } from "../web/documents.js";
import { runActions, runCount, runFields } from "../web/invoice-run.js";
import { joinedOriginals } from "../web/page-pdf.js";
import { typedPdf } from "./receipt-samples.mjs";

const row = (ID, Kind, Data = {}) => ({ ID, Kind, Data: { Date: "2041-05-01", Label: ID, ...Data } });
const claim = (ID, Contact, Amount, Fields = {}, more = {}) => row(ID, "sponsorship", { Amount, Contact, Fields, ...more });
const payment = (ID, Reference, Amount, Date = "2041-06-01") => row(ID, "payment", { Reference, Amount, Date });
const original = (subject, Number, Fields = {}) => row("original:" + subject + ":" + Number, "original", { Reference: subject, Number, Fields });
const book = [
  row("works", "contact", { Label: "Example Works", Address: "Yard 1" }), row("arbor", "contact", { Label: "Arbor", Address: " " }), row("mill", "contact", { Label: "Mill 10", Address: "Lane 2" }),
  row("mill2", "contact", { Label: "Mill 9", Address: "Lane 3" }),
  claim("banner", "works", 40000, { settlement: "transfer" }), claim("poster", "arbor", 10000), claim("tent", "mill", 20000), claim("stage", "mill2", 5000), claim("lost", "", 3000),
];
const due = (rows, cash = false) => invoicesDue(rows, cash).map((d) => [d.row.ID, d.name, d.paid, d.lacks].filter((x) => x !== "" && x !== 0).join(" · "));
const text = (html) => html.replace(/<[^>]+>/g, " ").replace(/[\s\u00a0]+/g, " ").trim();

test("an invoice by transfer is due for each open pledge without one", () => {
  // By the name shown, numbers in it by their value.
  assert.deepEqual(due(book), ["poster · Arbor · Address missing", "banner · Example Works", "lost · lost · No contact chosen", "stage · Mill 9", "tent · Mill 10"]);
  const settled = [
    ...book, claim("gone", "works", 1000, { pledge: "Zurückgezogen" }), claim("empty", "works", 0), claim("retired", "works", 1000, {}, { Retired: true }), claim("inCash", "works", 1000, { settlement: "cash" }),
    payment("all", "tent", 20000), payment("half", "banner", 15000),
  ];
  assert.deepEqual(due(settled), ["poster · Arbor · Address missing", "banner · Example Works · 15000", "lost · lost · No contact chosen", "stage · Mill 9"]);
  // One that has its invoice, corrected or not, or got one with a payment.
  const invoiced = [...settled, original("stage", 7), original("stage", 8, { previous: "7", reason: "x" }), original("half", 9)];
  assert.deepEqual(due(invoiced), ["poster · Arbor · Address missing", "lost · lost · No contact chosen"]);
  // A letter that only confirms a payment is no invoice.
  assert.deepEqual(due([...settled, original("half", 9, { series: "confirmation" })]).includes("banner · Example Works · 15000"), true);
});

test("money received gets its invoice once, unless the pledge has one", () => {
  const paid = [...book, payment("second", "banner", 5000, "2041-07-01"), payment("first", "banner", 15000), payment("all", "tent", 20000), payment("whole", "poster", 10000)];
  assert.deepEqual(due(paid, true), ["whole · Arbor · 10000 · Address missing", "first · Example Works · 20000", "second · Example Works · 20000", "all · Mill 10 · 20000"]);
  assert.deepEqual(due([...paid, original("first", 3), original("all", 4, { series: "confirmation" })], true), ["whole · Arbor · 10000 · Address missing", "second · Example Works · 20000"]);
  assert.deepEqual(due([...paid, original("banner", 3)], true), ["whole · Arbor · 10000 · Address missing", "all · Mill 10 · 20000"]);
});

test("a run asks for all that can be issued and were not unticked, and shows one", () => {
  const ask = (values) => documentRequest("invoice", { sponsorship: "several", method: "transfer", issueDate: "2041-08-01", ...values }, book);
  assert.deepEqual(ask({}), { profile: 0, subject: "banner", version: "active", subjects: ["banner", "stage", "tent"], date: "2041-08-01" });
  assert.deepEqual([ask({ unticked: ["banner"], shown: "tent" }).subjects, ask({ unticked: ["banner"], shown: "tent" }).subject, ask({ unticked: ["banner"], shown: "banner" }).subject], [["stage", "tent"], "tent", "stage"]);
  // What cannot be issued is never asked for, and nothing ticked shows nothing.
  assert.deepEqual([ask({ shown: "poster" }).subject, ask({ unticked: ["banner", "stage", "tent"] }).subject], ["banner", ""]);
  assert.deepEqual(ask({ method: "cash" }).subjects, []);
  assert.equal(documentRequest("invoice", { sponsorship: "tent", method: "transfer" }, book).subjects, undefined);
});

test("the list counts what is ticked and says why one cannot be", () => {
  const list = invoicesDue(book, false), ticked = ["banner", "tent"];
  assert.equal(text(runCount(list, ticked)), "2 of 5 sponsors · € 600,00");
  assert.equal(text(runCount(invoicesDue([...book, claim("sold", "works", 100, { claimType: "invoice" })], false), [])), "0 of 6 invoices · € 0,00");
  assert.equal(text(runCount(invoicesDue([...book, payment("all", "tent", 20000)], true), ["all"])), "1 of 1 payment · € 200,00");
  const html = runFields(list, ticked, (r) => "for " + r.ID);
  assert.equal(text(html), "Invoices to issue 2 of 5 sponsors · € 600,00 None Arbor € 100,00 for poster · Address missing Example Works € 400,00 for banner lost € 30,00 No contact chosen Mill 9 € 50,00 for stage Mill 10 € 200,00 for tent");
  assert.deepEqual([...html.matchAll(/value="(\w+)"( disabled| checked)?/g)].map((m) => m[1] + (m[2] || "")), ["poster disabled", "banner checked", "lost disabled", "stage", "tent checked"]);
  assert.ok(html.includes('data-run-contact="arbor"') && html.includes('data-show-booking="lost"'));
  // Names are written as they are, not as markup.
  const odd = runFields(invoicesDue([row("odd", "contact", { Label: "<b>Odd & Co", Address: "x" }), claim("one", "odd", 100, { pledge: "Offen" })], false), [], () => "for one");
  assert.ok(odd.includes("&lt;b>Odd &amp; Co") || odd.includes("&lt;b&gt;Odd &amp; Co"));
  assert.equal(text(odd).endsWith("for one · Pledge open"), true);
});

test("the buttons say what is issued, and what keeps it from being issued", () => {
  const list = invoicesDue(book, false), all = ["banner", "stage", "tent"], state = { next: 6000, left: 1000, asking: false, sources: "a@1" };
  const said = (ticked, more) => text(runActions(list, ticked, { ...state, ...more }));
  assert.equal(said(all), "Issue 3 originals The originals receive receipt numbers 6000 to 6002 and are archived. After that they can only be corrected.");
  assert.equal(said(["tent"]), "Issue original The original receives receipt number 6000 and is archived. After that it can only be corrected.");
  assert.equal(said(all, { asking: true }), "Issue 3 originals? No. 6000 to 6002 Together € 650,00. After that there is one PDF to print, with one invoice per sponsor. Issued invoices can only be corrected. Yes, issue 3 Cancel");
  assert.equal(said(["tent"], { asking: true }), "Issue original no. 6000? € 200,00. An issued invoice can only be corrected. Yes, issue Cancel");
  // Without one ticked, or without enough numbers, nothing is asked.
  for (const [ticked, more, why] of [
    [[], {}, "Tick at least one."], [all, { left: 2 }, "Only 2 receipt numbers are available. Tick no more than that."], [all, { left: 0 }, "No receipt numbers are available, so no original can be issued."],
  ])
    for (const asking of [false, true]) {
      assert.ok(said(ticked, { ...more, asking }).endsWith(why), why);
      assert.ok(runActions(list, ticked, { ...state, ...more, asking }).includes('data-act="docConfirm" disabled'), why);
    }
  assert.equal(text(runActions(list.filter((d) => d.lacks), [], state)), "Issue original First add what the list says is missing.");
  // What the run before issued, with those still to be issued below.
  const items = [{ number: 6000 }, { number: 6001 }];
  assert.ok(said(["tent"], { done: { items, failed: true } }).startsWith("2 originals were issued: No. 6000 to 6001. The others are still ticked. Download PDF (2 invoices) Issue original"));
  assert.equal(text(runActions([], [], { ...state, done: { items: items.slice(0, 1), failed: false } })), "1 original was issued: No. 6000. Download PDF");
  assert.equal(runActions([], [], { ...state, done: { items: [], failed: true } }), "");
});

test("the invoices issued are one PDF, every page as archived, printed on one side", async () => {
  const joined = new Uint8Array(await (await joinedOriginals([await typedPdf(["Invoice 1"]), await typedPdf(["Invoice 2", "Invoice 2, continued"])])).arrayBuffer());
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs"), task = getDocument({ data: joined.slice(), verbosity: 0 }), pdf = await task.promise, pages = [];
  for (let n = 1; n <= pdf.numPages; n++) pages.push((await (await pdf.getPage(n)).getTextContent()).items.map((item) => item.str).join(" ").trim());
  await task.destroy();
  assert.deepEqual(pages, ["Invoice 1", "Invoice 2", "Invoice 2, continued"]);
  assert.equal(String((await PDFDocument.load(joined)).catalog.getViewerPreferences().getDuplex()), "Simplex");
});
