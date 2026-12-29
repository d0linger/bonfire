// Finding bookings: the booking of a receipt is chosen from a list that says
// what each one is, with those still without a document first and a search,
// on a computer and on a phone.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "./english-browser.mjs";
import { admin, onlineClient, unusedYears } from "./local-api.mjs";

const call = await onlineClient(), base = process.env.BONFIRE_URL;
const pdf = Buffer.from("%PDF-1.4\n%invented receipt\n");
const op = (Kind, Data, Target = randomUUID(), Base = 0) => ({ ID: randomUUID(), Kind, Target, Base, Data });
const years = await unusedYears(call, 6100, 6900, 2);

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
try {
  await Promise.all([[1360, 900, false], [390, 844, true]].map(async ([width, height, phone], n) => {
    const y = years[n], day = (monthDay) => y + "-" + monthDay, said = (monthDay) => monthDay.split("-").reverse().join("/") + "/" + y;
    const year = await call("years", { Name: "Finding exercise " + y, Starts: day("01-01"), Ends: day("12-31") });
    const ledger = (await call("events?year=" + year.ID)).find((e) => e.General), route = "online?event=" + ledger.ID;
    await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": ledger.ID });
    const send = (...Ops) => call(route, { Ops }), stored = async () => (await call(route, {})).entries;
    const tag = randomUUID().slice(0, 6), firm = op("contact", { Date: day("01-01"), Label: "Pump works " + tag });
    const hose = op("expense", { Date: day("03-05"), Label: "Hose test", Amount: 8750, Method: "Bar" });
    const dues = op("income", { Date: day("04-01"), Label: "Membership", Amount: 12000, Method: "Überweisung" });
    const fuel = op("expense", { Date: day("05-02"), Label: "Fuel", Amount: 6100, Method: "Karte" });
    const radio = op("bill", { Date: day("02-10"), Label: "Radio service", Amount: 21500, Contact: firm.Target });
    const banner = op("sponsorship", { Date: day("02-03"), Label: "Banner", Amount: 7000, Contact: firm.Target, Fields: { claimType: "invoice" } });
    await send(firm, op("opening", { Date: day("01-01"), Label: "Opening balance", Amount: 50000 }), hose, dues, fuel, radio, banner);
    await send(op("attachment", { Date: day("05-02"), Label: "Fuel receipt", Filename: "fuel.pdf", Reference: fuel.Target, File: pdf.toString("base64") }));

    const context = await browser.newContext({ viewport: { width, height }, isMobile: phone, hasTouch: phone }), errors = [];
    assert.equal((await context.request.post(base + "/api/login", { headers: { Authorization: admin } })).status(), 200);
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    page.on("pageerror", (error) => errors.push(error.message));
    const settled = () => page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
    const audit = async (what) => {
      const report = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((node) => node.target) })), [], width + " " + what);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), width + " " + what + " is wider than the screen");
    };
    await page.goto(base + "/#Journal/" + year.ID + "/" + ledger.ID);
    await page.locator(".journal tbody tr").first().waitFor();
    await settled();

    const dialog = page.locator("#entry-dialog"), form = dialog.locator("#record"), button = (name) => dialog.getByRole("button", { name, exact: true });
    const search = form.locator("[data-pick-search]"), chosen = form.locator("[name=Reference]:checked");
    const lines = async () => (await form.locator(".pick-row:visible").allInnerTexts()).map((text) => text.replace(/\s+/g, " ").trim());
    const record = async (type) => {
      await page.getByRole("button", { name: "Record transaction", exact: true }).first().click();
      await dialog.locator("[name=type]").selectOption(type);
      await form.waitFor();
    };
    await record("attachment");
    // Without a document first and the newest on top, then those with one, and
    // the opening balance last. A contact has no documents.
    assert.deepEqual(await lines(), [
      said("04-01") + " Membership € 120,00 No. 5 · Document missing",
      said("03-05") + " Hose test −€ 87,50 No. 4 · Document missing",
      said("02-10") + " Radio service € 215,00 No. 3 · Incoming invoice · Document missing",
      said("02-03") + " Banner € 70,00 No. 2 · Outgoing invoice · Document missing",
      said("05-02") + " Fuel −€ 61,00 No. 6 · With a document",
      said("01-01") + " Opening balance € 500,00 No. 1 · Opening balance",
    ]);
    assert.equal(await form.locator("[name=Reference]").first().evaluate((input) => input.validity.valueMissing), true);
    await audit("choice of a booking");
    // A search by amount, text or date; one that leaves a single entry chooses
    // it, and takes that back as it goes on to something else.
    await search.fill("87,5");
    assert.equal(await chosen.count(), 1);
    assert.equal(await chosen.inputValue(), hose.Target);
    await search.fill("87,5 pump");
    assert.equal(await chosen.count(), 0);
    assert.deepEqual(await lines(), []);
    await form.locator("[data-pick-none]").getByText("No entries.", { exact: true }).waitFor();
    await search.fill("4.");
    // With the search emptied, or the entry clicked, the choice stands.
    for (const settle of [() => search.fill(""), () => form.locator(".pick-row").filter({ hasText: "Hose test" }).click()]) {
      // Another type and back: nothing is chosen any more.
      for (const type of ["bill", "attachment"]) await dialog.locator("[name=type]").selectOption(type);
      assert.equal(await chosen.count(), 0);
      await search.fill("87,5");
      await settle();
      for (const words of ["no such entry", "membership"]) {
        await search.fill(words);
        assert.equal(await chosen.inputValue(), hose.Target);
      }
    }
    // Chosen by hand it stays, in view under any search; Enter saves nothing.
    await search.fill("");
    await form.locator(".pick-row").filter({ hasText: "Membership" }).click();
    assert.equal(await chosen.inputValue(), dues.Target);
    await search.fill("document");
    await search.press("Enter");
    assert.deepEqual((await lines()).map((text) => text.split(" ")[1]), ["Membership"]);
    assert.equal(await form.locator("[data-pick-none]").isVisible(), true);
    // Nor does a search that finds a single other entry take its place.
    await search.fill("3." + y);
    assert.equal(await chosen.inputValue(), dues.Target);
    assert.deepEqual((await lines()).map((text) => text.split(" ")[1]), ["Membership", "Hose"]);
    await search.fill("");
    // A chosen entry is no text: it leaves the invoice number of another type empty.
    await dialog.locator("[name=type]").selectOption("bill");
    assert.equal(await form.locator("[name=Reference]").inputValue(), "");
    // A receivable says its day and what is open of it.
    await dialog.locator("[name=type]").selectOption("payment");
    assert.deepEqual((await form.locator("[name=Reference] option").allTextContents()).slice(1).map((text) => text.replace(/\s+/g, " ")), ["Banner · " + said("02-03") + " · open € 70,00"]);
    // Chosen for its payment, it stays chosen for a document, in view.
    const inView = () => chosen.evaluate((input) => {
      const row = input.closest("label").getBoundingClientRect(), list = input.closest(".assign-list").getBoundingClientRect();
      return row.top >= list.top - 1 && row.bottom <= list.bottom + 1;
    });
    await form.locator("[name=Reference]").selectOption(banner.Target);
    await dialog.locator("[name=type]").selectOption("attachment");
    assert.equal(await chosen.inputValue(), banner.Target);
    assert.ok(await inView(), "the choice taken over lies outside the list's view");
    await form.locator("[name=Label]").fill("Hose receipt");
    await form.locator(".pick-row").filter({ hasText: "Opening balance" }).click();
    // Resumed after a reload, the choice is back and in view.
    const picked = await chosen.inputValue();
    assert.notEqual(picked, banner.Target);
    await page.reload();
    await page.getByRole("button", { name: "Resume entry" }).click();
    await form.waitFor();
    assert.equal(await form.locator("[name=Label]").inputValue(), "Hose receipt");
    assert.equal(await chosen.inputValue(), picked);
    assert.ok(await inView(), "the resumed choice lies outside the list's view");
    await search.fill("hose 5.3.");
    await form.locator(".pick-row").filter({ hasText: "Hose test" }).click();
    assert.equal(await chosen.inputValue(), hose.Target);
    await form.locator("[name=file]").setInputFiles({ name: "hose.pdf", mimeType: "application/pdf", buffer: pdf });
    await button("Save").click();
    await dialog.waitFor({ state: "hidden" });
    const slip = (await stored()).find((r) => r.Data.Label === "Hose receipt");
    assert.equal(slip.Data.Reference, hose.Target);

    // Corrected, a document shows its booking as chosen, with its document.
    const correct = async () => {
      await page.locator('[data-booking-detail="' + hose.Target + '"]').click();
      await dialog.locator('[data-edit="' + slip.ID + '"]').click();
      await form.waitFor();
    };
    await correct();
    assert.equal(await chosen.inputValue(), hose.Target);
    assert.ok(await inView());
    assert.match(await form.locator(".pick-row:has(input:checked)").innerText(), /With a document/);
    await form.locator(".pick-row").filter({ hasText: "Radio service" }).click();
    // Corrected elsewhere meanwhile, both choices are named.
    await page.reload();
    await send(op("attachment", { ...slip.Data, Reference: dues.Target, Note: "Belongs to the dues" }, slip.ID, slip.Revision));
    await page.getByRole("button", { name: "Resume entry" }).click();
    await dialog.getByText("A newer version is open.", { exact: false }).waitFor();
    assert.deepEqual(await dialog.locator(".entry-status dt, .entry-status dd").allInnerTexts(), ["Associated transaction", "Current: Membership · Your draft: Radio service"]);
    assert.equal(await chosen.inputValue(), dues.Target);
    await form.locator(".pick-row").filter({ hasText: "Radio service" }).click();
    await form.locator("[name=Note]").fill("The invoice after all");
    await form.locator("[name=file]").setInputFiles({ name: "hose.pdf", mimeType: "application/pdf", buffer: pdf });
    await button("Save correction").click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal((await stored()).find((r) => r.ID === slip.ID).Data.Reference, radio.Target);
    // With nothing chosen and nothing found, saving says what is missing.
    await settled();
    await record("attachment");
    await form.locator("[name=Label]").fill("Lost slip");
    await form.locator("[name=file]").setInputFiles({ name: "lost.pdf", mimeType: "application/pdf", buffer: pdf });
    await search.fill("no such entry");
    await button("Save").click();
    await dialog.locator(".entry-error").getByText("Select the associated transaction.").waitFor();
    assert.deepEqual(errors, [], width);
    await context.close();
  }));
  console.log("PASS a receipt's booking is chosen from a list with a search, on a computer and a phone");
} finally {
  await browser.close();
}
