// The cash audit on the closing page: whoever keeps the books records what the
// auditors found, for exactly the books that were shown. A booking changed
// afterwards is named with what is different, and the protocol states the
// audited figures. A reading account sees all of it and records nothing.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { countID } from "../web/domain.js";
import { chromium } from "./english-browser.mjs";
import { admin, basic, createUser, onlineClient, unusedYears } from "./local-api.mjs";

const call = await onlineClient(), base = process.env.BONFIRE_URL;
// An audit looks back, so the year is one long gone.
const [y] = await unusedYears(call, 1501, 1590), on = (monthDay) => y + "-" + monthDay, shown = (monthDay) => monthDay.slice(3) + "/" + monthDay.slice(0, 2) + "/" + y;
const year = await call("years", { Name: "Audited " + y, Starts: on("01-01"), Ends: on("12-31") });
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General), route = "online?event=" + ledger.ID;
await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": ledger.ID });
const fair = await call("events", { Name: "Fair " + y, Year: year.ID, Starts: on("06-01"), Ends: on("06-02") });
const op = (Kind, monthDay, Label, Amount, more = {}) => ({ ID: randomUUID(), Kind, Target: randomUUID(), Base: 0, Data: { Date: on(monthDay), Label, Amount, Method: "Bar", ...more } });
const receipt = async (Reference, Filename) => {
  const bytes = Buffer.from("%PDF-1.4\n%" + Filename + "\n"), Fields = { sha256: createHash("sha256").update(bytes).digest("hex"), size: String(bytes.length) };
  const about = { ID: randomUUID(), Kind: "attachment", Target: randomUUID(), Base: 0, Data: { Date: on("12-31"), Label: Filename, Filename, Reference, Fields } };
  return [about, { ID: randomUUID(), Kind: "attachment-file", Target: await countID("file", about.Target, "1"), Base: 0, Data: { Date: on("12-31"), Label: Filename, Reference: about.Target, File: bytes.toString("base64"), Fields: { ...Fields, revision: "1" } } }];
};
const opening = op("opening", "01-01", "Opening balance", 842000), dues = op("income", "02-01", "Dues", 50000), clothes = op("expense", "09-15", "Clothing", 236000), hoses = op("expense", "10-02", "Hoses", 5200);
await call(route, { Ops: [opening, dues, clothes, hoses, op("expense", "12-30", "Later", 700)] });
const audits = async (from = call) => (await from(route, {})).cashAudits;
const tag = randomUUID().slice(0, 8), second = "Second" + tag, reader = "Audits" + tag, password = "Keeps the books of " + tag;
await createUser(admin, { Name: second, Password: password, Role: "Write", Event: ledger.ID });
await createUser(admin, { Name: reader, Password: password, Role: "Read", Event: ledger.ID });
const other = await onlineClient(basic(second, password));
const correct = (o, Base, more) => ({ ...o, ID: randomUUID(), Base, Data: { ...o.Data, Note: "Synthetic correction", ...more } });
const texts = async (path) => {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs"), read = await getDocument({ data: new Uint8Array(await readFile(path)), verbosity: 0 }).promise, found = [];
  for (let n = 1; n <= read.numPages; n++) found.push(...(await (await read.getPage(n)).getTextContent()).items.map((item) => item.str.replaceAll("\u00a0", " ").trim()));
  return found.filter(Boolean);
};

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
async function open(phone, account, event = ledger.ID) {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 860 }, isMobile: phone, hasTouch: phone });
  assert.equal((await context.request.post(base + "/api/login", { headers: { Authorization: account } })).status(), 200);
  const page = await context.newPage(), errors = [], dialog = page.locator("#entry-dialog"), form = page.locator("#cash-audit-form"), section = page.locator(".cash-audit");
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  const go = async () => {
    await page.goto("about:blank");
    await page.goto(base + "/#Perioden/" + year.ID + "/" + event);
    await page.locator("#closing-title").waitFor();
    await page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
  };
  await go();
  return {
    context, page, errors, dialog, form, section, go,
    act: (what) => page.locator('article [data-cash-audit="' + what + '"]').first(),
    error: dialog.locator("#entry-error"),
    done: page.locator("#confirmation"),
    fact: (name) => section.locator("dt", { hasText: name }).locator("xpath=following-sibling::dd[1]").innerText(),
    changes: () => page.locator(".audit-changes li").evaluateAll((list) => list.map((n) => n.innerText.replace(/\s+/g, " ").replace(/ View$/, "").trim())),
    fits: async (what, part) => {
      const report = await new AxeBuilder({ page }).include(part).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((node) => node.target) })), [], what);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), what + " is wider than the screen");
    },
  };
}
const saved = async (page, says) => page.waitForFunction((text) => document.querySelector("#confirmation").textContent === text, says);

try {
  const at = await open(false, admin), { page, dialog, form, act, error, fact } = at;
  // What this account ticked off in the receipt check, one of them with a query.
  await page.evaluate(([key, marks]) => localStorage.setItem(key, marks), ["bonfire-checked:leitung:" + ledger.ID, JSON.stringify({ [dues.Target]: ["1"], [clothes.Target]: ["1", "Which size?"] })]);
  // Nothing recorded yet. The form names what the auditors vouch for, up to the day chosen.
  await page.getByText("No cash audit recorded.").waitFor();
  await act("record").click();
  const figures = form.locator("#audited-books"), numbers = () => form.evaluate((f) => [f.elements.compared.value, f.elements.asked.value]);
  assert.equal(await form.locator("[name=until]").inputValue(), on("12-31"), "a year that is over is audited to its end");
  assert.match(await figures.innerText(), /^4 bookings · Income €\s500,00 · Expenses €\s2\.419,00$/);
  // The numbers of the receipt check go with the day, until one is typed.
  assert.deepEqual(await numbers(), ["2", "1"]);
  for (const [until, compared] of [["02-28", "1"], ["01-15", ""]]) {
    await form.locator("[name=until]").fill(on(until));
    assert.deepEqual(await numbers(), [compared, "0"], until);
  }
  await form.getByLabel("Queries asked").fill("2");
  await form.locator("[name=until]").fill(on("12-29"));
  assert.deepEqual(await numbers(), ["2", "2"]);
  assert.match(await figures.innerText(), /^3 bookings · Income €\s500,00 · Expenses €\s2\.412,00$/);
  await form.locator("[name=day]").fill(on("12-30"));
  await form.getByLabel("First cash auditor").fill("Example One");
  await form.getByLabel("Second cash auditor").fill("Example Two");
  await form.getByLabel("Place of the audit").fill("Station");
  await form.getByLabel("Of these settled").fill("1");
  // One more than there are does not leave the form.
  await form.getByLabel("Bookings compared with their receipts").fill("4");
  await form.getByRole("button", { name: "Record cash audit" }).click();
  assert.equal(await form.locator("[name=compared]").evaluate((n) => n.validity.rangeOverflow), true);
  await form.getByLabel("Bookings compared with their receipts").fill("3");
  await form.getByRole("button", { name: "Record cash audit" }).click();
  await error.getByText("Choose the result of the audit.").waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.name), "result");
  await form.getByLabel("Result").selectOption({ label: "Discharge recommended" });
  await at.fits("the form", "#entry-dialog");

  // Another account corrects a booking before it is saved: nobody vouches for figures not shown.
  await other(route, { Ops: [correct(hoses, 1, { Amount: 5300 })] });
  await form.getByRole("button", { name: "Record cash audit" }).click();
  await error.getByText("The books have changed meanwhile. Check the figures again.").waitFor();
  await page.waitForFunction(() => /2\.413,00$/.test(document.querySelector("#audited-books").textContent));
  assert.deepEqual(await audits(), []);
  assert.equal(await form.locator("[name=compared]").inputValue(), "3", "what was typed stays");
  // Nor for an entry changed in a way these figures do not show.
  await other(route, { Ops: [correct(opening, 1, { Label: "Opening balance, counted" })] });
  await form.getByRole("button", { name: "Record cash audit" }).click();
  await page.waitForFunction(() => document.querySelector("article").getAttribute("aria-busy") === "false");
  await error.getByText("The books have changed meanwhile. Check the figures again.").waitFor();
  assert.deepEqual(await audits(), []);

  // The answer gets lost, and a word is corrected before it is sent again: it stays one audit,
  // whose books are those of the first try.
  await page.route("**/api/cash-audits", async (r) => { await r.fetch(); await r.abort(); }, { times: 1 });
  const lost = page.waitForEvent("requestfailed", (request) => request.url().endsWith("/api/cash-audits"));
  await form.getByRole("button", { name: "Record cash audit" }).click();
  await lost;
  await page.waitForFunction(() => document.querySelector("article").getAttribute("aria-busy") === "false");
  assert.ok(await form.isVisible() && !(await error.innerText()).startsWith("The books have changed"), await error.innerText());
  assert.equal((await audits()).length, 1);
  await form.getByLabel("Place of the audit").fill("Fire station");
  await form.getByRole("button", { name: "Record cash audit" }).click();
  await saved(page, "The cash audit is recorded.");
  assert.deepEqual((await audits()).map((a) => [a.Place, a.Revision, a.Opening]), [["Fire station", 2, 842000]]);
  assert.equal(await page.evaluate(() => document.activeElement.id), "cash-audit");
  assert.equal(await page.locator(".audit-verdict").innerText(), "Audited on " + shown("12-30") + " · Discharge recommended");
  assert.equal(await fact("Cash auditors"), "Example One, Example Two");
  assert.equal(await fact("Compared with receipts"), "3 of 3 bookings");
  assert.equal(await fact("Queries"), "2 asked, 1 still open");
  assert.match(await fact("Fingerprint of the books"), /^[0-9A-F]{4} [0-9A-F]{4} [0-9A-F]{4}$/);
  await page.getByText("No booking and no receipt of the audited books has changed since.").waitFor();
  await at.fits("the audit", ".cash-audit");

  // The second account changes the books: an amount, a receipt, a booking deleted and one added,
  // and a date that leaves the audited days. The number that only moves on is none of it.
  const forgotten = op("expense", "09-01", "Forgotten", 1500);
  await other(route, { Ops: [correct(clothes, 1, { Amount: 263000 }), forgotten, ...(await receipt(dues.Target, "slip.pdf"))] });
  await other("events/entries", { Event: ledger.ID, Target: hoses.Target, Revision: 2, Action: "remove", Reason: "Entered twice", Request: randomUUID() });
  await at.go();
  const by = " by " + second;
  const told = (await at.changes()).map((line) => line.replace(/\d\d\/\d\d\/\d{4}(?= by )/, "today"));
  assert.deepEqual(told, [
    "No. 2 Dues · 1 receipt added · today" + by,
    "No. 4, then No. 3 Clothing · € 2.360,00 → € 2.630,00 · today" + by,
    "Then No. 4 Hoses · no longer in this cashbook · € 53,00 · today" + by,
    "No. 3 Forgotten · added since · € 15,00 · today" + by,
  ]);
  await page.getByText("Changed since the audit: 4 bookings").waitFor();
  await at.fits("the changes", ".cash-audit");
  // From a change to its booking and back to the audit.
  await page.locator(".audit-changes li", { hasText: "Clothing" }).getByRole("button", { name: "View" }).click();
  await dialog.getByText("Clothing", { exact: true }).first().waitFor();
  await dialog.locator(".entry-close").click();
  await page.getByRole("button", { name: "Back to closing checklist" }).click();
  await page.locator(".audit-changes").waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.id), "cash-audit");

  // The protocol has the audited figures, not those of today.
  const [file] = await Promise.all([page.waitForEvent("download"), act("protocol").click()]);
  assert.equal(file.suggestedFilename(), "Protocol of the cash audit Audited " + y + ".pdf");
  const paper = await texts(await file.path());
  for (const text of ["Fire station, " + on("12-30"), "€ 8.420,00", "€ 500,00", "-€ 2.413,00", "€ 6.507,00", "2 asked, 1 still open", "Example One", "Example Two"]) assert.ok(paper.includes(text), text + " in " + paper.join(" | "));
  assert.ok(paper.some((text) => text.includes("Clothing · € 2.360,00 -> € 2.630,00")));

  // What was stated can be corrected; the books it is about stay.
  await act("edit").click();
  await dialog.getByRole("heading", { name: "Edit cash audit" }).waitFor();
  assert.equal(await form.locator("[name=until]").count(), 0);
  assert.match(await figures.innerText(), /^Bookings up to .* · 3 bookings · Income €\s500,00 · Expenses €\s2\.413,00$/);
  await form.getByLabel("Result").selectOption({ label: "Discharge not recommended" });
  await form.getByRole("button", { name: "Save" }).click();
  await error.getByText("Enter the remarks of the auditors.").waitFor();
  await form.getByLabel("Remarks of the auditors").fill("Two slips are <missing>");
  await form.getByRole("button", { name: "Save" }).click();
  await saved(page, "The cash audit is saved.");
  assert.equal(await fact("Remarks"), "Two slips are <missing>");
  assert.equal((await at.changes()).length, 4, "a correction does not vouch for the books of today");

  // Another audit starts from the names of the last one and from the books of today.
  await page.getByRole("button", { name: "Record another cash audit" }).click();
  assert.equal(await form.getByLabel("First cash auditor").inputValue(), "Example One");
  assert.equal(await form.getByLabel("Result").inputValue(), "", "the result is stated anew");
  await form.locator("[name=day]").fill(on("12-31"));
  await form.getByLabel("Bookings compared with their receipts").fill("4");
  await form.getByLabel("Result").selectOption({ label: "Discharge recommended" });
  await form.getByRole("button", { name: "Record cash audit" }).click();
  await saved(page, "The cash audit is recorded.");
  assert.equal(await page.locator(".audit-changes").count(), 0);
  const earlier = page.locator(".earlier-audits");
  await earlier.locator("summary").click();
  assert.match(await earlier.innerText(), /Earlier audits \(1\)[\s\S]*Discharge not recommended/);
  await at.fits("the earlier audits", ".earlier-audits");

  // One recorded by mistake goes after a question; the one before counts again.
  await act("edit").click();
  await dialog.getByRole("button", { name: "Remove this audit" }).click();
  await page.locator('.confirm-step [data-confirm="no"]').click();
  assert.equal((await audits()).length, 2);
  await dialog.getByRole("button", { name: "Remove this audit" }).click();
  await page.locator('.confirm-step [data-confirm="yes"]').click();
  await saved(page, "The cash audit is removed.");
  assert.deepEqual((await audits()).map((a) => a.Result), ["withheld"]);
  assert.equal((await at.changes()).length, 4);

  // The cash report takes the auditors from the audit on record. The closing page leads to it.
  await page.getByRole("button", { name: "Open the reports" }).click();
  await page.locator('[data-cash-report="audit"]').click();
  assert.equal(await dialog.getByLabel("Second cash auditor").inputValue(), "Example Two");
  assert.equal(await dialog.getByLabel("Place of the audit").inputValue(), "Fire station");
  assert.deepEqual(at.errors, []);
  await at.context.close();

  // An auditor's reading account, on the phone.
  const reads = await open(true, basic(reader, password));
  assert.equal((await reads.changes()).length, 4);
  assert.equal(await reads.page.locator('[data-cash-audit="record"], [data-cash-audit="edit"]').count(), 0);
  await reads.fits("the audit on a phone", ".cash-audit");
  const [copy] = await Promise.all([reads.page.waitForEvent("download"), reads.act("protocol").click()]);
  assert.ok((await texts(await copy.path())).includes("Discharge not recommended"));
  assert.deepEqual(reads.errors, []);
  await reads.context.close();

  // An event is audited with the cashbook it is handed over to.
  const event = await open(false, admin, fair.ID ?? fair);
  await event.page.getByText("It is recorded on the closing page of the general cashbook.").waitFor();
  assert.equal(await event.page.locator("[data-cash-audit]").count(), 0);
  assert.deepEqual(event.errors, []);
  await event.context.close();
} finally {
  await browser.close();
}
console.log("PASS the cash audit on record, what changed since, its protocol and its corrections");
