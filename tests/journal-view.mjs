import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { listAction, openFilters, recordBooking, showEntries } from "./booking-list.mjs";
import { chromium } from "./english-browser.mjs";
import AxeBuilder from "@axe-core/playwright";
import { admin, onlineClient, unusedYears } from "./local-api.mjs";
import { balanceTable } from "../web/fire-accounts.js";

// The cashbook and the closing view show totals, filters and details from the records the API returns.
const call = await onlineClient();
const [Y] = await unusedYears(call, 8905, 8995);
const first = Y + "-03-09",
  second = Y + "-03-10";
const year = await call("years", { Name: "Journal view exercise " + Y, Starts: first, Ends: second });
const ledger = (await call("events")).find((e) => e.Year === year.ID && e.General);
assert.ok(ledger, "The fiscal year needs its general cashbook.");
const route = "online?event=" + ledger.ID;
const tag = randomUUID().slice(0, 8);
let seq = 0;
const rec = (Kind, Label, Data = {}) => ({
  ID: randomUUID(),
  Seq: ++seq,
  Target: randomUUID(),
  Base: 0,
  Kind,
  Data: { Date: first, Label: Label + " " + tag, ...Data },
});
const contact = rec("contact", "Synthetic sponsor", {
  Address: "Übungsweg 1, 1111 Probeort",
  Fields: { distinct: "Journal view fixture" },
});
const receipt = rec("income", "Ticket sales", { Date: second, Amount: 5000, Method: "Bar", Category: "Fest" });
const purchase = rec("expense", "Drinks purchase", { Amount: 1250, Method: "Überweisung", Category: "Einkauf" });
const claim = rec("sponsorship", "Banner pledge", {
  Amount: 7000,
  Contact: contact.Target,
  Fields: { due: second, service: "Banner" },
});
await call(route, { Ops: [rec("opening", "Opening balance", { Amount: 10000 }), contact, receipt, purchase, claim] });
const stored = (await call(route, {})).entries.length;

const compact = (text) => text.replace(/\s/g, "");
const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const base = process.env.BONFIRE_URL;
  const login = await context.request.post(base + "/api/login", { headers: { Authorization: admin } });
  assert.equal(login.status(), 200);
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  const settled = () => page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
  async function audit(view) {
    const report = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    assert.deepEqual(
      report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) })),
      [],
      view,
    );
  }
  await page.goto(base);
  await page.locator("#fiscal-switch summary").click();
  await page.locator('#fiscal-switch [data-fiscal="' + year.ID + '"]').click();
  await settled();
  await page.locator('nav [data-page="Journal"]').click();
  await page.getByRole("heading", { name: "Cashbook", exact: true }).waitFor();

  // The balance of the whole workspace stands beside the title. It opens the
  // figures of the overview it is made of.
  const balance = page.locator(".balance-head");
  assert.equal(compact(await balance.innerText()), "Bookbalance€137,50Calculated:100,00+50,00−12,50");
  await balance.click();
  const made = page.getByRole("dialog", { name: "Book balance" });
  assert.deepEqual((await made.locator("dl > div").allInnerTexts()).map(compact), ["Openingbalance€100,00", "Income€50,00", "Expenses€12,50", "Netreceipts€37,50", "Bookbalance€137,50"]);
  await audit("book balance");
  await made.getByRole("button", { name: "Close", exact: true }).last().click();
  await made.waitFor({ state: "hidden" });
  assert.ok(await balance.evaluate((el) => el === document.activeElement));
  await audit("cashbook");

  const sums = async () => (await page.locator(".sums dd").allInnerTexts()).map(compact);
  const bodyRows = page.locator(".journal tbody tr");
  const count = () => page.locator(".journal-basis strong").innerText();
  assert.equal(await count(), "4 entries");
  assert.deepEqual(await sums(), ["€50,00", "€12,50", "€37,50"]);
  // The opening balance is number 1, which the bookings count on from; it is
  // listed outside the totals and leads to its own details.
  const opening = page.getByRole("row").filter({ hasText: "Opening balance " + tag });
  assert.equal(compact(await opening.locator("td.outside-totals").first().innerText()), "€100,00*");
  await opening.locator("[data-booking-detail]").click();
  const numbered = page.getByRole("dialog", { name: "Booking details" });
  assert.equal(await numbered.locator('dt:text-is("Journal number") + dd').innerText(), "1");
  await numbered.getByRole("button", { name: "Back to entries", exact: true }).click();
  await numbered.waitFor({ state: "hidden" });
  const resultLabel = () => page.locator(".sums dt").nth(2).innerText();
  assert.equal(await resultLabel(), "Net receipts");
  // A receivable is listed, but it is not cash and stays outside the totals.
  const pledge = page.getByRole("row").filter({ hasText: claim.Data.Label });
  // The mark ties the amount to the note below the table without relying on its colour.
  assert.equal(compact(await pledge.locator("td.outside-totals").first().innerText()), "€70,00*");
  assert.equal(await page.getByRole("row").filter({ hasText: receipt.Data.Label }).locator("td.outside-totals").count(), 0);
  assert.deepEqual((await page.locator(".journal tfoot td.num").allInnerTexts()).map(compact), ["€50,00", "€12,50"]);
  await page.getByText("Muted amounts, such as the opening balance, receivables and transfers, are listed without entering the totals.").waitFor();

  // Newest first by default. The date header reverses the order.
  const sort = page.locator('.journal [data-column="date"]');
  assert.equal(await page.locator(".journal thead th").first().getAttribute("aria-sort"), "descending");
  assert.ok((await bodyRows.first().innerText()).includes("10/03/" + Y));
  await sort.click();
  assert.equal(await page.locator(".journal thead th").first().getAttribute("aria-sort"), "ascending");
  assert.ok((await bodyRows.first().innerText()).includes("09/03/" + Y));
  assert.ok((await bodyRows.last().innerText()).includes("10/03/" + Y));
  assert.ok(await sort.evaluate((el) => el === document.activeElement));
  await sort.click();

  // Search and filters show removable markers and change the totals with the list.
  const searchField = page.locator("#filter [name=filter]"), toggle = page.locator('[data-act="filterBox"]');
  const searchMarker = page.getByRole("button", { name: /^Remove filter – Search/ });
  // The keyboard reaches the toolbar in its visual order: search, the button of the filters, and these once unfolded.
  await searchField.focus();
  await page.keyboard.press("Tab");
  assert.ok(await toggle.evaluate((el) => el === document.activeElement));
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  await page.keyboard.press("Enter");
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  await page.keyboard.press("Tab");
  assert.ok(await page.locator("#filter-box select").first().evaluate((el) => el === document.activeElement));
  // The list follows what is typed, without a button; the field keeps the keyboard and the filters stay open.
  await searchField.pressSequentially(receipt.Data.Label);
  await searchMarker.waitFor();
  assert.equal(await count(), "1 of 4 entries");
  assert.deepEqual(await sums(), ["€50,00", "€0,00", "€50,00"]);
  assert.equal(await page.locator(".journal-note").count(), 0);
  assert.ok(await searchField.evaluate((el) => el === document.activeElement));
  assert.equal(await searchField.inputValue(), receipt.Data.Label);
  assert.equal(await page.locator("#booking-count").textContent(), "1 entry");
  await page.locator("#filter [name=method]").selectOption("Überweisung");
  await showEntries(page);
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  assert.equal(await toggle.innerText(), "Filter (1)");
  await page.getByText("No entries.", { exact: true }).waitFor();
  assert.deepEqual(await sums(), ["€0,00", "€0,00", "€0,00"]);
  assert.equal(await page.getByRole("button", { name: "Clear all filters", exact: true }).count(), 2);
  await searchMarker.click();
  await page.getByRole("button", { name: "Remove filter – Payment method: Bank transfer", exact: true }).waitFor();
  assert.equal(await searchField.inputValue(), "");
  // Checked before printing: a printed page hides the search form, and a hidden field loses the focus.
  assert.ok(await page.locator("#filter [name=filter]").evaluate((el) => el === document.activeElement));
  // Printed, the active filters stay as text, without the marks that remove them.
  await page.emulateMedia({ media: "print" });
  assert.deepEqual(
    await page.locator(".chips").evaluate((list) => [getComputedStyle(list).display, getComputedStyle(list.querySelector("svg")).display, list.innerText.trim()]),
    ["flex", "none", "Payment method: Bank transfer"],
  );
  await page.emulateMedia({ media: "screen" });
  assert.equal(await count(), "1 of 4 entries");
  assert.deepEqual(await sums(), ["€0,00", "€12,50", "−€12,50"]);
  // A filtered part of the year shows a difference, not the year's shortfall.
  assert.equal(await resultLabel(), "Difference");
  await page.getByRole("button", { name: "Clear all filters", exact: true }).click();
  assert.equal(await count(), "4 entries");
  assert.equal(await page.locator(".chips").count(), 0);

  // Income and expenses are told by their column. Any other kind reads as a mark beside the name, in a plain frame
  // where it does not enter the totals; an opening balance is named so already.
  const mark = (name) => page.getByRole("row").filter({ hasText: name }).locator(".journal-kind").evaluateAll((marks) => marks.map((el) => el.innerText + "|" + el.className));
  assert.deepEqual([await mark(receipt.Data.Label), await mark(purchase.Data.Label), await mark("Opening balance " + tag), await mark(claim.Data.Label)], [[], [], [], ["Sponsorship receivable|st journal-kind plain"]]);
  // One line a booking: date, number, name, whom it is with, in, out.
  const cells = async (name) => (await page.getByRole("row").filter({ hasText: name }).locator("td").allInnerTexts()).slice(0, 6).map(compact);
  assert.deepEqual(await cells(receipt.Data.Label), ["10/03/" + Y, "4", compact(receipt.Data.Label) + "Cash", "", "€50,00", ""]);
  assert.ok((await page.getByRole("row").filter({ hasText: purchase.Data.Label }).boundingBox()).height <= 38);
  // A heading sorts by its column, a second press turns it round, and what has nothing in it stays at the end.
  const heading = (by) => page.locator('.journal [data-column="' + by + '"]');
  const firsts = async () => (await page.locator(".journal .journal-no").allInnerTexts()).filter((no) => /^\d/.test(no)).join("");
  await heading("out").click();
  assert.equal(await page.locator(".journal th[aria-sort]").evaluateAll((all) => all.map((th) => th.innerText.trim() + " " + th.ariaSort).join()), "Out descending");
  assert.equal((await bodyRows.first().locator(".out").innerText()).includes("12,50"), true);
  assert.ok(await heading("out").evaluate((el) => el === document.activeElement));
  await heading("in").click();
  assert.equal(compact(await bodyRows.first().locator(".in").innerText()), "€100,00*");
  await heading("in").click();
  assert.deepEqual([compact(await bodyRows.first().locator(".in").innerText()), compact(await bodyRows.last().locator(".out").innerText())], ["€50,00", "−€12,50"]);
  await heading("number").click();
  assert.equal(await firsts(), "4321");
  await heading("number").click();
  assert.equal(await firsts(), "1234");
  await audit("cashbook by its numbers");
  await heading("date").click();
  assert.ok((await bodyRows.first().innerText()).includes("10/03/" + Y));
  // A quick filter is offered while the list has an entry for it: here an
  // expense without a document and a sponsorship; no booking of this month,
  // no incoming invoice and no donation.
  assert.deepEqual(await page.locator(".presets .preset").allInnerTexts(), ["Expenses without a document", "Sponsorships"]);
  // A preset sets its filters with one click, shows as pressed and keeps the
  // focus; the chips name what it set.
  const preset = (name) => page.locator(".presets").getByRole("button", { name, exact: true });
  const bare = preset("Expenses without a document");
  await bare.click();
  assert.equal(await bare.getAttribute("aria-pressed"), "true");
  assert.ok(await bare.evaluate((el) => el === document.activeElement));
  assert.equal(await count(), "1 of 4 entries");
  await page.getByRole("button", { name: "Remove filter – Transaction type: Expense", exact: true }).waitFor();
  await page.getByRole("button", { name: "Remove filter – Supporting document: Without a document", exact: true }).waitFor();
  // A preset of the same filter replaces it, also the part it does not set itself.
  await preset("Sponsorships").click();
  assert.equal(await count(), "1 of 4 entries");
  assert.equal(await page.locator(".chips .chip").count(), 1);
  assert.equal(await bare.getAttribute("aria-pressed"), "false");
  await audit("cashbook with a preset");
  // A second click removes what the preset set.
  await preset("Sponsorships").click();
  assert.equal(await count(), "4 entries");
  assert.equal(await page.locator(".chips").count(), 0);
  // A filter set in the filter box shows its quick filter as pressed, so that
  // one click takes it back. With no such booking it is gone again, and the
  // search takes the focus.
  await openFilters(page);
  await page.locator("#filter [name=kind]").selectOption("bill");
  await showEntries(page);
  await page.getByText("No entries.", { exact: true }).waitFor();
  assert.equal(await preset("Incoming invoices").getAttribute("aria-pressed"), "true");
  await preset("Incoming invoices").click();
  assert.equal(await count(), "4 entries");
  assert.equal(await preset("Incoming invoices").count(), 0);
  assert.ok(await searchField.evaluate((el) => el === document.activeElement));

  // The menu holds what is needed less often. It folds with Escape, with a
  // click elsewhere and with a choice, and its button has the focus again.
  const menu = page.locator(".list-actions .menu"), folded = () => menu.evaluate((el) => !el.open);
  assert.equal(await menu.locator("summary").innerText(), "More");
  await menu.locator("summary").click();
  assert.deepEqual(await menu.locator("button:visible").allInnerTexts(), ["Add receipts for later", "Compare bank statement", "Copy rows", "Save as Excel", "Refresh entries"]);
  await audit("cashbook with its menu");
  await page.keyboard.press("Escape");
  assert.ok(await folded());
  await menu.locator("summary").click();
  await page.locator(".journal-basis strong").click();
  assert.ok(await folded());
  await listAction(page, "saveRows");
  await page.locator(".rows-done").getByText(/^2 bookings/).waitFor();
  assert.ok(await folded());
  assert.ok(await menu.locator("summary").evaluate((el) => el === document.activeElement));

  // Details open beside the journal. Entry forms keep their own dialog.
  const editor = page.locator("#entry-dialog");
  await page.locator('[data-booking-detail="' + receipt.Target + '"]').click();
  const details = page.getByRole("dialog", { name: "Booking details" });
  await details.waitFor();
  assert.ok(await editor.evaluate((el) => el.classList.contains("detail-drawer")));
  assert.equal(compact(await details.locator(".booking-amount").innerText()), "€50,00Incomereceived·Cash");
  const panel = await editor.boundingBox();
  assert.ok(Math.abs(panel.x + panel.width - 1440) < 2 && panel.height >= 899, "The details span the right edge.");
  await audit("booking details");
  await details.getByRole("button", { name: "Back to entries", exact: true }).click();
  await details.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "Record transaction", exact: true }).click();
  await page.getByRole("dialog", { name: "Record transaction" }).waitFor();
  assert.equal(await editor.evaluate((el) => el.classList.contains("detail-drawer")), false);
  // A new booking is no opening balance: a second one would leave the balance unknown.
  assert.equal(await editor.locator('[data-kind="opening"], option[value="opening"]').count(), 0);
  await page.keyboard.press("Escape");

  // At phone width nothing scrolls sideways, amounts stay visible and the save action stays in view.
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  for (const [row, amount] of [[receipt, "€50,00"], [purchase, "−€12,50"], [claim, "€70,00*"]]) {
    const cell = page.getByRole("row").filter({ hasText: row.Data.Label }).locator("td.amount:not(:empty)");
    assert.ok(await cell.isVisible());
    assert.equal(compact(await cell.innerText()), amount);
  }
  await audit("cashbook at phone width");
  // Two lines a booking, and a tap anywhere on them opens it.
  const line = page.getByRole("row").filter({ hasText: purchase.Data.Label });
  assert.deepEqual((await line.locator("td:visible").allInnerTexts()).slice(0, 2).map(compact), ["09/03/" + Y, "No.2"]);
  assert.ok((await line.boundingBox()).height < 72);
  await line.click({ position: { x: 300, y: 40 } });
  await details.waitFor();
  await details.getByRole("button", { name: "Back to entries", exact: true }).click();
  await details.waitFor({ state: "hidden" });
  // The menu has the list's buttons and turns the order.
  await menu.locator("summary").click();
  assert.deepEqual(await menu.locator("button:visible").allInnerTexts(), ["Check receipts", "Print receipt slips…", "Oldest first", "Add receipts for later", "Compare bank statement", "Copy rows", "Save as Excel", "Refresh entries"]);
  await audit("cashbook's menu at phone width");
  await menu.locator('[data-act="journalOrder"]').click();
  assert.ok((await bodyRows.last().innerText()).includes("10/03/" + Y));
  assert.ok(await menu.locator("summary").evaluate((el) => el === document.activeElement));
  await listAction(page, "journalOrder");
  assert.ok((await bodyRows.first().innerText()).includes("10/03/" + Y));
  // From the smallest phone to a tablet held upright beside the navigation, a line is as wide
  // as its card: nothing of an amount is cut off. With room for its columns the list has its head.
  for (const [width, lines] of [[320, 2], [360, 2], [700, 2], [768, 2], [900, 2], [1100, 0]]) {
    await page.setViewportSize({ width, height: 844 });
    assert.deepEqual(await page.locator(".journal").evaluate((list) => {
      const end = list.getBoundingClientRect().right + 1, seen = (el) => el.getClientRects().length > 0, head = list.querySelector("thead");
      return {
        cut: [...list.querySelectorAll("tbody .amount, tbody .journal-name")].filter((el) => seen(el) && el.getBoundingClientRect().right > end).length,
        scrolls: list.scrollWidth > list.clientWidth, head: head.getBoundingClientRect().width > 1,
      };
    }), { cut: 0, scrolls: false, head: !lines }, "The list at " + width + " pixels.");
    // Whether or not its line has room for the button, a booking is changed from its details.
    await page.getByRole("row").filter({ hasText: purchase.Data.Label }).locator("[data-booking-detail]").first().click();
    await details.getByRole("button", { name: "Edit", exact: true }).waitFor();
    await details.getByRole("button", { name: "Back to entries", exact: true }).click();
    await details.waitFor({ state: "hidden" });
    if (width === 768) {
      // Its kind stands with whom it is with where it has no column, and the menu turns the order.
      const kind = page.getByRole("row").filter({ hasText: claim.Data.Label }).locator(".journal-about");
      assert.match(await kind.innerText(), /Sponsorship/);
      await menu.locator("summary").click();
      assert.deepEqual(await menu.locator("button:visible").allInnerTexts(), ["Oldest first", "Add receipts for later", "Compare bank statement", "Copy rows", "Save as Excel", "Refresh entries"]);
      await page.keyboard.press("Escape");
      await audit("cashbook on a tablet held upright");
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  // The quick navigation records; the page's own button would take a line for the same.
  assert.equal(await page.getByRole("button", { name: "Record transaction", exact: true }).isVisible(), false);
  await recordBooking(page);
  const form = page.getByRole("dialog", { name: "Record transaction" });
  const save = await form.getByRole("button", { name: "Save", exact: true }).boundingBox();
  assert.ok(save.y >= 0 && save.y + save.height <= 844, "The save action stays inside the viewport.");
  const fields = await form.locator(".form-body").boundingBox();
  assert.ok(fields.y + fields.height <= save.y + 1, "The fields end above the action bar.");
  await page.keyboard.press("Escape");

  assert.equal((await call(route, {})).entries.length, stored, "Viewing and filtering must not write records.");

  // The opening balance is corrected from the list, with a reason, as any booking.
  await page.setViewportSize({ width: 1440, height: 900 });
  await opening.locator("[data-edit]").click();
  const correction = page.getByRole("dialog");
  assert.equal(await correction.locator("#record [name=amount]").inputValue(), "100,00");
  await correction.locator("#record [name=Note]").fill("Checked against the closing");
  await correction.getByRole("button", { name: "Save correction", exact: true }).click();
  await correction.waitFor({ state: "detached" }).catch(() => {});
  assert.equal(await count(), "4 entries");
  assert.deepEqual((await call(route, {})).entries.filter((e) => e.Kind === "opening").map((e) => [e.Revision, e.Data.Amount]), [[2, 10000]]);

  // Closing: an unknown actual balance is not a zero difference, and a balanced total does not hide open checks.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('nav [data-page="Perioden"]').click();
  const verdict = page.locator("#closing-verdict");
  await verdict.getByText(/Closing is not possible yet: \d+ blocking checks?/).waitFor();
  const recon = page.locator(".recon");
  const value = (label) => recon.locator('td[data-label="' + label + '"]').innerText();
  assert.equal(compact(await value("Book balance")), "€137,50");
  assert.equal(await value("Actual balance"), "Not recorded");
  assert.equal(await value("Difference"), "Pending");
  assert.equal(await recon.locator(".st").count(), 0, "No balance label without a recorded actual balance.");
  await audit("closing");
  await call(route, { Ops: [rec("actual", "Counted balance", { Date: second, Amount: 13750 })] });
  await page.getByRole("button", { name: "Refresh entries", exact: true }).click();
  await recon.getByText("Balanced", { exact: true }).waitFor();
  assert.equal(compact(await value("Actual balance")), "€137,50");
  await verdict.getByText(/Closing is not possible yet/).waitFor();
  await verdict
    .getByText("Book balance and actual balance agree. A balanced total does not replace the other checks.")
    .waitFor();
  // A posting after the observed balance is named, and the balance is confirmed again
  // from the closing check: nothing is saved before Save.
  const late = rec("expense", "Late card fee", { Date: second, Amount: 500, Method: "Überweisung" });
  await call(route, { Ops: [late] });
  await page.getByRole("button", { name: "Refresh entries", exact: true }).click();
  // The fee also changed the balance, so the check names the difference.
  const issue = page.locator('#closing-checks [data-closing-issue="The balance differs or an account assignment is missing."]');
  await issue.waitFor();
  assert.match(await issue.locator(".late-postings").innerText(), new RegExp("Late card fee " + tag + ".*5[.,]00"));
  // A second late posting from another session is named as well, although the
  // page had loaded only the first: the checks load the records they found.
  await call(route, { Ops: [rec("expense", "Late bank fee", { Date: second, Amount: 250, Method: "Überweisung" })] });
  await page.locator('nav [data-page="Journal"]').click();
  await page.locator('nav [data-page="Perioden"]').click();
  await issue.locator(".late-postings").getByText(new RegExp("Late bank fee " + tag)).waitFor();
  assert.match(await issue.locator(".late-postings").innerText(), new RegExp("Late card fee " + tag));
  // A late posting corrected in another session is listed as corrected.
  await call(route, { Ops: [{ ...late, ID: randomUUID(), Seq: ++seq, Base: 1, Data: { ...late.Data, Amount: 700, Note: "Fee corrected after the statement" } }] });
  await page.locator('nav [data-page="Journal"]').click();
  await page.locator('nav [data-page="Perioden"]').click();
  await issue.locator(".late-postings").getByText(new RegExp("Late card fee " + tag + ".*7[.,]00")).waitFor();
  const before = (await call(route, {})).entries.length;
  await issue.getByRole("button", { name: "Confirm the observed balance again", exact: true }).click();
  const dialog = page.locator("#entry-dialog[open]");
  await dialog.locator("#record").waitFor();
  assert.equal(await dialog.locator("[name=Date]").inputValue(), second);
  await dialog.locator('[data-act="cancel"]').first().click();
  await dialog.waitFor({ state: "detached" }).catch(() => {});
  assert.equal((await call(route, {})).entries.length, before, "Opening the dialog saved an entry.");
  await issue.getByRole("button", { name: "Confirm the observed balance again", exact: true }).click();
  await dialog.locator("#record").waitFor();
  await dialog.locator("[name=amount]").fill("128,00");
  await dialog.locator("[name=Note]").fill("Counted again after the card fee");
  // The checks drawn before saving are marked, so only the verdict of the
  // checks run after it counts.
  await page.evaluate(() => document.querySelector("#closing-verdict")?.setAttribute("data-before", ""));
  await dialog.getByRole("button", { name: "Save correction", exact: true }).click();
  await dialog.waitFor({ state: "detached" }).catch(() => {});
  await recon.getByText("Balanced", { exact: true }).waitFor();
  await page.locator("#closing-verdict:not([data-before]):not([hidden])").waitFor();
  assert.equal(await issue.count(), 0, "the confirmed balance still misses the late fee");
  // An answer from a newer server release offers the reload. The release name
  // arrives percent-encoded and reads as the server writes it.
  await page.route("**/api/**", async (request) => {
    const answer = await request.fetch();
    await request.fulfill({ response: answer, headers: { ...answer.headers(), "x-bonfire-release": "abc1234%20%C2%B7%202099-01-01" } });
  });
  await page.locator('nav [data-page="Journal"]').click();
  await listAction(page, "sync");
  await page.locator("#release-check").waitFor();
  assert.equal(await page.locator("#release").textContent(), "Release abc1234 · 2099-01-01");
  // Requests still under way finish first.
  await page.unrouteAll({ behavior: "wait" });
  await listAction(page, "sync");
  await page.locator("#release-check").waitFor({ state: "hidden" });

  // Printed from the browser, the page leaves out the navigation and its
  // controls and repeats a table's header on every page, black on white.
  await page.locator('nav [data-page="Journal"]').click();
  await page.locator("table thead").first().waitFor();
  await page.emulateMedia({ media: "print" });
  const printed = await page.evaluate(() => ({
    sidebar: getComputedStyle(document.querySelector("#sidebar")).display,
    topbar: getComputedStyle(document.querySelector(".topbar")).display,
    head: getComputedStyle(document.querySelector("table thead")).display,
    background: getComputedStyle(document.body).backgroundColor,
    table: document.querySelector("table").getBoundingClientRect().width,
    page: document.querySelector("article").getBoundingClientRect().width,
    // The search, the list's buttons and the column of edit buttons are controls.
    search: getComputedStyle(document.querySelector("#filter")).display,
    choices: getComputedStyle(document.querySelector(".list-actions")).display,
    // The balance beside the title opens on screen; on paper its figures stand below.
    balance: getComputedStyle(document.querySelector(".balance-head")).display,
    figures: document.querySelector(".stock").innerText.replace(/\s/g, ""),
    stated: document.querySelector(".stock").getClientRects().length > 0,
    actions: [
      document.querySelector(".journal thead th:last-child"),
      document.querySelector(".journal tbody td:has(> .entry-actions)"),
      document.querySelector(".journal tfoot td:last-child"),
    ].map((cell) => getComputedStyle(cell).display),
  }));
  assert.deepEqual([printed.sidebar, printed.topbar, printed.head, printed.background], ["none", "none", "table-header-group", "rgb(255, 255, 255)"]);
  assert.deepEqual([printed.search, printed.choices, printed.balance, ...printed.actions], ["none", "none", "none", "none", "none", "none"]);
  assert.match(printed.figures, /Openingbalance€100,00.*Bookbalance€128,00/);
  assert.ok(printed.stated, "The balance's figures are on paper.");
  assert.ok(printed.table >= printed.page * 0.9, "The printed table does not span the page.");
  // A closed year's documented accounts: one with bookings keeps its button,
  // one without has an empty action cell, and where none has bookings no row
  // has a button. Printed, the action column leaves every table whole: each
  // row shows one cell fewer than the head has. Synthetic amounts in cents.
  const account = (ID, Opening, Actual, extra = {}) => ({
    ID, Name: ID, Shared: true, Documented: true, Cashbook: "ledger", Opening, Actual,
    Incoming: 0, Outgoing: 0, Transfers: 0, Soll: Opening, ...extra,
  });
  const cashbook = { ID: "ledger", Cashbook: "ledger", Name: "General cashbook · Total", Ledger: true, Opening: 10000, Actual: 10300, Incoming: 300, Outgoing: 0, Transfers: 0, Soll: 10300 };
  for (const savings of [account("Savings", 6000, 6100, { Lines: [{ Date: first, Kind: "income", Amount: 100 }] }), account("Savings", 6000, 6100)]) {
    const widths = await page.evaluate((markup) => {
      const probe = document.createElement("section");
      probe.innerHTML = markup;
      document.querySelector("article").append(probe);
      const shown = (row) => [...row.cells].filter((cell) => getComputedStyle(cell).display !== "none").length;
      const result = [...probe.querySelectorAll("table")].map((table) => ({
        head: table.tHead.rows[0].cells.length,
        rows: [...new Set([...table.rows].map(shown))],
      }));
      probe.remove();
      return result;
    }, balanceTable([cashbook, savings, account("Till", 4000, 4200)], true));
    assert.ok(
      widths.length >= 2 && widths.every((w) => w.rows.length === 1 && w.rows[0] === w.head - 1),
      "A printed table keeps its action column: " + JSON.stringify(widths),
    );
  }
  await page.emulateMedia({ media: "screen" });
  // A list without chips keeps its applied search on paper, the only sign
  // that the printed list is a subset; with nothing searched it is left out.
  await page.locator('nav [data-page="Kontakte"]').click();
  const contactSearch = page.locator("[name=contactSearch]");
  const printedSearch = async () => {
    await page.emulateMedia({ media: "print" });
    const shown = await page.locator(".contact-search").evaluate((field) => getComputedStyle(field).display);
    await page.emulateMedia({ media: "screen" });
    return shown;
  };
  assert.equal(await printedSearch(), "none");
  await contactSearch.fill("Journal view exercise");
  assert.notEqual(await printedSearch(), "none");
  await page.locator('nav [data-page="Perioden"]').click();
  await recon.getByText("Balanced", { exact: true }).waitFor();
  // Opened straight from its address, as after a reload, the search shows its example too.
  await page.locator('nav [data-page="Journal"]').click();
  await page.locator("#journal-count, #filter").first().waitFor();
  await page.reload();
  await page.locator("#filter [name=filter]").waitFor();
  assert.equal(await page.locator("#filter [name=filter]").getAttribute("placeholder"), "Search: Drinks 87,50 · 12.3. · >500");
  await page.locator('nav [data-page="Perioden"]').click();
  await recon.getByText("Balanced", { exact: true }).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await audit("closing at phone width");

  assert.deepEqual(errors, []);
  console.log("PASS cashbook totals, filters, sorting, details, closing reconciliation and phone layouts match the stored records");
} finally {
  await browser.close();
}
