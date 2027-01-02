// The report on last year's donations: the overview says what is left to do and until when, and the page of the donations
// offers the donors their texts name with a date of birth. Compared and taken over, they are reportable, in an open
// cashbook as beside a closed event; the others are completed one by one, or noted as not to be reported. An income whose
// description calls it a donation goes the same way and stays an income. Every name, date and amount is invented.
import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { donorIn } from "../web/donor-text.js";
import { today } from "../web/domain.js";
import { chromium } from "./english-browser.mjs";
import { onlineClient, unusedYears } from "./local-api.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

const origin = disposableURL(), call = await onlineClient();
// Names take letters alone, so what tells this run's apart is one.
const tag = Array.from({ length: 6 }, () => String.fromCharCode(97 + randomInt(26))).join("");
const [Y] = await unusedYears(call, 1985, 2014), day = Y + "-05-04", last = String(Number(today().slice(0, 4)) - 1);
const year = await call("years", { Name: "Donor check " + Y, Starts: Y + "-01-01", Ends: Y + "-12-31" });
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General);
await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": ledger.ID });
const event = (name) => call("events", { Year: year.ID, Name: name + " " + tag, Starts: day, Ends: day });
const fair = await event("Closed fair"), stand = await event("Open stand");
const donor = (id) => ({ "X-Bonfire-Event": id, "X-Bonfire-Donor": "true" });
const send = (where, ...Ops) => call("online?event=" + where, { Ops: Ops.map((o) => ({ ID: randomUUID(), Base: 0, ...o })) }, 200, donor(where));
const gift = (Label, Amount, more = {}) => ({ Kind: "donation", Target: randomUUID(), Data: { Date: day, Label, Amount, Method: "Bar", Fields: { reporting: last }, ...more } });
const maria = gift("Spende — Maria Muster" + tag + ", 12.04.1938", 10000, { Note: "Handed over at the gate" }), franz = gift("Vorlage" + tag + " Franz (21.11.1943) — Tombola", 15000);
const regulars = gift("Stammtisch " + tag, 12000), company = gift("Transporte " + tag + " GmbH", 25000), theresia = gift("Theresia Beispiel" + tag, 5000);
const anna = gift("Anna Entwurf" + tag + " 3.2.1949", 10000), street = gift("Nachbarn Feldgasse " + tag, 7000);
const called = (Label, Amount) => ({ ...gift(Label, Amount), Kind: "income" });
// The only booking of its event.
const paul = called("Paul Probe" + tag + ", 08.01.1942, Spende", 1000);
const rosa = called("Rosa Kuchen" + tag + " (02.03.1947) — Spende", 3000), otto = called("Spende Otto Beleg" + tag, 4000), blood = called("Blutspendeaktion " + tag, 900);
await send(ledger.ID, maria, franz, regulars, company, theresia, otto, blood, called("Seifenspender " + tag, 100), gift("Anonym " + tag, 2000, { Status: "Anonym" }));
await send(stand.ID, paul);
await send(fair.ID, anna, street, rosa, { Kind: "opening", Target: randomUUID(), Data: { Date: day, Label: "Opening", Amount: 0 } }, { Kind: "actual", Target: randomUUID(), Data: { Date: day, Label: "Observed", Amount: 20000 } });
await call("online?event=" + fair.ID, { Action: "Abschluss" });
const review = async () => (await call("donation-reports", { Action: "Vorschau", Period: last }, 200, donor(ledger.ID)));
const reported = async (g) => (await review()).daten.Spenden.find((l) => l.Vorgang === g.Target)?.Person;
const reason = async (g) => (await review()).daten.Ausgeschlossen.find((l) => l.Vorgang === g.Target)?.Grund;
const entry = async (g, where = ledger.ID) => (await call("online?event=" + where, {}, 200, donor(where))).entries.find((r) => r.ID === g.Target);
assert.equal((await reported(maria)) || (await reported(anna)), undefined);

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const errors = [];
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin + "/#" + encodeURIComponent("Übersicht") + "/" + year.ID + "/" + ledger.ID);
  await page.locator("#login [name=user]").fill("leitung");
  await page.locator("#login [name=pass]").fill(testPassword());
  await page.locator("#login button:not([type=button])").click();

  // The first line of what is to be done says until when and what is missing; other suites may have donations of that period as well.
  const task = page.locator("#to-do #donors-due .task"), card = page.locator(".donations-due");
  await task.waitFor();
  const { Until, Open, Ledger } = await call("donation-reports/due"), read = Open.filter((text) => donorIn(text, last + "-12-31")).length;
  const says = (await task.innerText()).replace(/\s+/g, " "), rest = Open.length - read;
  assert.match(says, new RegExp("^Donation report " + last + " · .* " + (rest === 1 ? "1 donation lacks" : rest + " donations lack") + " a name or date of birth · " + (read === 1 ? "1 donor" : read + " donors") + " can be taken from the text$"));
  await task.click();

  const box = page.locator("#donor-takeover"), open = page.locator(".donor-open"), load = page.locator("#donorLoad");
  await load.waitFor();
  assert.equal(await load.locator("[name=period]").inputValue(), last);
  assert.match(decodeURIComponent(page.url()), new RegExp("#Spenden/[^/]+/" + Ledger + "$"));
  // It opens the cashbook with most of these donations, which is another suite's where that left more.
  if (Ledger !== ledger.ID) {
    await page.goto(origin + "/#Spenden/" + year.ID + "/" + ledger.ID);
    await page.locator("article td").filter({ hasText: "Stammtisch " + tag }).first().waitFor();
    await load.locator("[name=period]").fill(last);
    await load.locator("button").click();
  }
  await box.waitFor();
  // Donors an earlier run left on the same stack stay as they are.
  for (const other of await box.locator("tr[data-donor]").filter({ hasNotText: tag }).all()) await other.locator("[name=take]").uncheck();
  assert.match(await box.innerText(), new RegExp("Donation report " + last));
  const row = (g) => page.locator('tr[data-donor="' + g.Target + '"]'), item = (g) => open.locator('li[data-donor="' + g.Target + '"]');
  const values = (g) => row(g).evaluate((tr) => [...tr.querySelectorAll("input:not([name=take])")].map((i) => i.value));
  assert.deepEqual(await values(maria), ["Maria", "Muster" + tag, "1938-04-12"]);
  // A family name written first is turned round, and can be turned back.
  assert.deepEqual(await values(franz), ["Franz", "Vorlage" + tag, "1943-11-21"]);
  assert.equal(await row(maria).getByRole("button", { name: "Swap names" }).count(), 0);
  await row(franz).getByRole("button", { name: "Swap names" }).click();
  assert.deepEqual(await values(franz), ["Vorlage" + tag, "Franz", "1943-11-21"]);
  await row(franz).getByRole("button", { name: "Swap names" }).click();
  assert.match(await row(rosa).innerText(), /booked as income/);
  assert.equal(await page.locator("article").getByText("Seifenspender " + tag).count(), 0);
  // One of an open event is corrected there; here it can only be noted as not to be reported.
  assert.equal(await row(paul).count(), 0);
  assert.match(await item(paul).innerText(), /Correct it in its own workspace/);
  assert.equal(await item(paul).getByRole("button").count(), 1);
  for (const g of [regulars, company, theresia, street, otto, blood]) assert.equal(await item(g).getByRole("button").count(), 2);

  // One named in the text can be left unreported as well.
  await row(anna).getByRole("button", { name: /Not to be reported/ }).click();
  const dialog = page.locator("#entry-dialog");
  assert.match(await dialog.innerText(), new RegExp("Not to be reported[^]+Entwurf" + tag));
  await dialog.locator("form .actions button").last().click();
  await dialog.waitFor({ state: "hidden" });

  // One is left out for now, one corrected; both stay so while another donation is settled below.
  await row(anna).locator("[name=take]").uncheck();
  assert.equal(await row(anna).locator("[name=given]").isDisabled(), true);
  const act = box.locator(".actions button"), taken = await box.locator("[name=take]:checked").count();
  assert.match(await act.innerText(), new RegExp("Take over " + taken + " donors?"));
  await row(maria).locator("[name=given]").fill("Maria Anna");
  await item(company).getByRole("button", { name: /Not to be reported/ }).click();
  await dialog.locator("[name=why]").selectOption("Company or association");
  assert.equal(await dialog.locator("[name=reason]").isVisible(), false);
  await dialog.getByRole("button", { name: "Do not report" }).click();
  await dialog.waitFor({ state: "hidden" });
  // The dialog closes before the review is read again.
  await item(company).waitFor({ state: "detached" });
  const excluded = page.locator("table").filter({ hasText: "Excluded donations" });
  assert.match(await excluded.locator("tr").filter({ hasText: "Transporte " + tag }).innerText(), /Not to be reported\s+Company or association/);
  assert.deepEqual(await values(maria), ["Maria Anna", "Muster" + tag, "1938-04-12"]);
  assert.equal(await row(anna).locator("[name=take]").isChecked(), false);
  assert.equal((await entry(company)).Revision, 1);

  // Taken over: the donation names a contact with these details, and its own note is kept.
  await act.click();
  await page.locator("#confirmation").filter({ hasText: "taken over" }).waitFor();
  assert.deepEqual([(await reported(maria)).Vorname, (await reported(franz)).Vorname, (await reported(franz)).Geburtsdatum], ["Maria Anna", "Franz", "1943-11-21"]);
  assert.equal(await reported(anna), undefined);
  const booked = (await entry(maria)).Data;
  assert.equal(booked.Note, "Donor taken over from the description · Handed over at the gate");
  assert.deepEqual([booked.Amount, booked.Date, booked.Label], [10000, day, maria.Data.Label]);
  assert.deepEqual([await row(maria).count(), await row(franz).count(), await row(anna).count()], [0, 0, 1]);
  // So is the one of an income, beside the closed event, which keeps it as it was.
  const besides = await entry(rosa, fair.ID);
  assert.deepEqual([(await reported(rosa)).Vorname, besides.Kind, besides.Revision, besides.Data.Contact || ""], ["Rosa", "income", 1, ""]);

  // Beside a closed event's donation the cashbook notes who gave it; the donation stays as it was closed.
  await row(anna).locator("[name=take]").check();
  await box.locator(".actions button").click();
  await row(anna).waitFor({ state: "detached" });
  assert.equal((await reported(anna)).Vorname, "Anna");
  assert.deepEqual([(await entry(anna, fair.ID)).Revision, (await entry(anna, fair.ID)).Data.Contact || ""], [1, ""]);

  // A name without a date of birth fills the dialog in; the date is asked for.
  await item(theresia).getByRole("button", { name: /Add details/ }).click();
  assert.deepEqual([await dialog.locator("[name=given]").inputValue(), await dialog.locator("[name=family]").inputValue()], ["Theresia", "Beispiel" + tag]);
  await dialog.locator("[name=birth]").fill("1939-10-15");
  await dialog.locator("form .actions button").first().click();
  await item(theresia).waitFor({ state: "detached" });
  assert.equal((await reported(theresia)).Geburtsdatum, "1939-10-15");
  // The next one that is open has the focus.
  assert.equal(await page.evaluate(() => !!document.activeElement.closest(".donor-open li")), true);

  // An income of the open cashbook gets its donor as its contact. Nothing else of it changes.
  await item(otto).getByRole("button", { name: /Add details/ }).click();
  assert.deepEqual([await dialog.locator("[name=given]").inputValue(), await dialog.locator("[name=family]").inputValue()], ["Otto", "Beleg" + tag]);
  await dialog.locator("[name=birth]").fill("1951-07-08");
  await dialog.locator("form .actions button").first().click();
  await item(otto).waitFor({ state: "detached" });
  const income = await entry(otto), kept = income.Data;
  assert.deepEqual([income.Kind, income.Revision, !!kept.Contact, kept.Note, kept.Label, kept.Amount, kept.Date, kept.Status || ""], ["income", 2, true, "Donor's details added", otto.Data.Label, 4000, day, ""]);
  // It can be left out where it is listed as reportable, and one that is no donation where it is asked for.
  const leftOut = async (from, reason) => {
    await from.getByRole("button", { name: /Not to be reported/ }).click();
    await dialog.locator("[name=why]").selectOption(reason);
    await dialog.getByRole("button", { name: "Do not report" }).click();
    await dialog.waitFor({ state: "hidden" });
  };
  const reportable = page.locator("table").filter({ hasText: "Reportable donations" }).locator("tr");
  assert.match(await reportable.filter({ hasText: otto.Data.Label }).innerText(), /Booked as income/);
  assert.equal(await reportable.filter({ hasText: maria.Data.Label }).getByRole("button").count(), 0);
  await leftOut(reportable.filter({ hasText: otto.Data.Label }), "The donor wants no report");
  assert.equal(await reason(otto), "Nicht zu melden");
  await excluded.locator("tr").filter({ hasText: otto.Data.Label }).getByRole("button", { name: "Report after all" }).click();
  await reportable.filter({ hasText: otto.Data.Label }).waitFor();
  assert.equal((await reported(otto)).Vorname, "Otto");
  await leftOut(item(blood), "Not a donation");
  assert.match(await excluded.locator("tr").filter({ hasText: blood.Data.Label }).innerText(), /Booked as income[^]+Not a donation/);

  // One noted as not to be reported, for a reason in words, can be taken back.
  await item(street).getByRole("button", { name: /Not to be reported/ }).click();
  await dialog.locator("[name=why]").selectOption("other");
  await dialog.locator("[name=reason]").fill("Invented reason");
  await dialog.getByRole("button", { name: "Do not report" }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await reason(street), "Nicht zu melden");
  const left = excluded.locator("tr").filter({ hasText: "Nachbarn Feldgasse " + tag });
  assert.match(await left.innerText(), /Invented reason/);
  await left.getByRole("button", { name: "Report after all" }).click();
  await item(street).waitFor();
  assert.equal(await reason(street), "Personendaten unvollständig oder ungültig");
  // A person from the contacts, for the same one.
  await item(street).getByRole("button", { name: /Add details/ }).click();
  await dialog.getByText("From contacts").click();
  await dialog.locator("[name=Contact]").selectOption({ label: "Theresia Beispiel" + tag });
  await dialog.locator("form .actions button").first().click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal((await reported(street)).Nachname, "Beispiel" + tag);
  // What is noted beside it can be changed where it is listed as reportable, with a reason.
  const listed = page.locator("table").filter({ hasText: "Reportable donations" }).locator("tr").filter({ hasText: "Nachbarn Feldgasse " + tag });
  await listed.getByRole("button", { name: "Change donor" }).click();
  await dialog.locator("[name=Contact]").selectOption({ label: "Anna Entwurf" + tag });
  await dialog.locator("[name=reason]").fill("Invented correction");
  await dialog.locator("form .actions button").first().click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal((await reported(street)).Vorname, "Anna");

  // The page lists such an income among the donations and says so; it is corrected in the cashbook.
  const listing = page.locator(".entry-list tr").filter({ hasText: otto.Data.Label });
  assert.match(await page.locator(".list-summary + p").innerText(), /^2 of them are booked as income\./);
  assert.match(await listing.innerText(), /Income received/);

  // On a phone nothing is cut off, and the overview says how many are left in a card below the figures.
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.goto(origin + "/#" + encodeURIComponent("Übersicht") + "/" + year.ID + "/" + ledger.ID);
  await card.waitFor();
  const now = await call("donation-reports/due");
  assert.equal(now.Open.length, Open.length - 9);
  await card.filter({ hasText: String(now.Total) + " donations" }).filter({ hasText: Number(Until.slice(8)) + " February" }).waitFor();
  // The overview may be drawn anew meanwhile, so the page itself is asked until it is so.
  await page.waitForFunction(() => {
    const button = document.querySelector(":is(.kpis, .kpi-note) + * > .donations-due button");
    return button && button.offsetWidth > button.closest(".donations-due").clientWidth - 60;
  });

  // Once a step of the report is noted, the overview asks anew. The step is answered here: on the server it would settle
  // the period for whatever runs after this.
  const to = (name) => page.evaluate((page) => document.querySelector('nav [data-page="' + page + '"]').click(), name);
  await card.getByRole("button", { name: "Check donors" }).click();
  const add = page.getByRole("button", { name: "Add review note" });
  await add.waitFor();
  await to("Übersicht");
  await card.waitFor();
  await to("Spenden");
  await add.click();
  await page.route("**/api/donation-reports", (route) => (route.request().postDataJSON()?.Action === "Geprüft" ? route.fulfill({ json: "Geprüft" }) : route.fallback()));
  const note = dialog.locator("#donorDecision");
  await note.locator("[name=reason]").fill("Invented note");
  await note.locator("button:not([type=button])").click();
  await dialog.waitFor({ state: "hidden" });
  await Promise.all([page.waitForRequest((r) => r.url().endsWith("/api/donation-reports/due")), to("Übersicht")]);
  await card.waitFor();
  // The card led to the cashbook with most of these donations, as above.
  await page.goto(origin + "/#Spenden/" + year.ID + "/" + ledger.ID);
  await listing.getByRole("button", { name: "Open entry" }).click();
  await dialog.filter({ hasText: otto.Data.Label }).waitFor();
  assert.match(decodeURIComponent(page.url()), /#Journal\//);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });

  // The event that is open offers the same for an income of its own, also where nothing there is booked as a donation. That
  // part, opened once, stays open from step to step.
  await page.goto(origin + "/#" + encodeURIComponent("Zahlungen") + "/" + year.ID + "/" + stand.ID);
  await page.reload();
  const title = page.locator("#donor-data > summary"), unlock = page.locator("#donor-data").getByRole("button", { name: "Unlock reporting data for this session" });
  await title.click();
  assert.ok((await unlock.boundingBox()).y - (await title.evaluate((node) => node.getBoundingClientRect().bottom)) >= 3.5);
  await unlock.click();
  await load.locator("[name=period]").fill(last);
  await load.locator("button").click();
  await row(paul).waitFor();
  assert.deepEqual(await values(paul), ["Paul", "Probe" + tag, "1942-01-08"]);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await box.getByRole("button", { name: "Take over 1 donor" }).click();
  await page.locator("#donor-data table").filter({ hasText: "Reportable donations" }).locator("tr").filter({ hasText: "Probe" + tag }).waitFor();
  const booking = await entry(paul, stand.ID);
  assert.deepEqual([booking.Kind, booking.Data.Label, (await reported(paul)).Vorname], ["income", paul.Data.Label, "Paul"]);
  await context.close();
  assert.deepEqual(errors, []);
  console.log("PASS donor check: last year's report counted on the overview, donors read from the texts and taken over in an open cashbook and beside a closed event, details added, decisions not to report noted and taken back, incomes called donations among them");
} finally {
  await browser.close();
}
