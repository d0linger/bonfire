import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { unzipSync } from "fflate";
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "./english-browser.mjs";
import { admin } from "./local-api.mjs";

// The Documents page from choosing a document to the archived and corrected
// original, and the Templates page from a draft to its approved version.
// Every booking here is invented.
const url = new URL(process.env.BONFIRE_URL);
assert.equal(url.hostname, "127.0.0.1");
assert.ok(url.port && url.port !== "8137");
const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const post = async (path, data, headers = {}) => {
    const result = await context.request.post(url.origin + "/api/" + path, { data, headers });
    assert.equal(result.status(), 200, path + ": " + (await result.text()).slice(0, 120));
    return result.json();
  };
  await post("login", undefined, { Authorization: admin });
  const day = "2415-06-07";
  const year = await post("years", { Name: "Dokumentenprüfung", Starts: day, Ends: day });
  const event = await post("events", { Year: year.ID, Name: "Fiktives Sommerfest", Starts: day, Ends: day });
  const path = "online?event=" + event.ID;
  const entry = (Kind, Label, fields = {}) => ({
    Kind, Target: randomUUID(), ID: randomUUID(), Data: { Label, Date: day, ...fields },
  });
  const organization = {
    ...entry("organization", "Übungsfeuerwehr Musterdorf", {
      Address: "Feuerwehrgasse 1\n1111 Musterdorf",
      Fields: { holder: "Übungsfeuerwehr Musterdorf", IBAN: "Übungskonto", legal: "Übungstext" },
    }),
    Target: "organization",
  };
  // Contact names are unique in the installation, so each run brings its own.
  const tag = randomUUID().slice(0, 8);
  const sponsor = entry("contact", "Muster GmbH " + tag, { Address: "Übungsplatz 3\n1111 Probeort" });
  const donor = entry("contact", "Erika Beispiel " + tag, { Address: "Probeweg 7\n1111 Probeort" });
  const patron = entry("contact", "Probe KG " + tag, { Address: "Testgasse 2\n1111 Probeort" });
  const wallet = entry("wallet", "Börse Blau");
  const claim = entry("sponsorship", "Übungsbanner", {
    Amount: 10000, Contact: sponsor.Target, Fields: { service: "Bannerwerbung beim Fest", due: day },
  });
  const unpaid = entry("sponsorship", "Plakatwerbung", {
    Amount: 5000, Contact: patron.Target, Fields: { service: "Plakat", due: day },
  });
  const payment = entry("payment", "Teilzahlung", { Amount: 4000, Method: "Bar", Reference: claim.Target, Wallet: wallet.Target });
  const gift = entry("donation", "Übungsspende", { Amount: 5500, Method: "Bar", Wallet: wallet.Target, Contact: donor.Target });
  const second = entry("donation", "Festspende", { Amount: 2000, Method: "Bar", Wallet: wallet.Target, Contact: patron.Target });
  const collection = entry("donation", "Sammlung", { Amount: 700, Method: "Bar", Wallet: wallet.Target });
  const price = entry("price", "Saft", { Category: "Getränk", Unit: "Portion", Status: "Freigegeben", Amount: 250 });
  const before = await post(path, {
    Ops: [organization, sponsor, donor, patron, wallet, claim, unpaid, payment, gift, second, collection, price],
  });
  const number = before.nextNumber;

  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(url.origin);
  await page.locator("#fiscal-switch summary").click();
  await page.locator('[data-fiscal="' + year.ID + '"]').click();
  const settled = () => page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
  await settled();
  await page.locator('nav [data-page="Veranstaltungen"]').click();
  await page.locator('[data-space="' + event.ID + '"]').click();
  await page.locator('.tabs [data-page="Dokumente"]').click();

  const form = page.locator("#documents"),
    actions = page.locator("#doc-actions"),
    note = page.locator("#proof-note"),
    sheet = page.frameLocator("#proof-sheet iframe"),
    originals = page.locator(".originals tbody tr");
  const pick = (doc) => form.locator(".doc-tile", { has: page.locator('[name="doc"][value="' + doc + '"]') }).click();
  const choose = (name, value) => form.locator('#doc-fields [name="' + name + '"]').selectOption(value);
  // The line above the preview names what the sheet below it shows.
  const previewed = (text) => page.locator("#proof-status").filter({ hasText: new RegExp("^" + text + "$") }).waitFor();
  const buttons = () => actions.getByRole("button").allTextContents();
  const saved = async (trigger) => {
    const download = page.waitForEvent("download", { timeout: 20000 });
    await trigger.click();
    const file = await download.catch(async (cause) => {
      throw Error("No file: " + (await page.locator("#notice").innerText()), { cause });
    });
    return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) };
  };

  // The preview frame holds a generated document, which is not part of the interface.
  const audit = async (view) => {
    const report = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .exclude("#proof-sheet")
      .analyze();
    assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) })), [], view);
  };

  // The page opens on the invoice, grouped as the documents are used.
  assert.deepEqual(await form.locator(".doc-group legend").allTextContents(), ["Invoices and receipts", "Prices", "Reports"]);
  assert.equal(await form.locator(".doc-tile").count(), 10);
  assert.equal(await form.locator('[name="doc"]:checked').inputValue(), "invoice");
  // Bookings are listed by who and what.
  assert.deepEqual(
    await form.locator('#doc-fields [name="sponsorship"] option').evaluateAll((options) => options.map((o) => o.value)),
    [claim.Target, unpaid.Target],
  );
  await previewed("Sponsorship invoice · A4 · Standard template");
  await sheet.getByText("Übungsbanner").first().waitFor();
  assert.deepEqual(await buttons(), ["Issue original", "Draft as PDF", "Draft as Word"]);
  assert.match(await actions.innerText(), new RegExp("receipt number " + number + " "));
  assert.equal(await page.getByText("No original has been issued yet.").count(), 1);
  await audit("documents without originals");

  // A cash invoice takes the cash payment of the sponsorship; without one nothing can be issued.
  await choose("method", "cash");
  await sheet.getByText("Cash received on").first().waitFor();
  await choose("sponsorship", unpaid.Target);
  await form.getByText("No cash payment is recorded for this sponsorship yet.").waitFor();
  await note.filter({ hasText: "Nothing to preview yet." }).waitFor();
  for (const button of await actions.getByRole("button").all()) assert.ok(await button.isDisabled());
  await choose("method", "transfer");
  await previewed("Sponsorship invoice · A4 · Standard template");

  // Thank-you letters go to donors with a contact, one file or several in an archive.
  await pick("letter");
  await note.filter({ hasText: "Choose at least one recipient." }).waitFor();
  const recipients = form.locator('#doc-fields [name="recipients"]');
  assert.equal(await recipients.count(), 2);
  assert.ok(!(await form.locator("#doc-fields").innerText()).includes("Sammlung"));
  for (const button of await actions.getByRole("button").all()) assert.ok(await button.isDisabled());
  await recipients.nth(0).check();
  await previewed("Thank-you letter · A4 · Standard template");
  assert.deepEqual(await buttons(), ["Download PDF", "Download Word"]);
  await recipients.nth(1).check();
  assert.deepEqual(await buttons(), ["2 letters as ZIP"]);
  const letters = await saved(actions.getByRole("button", { name: "2 letters as ZIP" }));
  assert.equal(letters.name, "Thank-you-letters.zip");
  assert.equal(Object.keys(unzipSync(letters.bytes)).length, 4);

  // A donation receipt offers every donation; price cards and reports are plain downloads.
  await pick("receipt");
  assert.equal(await form.locator('#doc-fields [name="donation"] option').count(), 3);
  await previewed("Donation receipt · A6 · Standard template");
  await pick("guests");
  await previewed("Guest price list · Letter · Standard template");
  await choose("paper", "A4");
  await previewed("Guest price list · A4 · Standard template");
  await pick("journal");
  await previewed("Journal and supporting documents · A4 landscape · Standard template");
  assert.deepEqual(await buttons(), ["Download PDF", "Download Word"]);
  const journal = await saved(actions.getByRole("button", { name: "Download PDF" }));
  assert.ok(journal.name.endsWith(".pdf") && journal.bytes.subarray(0, 5).toString() === "%PDF-");
  assert.equal((await post(path, {})).nextNumber, number);

  // Issuing asks once, names the number and the booking, and can be cancelled.
  await pick("invoice");
  await choose("sponsorship", claim.Target);
  await actions.getByRole("button", { name: "Issue original" }).click();
  const confirm = actions.getByRole("group", { name: "Issue original" });
  assert.match(await confirm.innerText(), new RegExp("Issue original no\\. " + number + "\\?"));
  assert.ok((await confirm.innerText()).includes(sponsor.Data.Label + " · Übungsbanner"));
  await confirm.getByRole("button", { name: "Cancel" }).click();
  assert.equal(await confirm.count(), 0);
  await actions.getByRole("button", { name: "Issue original" }).click();
  const issued = await saved(confirm.getByRole("button", { name: "Yes, issue" }));
  assert.ok(issued.name.endsWith("-" + number + ".pdf"));
  await settled();
  await actions.getByText("Original no. " + number + " was issued on").waitFor();
  assert.deepEqual(await buttons(), ["PDF", "Word", "Correct"]);
  assert.equal(await originals.count(), 1);
  const row = await originals.first().innerText();
  for (const text of [String(number), "Sponsorship invoice", sponsor.Data.Label, "100"]) assert.ok(row.includes(text), row);
  let state = await post(path, {});
  const archived = state.entries.find((r) => r.Kind === "original" && r.Data.Number === number);
  assert.equal(archived.Data.Reference, claim.Target);
  assert.equal(state.nextNumber, number + 1);
  // The list hands out the archived file, not a new rendering.
  const reprint = await saved(originals.first().getByRole("button", { name: "PDF" }));
  assert.equal(reprint.bytes.toString("base64"), archived.Data.PDF);
  // A sponsorship without an original can still be issued from the same form.
  await choose("sponsorship", unpaid.Target);
  assert.deepEqual(await buttons(), ["Issue original", "Draft as PDF", "Draft as Word"]);
  await choose("sponsorship", claim.Target);

  // A correction takes a reason, gets the next number and replaces the original.
  await originals.first().getByRole("button", { name: "Correct" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Reason").fill("Adresse berichtigt");
  const corrected = await saved(dialog.locator("button:not([type=button])"));
  assert.ok(corrected.name.endsWith("-" + (number + 1) + ".pdf"));
  await dialog.waitFor({ state: "hidden" });
  await settled();
  assert.equal(await originals.count(), 2);
  const [newer, older] = await originals.allInnerTexts();
  assert.ok(newer.includes("Correction of no. " + number) && newer.includes("Adresse berichtigt"), newer);
  assert.ok(older.includes("Replaced by no. " + (number + 1)), older);
  assert.equal(await originals.nth(0).getByRole("button", { name: "Correct" }).count(), 1);
  assert.equal(await originals.nth(1).getByRole("button", { name: "Correct" }).count(), 0);
  await actions.getByText("Original no. " + (number + 1) + " was issued on").waitFor();
  await audit("documents with a corrected original");
  state = await post(path, {});
  assert.equal(state.nextNumber, number + 2);
  assert.equal(
    state.entries.find((r) => r.Kind === "original" && r.Data.Number === number + 1).Data.Fields.previous,
    String(number),
  );

  // The list is searched as it reads.
  const search = page.getByRole("searchbox", { name: "Search originals" });
  await search.fill("zzz");
  await page.getByText("No original found.").waitFor();
  assert.equal(await page.locator(".originals tbody tr:not([hidden])").count(), 0);
  await search.fill("replaced");
  assert.equal(await page.locator(".originals tbody tr:not([hidden])").count(), 1);
  await search.fill("muster");
  assert.equal(await page.locator(".originals tbody tr:not([hidden])").count(), 2);

  // Templates: one at a time, a draft while editing, in use only once approved.
  await page.getByRole("button", { name: "Manage templates" }).click();
  await page.getByRole("heading", { name: "Templates", exact: true }).waitFor();
  const list = page.locator(".doc-template-list"),
    editor = page.locator("#template"),
    chip = page.locator(".doc-editor-head .st"),
    drinks = "price_drinks_a4_3up";
  assert.deepEqual(await list.locator("li.group").allTextContents(), ["Invoices and receipts", "Prices", "Reports"]);
  assert.equal(await list.locator("button").count(), 11);
  assert.deepEqual([...new Set(await list.locator(".st").allTextContents())], ["Standard"]);
  await previewed("Sponsorship invoice · bank transfer · A4 · Standard template");
  await list.locator('[data-template="' + drinks + '"]').click();
  await previewed("Drinks price cards · 3 per page · A4 · Standard template");
  assert.equal(await page.getByRole("button", { name: "Discard draft" }).count(), 0);
  await editor.locator('[name="header"]').fill("Getränke heute");
  await chip.filter({ hasText: "Draft open" }).waitFor();
  await list.locator('[data-template="' + drinks + '"] .st').filter({ hasText: "Draft open" }).waitFor();
  await previewed("Drinks price cards · 3 per page · A4 · Draft");
  await sheet.getByText("Getränke heute").first().waitFor();
  await audit("templates with a draft");
  // Until the approval the workspace keeps the standard template.
  assert.ok(!(await post(path, {})).entries.some((r) => r.Kind === "template"));
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await chip.filter({ hasText: "Customized · Version 1" }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Discard draft" }).count(), 0);
  // The cards print no wording of their own, and a second version is approved all the same.
  await editor.locator('[name="footer"]').fill("Übungsfuß");
  await chip.filter({ hasText: "Draft open" }).waitFor();
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await chip.filter({ hasText: "Customized · Version 2" }).waitFor();
  const template = (await post(path, {})).entries.find((r) => r.Kind === "template");
  assert.equal(template.Data.Reference, drinks);
  assert.equal(template.Revision, 2);
  assert.equal(template.Data.Fields.header, "Getränke heute");
  assert.equal(template.Data.Fields.footer, "Übungsfuß");
  // A discarded draft leaves the approved version as it was.
  await editor.locator('[name="header"]').fill("Verworfen");
  await chip.filter({ hasText: "Draft open" }).waitFor();
  await page.getByRole("button", { name: "Discard draft" }).click();
  await chip.filter({ hasText: "Customized · Version 2" }).waitFor();
  assert.equal(await editor.locator('[name="header"]').inputValue(), "Getränke heute");
  // The library offers the versions of the template being edited.
  await page.getByRole("button", { name: "Take from library" }).click();
  await dialog.getByLabel("Template version").waitFor();
  const versions = await dialog.getByLabel("Template version").locator("option").allTextContents();
  assert.ok(versions.length && versions.every((text) => text.includes("Drinks price cards")), versions.join(" | "));
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });

  // Both pages fit a phone without scrolling sideways.
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await overflow(), 0);
  await page.getByRole("button", { name: "Back to documents" }).click();
  await form.waitFor();
  assert.equal(await overflow(), 0);
  await page.setViewportSize({ width: 1440, height: 1000 });

  // The document is created from the approved version.
  await pick("drinks");
  await previewed("Drinks price cards · A4 · Template version 2");
  await sheet.getByText("Getränke heute").first().waitFor();

  // Both pages read in the dark scheme as well.
  await page.emulateMedia({ colorScheme: "dark" });
  await audit("documents, dark");
  await page.getByRole("button", { name: "Manage templates" }).click();
  await page.getByRole("heading", { name: "Templates", exact: true }).waitFor();
  await audit("templates, dark");
  assert.deepEqual(errors, []);
  console.log("PASS Documents page: choice, preview, letters archive, issued and corrected original, search, template draft and approval, accessibility in both schemes.");
} finally {
  await browser.close();
}
