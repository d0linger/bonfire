import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { unzipSync } from "fflate";
import { PDFDocument } from "pdf-lib";
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "./english-browser.mjs";
import { admin, basic, createUser } from "./local-api.mjs";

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
  const other = await post("events", { Year: year.ID, Name: "Fiktives Herbstfest", Starts: day, Ends: day });
  const path = "online?event=" + event.ID;
  const entry = (Kind, Label, fields = {}) => ({
    Kind, Target: randomUUID(), ID: randomUUID(), Data: { Label, Date: day, ...fields },
  });
  const organization = {
    ...entry("organization", "Übungsfeuerwehr Musterdorf", {
      Address: "Feuerwehrgasse 1\n1111 Musterdorf",
      Fields: {
        holder: "Übungsfeuerwehr Musterdorf", IBAN: "Übungskonto", legal: "Übungstext",
        place: "Musterdorf", donationLegal: "Übungstext Spende",
      },
    }),
    Target: "organization",
  };
  // Contact names are unique in the installation, so each run brings its own.
  const tag = randomUUID().slice(0, 8);
  const sponsor = entry("contact", "Muster GmbH " + tag, { Address: "Übungsplatz 3\n1111 Probeort" });
  const donor = entry("contact", "Erika Beispiel " + tag, {
    Address: "Probeweg 7\n1111 Probeort", Fields: { given: "Erika Maria", family: "Beispiel " + tag, birth: "1985-06-09" },
  });
  const patron = entry("contact", "Probe KG " + tag, { Address: "Testgasse 2\n1111 Probeort" });
  const wallet = entry("wallet", "Börse Blau");
  const claim = entry("sponsorship", "Übungsbanner", {
    Amount: 10000, Contact: sponsor.Target, Fields: { service: "Bannerwerbung beim Fest", due: day },
  });
  const unpaid = entry("sponsorship", "Plakatwerbung", {
    Amount: 5000, Contact: patron.Target, Fields: { service: "Plakat", due: day },
  });
  const stand = entry("sponsorship", "Zeltwerbung", {
    Amount: 3000, Contact: patron.Target, Fields: { service: "Werbung am Festzelt", due: day },
  });
  const payment = entry("payment", "Teilzahlung", { Amount: 4000, Method: "Bar", Reference: claim.Target, Wallet: wallet.Target });
  const gift = entry("donation", "Übungsspende", { Amount: 5500, Method: "Bar", Wallet: wallet.Target, Contact: donor.Target, Reference: "Kassier Probe" });
  const second = entry("donation", "Festspende", { Amount: 2000, Method: "Bar", Wallet: wallet.Target, Contact: patron.Target });
  const collection = entry("donation", "Sammlung", { Amount: 700, Method: "Bar", Wallet: wallet.Target });
  const price = entry("price", "Saft", { Category: "Getränk", Unit: "Portion", Status: "Freigegeben", Amount: 250 });
  // A donor's date of birth is reporting data, which is recorded with that data unlocked.
  await post(path, { Ops: [donor] }, { "X-Bonfire-Donor": "true" });
  const before = await post(path, {
    Ops: [organization, sponsor, patron, wallet, claim, unpaid, stand, payment, gift, second, collection, price],
  });
  const number = before.nextNumber;

  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const settled = (view = page) => view.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
  const openWorkspace = async (view, workspace) => {
    await settled(view);
    await view.locator('nav [data-page="Veranstaltungen"]').click();
    await settled(view);
    await view.locator('[data-space="' + workspace + '"]').click();
    await settled(view);
  };
  const open = async (view) => {
    await view.goto(url.origin);
    await view.locator("#fiscal-switch summary").click();
    await view.locator('[data-fiscal="' + year.ID + '"]').click();
    await openWorkspace(view, event.ID);
    await view.locator('.tabs [data-page="Dokumente"]').click();
    await view.locator("#documents").waitFor();
  };
  await open(page);

  const form = page.locator("#documents"),
    actions = page.locator("#doc-actions"),
    note = page.locator("#proof-note"),
    sheet = page.frameLocator("#proof-sheet iframe"),
    // The A6 receipt on the LFK form is shown as its PDF, drawn as a picture
    // with the PDF's words beside it.
    formSheet = page.locator("#proof-sheet"),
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
  assert.deepEqual(await form.locator(".doc-group legend").allTextContents(), ["Before the event", "Invoices and receipts", "Prices", "Reports"]);
  assert.equal(await form.locator(".doc-tile").count(), 13);
  assert.equal(await form.locator('[name="doc"]:checked').inputValue(), "invoice");
  // Three wait for their invoice, so it opens on all of them (invoice-run.mjs).
  // Below that, bookings are listed by who and what.
  assert.deepEqual(
    await form.locator('#doc-fields [name="sponsorship"] option').evaluateAll((options) => options.map((o) => o.value)),
    ["several", claim.Target, unpaid.Target, stand.Target],
  );
  assert.equal(await form.locator('#doc-fields [name="sponsorship"]').inputValue(), "several");
  await choose("sponsorship", claim.Target);
  await previewed("Sponsorship invoice · A4 · Standard template");
  assert.equal(await page.locator("#proof-sheet").getAttribute("aria-busy"), null);
  await sheet.getByText("Übungsbanner").first().waitFor();
  assert.deepEqual(await buttons(), ["Issue original", "Draft as PDF", "Draft as Word"]);
  assert.match(await actions.innerText(), new RegExp("receipt number " + number + " "));
  assert.equal(await page.getByText("No original has been issued yet.").count(), 1);
  // A document that cannot be made says why beside its disabled buttons and leads to the fix.
  await pick("food");
  const blocked = actions.locator(".doc-blocked");
  await blocked.getByText("Approve event prices before generating a price list.").waitFor();
  assert.ok(await actions.getByRole("button", { name: "Download PDF", exact: true }).isDisabled());
  await blocked.getByRole("button", { name: "Open prices", exact: true }).waitFor();
  await pick("invoice");
  await previewed("Sponsorship invoice · A4 · Standard template");
  assert.equal(await actions.locator(".doc-blocked").count(), 0);
  await audit("documents without originals");

  // A payment receipt takes a payment of the sponsorship; without one nothing can be issued.
  await choose("method", "cash");
  await sheet.getByText("bar erhalten").first().waitFor();
  await choose("sponsorship", unpaid.Target);
  await form.getByText("No payment is recorded for this sponsorship yet.").waitFor();
  await note.filter({ hasText: "Nothing to preview yet." }).waitFor();
  // What prevents a preview is announced: the note sits in a status region.
  await page.getByRole("status").filter({ hasText: "Nothing to preview yet." }).waitFor();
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
  // The letter names its recipient while reporting data is locked: a contact's
  // name and address are not part of what the lock withholds.
  assert.equal(before.donorAccess, false);
  await sheet.getByText(donor.Data.Label).first().waitFor();
  assert.deepEqual(await buttons(), ["Download PDF", "Download Word"]);
  await recipients.nth(1).check();
  assert.deepEqual(await buttons(), ["2 letters as ZIP"]);
  const letters = await saved(actions.getByRole("button", { name: "2 letters as ZIP" }));
  assert.equal(letters.name, "Thank-you-letters.zip");
  assert.equal(Object.keys(unzipSync(letters.bytes)).length, 4);

  // A donation receipt offers every donation; price cards and reports are plain downloads.
  await pick("receipt");
  assert.equal(await form.locator('#doc-fields [name="donation"] option').count(), 3);
  // A donor with an address gets the A4 letter by default; the LFK form stays a choice.
  await previewed("Donation receipt · A4 · Standard template");
  await choose("receiptForm", "lfk");
  await previewed("Donation receipt · A6 · Standard template");
  await pick("guests");
  // A guest price list is A4 unless Letter is chosen.
  await previewed("Guest price list · A4 · Standard template");
  await choose("paper", "Letter");
  await previewed("Guest price list · Letter · Standard template");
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
  assert.deepEqual(await buttons(), ["PDF", "Word", "Prepare email", "Correct", "Record sending"]);
  // The keyboard continues at the archived original, and the preview shows that document.
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), "PDF");
  await previewed("Sponsorship invoice · No. " + number + " · Archived original");
  await sheet.getByText("Übungsbanner").first().waitFor();
  assert.equal(await originals.count(), 1);
  const row = await originals.first().innerText();
  for (const text of [String(number), "Sponsorship invoice", sponsor.Data.Label, "100"]) assert.ok(row.includes(text), row);
  let state = await post(path, {});
  const archived = state.entries.find((r) => r.Kind === "original" && r.Data.Number === number);
  assert.equal(archived.Data.Reference, claim.Target);
  assert.equal(state.nextNumber, number + 1);
  // The archive keeps what the original says; the list reads recipient and amount from there.
  const kept = JSON.parse(archived.Data.Note).context;
  assert.equal(kept["invoice.total_cents"], 10000);
  assert.equal(kept["recipient.display_name"], sponsor.Data.Label);
  // The list hands out the archived file, not a new rendering. The page reads its
  // entries without the files and asks for the one that is opened.
  const noted = page.waitForResponse((answer) => answer.url().includes("/api/online?"));
  const reprint = await saved(originals.first().getByRole("button", { name: "PDF" }));
  assert.equal(reprint.bytes.toString("base64"), archived.Data.PDF);
  const light = (await (await noted).json()).entries.find((r) => r.ID === archived.ID);
  assert.ok(light.Data.FileAvailable && !light.Data.PDF && !light.Data.DOCX);
  const word = await saved(originals.first().getByRole("button", { name: "Word" }));
  assert.equal(word.bytes.toString("base64"), archived.Data.DOCX);
  // Prepare email saves the same file and opens a mail with the number in its subject.
  await page.evaluate(() => {
    window.mailOpened = [];
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.href.startsWith("mailto:")) window.mailOpened.push(this.href);
      else click.call(this);
    };
  });
  // Whether it went out is asked then (tests/sending-notes.mjs).
  const notSent = async () => {
    await page.getByRole("dialog", { name: "Was the email sent?" }).getByRole("button", { name: "Not yet" }).click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
  };
  const mailed = await saved(originals.first().getByRole("button", { name: "Prepare email" }));
  await notSent();
  assert.equal(mailed.bytes.toString("base64"), archived.Data.PDF);
  const [mail] = await page.evaluate(() => window.mailOpened);
  assert.ok(mail?.startsWith("mailto:?subject="), mail);
  const subject = new URL(mail).searchParams.get("subject") || "";
  assert.ok(subject.includes(String(number)), mail);
  await page.locator("#confirmation").filter({ hasText: "enter the recipient" }).waitFor();
  // When the print entry is not confirmed, the next click reads the server and hands the file out.
  const unprinted = (route) => (route.request().postDataJSON()?.Prints?.length ? route.abort() : route.continue());
  await page.route("**/api/online?*", unprinted);
  await originals.first().getByRole("button", { name: "PDF" }).click();
  await page.locator("#notice").filter({ hasText: "The server did not confirm this operation." }).waitFor();
  await page.unroute("**/api/online?*", unprinted);
  await settled();
  const again = await saved(originals.first().getByRole("button", { name: "PDF" }));
  assert.equal(again.bytes.toString("base64"), archived.Data.PDF);
  // A sponsorship without an original can still be issued from the same form.
  await choose("sponsorship", unpaid.Target);
  assert.deepEqual(await buttons(), ["Issue original", "Draft as PDF", "Draft as Word"]);
  await choose("sponsorship", claim.Target);

  // A correction takes a reason, gets the next number and replaces the original.
  await originals.first().getByRole("button", { name: "Correct" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Reason").fill("Adresse berichtigt");
  // Its file is lost on the way: the page says that it is issued, and hands it out later.
  await page.route("**/api/original?*", (route) => route.abort());
  await dialog.locator("button:not([type=button])").click();
  await dialog.waitFor({ state: "hidden" });
  await page.locator("#confirmation").filter({ hasText: "The document is issued as no. " + (number + 1) + ", but its file did not arrive." }).waitFor();
  await page.unroute("**/api/original?*");
  await settled();
  assert.equal(await originals.count(), 2);
  const [newer, older] = await originals.allInnerTexts();
  assert.ok(newer.includes("Correction of no. " + number) && newer.includes("Adresse berichtigt"), newer);
  assert.ok(older.includes("Replaced by no. " + (number + 1)), older);
  assert.equal(await originals.nth(0).getByRole("button", { name: "Correct" }).count(), 1);
  assert.equal(await originals.nth(1).getByRole("button", { name: "Correct" }).count(), 0);
  // The keyboard continues at the original that was corrected, which has no Correct button any more.
  assert.ok(await originals.nth(1).evaluate((row) => row.contains(document.activeElement)));
  await actions.getByText("Original no. " + (number + 1) + " was issued on").waitFor();
  const corrected = await saved(originals.first().getByRole("button", { name: "PDF" }));
  assert.ok(corrected.name.endsWith("-" + (number + 1) + ".pdf"));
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
  // The search stays when the page is drawn anew, as after a download that reads the records again.
  await page.route("**/api/online?*", unprinted);
  await originals.nth(1).getByRole("button", { name: "PDF" }).click();
  await page.locator("#notice").filter({ hasText: "The server did not confirm this operation." }).waitFor();
  await page.unroute("**/api/online?*", unprinted);
  await settled();
  await saved(originals.nth(1).getByRole("button", { name: "PDF" }));
  await settled();
  assert.equal(await search.inputValue(), "replaced");
  assert.equal(await page.locator(".originals tbody tr:not([hidden])").count(), 1);
  assert.ok(await originals.nth(1).evaluate((row) => !row.hidden && row.contains(document.activeElement)));
  await search.fill("muster");
  assert.equal(await page.locator(".originals tbody tr:not([hidden])").count(), 2);

  // Templates: one at a time, a draft while editing, in use only once approved.
  await page.getByRole("button", { name: "Manage templates" }).click();
  await page.getByRole("heading", { name: "Templates", exact: true }).waitFor();
  const list = page.locator(".doc-template-list"),
    editor = page.locator("#template"),
    chip = page.locator(".doc-editor-head .st"),
    drinks = "price_drinks_a4_3up";
  assert.deepEqual(await list.locator("li.group").allTextContents(), ["Before the event", "Invoices and receipts", "Prices", "Reports"]);
  assert.equal(await list.locator("button").count(), 12);
  assert.deepEqual([...new Set(await list.locator(".st").allTextContents())], ["Standard"]);
  await previewed("Sponsorship invoice · bank transfer · A4 · Standard template");
  // The workspace has an approved drink and no food: the food cards show sample prices.
  await list.locator('[data-template="price_food_a4_7up"]').click();
  await previewed("Food price cards · 7 per page · A4 · Standard template");
  await sheet.getByText("Bratwürstel").first().waitFor();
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
  // Without its name a template is not approved, and the field the browser marks stays in place.
  await editor.locator('[name="Label"]').fill("");
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await settled();
  assert.equal(await page.evaluate(() => document.activeElement?.name), "Label");
  assert.equal((await post(path, {})).entries.find((r) => r.Kind === "template").Revision, 2);
  // The emptied name stays empty when the editor is drawn again, so it is still asked for.
  await list.locator('[data-template="price_food_a4_7up"]').click();
  await list.locator('[data-template="' + drinks + '"]').click();
  assert.equal(await editor.locator('[name="Label"]').inputValue(), "");
  await page.getByRole("button", { name: "Discard draft" }).click();
  await chip.filter({ hasText: "Customized · Version 2" }).waitFor();
  assert.equal(await editor.locator('[name="header"]').inputValue(), "Getränke heute");
  // An approval the server stored, but whose answer never arrived, is not approved twice.
  const approved = async () => (await post(path, {})).entries.find((r) => r.Kind === "template");
  await editor.locator('[name="footer"]').fill("Antwort verloren");
  await chip.filter({ hasText: "Draft open" }).waitFor();
  // Either the read after the write fails, or the answer to the write itself is withheld.
  const approveUnanswered = async (withheld = false) => {
    let answer = "kept";
    const lose = async (route) => {
      const write = route.request().postDataJSON()?.Ops?.length;
      if (withheld && write && answer === "kept") {
        answer = "lost";
        await route.fetch();
        return route.abort();
      }
      if (!withheld && answer === "kept" && write) answer = "next";
      else if (!withheld && answer === "next") {
        answer = "lost";
        return route.abort();
      }
      return route.continue();
    };
    await page.route("**/api/online?*", lose);
    await page.getByRole("button", { name: "Approve", exact: true }).click();
    await page
      .locator("#notice")
      .filter({ hasText: withheld ? "The server did not confirm this operation." : "The server saved the entry." })
      .waitFor();
    await page.unroute("**/api/online?*", lose);
    assert.equal(answer, "lost");
    await chip.filter({ hasText: "Draft open" }).waitFor();
    await settled();
  };
  await approveUnanswered();
  assert.equal((await approved()).Revision, 3);
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await chip.filter({ hasText: "Customized · Version 3" }).waitFor();
  assert.equal((await approved()).Revision, 3);
  assert.equal((await approved()).Data.Fields.footer, "Antwort verloren");
  // A draft changed after such an approval continues from the stored version and becomes the next one.
  await editor.locator('[name="footer"]').fill("Wieder verloren");
  await chip.filter({ hasText: "Draft open" }).waitFor();
  await approveUnanswered(true);
  assert.equal((await approved()).Revision, 4);
  await editor.locator('[name="footer"]').fill("Nach der Antwort");
  await previewed("Drinks price cards · 3 per page · A4 · Draft");
  // The draft keeps the stored version as its base when the next write does not reach the server.
  // The notice reads as after the approval before, so the dropped write itself is awaited.
  const unsent = (route) => (route.request().postDataJSON()?.Ops?.length ? route.abort() : route.continue());
  const unsentWrite = page.waitForRequest(
    (request) => request.url().includes("/api/online?") && request.postDataJSON()?.Ops?.length > 0,
  );
  await page.route("**/api/online?*", unsent);
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await unsentWrite;
  await settled();
  await page.unroute("**/api/online?*", unsent);
  await page.locator("#notice").filter({ hasText: "The server did not confirm this operation." }).waitFor();
  assert.equal((await approved()).Revision, 4);
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await chip.filter({ hasText: "Customized · Version 5" }).waitFor();
  assert.equal((await approved()).Revision, 5);
  assert.equal((await approved()).Data.Fields.footer, "Nach der Antwort");
  // The library offers the versions of the template being edited. The chosen
  // one becomes the draft and is in use only once it is approved.
  await page.getByRole("button", { name: "Take from library" }).click();
  await dialog.getByLabel("Template version").waitFor();
  const versions = await dialog.getByLabel("Template version").locator("option").allTextContents();
  assert.ok(versions.length && versions.every((text) => text.includes("Drinks price cards")), versions.join(" | "));
  await dialog.getByLabel("Template version").selectOption("standard-3");
  await dialog.getByRole("button", { name: "Use template" }).click();
  await dialog.waitFor({ state: "hidden" });
  await chip.filter({ hasText: "Draft open" }).waitFor();
  assert.equal(await editor.locator('[name="header"]').inputValue(), "");
  assert.equal((await approved()).Revision, 5);
  await page.getByRole("button", { name: "Discard draft" }).click();
  await chip.filter({ hasText: "Customized · Version 5" }).waitFor();
  assert.equal(await editor.locator('[name="header"]').inputValue(), "Getränke heute");
  // A draft stays with its workspace while another workspace is open, and only there.
  await editor.locator('[name="header"]').fill("Bleibt Entwurf");
  await chip.filter({ hasText: "Draft open" }).waitFor();
  const visit = async (workspace) => {
    await openWorkspace(page, workspace);
    await page.locator('.tabs [data-page="Dokumente"]').click();
    await page.getByRole("button", { name: "Manage templates" }).click();
    await list.locator('[data-template="' + drinks + '"]').click();
  };
  await visit(other.ID);
  await chip.filter({ hasText: "Standard" }).waitFor();
  assert.equal(await editor.locator('[name="header"]').inputValue(), "");
  await visit(event.ID);
  await chip.filter({ hasText: "Draft open" }).waitFor();
  assert.equal(await editor.locator('[name="header"]').inputValue(), "Bleibt Entwurf");
  await page.getByRole("button", { name: "Discard draft" }).click();
  await chip.filter({ hasText: "Customized · Version 5" }).waitFor();
  // A wording that begins with a line break keeps it when the editor is drawn again.
  const letter = "donation_letter_a4_new";
  await list.locator('[data-template="' + letter + '"]').click();
  await editor.locator('[name="Note"]').fill("\nDanke für die Unterstützung.");
  await chip.filter({ hasText: "Draft open" }).waitFor();
  await list.locator('[data-template="' + drinks + '"]').click();
  await list.locator('[data-template="' + letter + '"]').click();
  assert.equal(await editor.locator('[name="Note"]').inputValue(), "\nDanke für die Unterstützung.");
  await page.getByRole("button", { name: "Discard draft" }).click();
  await list.locator('[data-template="' + drinks + '"]').click();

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
  await previewed("Drinks price cards · A4 · Template version 5");
  await sheet.getByText("Getränke heute").first().waitFor();

  // A numbered donation receipt is printed on the LFK form, which is approved with its template.
  const lfk = await PDFDocument.create(),
    lfkPage = lfk.addPage([419.528, 297.638]);
  lfkPage.drawRectangle({ x: 10, y: 10, width: 399, height: 277, borderWidth: 1 });
  for (const [i, name] of [
    "Spendenbetrag", "Belegnummer", "Genaue Anschrift der Feuerwehr",
    "Name und Anschrift des Spenders", "Geburtsdatum des Spenders", "Ort un Datum der Ausstellung",
  ].entries())
    lfk.getForm().createTextField(name).addToPage(lfkPage, { x: 20, y: 250 - i * 40, width: 200, height: 20 });
  const receiptTemplate = "donation_lfk_a6";
  await page.getByRole("button", { name: "Manage templates" }).click();
  await list.locator('[data-template="' + receiptTemplate + '"]').click();
  await previewed("Donation receipt · A6 · A6 · Standard template");
  await editor.locator('[name="lfkFile"]').setInputFiles({
    name: "LFK.pdf", mimeType: "application/pdf", buffer: Buffer.from(await lfk.save()),
  });
  await chip.filter({ hasText: "Draft open" }).waitFor();
  // Until the approval the form is not in use.
  assert.ok(!(await post(path, {})).entries.some((r) => r.Kind === "template" && r.Data.Reference === receiptTemplate));
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await chip.filter({ hasText: "Customized · Version 1" }).waitFor();
  assert.ok((await post(path, {})).entries.find((r) => r.Kind === "template" && r.Data.Reference === receiptTemplate).Data.File);
  // In German its state is too long to stand beside its name. No row leaves the list, and no state covers a name.
  const speak = async (language, words) => {
    await page.evaluate((code) => localStorage.setItem("bonfire-language", code), language);
    await page.reload();
    await list.locator('[data-template="' + receiptTemplate + '"] .st').filter({ hasText: words }).waitFor();
  };
  await speak("de", "Angepasst · Fassung 1");
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    assert.deepEqual(await list.locator("button").evaluateAll((buttons) => buttons.filter((button) => {
      const [card, row, name, state] = [button.closest("section"), button, ...button.children].map((e) => e.getBoundingClientRect());
      return row.right > card.right || Math.max(name.right, state.right) > row.right || (state.left < name.right && state.top < name.bottom);
    }).map((button) => button.innerText)), [], "The list of templates at " + width + " pixels");
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await speak("en", "Customized · Version 1");
  await page.getByRole("button", { name: "Back to documents" }).click();
  await form.waitFor();

  // The number that was confirmed is the number that is issued. When another
  // original takes it in the meantime, the question comes again with the next one.
  const issue = (subject, Number, profile, Fields = {}, target = "") => ({
    data: {
      Ops: [{
        Kind: "original", ID: randomUUID(), Target: "original:" + subject + target,
        Data: { Label: "Issue original", Date: day, Number, Reference: subject, Fields, Note: JSON.stringify({ profile }) },
      }],
    },
    headers: { "X-Bonfire-Donor": "true" },
  });
  const elsewhere = (...original) => {
    const { data, headers } = issue(...original);
    return post(path, data, headers);
  };
  // The server itself issues neither a number twice nor two corrections of one original.
  const serverRefuses = async (...original) => {
    const result = await context.request.post(url.origin + "/api/" + path, issue(...original));
    assert.equal(result.status(), 409, await result.text());
  };
  const asked = async (expected) =>
    assert.match(await confirm.innerText(), new RegExp("Issue original no\\. " + expected + "\\?"));
  const listed = (expected) =>
    originals.filter({ has: page.locator("td.num:first-child", { hasText: new RegExp("^" + expected + "$") }) });
  await pick("invoice");
  await choose("sponsorship", stand.Target);
  await actions.getByRole("button", { name: "Issue original" }).click();
  await asked(number + 2);
  // A question left unanswered does not come back after another workspace was open.
  for (const workspace of [other.ID, event.ID]) {
    await openWorkspace(page, workspace);
  }
  await page.locator('.tabs [data-page="Dokumente"]').click();
  await form.waitFor();
  assert.equal(await form.locator('#doc-fields [name="sponsorship"]').inputValue(), stand.Target);
  assert.equal(await confirm.count(), 0);
  await actions.getByRole("button", { name: "Issue original" }).click();
  await asked(number + 2);
  await elsewhere(unpaid.Target, number + 2, "invoice_transfer_a4");
  await serverRefuses(stand.Target, number + 2, "invoice_transfer_a4");
  await confirm.getByRole("button", { name: "Yes, issue" }).click();
  await page.locator("#notice").filter({ hasText: "The receipt number has changed." }).waitFor();
  await asked(number + 3);
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.act), "docIssue");
  assert.equal((await post(path, {})).nextNumber, number + 3);
  // A payment recorded elsewhere changes what the invoice says, so the question comes again.
  const deposit = entry("payment", "Anzahlung", { Amount: 1000, Method: "Bar", Reference: stand.Target, Wallet: wallet.Target });
  await post(path, { Ops: [deposit] });
  // While the page reads the server, another document is chosen. The question
  // that comes again belongs to the booking it was asked for, so it does not appear.
  let proceed;
  const paused = new Promise((resolve) => (proceed = resolve));
  const pause = async (route) => {
    await paused;
    return route.continue();
  };
  await page.route("**/api/online?*", pause);
  const reading = page.waitForRequest((request) => request.url().includes("/api/online?"));
  await confirm.getByRole("button", { name: "Yes, issue" }).click();
  await reading;
  await choose("method", "cash");
  proceed();
  await page.locator("#notice").filter({ hasText: "The details of this document have changed." }).waitFor();
  await page.unroute("**/api/online?*", pause);
  await settled();
  assert.equal(await confirm.count(), 0);
  assert.deepEqual(await buttons(), ["Issue original", "Draft as PDF", "Draft as Word"]);
  await choose("method", "transfer");
  await actions.getByRole("button", { name: "Issue original" }).click();
  await asked(number + 3);
  // A workspace that was closed elsewhere issues nothing and is said to be read-only,
  // also when its number moved on; the question does not come again.
  const closedElsewhere = async (route) => {
    const response = await route.fetch(),
      body = await response.json();
    await route.fulfill({ response, json: { ...body, closed: true, nextNumber: body.nextNumber + 1 } });
  };
  await page.route("**/api/online?*", closedElsewhere);
  await confirm.getByRole("button", { name: "Yes, issue" }).click();
  await page.locator("#notice").filter({ hasText: "This workspace is read-only." }).waitFor();
  await page.unroute("**/api/online?*", closedElsewhere);
  assert.equal(await confirm.count(), 0);
  assert.ok(!(await buttons()).includes("Issue original"));
  assert.equal((await post(path, {})).nextNumber, number + 3);
  // Opened again, the workspace is read from the server as it is: open.
  for (const workspace of [other.ID, event.ID]) {
    await openWorkspace(page, workspace);
  }
  await page.locator('.tabs [data-page="Dokumente"]').click();
  await form.waitFor();
  await choose("sponsorship", stand.Target);
  await choose("method", "transfer");
  await actions.getByRole("button", { name: "Issue original" }).click();
  await asked(number + 3);
  // A language chosen after the preview was drawn, after the question or before
  // it, draws the preview again and asks again: the original reads like it.
  const language = page.locator("#language-mode");
  await language.click();
  await page.waitForFunction(() => document.documentElement.lang === "de");
  await actions.locator('[data-act="docIssue"]').click();
  await page.locator("#notice").filter({ hasText: "Die Angaben zu diesem Dokument haben sich geändert." }).waitFor();
  await settled();
  await actions.locator('[data-act="docCancel"]').click();
  await language.click();
  await page.waitForFunction(() => document.documentElement.lang === "en");
  await actions.getByRole("button", { name: "Issue original" }).click();
  await asked(number + 3);
  await confirm.getByRole("button", { name: "Yes, issue" }).click();
  await page.locator("#notice").filter({ hasText: "The details of this document have changed." }).waitFor();
  await settled();
  await asked(number + 3);
  assert.equal((await post(path, {})).nextNumber, number + 3, "a question asked again issued nothing");
  const invoice = await saved(confirm.getByRole("button", { name: "Yes, issue" }));
  assert.ok(invoice.name.endsWith("-" + (number + 3) + ".pdf"), invoice.name);
  await settled();
  await actions.getByText("Original no. " + (number + 3) + " was issued on").waitFor();

  // A booking that got its original elsewhere in the meantime is not issued a second time.
  await choose("sponsorship", claim.Target);
  await choose("method", "cash");
  await actions.getByRole("button", { name: "Issue original" }).click();
  await asked(number + 4);
  await elsewhere(payment.Target, number + 4, "invoice_cash_a4");
  await confirm.getByRole("button", { name: "Yes, issue" }).click();
  await page.locator("#notice").filter({ hasText: "An original has been issued for this booking in the meantime." }).waitFor();
  await actions.getByText("Original no. " + (number + 4) + " was issued on").waitFor();
  assert.equal((await post(path, {})).nextNumber, number + 5);

  // A donation receipt states reporting data. It is unlocked before the question,
  // so the preview next to the question shows the receipt as it is issued.
  await pick("receipt");
  await choose("donation", gift.Target);
  // The donor has an address, so the A4 letter comes first; the LFK form is chosen.
  await choose("receiptForm", "lfk");
  await previewed("Donation receipt · A6 · Template version 1");
  await formSheet.locator("img.pdf-proof").waitFor();
  assert.equal(await formSheet.getByText(/1985/).count(), 0);
  // A booking chosen while the data is being unlocked is not asked about without its own click.
  await choose("donation", second.Target);
  let release;
  const held = new Promise((resolve) => (release = resolve));
  const unlocks = (request) => request.url().includes("/api/online?") && request.headers()["x-bonfire-donor"] === "true";
  const hold = async (route) => {
    if (unlocks(route.request())) await held;
    return route.continue();
  };
  await page.route("**/api/online?*", hold);
  const unlocking = page.waitForRequest(unlocks);
  await actions.getByRole("button", { name: "Issue original" }).click();
  await unlocking;
  await choose("donation", gift.Target);
  release();
  await settled();
  await page.unroute("**/api/online?*", hold);
  await choose("receiptForm", "lfk");
  await formSheet.getByText(/1985/).first().waitFor();
  assert.equal(await confirm.count(), 0);
  await actions.getByRole("button", { name: "Issue original" }).click();
  await asked(number + 5);
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.act), "docIssue");
  // The question holds for the booking as it was shown. Changed elsewhere, it is asked again.
  await post(path, {
    Ops: [{
      Kind: "donation", ID: randomUUID(), Target: gift.Target, Base: 1,
      Data: { ...gift.Data, Amount: 6000, Note: "Betrag berichtigt" },
    }],
  });
  await confirm.getByRole("button", { name: "Yes, issue" }).click();
  await page.locator("#notice").filter({ hasText: "The details of this document have changed." }).waitFor();
  await asked(number + 5);
  await formSheet.getByText("60,00").first().waitFor();
  const receipt = await saved(confirm.getByRole("button", { name: "Yes, issue" }));
  assert.ok(receipt.name.endsWith("-" + (number + 5) + ".pdf"), receipt.name);
  await settled();
  await actions.getByText("Original no. " + (number + 5) + " was issued on").waitFor();
  assert.equal(await originals.count(), 6);
  // With reporting data unlocked the list names the donor as the receipt does.
  const receiptRow = await listed(number + 5).innerText();
  assert.ok(receiptRow.includes("Erika Maria Beispiel " + tag) && receiptRow.includes("60,00"), receiptRow);
  await previewed("Donation receipt · No. " + (number + 5) + " · Archived original");

  // A correction replaces the original its dialog names. When that original was
  // replaced elsewhere while the dialog was open, nothing is issued.
  const refused = async (expected, subject, profile, next, query) => {
    if (query) await search.fill(query);
    await listed(expected).getByRole("button", { name: "Correct" }).click();
    await dialog.getByLabel("Reason").fill("Betrag berichtigt");
    await elsewhere(subject, next, profile, { previous: String(expected), reason: "Anschrift berichtigt" }, ":after:" + expected);
    await dialog.locator("button:not([type=button])").click();
    await dialog.getByText("This original has been replaced in the meantime.").waitFor();
    await serverRefuses(subject, next + 1, profile, { previous: String(expected), reason: "Zweite Korrektur" }, ":after:" + expected);
    assert.equal((await post(path, {})).nextNumber, next + 1);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    if (query) {
      // The search hides the replaced row, so the keyboard continues in the search field.
      assert.ok(await listed(expected).evaluate((row) => row.hidden));
      assert.equal(await page.evaluate(() => document.activeElement?.id), "original-search");
      await search.fill("");
    } else assert.ok(await listed(expected).evaluate((row) => row.contains(document.activeElement)));
    // The list shows the replacement that was found.
    assert.ok((await listed(expected).innerText()).includes("Replaced by no. " + next));
    assert.equal(await listed(expected).getByRole("button", { name: "Correct" }).count(), 0);
  };
  await refused(number + 3, stand.Target, "invoice_transfer_a4", number + 6);
  // The same holds for a donation receipt whose details are locked again after a reload.
  await open(page);
  // A search for originals not sent yet hides the row once it is replaced.
  await refused(number + 5, gift.Target, "donation_lfk_a6", number + 7, "not sent yet");
  // Opening a locked donation original unlocks reporting data; the page then shows what it reads.
  await open(page);
  await pick("receipt");
  await choose("donation", gift.Target);
  await note.filter({ hasText: "The archived original is not shown while reporting data is locked." }).waitFor();
  const unlockedFile = await saved(actions.getByRole("button", { name: "PDF" }));
  assert.equal(unlockedFile.bytes.subarray(0, 5).toString(), "%PDF-");
  await previewed("Donation receipt · No. " + (number + 7) + " · Archived original");
  assert.equal(await page.evaluate(() => document.activeElement?.closest("#doc-actions") && document.activeElement.textContent), "PDF");

  // A booking's own dialog issues the same way: it names the number, and asks
  // again when the number was taken or the booking changed elsewhere meanwhile.
  const rest = entry("payment", "Restzahlung", { Amount: 500, Method: "Bar", Reference: stand.Target, Wallet: wallet.Target });
  await post(path, { Ops: [rest] });
  await page.locator('.tabs [data-page="Zahlungen"]').click();
  await page.locator('[data-record-document="' + deposit.Target + '"]').click();
  const question = dialog.locator("[data-issue-number]");
  assert.equal(await question.innerText(), "Issue original no. " + (number + 8) + "?");
  await elsewhere(payment.Target, number + 8, "payment_confirmation_a4", { series: "confirmation" }, ":confirmation");
  await dialog.getByRole("button", { name: "Issue original" }).click();
  await dialog.getByText("The receipt number has changed.").waitFor();
  assert.equal(await question.innerText(), "Issue original no. " + (number + 9) + "?");
  assert.equal((await post(path, {})).nextNumber, number + 9);
  await post(path, {
    Ops: [{
      Kind: "payment", ID: randomUUID(), Target: deposit.Target, Base: 1,
      Data: { ...deposit.Data, Amount: 1200, Note: "Betrag berichtigt" },
    }],
  });
  await dialog.getByRole("button", { name: "Issue original" }).click();
  await dialog.getByText("The details of this document have changed.").waitFor();
  await dialog.locator("[data-issue-booking]").getByText("12,00").waitFor();
  assert.equal((await post(path, {})).nextNumber, number + 9);
  const confirmation = await saved(dialog.getByRole("button", { name: "Issue original" }));
  assert.ok(confirmation.name.endsWith("-" + (number + 9) + ".pdf"), confirmation.name);
  await dialog.waitFor({ state: "hidden" });
  assert.equal((await post(path, {})).nextNumber, number + 10);
  // When the booking gets its original elsewhere, the dialog turns into the one of that original.
  await page.locator('[data-record-document="' + rest.Target + '"]').click();
  assert.equal(await question.innerText(), "Issue original no. " + (number + 10) + "?");
  // A workspace closed elsewhere is said to be read-only here as well, instead of asking for the number again.
  await page.route("**/api/online?*", closedElsewhere);
  await dialog.getByRole("button", { name: "Issue original" }).click();
  await dialog.getByText("This workspace is read-only.").waitFor();
  await page.unroute("**/api/online?*", closedElsewhere);
  assert.equal(await question.innerText(), "Issue original no. " + (number + 10) + "?");
  await elsewhere(rest.Target, number + 10, "payment_confirmation_a4", { series: "confirmation" }, ":confirmation");
  await dialog.getByRole("button", { name: "Issue original" }).click();
  await dialog.getByText("An original has been issued for this booking in the meantime.").waitFor();
  assert.equal(await dialog.getByRole("button", { name: "Issue original" }).count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Save PDF");
  const elsewhereIssued = await saved(dialog.getByRole("button", { name: "Save PDF" }));
  assert.ok(elsewhereIssued.name.endsWith(number + 10 + ".pdf"), elsewhereIssued.name);
  assert.equal((await post(path, {})).nextNumber, number + 11);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  // A phone lets a page share a file only right after the press: it is there by then.
  await page.evaluate(() => {
    navigator.canShare = () => true;
    navigator.share = async ({ files: [file] }) => void (window.shared = [file.name, new TextDecoder().decode((await file.arrayBuffer()).slice(0, 5))]);
  });
  const ahead = page.waitForResponse((answer) => answer.url().includes("/api/original?"));
  await page.locator('[data-record-document="' + rest.Target + '"]').click();
  await (await ahead).finished();
  await page.route("**/api/original?*", (route) => route.abort());
  await dialog.getByRole("button", { name: "Share PDF" }).click();
  await page.waitForFunction(() => window.shared);
  assert.deepEqual(await page.evaluate(() => window.shared), [elsewhereIssued.name, "%PDF-"]);
  await page.unroute("**/api/original?*");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await page.locator('.tabs [data-page="Dokumente"]').click();
  await form.waitFor();

  // A search that no longer finds the corrected original hides its row. The keyboard
  // then continues in the search field, not at a button that is not shown.
  await search.fill("not sent yet");
  await listed(number + 9).getByRole("button", { name: "Correct" }).click();
  await dialog.getByLabel("Reason").fill("Betrag berichtigt");
  await saved(dialog.locator("button:not([type=button])"));
  await dialog.waitFor({ state: "hidden" });
  await settled();
  assert.ok(await listed(number + 9).evaluate((row) => row.hidden));
  assert.equal(await page.evaluate(() => document.activeElement?.id), "original-search");
  await search.fill("");

  // A read account downloads a donation receipt but issues nothing; the donor's
  // details stay on the server, which gives them to Admin and Write accounts.
  const cashier = "p-" + randomUUID().slice(0, 12),
    cashierPassword = randomUUID();
  await createUser(admin, { Name: cashier, Role: "Read", Password: cashierPassword, Event: event.ID });
  const desk = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const signedIn = await desk.request.post(url.origin + "/api/login", { headers: { Authorization: basic(cashier, cashierPassword) } });
  assert.equal(signedIn.status(), 200);
  const view = await desk.newPage();
  view.on("pageerror", (error) => errors.push(error.message));
  await open(view);
  assert.equal(await view.getByRole("button", { name: "Manage templates" }).count(), 0);
  await view.locator("#documents .doc-tile", { has: view.locator('[name="doc"][value="receipt"]') }).click();
  await view.locator('#documents #doc-fields [name="donation"]').selectOption(collection.Target);
  const deskActions = view.locator("#doc-actions");
  await deskActions.getByRole("button", { name: "Download PDF" }).waitFor();
  assert.ok(await deskActions.getByRole("button", { name: "Download PDF" }).isEnabled());
  assert.equal(await deskActions.getByRole("button", { name: "Issue original" }).count(), 0);
  const deskRows = view.locator(".originals tbody tr");
  const donationRow = deskRows.filter({ hasText: "Donation receipt" }).first(),
    invoiceRow = deskRows.filter({ hasText: "Sponsorship invoice" }).first();
  assert.ok(await donationRow.getByRole("button", { name: "PDF" }).isDisabled());
  // What a donation original says stays on the server while reporting data is locked:
  // the list names the contact, and the preview does not show the document.
  const lockedReceipt = (await post(path, {})).entries.find((r) => r.Kind === "original" && r.Data.Number === number + 5);
  assert.ok(!lockedReceipt.Data.Note.includes("Erika") && !lockedReceipt.Data.PDF && !lockedReceipt.Data.DOCX);
  // The read account's own session receives the receipt and its correction, but
  // neither their files nor the donor's name, and no contact's birth date.
  const received = await desk.request.post(url.origin + "/api/" + path, { data: {} });
  assert.equal(received.status(), 200);
  const receipts = (await received.json()).entries.filter(
    (r) => r.Kind === "original" && [number + 5, number + 7].includes(r.Data.Number),
  );
  assert.equal(receipts.length, 2);
  for (const r of receipts) {
    assert.ok(!r.Data.Note.includes("Erika") && !r.Data.PDF && !r.Data.DOCX, r.ID);
    // Nor on their own, with or without asking for reporting data; an invoice's it gets.
    for (const format of ["pdf", "docx"])
      for (const headers of [{}, { "X-Bonfire-Donor": "true" }])
        assert.equal((await desk.request.get(url.origin + "/api/original?" + new URLSearchParams({ event: event.ID, id: r.ID, format }), { headers })).status(), 403, r.ID + format);
  }
  assert.ok(!JSON.stringify((await received.json()).entries.filter((r) => r.Kind === "contact")).includes("1985-06-09"));
  const donationText = await donationRow.innerText();
  assert.ok(donationText.includes(donor.Data.Label) && !donationText.includes("Erika Maria"), donationText);
  await view.locator('#documents #doc-fields [name="donation"]').selectOption(gift.Target);
  await view.locator("#proof-note").filter({ hasText: "The archived original is not shown while reporting data is locked." }).waitFor();
  assert.equal(await donationRow.getByRole("button", { name: "Correct" }).count(), 0);
  assert.ok(await invoiceRow.getByRole("button", { name: "PDF" }).isEnabled());
  // Without the approved invoice text a draft invoice says it carries no tax note,
  // and stays available.
  const plain = entry("sponsorship", "Synthetic sign without tax note", {
    Amount: 1200, Contact: patron.Target, Fields: { service: "Schild", due: day },
  });
  await post(path, { Ops: [plain] });
  await view.route("**/api/online?*", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    // The installation's profile comes with every workspace.
    if (body.organization) body.organization = { ...body.organization, Fields: { ...body.organization.Fields, legal: "" } };
    await route.fulfill({ response, json: body });
  });
  await open(view);
  await view.locator("#documents .doc-tile", { has: view.locator('[name="doc"][value="invoice"]') }).click();
  await view.locator('#documents #doc-fields [name="sponsorship"]').selectOption(plain.Target);
  const taxNote = deskActions.locator(".doc-note");
  await taxNote.getByText("No approved invoice text is stored in the organization profile, so this invoice carries no tax note.").waitFor();
  assert.ok(await deskActions.getByRole("button", { name: "Download PDF" }).isEnabled());
  await view.unroute("**/api/online?*");
  await desk.close();

  // The general cashbook has no prices, so it offers no price documents.
  await page.locator('nav [data-page="Journal"]').click();
  await settled(page);
  await page.locator('nav [data-page="Dokumente"]').click();
  await form.waitFor();
  assert.deepEqual(await form.locator(".doc-group legend").allTextContents(), ["Before the event", "Invoices and receipts", "Reports"]);
  // Prepare email suggests the contact's address only while the contact
  // still carries the name the original was issued to.
  const mailTo = async () => {
    await page.evaluate(() => {
      window.mailOpened = [];
      const click = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () {
        if (this.href.startsWith("mailto:")) window.mailOpened.push(this.href);
        else click.call(this);
      };
    });
    await pick("invoice");
    await choose("sponsorship", claim.Target);
    const invoice = originals.filter({ has: page.locator("td.num", { hasText: new RegExp("^" + number + "$") }) });
    await saved(invoice.getByRole("button", { name: "Prepare email" }));
    // One that a correction replaced is not asked about.
    assert.equal(await page.getByRole("dialog").count(), 0);
    return (await page.evaluate(() => window.mailOpened))[0] || "";
  };
  const renameSponsor = async (data) => {
    const current = (await post(path, {})).entries.find((r) => r.ID === sponsor.Target);
    await post(path, { Ops: [{ ID: randomUUID(), Kind: "contact", Target: sponsor.Target, Base: current.Revision, Data: { ...current.Data, ...data, Note: "Invented correction" } }] });
  };
  const sponsorMail = "accounts-" + tag + "@example.invalid";
  await renameSponsor({ Fields: { email: sponsorMail } });
  await open(page);
  const addressed = await mailTo();
  assert.ok(addressed.startsWith("mailto:" + sponsorMail + "?"), addressed);
  await renameSponsor({ Label: "Andere Firma " + tag });
  await open(page);
  const unaddressed = await mailTo();
  assert.ok(unaddressed.startsWith("mailto:?subject="), unaddressed);
  await page.locator("#confirmation").filter({ hasText: "name or address changed since this document was issued" }).waitFor();
  await open(page);
  // The original name again, but another postal address: another recipient.
  await renameSponsor({ Label: sponsor.Data.Label, Address: "Invented Lane 9\n9999 Elsewhere" });
  await open(page);
  assert.ok((await mailTo()).startsWith("mailto:?subject="));
  await open(page);
  // Both pages read in the dark scheme as well.
  await page.emulateMedia({ colorScheme: "dark" });
  await audit("documents, dark");
  await page.getByRole("button", { name: "Manage templates" }).click();
  await page.getByRole("heading", { name: "Templates", exact: true }).waitFor();
  await audit("templates, dark");
  assert.deepEqual(errors, []);
  console.log("PASS Documents page: choice, preview, letters archive, issued and corrected original, search, template draft and approval, donation receipt on the approved LFK form, a booking's dialog asking again, the limits of a read account, accessibility in both schemes.");
} finally {
  await browser.close();
}
