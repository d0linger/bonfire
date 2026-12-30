// The contacts page: one line per contact with what is open, and beside the
// list all about the one chosen from every year and event. A booking opens
// where it was entered, the next invoice and a thank-you letter are one click
// away, and on a phone the contact takes the list's place until Back.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "./english-browser.mjs";
import { admin, basic, createUser, onlineClient, unusedYears } from "./local-api.mjs";

const call = await onlineClient(), base = process.env.BONFIRE_URL, tag = randomUUID().slice(0, 8);
const [y, next] = await unusedYears(call, 2700, 2790, 2);
const book = async (n) => {
  const year = await call("years", { Name: String(n), Starts: n + "-01-01", Ends: n + "-12-31" });
  return { year, ledger: (await call("events?year=" + year.ID)).find((e) => e.General) };
};
const early = await book(y), late = await book(next);
const fair = await call("events", { Name: "Fair " + tag, Year: late.year.ID, Starts: next + "-06-01", Ends: next + "-06-02" });
const op = (Kind, Date, Label, Amount, more = {}) => ({ ID: randomUUID(), Kind, Target: randomUUID(), Base: 0, Data: { Date, Label, ...(Amount && { Amount, Method: "Überweisung" }), ...more } });
const save = (space, ...Ops) => call("online?event=" + space.ID, { Ops });
const contact = (Label, more) => op("contact", y + "-01-01", Label + " " + tag, 0, more);
const garage = contact("Example Garage", { Address: "Yard 3\n1234 Exampleton", Category: "Traders" + tag }), hoses = contact("Example Hoses", { Address: "Mill 5\n4321 Otherton" }),
  donor = contact("Erika Example"), quiet = contact("Quiet Example", { Address: "Lane 9\n1234 Exampleton" });
await save(early.ledger, garage, hoses, donor, quiet);
const by = (who) => ({ Contact: who.Target });
const poster = op("sponsorship", y + "-05-04", "Poster", 40000, by(garage)), banner = op("sponsorship", next + "-01-08", "Banner", 45000, by(garage));
const check = op("bill", next + "-02-01", "Hose check", 36000, { ...by(hoses), Fields: { due: next + "-03-01" } });
await save(early.ledger, poster, op("payment", y + "-06-12", "Poster", 40000, { Reference: poster.Target }), op("donation", y + "-07-21", "Gift", 5000, by(donor)));
await save(fair, banner);
await save(late.ledger, check, op("expense", next + "-02-20", "Hose check, first part", 12000, { Fields: { bill: check.Target } }));
const shown = (iso) => iso.split("-").reverse().join("/"), money = (text) => text.replace(/\u00a0/g, " ");

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined }), errors = [];
async function open(phone, account, address) {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 860 }, isMobile: phone, hasTouch: phone });
  assert.equal((await context.request.post(base + "/api/login", { headers: { Authorization: account } })).status(), 200);
  const page = await context.newPage(), detail = page.locator("#contact-detail"), search = page.locator("[name=contactSearch]");
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  const settled = () => page.waitForFunction(() => document.querySelector("article h1") && !document.querySelector('article[aria-busy="true"]'));
  await page.goto(base + address);
  await page.locator("#contact-list li").first().waitFor();
  return {
    context, page, detail, search, settled,
    line: (who) => page.locator('.contact-line[data-contact="' + who.Target + '"]'),
    // Every line the search leaves, as a person reads it.
    found: async (query) => {
      await search.fill(query);
      return (await page.locator("#contact-list li:not([hidden]) .contact-line").allInnerTexts()).map((text) => money(text).replace(/\s+/g, " ").trim());
    },
    // A page drawn from the answer shows no "Loading…" any more.
    told: async () => {
      await detail.getByText("Loading…").waitFor({ state: "hidden" });
      return money(await page.locator("#contact-bookings").innerText()).replace(/\s+/g, " ").trim();
    },
    name: () => page.locator("#contact-who h2").innerText(),
    at: () => page.evaluate(() => decodeURIComponent(location.hash)),
    fits: async (what) => {
      const report = await new AxeBuilder({ page }).include("article").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((node) => node.target) })), [], what);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), what + " is wider than the screen");
    },
  };
}
const place = (year, space) => "/#Kontakte/" + year.ID + "/" + space.ID;

try {
  const at = await open(false, admin, place(late.year, late.ledger)), { page, detail, search, line, settled } = at;
  await detail.getByText("Choose a contact to see its sponsorships, donations and invoices from all years.").waitFor();
  await line(garage).getByText("open").waitFor();
  assert.deepEqual(await at.found(tag), [
    "Erika Example " + tag + " Address missing",
    "Example Garage " + tag + " 1234 Exampleton € 450,00 open",
    "Example Hoses " + tag + " 4321 Otherton € 240,00 to pay",
    "Quiet Example " + tag + " 1234 Exampleton",
  ]);
  assert.equal(await page.locator("#contact-count").innerText(), "4 contacts found");
  // By its group, which the page of the contact names, and by nothing.
  assert.deepEqual((await at.found("traders" + tag)).length, 1);
  assert.deepEqual(await at.found("nobody " + tag), []);
  await page.getByText("No contacts found.").waitFor();
  await at.found("exampleton garage " + tag);
  await search.press("Enter");
  assert.equal(await at.name(), "Example Garage " + tag);
  assert.equal(await line(garage).getAttribute("aria-current"), "true");
  await page.locator("#contact-who").getByText("Yard 3, 1234 Exampleton").waitFor();
  await page.locator("#contact-who").getByText("Traders" + tag).waitFor();

  // All years and events in one place, each booking with its state.
  const sponsor = "Pledged since " + y + " € 850,00 Paid € 400,00 Outstanding € 450,00 Sponsorship Year What for Amount State " +
    next + " Banner " + shown(next + "-01-08") + " · Fair " + tag + " € 450,00 open no invoice yet " +
    y + " Poster " + shown(y + "-05-04") + " € 400,00 paid " + shown(y + "-06-12") + " No donations and no incoming invoices. Issue the invoice for " + next + " Thank-you letter";
  assert.equal(await at.told(), sponsor);
  await at.fits("a sponsor");
  await line(garage).focus();
  await search.fill(tag);
  await line(hoses).click();
  assert.equal(await at.told(), "To pay € 240,00 Incoming invoices Year What for Amount State " + next + " Hose check " + shown(next + "-02-01") + " € 360,00 € 240,00 to pay € 120,00 paid · Due " + shown(next + "-03-01") +
    " No sponsorships and no donations.");
  await line(donor).click();
  assert.equal(await at.told(), "Donated since " + y + " € 50,00 Donations Year What for Amount State " + y + " Gift " + shown(y + "-07-21") + " € 50,00 no receipt issued No sponsorships and no incoming invoices. Thank-you letter");
  await line(quiet).click();
  assert.equal(await at.told(), "Nothing is recorded for this contact yet.");

  // A booking opens where it was entered, and Back leads to the contact again.
  await line(garage).click();
  const here = "#Kontakte/" + late.year.ID + "/" + late.ledger.ID + "?contact=" + garage.Target;
  assert.equal(await at.at(), here);
  await detail.getByRole("button", { name: "Poster" }).click();
  await page.locator("#entry-dialog").getByText("Poster").first().waitFor();
  assert.ok((await at.at()).startsWith("#Journal/" + early.year.ID + "/" + early.ledger.ID));
  await page.keyboard.press("Escape");
  await page.goBack();
  await detail.getByRole("button", { name: "Poster" }).waitFor();
  assert.deepEqual([await at.at(), await at.name(), await at.told()], [here, "Example Garage " + tag, sponsor]);
  await page.reload();
  await detail.getByRole("button", { name: "Poster" }).waitFor();
  assert.deepEqual([await at.at(), await at.told()], [here, sponsor]);

  // The invoice opens for the pledge without one, in the event that holds it.
  await detail.getByRole("button", { name: "Issue the invoice for " + next }).click();
  await page.locator("#documents").waitFor();
  assert.ok((await at.at()).startsWith("#Dokumente/" + late.year.ID + "/" + fair.ID));
  assert.deepEqual(await page.locator("#documents").evaluate((form) => [form.elements.doc.value, form.elements.sponsorship.value]), ["invoice", banner.Target]);
  await page.goBack();
  // The letter thanks for the pledge that was paid, and calls it no donation.
  await detail.getByRole("button", { name: "Thank-you letter" }).click();
  await page.locator("#documents").waitFor();
  assert.ok((await at.at()).startsWith("#Dokumente/" + early.year.ID + "/" + early.ledger.ID));
  assert.deepEqual(await page.locator('#documents [name="recipients"]:checked').evaluateAll((boxes) => boxes.map((b) => b.value)), [poster.Target]);
  await page.frameLocator("#proof-sheet iframe").getByText(/Thank you for your support of €\s400,00\. Your contribution/).first().waitFor();
  await page.goBack();
  await detail.getByRole("button", { name: "Poster" }).waitFor();

  // What another account records shows on request, and the focus stays.
  await save(fair, op("payment", next + "-01-20", "Banner", 5000, { Reference: banner.Target }));
  await page.getByRole("button", { name: "Refresh entries" }).click();
  await detail.getByText("€ 400,00 open").waitFor();
  assert.match(await at.told(), /Paid € 450,00 Outstanding € 400,00 .* € 400,00 open € 50,00 paid · no invoice yet /);
  // No answer: what was known stays, says so, and is asked for again.
  await page.route("**/api/contacts/history", (route) => route.abort(), { times: 1 });
  await page.getByRole("button", { name: "Refresh entries" }).click();
  await detail.getByText("The bookings could not be loaded").waitFor();
  assert.match(await at.told(), /Outstanding € 400,00/);
  const flyer = op("sponsorship", next + "-02-02", "Flyer", 12000, by(donor));
  await save(late.ledger, flyer);
  await detail.getByRole("button", { name: "Try again" }).click();
  await detail.getByText("The bookings could not be loaded").waitFor({ state: "hidden" });
  // A pledge entered meanwhile in the cashbook that is open here: it is read again for the invoice.
  await line(donor).click();
  await detail.getByRole("button", { name: "Issue the invoice for " + next }).click();
  await page.locator("#documents").waitFor();
  assert.deepEqual(await page.locator("#documents").evaluate((form) => [form.elements.doc.value, form.elements.sponsorship.value]), ["invoice", flyer.Target]);
  await page.goBack();
  await detail.getByRole("button", { name: "Flyer" }).waitFor();

  // A contact just added is the one shown. Archived, it folds away and says so.
  await page.getByRole("button", { name: "Add contact" }).click();
  const dialog = page.locator("#entry-dialog");
  await dialog.getByText("Company / club", { exact: true }).click();
  await dialog.getByLabel("Name of the company or club").fill("Fresh Example " + tag);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  await settled();
  assert.equal(await at.name(), "Fresh Example " + tag);
  const fresh = page.locator('.contact-line[aria-current="true"]');
  assert.match(await fresh.innerText(), new RegExp("^Fresh Example " + tag));
  const view = await page.locator("#contact-list").evaluate((list) => {
    const line = list.querySelector("[aria-current]").getBoundingClientRect(), box = list.getBoundingClientRect();
    return line.top >= box.top && line.bottom <= box.bottom;
  });
  assert.ok(view, "The line of the contact shown is out of view.");
  await page.locator("#contact-who .menu > summary").click();
  await page.locator("#contact-who").getByRole("button", { name: "Archive" }).click();
  await dialog.getByLabel("Reason").fill("Synthetic reason");
  await dialog.getByRole("button", { name: "Archive entry" }).click();
  await dialog.waitFor({ state: "hidden" });
  await page.locator("#contact-who").getByRole("button", { name: "Restore" }).waitFor();
  assert.equal(await page.locator("#contact-who p").innerText(), "Archived");
  assert.equal(await page.locator('.contact-archive .contact-line[aria-current="true"]').count(), 1);
  assert.equal(await page.locator("#contact-who [data-edit]").count(), 0);
  // The navigation leads to the list again.
  await page.locator('nav [data-page="Kontakte"]').first().click();
  await detail.getByText("Choose a contact to see").waitFor();
  await at.context.close();

  // On a phone the list and the contact take turns; Back returns to its line.
  const hand = await open(true, admin, place(late.year, late.ledger));
  await hand.line(garage).getByText("open").waitFor();
  assert.equal(await hand.detail.isVisible(), false);
  await hand.fits("the list on a phone");
  await hand.line(quiet).scrollIntoViewIfNeeded();
  await hand.line(quiet).click();
  assert.equal(await hand.page.locator(".contact-directory").isVisible(), false);
  assert.equal(await hand.page.evaluate(() => document.activeElement.id), "contact-detail");
  await hand.page.goBack();
  await hand.line(quiet).waitFor();
  await hand.page.waitForFunction((id) => document.activeElement.dataset.contact === id, quiet.Target);
  assert.ok(await hand.line(quiet).evaluate((b) => { const { top, bottom } = b.getBoundingClientRect(); return top >= 0 && bottom <= innerHeight; }), "Back did not return to the line.");
  await hand.line(garage).click();
  assert.match(await hand.told(), /^Pledged since /);
  await hand.fits("a sponsor on a phone");
  await hand.detail.getByRole("button", { name: "All contacts" }).click();
  await hand.page.waitForFunction((id) => document.activeElement.dataset.contact === id, garage.Target);
  assert.equal(await hand.at(), "#Kontakte/" + late.year.ID + "/" + late.ledger.ID);
  // Opened by its address there is no list to go back to: the button still leads there.
  await hand.page.goto("about:blank");
  await hand.page.goto(base + place(late.year, late.ledger) + "?contact=" + hoses.Target);
  await hand.detail.getByRole("button", { name: "Hose check" }).waitFor();
  await hand.detail.getByRole("button", { name: "All contacts" }).click();
  await hand.line(hoses).waitFor();
  assert.equal(await hand.at(), "#Kontakte/" + late.year.ID + "/" + late.ledger.ID);
  await hand.context.close();

  // A reading account sees the contacts and bookings of the workspaces granted
  // to it alone, and changes nothing.
  const paint = op("expense", next + "-04-01", "Paint", 700, by(garage)), reader = "Contacts" + tag, password = "Reads the contacts of " + tag;
  await save(late.ledger, paint);
  await createUser(admin, { Name: reader, Password: password, Role: "Read", Event: late.ledger.ID });
  const reading = await open(false, basic(reader, password), place(late.year, late.ledger));
  await reading.line(garage).click();
  assert.match(await reading.told(), /^Other bookings .* Paint [\d/]+ € 7,00 Expense$/);
  await reading.line(hoses).click();
  assert.match(await reading.told(), /Hose check/);
  assert.equal(await reading.line(quiet).count(), 0);
  assert.equal(await reading.page.locator("#contact-detail [data-edit], #contact-detail .menu, #contact-detail [data-contact-act]").count(), 0);
  await reading.context.close();
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
console.log("PASS contacts page: search, history over years, bookings in place, invoice and letter, refresh, phone, reading account");
