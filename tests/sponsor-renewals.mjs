// Last year's sponsors stand where this year's receivables are entered: under
// an event's payments and costs, and among the entries of the general cashbook.
// A receivable starts from each with its sponsor, text, amount, type and line
// items, one at a time or several together. One renewed says so, wherever its
// receivable was entered, and of two alike the one chosen. Every name and
// amount here is invented.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "./english-browser.mjs";
import { onlineClient, unusedYears } from "./local-api.mjs";
import { chooseFiscalYear, openPage, openSidebar } from "./navigation.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

const origin = disposableURL(), call = await onlineClient();
const tag = randomUUID().slice(0, 8);
const [E, L] = await unusedYears(call, 5000, 6000, 2);
const yearOf = async (starts, Name) => {
  const year = await call("years", { Name, Starts: starts, Ends: starts.slice(0, 4) + "-12-31" });
  const ledger = (await call("events?year=" + year.ID)).find((e) => e.General);
  return { year, ledger };
};
const earlier = await yearOf(E + "-01-01", "Renewal year " + E), later = await yearOf(L + "-01-01", "Renewal year " + L);
const post = (workspace, ...Ops) => call("online?event=" + workspace, { Ops: Ops.map((o) => ({ ID: randomUUID(), Target: randomUUID(), Base: 0, ...o })) });
const [bakery, garage, butcher] = [randomUUID(), randomUUID(), randomUUID()], sponsorName = "Synthetic Bakery " + tag;
await post(earlier.ledger.ID, ...[[bakery, sponsorName], [garage, "Synthetic Garage " + tag], [butcher, "Synthetic Butcher " + tag]].map(([Target, Label]) => ({ Kind: "contact", Target, Data: { Date: E + "-01-02", Label } })));
const name = "Renewal fete " + tag;
const source = await call("events", { Year: earlier.year.ID, Name: name, Starts: E + "-06-20", Ends: E + "-06-21" });
const claim = (Label, Amount, Data = {}) => ({ Kind: "sponsorship", Data: { Date: E + "-05-02", Label, Amount, ...Data } });
await post(source.ID, ...[20000, 25000].map((amount) => claim("Banner at the stage", amount, { Contact: bakery, Fields: { claimType: "invoice" } })), claim("Programme advert " + tag, 12000));
await post(earlier.ledger.ID,
  claim("Yearly board", 10000, { Contact: bakery, Fields: { claimType: "invoice" }, Lines: [{ Description: "Board at the station", QuantityMilli: 1000, UnitCents: 10000 }] }),
  claim("Tyres and calendar", 7000, { Contact: garage, Lines: [{ Description: "Tyres", QuantityMilli: 2000, UnitCents: 2500 }, { Description: "Calendar page", QuantityMilli: 1000, UnitCents: 2000 }] }),
  claim("Sausages", 5000, { Contact: butcher }),
  claim("Raffle prizes " + tag, 4000, { Fields: { event: name } }),
  claim("Leaflet " + tag, 3000));
const copied = await call("manage", { Action: "copy", Target: name, Start: L + "-06-19", End: L + "-06-20", Year: later.year.ID, CopyKinds: ["wallet"] },
  200, { "X-Bonfire-Event": source.ID });

// The event's list has last year's event and what the cashbook kept for it,
// the cashbook's list has last year's cashbook.
const offered = async (workspace) => {
  const answer = await call("events/renewals?event=" + workspace);
  return [answer.from, answer.sponsors.filter((s) => s.Here).map((s) => [s.ContactLabel, s.Label, s.Amount, s.ClaimType, s.Event]).sort()];
};
assert.deepEqual(await offered(copied), [name, [
  ["", "Programme advert " + tag, 12000, "", name],
  ["", "Raffle prizes " + tag, 4000, "", name],
  [sponsorName, "Banner at the stage", 20000, "invoice", name],
  [sponsorName, "Banner at the stage", 25000, "invoice", name],
]]);
assert.deepEqual((await offered(later.ledger.ID))[1].map((s) => s[1]).sort(), ["Leaflet " + tag, "Raffle prizes " + tag, "Sausages", "Tyres and calendar", "Yearly board"]);
const claims = async (workspace) => (await call("online?event=" + workspace, {})).entries.filter((r) => r.Kind === "sponsorship").map((r) => r.Data);

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const errors = [];
try {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  const settled = () => page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
  await page.goto(origin);
  await page.locator("#login [name=user]").fill("leitung");
  await page.locator("#login [name=pass]").fill(testPassword());
  await page.locator("#login button:not([type=button])").click();
  await page.locator("#fiscal-switch").waitFor({ state: "attached" });
  await openSidebar(page);
  await chooseFiscalYear(page, later.year.ID);
  const panel = page.locator("#renewals"), form = page.locator("dialog[open] #record");
  const row = (text) => panel.locator("tr", { hasText: text });
  const left = (from, n, of) => panel.getByText("From " + from + ": " + n + " of " + of + " not renewed yet.", { exact: true }).waitFor();

  // From the list of events to the first receivable in four clicks.
  await openPage(page, "Events");
  let clicks = 0;
  const click = async (target) => {
    await target.click();
    clicks++;
  };
  await click(page.locator('[data-space="' + copied + '"]'));
  await click(page.getByRole("link", { name: "Payments and costs", exact: true }));
  await left(name, 4, 4);
  const [first, second] = [0, 1].map((n) => row("Banner at the stage").nth(n));
  const amountOf = async (banner) => (await banner.locator(".renewal-amount").innerText()).replace(/[^\d,]/g, "");
  await click(second.getByRole("button", { name: /^Create receivable/ }));
  await form.waitFor();
  assert.equal(await form.locator("[name=Label]").inputValue(), "Banner at the stage");
  assert.equal(await form.locator("[name=amount]").inputValue(), await amountOf(second));
  assert.equal(await form.locator("[name=Contact]").inputValue(), bakery);
  // The type goes along: an outgoing invoice stays one.
  assert.equal(await form.locator("[name=field_claimType]").inputValue(), "invoice");
  await click(form.locator("button:not([type=button]):not([data-next])"));
  await form.waitFor({ state: "detached" });
  assert.ok(clicks <= 4, clicks + " clicks");
  await left(name, 3, 4);
  // The button that opened the form is gone; the next one is a Tab away.
  const heading = panel.getByRole("heading", { name: "Last year's sponsors" });
  assert.ok(await heading.evaluate((h) => h === document.activeElement));
  // The one chosen is renewed, the one like it is still open.
  const chosenOnly = async () => {
    await second.getByText("Renewed", { exact: true }).waitFor();
    await first.getByRole("button", { name: /^Create receivable/ }).waitFor();
  };
  await chosenOnly();
  // That stays so when the receivable gets the text and amount of the other.
  const [made] = (await call("online?event=" + copied, {})).entries.filter((r) => r.Kind === "sponsorship");
  await page.locator('article [data-edit="' + made.ID + '"]').first().click();
  await form.locator("[name=amount]").fill(await amountOf(first));
  await form.locator("[name=Note]").fill("Invented correction");
  await form.locator("button:not([type=button]):not([data-next])").click();
  await form.waitFor({ state: "detached" });
  await chosenOnly();
  const [corrected] = await claims(copied);
  assert.deepEqual([corrected.Fields.renews, corrected.Note], [made.Data.Fields.renews, "Invented correction"]);

  // An address kept from the earlier page of sponsors leads to the list.
  await page.goto(origin + "/#Sponsoring/" + later.year.ID + "/" + copied);
  await left(name, 3, 4);
  assert.match(new URL(page.url()).hash, /^#Zahlungen\//);

  // The cashbook says how many are left and leads to them. The bakery's
  // banner was for the event, so its yearly board is still open.
  await openPage(page, "Cashbook");
  await left(earlier.year.Name, 5, 5);
  await page.getByRole("button", { name: "Last year's sponsors (5)", exact: true }).click();
  assert.ok(await heading.evaluate((h) => h === document.activeElement && h.getBoundingClientRect().top < innerHeight));
  const report = await new AxeBuilder({ page }).include("#renewals").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) })), []);

  // One receivable takes its line items along; they set its amount.
  await row("Tyres and calendar").getByRole("button", { name: /^Create receivable/ }).click();
  await form.waitFor();
  assert.ok(await form.getByLabel("Description, line 1", { exact: true }).isVisible());
  assert.equal(await form.locator("[name=positions]").inputValue(), "2 | Tyres | 25,00\n1 | Calendar page | 20,00");
  await page.keyboard.press("Escape");
  await form.waitFor({ state: "detached" });

  // Several together: nobody is ticked before, all left are with one click.
  const create = panel.locator('[data-act="renewSelected"]'), dialog = page.locator("dialog[open]");
  assert.equal(await panel.locator("[data-renew]:checked").count(), 0);
  assert.equal(await create.isDisabled(), true);
  await panel.getByRole("button", { name: "Select all", exact: true }).click();
  for (const later of ["Sausages", "Leaflet"]) await row(later).getByRole("checkbox").uncheck();
  assert.equal(await create.innerText(), "Create selected receivables (3)");
  await create.click();
  const amount = (text) => dialog.locator("label", { hasText: text }).locator("[data-amount], input[readonly]");
  const total = async () => (await dialog.locator(".renewal-total").innerText()).replace("\u00a0", " ");
  assert.deepEqual(await dialog.locator(".renewal-amounts label > span:first-child").allInnerTexts(),
    ["Raffle prizes " + tag, sponsorName + " · Yearly board", "Synthetic Garage " + tag + " · Tyres and calendar"]);
  assert.equal(await total(), "Total € 210,00");
  // Two line items set the garage's amount; the bakery's one item follows it.
  assert.equal(await amount("Tyres and calendar").getAttribute("readonly"), "");
  await amount("Yearly board").fill("100+12,50");
  await amount("Yearly board").blur();
  assert.equal(await total(), "Total € 222,50");
  // Today is not in this year, so the date is the person's to give.
  assert.equal(await dialog.locator("[name=Date]").inputValue(), "");
  await dialog.getByRole("button", { name: "Create 3 receivables", exact: true }).click();
  assert.ok(await dialog.isVisible());
  await dialog.locator("[name=Date]").fill(L + "-02-01");

  // Someone else asks the garage first: nothing is entered twice. Both forms
  // the list opens save only what is still open in it.
  const refused = (text) => dialog.getByText(text + " " + tag + " is no longer open in the list of last year's sponsors. Close this form and check the list.", { exact: true }).waitFor();
  const rival = { Kind: "sponsorship", Data: { Date: L + "-01-20", Label: "Tyres and calendar", Amount: 7000, Contact: garage } };
  await post(copied, rival);
  await dialog.getByRole("button", { name: "Create 3 receivables", exact: true }).click();
  await refused("Synthetic Garage");
  assert.equal((await claims(later.ledger.ID)).length, 0);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  // The list says so at once. Renewed in the event, it names the place.
  await left(earlier.year.Name, 4, 5);
  assert.match(await row("Tyres and calendar").innerText(), new RegExp("Renewed\\s+" + name));
  assert.equal(await create.innerText(), "Create selected receivables (2)");
  assert.ok(await create.evaluate((b) => b === document.activeElement));
  await create.click();
  await amount("Yearly board").fill("112,50");
  await dialog.locator("[name=Date]").fill(L + "-02-01");
  await dialog.getByRole("button", { name: "Create 2 receivables", exact: true }).click();
  await page.locator("#confirmation").getByText("2 receivables created.", { exact: true }).waitFor();
  await dialog.waitFor({ state: "detached" });
  await left(earlier.year.Name, 2, 5);
  assert.ok(await heading.evaluate((h) => h === document.activeElement));
  const saved = await claims(later.ledger.ID), of = (label) => saved.find((c) => c.Label.startsWith(label));
  assert.equal(saved.length, 2);
  assert.deepEqual([of("Yearly").Amount, of("Yearly").Contact, of("Yearly").Date, of("Yearly").Fields.claimType, of("Yearly").Fields.pledge, of("Yearly").Lines],
    [11250, bakery, L + "-02-01", "invoice", "Offen", [{ Description: "Board at the station", QuantityMilli: 1000, UnitCents: 11250 }]]);
  // The document names the event again, as this year has one of that name.
  assert.deepEqual([of("Raffle").Amount, of("Raffle").Fields.event], [4000, name]);
  await settled();
  // Withdrawn in last year's cashbook meanwhile, a pledge is asked for no
  // more, and what was chosen with it is not saved without it.
  await panel.getByRole("button", { name: "Select all", exact: true }).click();
  await create.click();
  await dialog.locator("[name=Date]").fill(L + "-02-01");
  const pledge = (await call("online?event=" + earlier.ledger.ID, {})).entries.find((r) => r.Data.Label === "Sausages");
  const correct = (Base, Note, state) => post(earlier.ledger.ID, { Kind: "sponsorship", Target: pledge.ID, Base, Data: { ...pledge.Data, Note, Fields: { ...pledge.Data.Fields, pledge: state } } });
  await correct(pledge.Revision, "Invented withdrawal", "Zurückgezogen");
  await dialog.getByRole("button", { name: "Create 2 receivables", exact: true }).click();
  await refused("Synthetic Butcher");
  assert.equal((await claims(later.ledger.ID)).length, 2);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await left(earlier.year.Name, 1, 4);
  await correct(pledge.Revision + 1, "Invented second thought", "Offen");
  // A row's own form asks as well. It stays open with what was typed.
  await row("Leaflet").getByRole("button", { name: /^Create receivable/ }).click();
  await form.locator("[name=Date]").fill(L + "-02-01");
  await post(later.ledger.ID, { Kind: "sponsorship", Data: { Date: L + "-01-21", Label: "Leaflet " + tag, Amount: 3000 } });
  await form.locator("button:not([type=button]):not([data-next])").click();
  await refused("Leaflet");
  assert.equal((await claims(later.ledger.ID)).length, 3);
  assert.equal(await form.locator("[name=Date]").inputValue(), L + "-02-01");
  assert.ok(await form.locator("[name=Date]").isEditable());
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await dialog.waitFor({ state: "detached" });
  await left(earlier.year.Name, 1, 5);

  // Closed by hand, the list stays closed on this device, and no button leads to it.
  await panel.locator("summary").click();
  await page.reload();
  await heading.waitFor();
  assert.equal(await panel.locator("details").evaluate((d) => d.open), false);
  assert.equal(await page.locator('[data-act="showRenewals"]').count(), 0);
  await panel.locator("summary").click();

  // On a phone, in German, each sponsor is a card within the screen.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => localStorage.setItem("bonfire-language", "de"));
  await page.reload();
  await panel.getByText("Aus " + earlier.year.Name + ": 1 von 5 noch nicht erneuert.", { exact: true }).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "The page is wider than the phone.");
  assert.ok(await panel.locator(".list").evaluate((list) => list.scrollWidth <= list.clientWidth), "The list scrolls sideways.");
  const tick = await row("Sausages").locator(".renewal-tick label").boundingBox();
  assert.ok(tick.height >= 44, "The tick is " + tick.height + " pixels high.");
  assert.match(await row("Tyres and calendar").innerText(), /Erneuert/);

  // Saved together means all or none, so no more are taken than one request
  // holds: "Select all" selects that many, and one more is refused.
  await post(earlier.ledger.ID, ...Array.from({ length: 255 }, (_, i) => claim("Poster " + i + " " + tag, 1000)));
  await page.reload();
  await panel.getByText("Aus " + earlier.year.Name + ": 256 von 260 noch nicht erneuert.", { exact: true }).waitFor();
  await panel.locator('[data-act="renewAll"]').click();
  const some = panel.locator('[data-act="renewSelected"]');
  assert.match(await some.innerText(), /\(255\)$/);
  await panel.locator("[data-renew]:not(:checked)").check();
  await some.click();
  await page.locator("#notice").getByText("Höchstens 255 Sponsoren auf einmal auswählen.", { exact: true }).waitFor();
  assert.equal(await page.locator("dialog[open]").count(), 0);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
// A sponsor merged into another contact, which was merged in turn, renews as
// the contact the merges led to.
const [middle, last] = [randomUUID(), randomUUID()];
await post(earlier.ledger.ID, ...[middle, last].map((Target, i) => ({ Kind: "contact", Target, Data: { Date: E + "-01-03", Label: "Synthetic Bakery " + ["middle", "last"][i] + " " + tag } })));
const mergeAway = async (From, To) => {
  const Seen = (await call("contacts/usage?contact=" + From)).bookings.map((u) => ({ Event: u.Event, ID: u.ID, Revision: u.Revision }));
  return call("contacts/merge", { From, To, Reason: "Invented merge", Seen }, 200, {});
};
await mergeAway(bakery, middle);
await mergeAway(middle, last);
const banner = (await call("events/renewals?event=" + copied)).sponsors.find((s) => s.Label === "Banner at the stage");
assert.deepEqual([banner.Contact, banner.ContactLabel], [last, "Synthetic Bakery last " + tag]);
console.log("PASS last year's sponsors are renewed from the event and the cashbook, one at a time or together, once a year, also after a merge of a merge");
