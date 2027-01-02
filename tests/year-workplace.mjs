import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { bookingLine, recordBooking } from "./booking-list.mjs";
import { chromium } from "./english-browser.mjs";
import { admin, createUser, onlineClient, unusedYears } from "./local-api.mjs";
import { holdCheck, openPage } from "./navigation.mjs";
import { eur } from "../web/domain.js";

const url = process.env.BONFIRE_URL;
if (!url || !["localhost", "127.0.0.1"].includes(new URL(url).hostname) || new URL(url).port === "8137")
  throw Error("Lokalen Prüfstack angeben.");
assert.equal((await (await fetch(url + "/api/mode")).json()).offline, false);
const credentials = Buffer.from(admin.slice(6), "base64").toString();
const password = credentials.slice(credentials.indexOf(":") + 1);
// An empty fiscal year entered by mistake, to delete through its question.
const call = await onlineClient();
const [spare] = await unusedYears(call, 1700, 1800);
const mistaken = await call("years", { Name: "Irrtum " + spare, Starts: spare + "-01-01", Ends: spare + "-12-31" });
const browser = await chromium.launch({
  executablePath: process.env.BONFIRE_BROWSER || undefined,
});
try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  const button = (name) => page.getByRole("button", { name, exact: true });
  const submit = async (id) => {
    // A new booking also offers "Save and next"; this saves and closes.
    await page.locator("#" + id + " button:not([type=button]):not([data-next])").click();
    await page.waitForFunction(
      () => !document.querySelector('article[aria-busy="true"]'),
    );
  };
  const go = (name) => openPage(page, name);
  await page.goto(url);
  await page.locator("#login [name=user]").fill("leitung");
  await page.locator("#login [name=pass]").fill(password);
  assert.equal(
    await page
      .getByText("Offline profiles and backups", { exact: true })
      .count(),
    0,
  );
  await submit("login");
  const chooseYear = async (id) => {
    if (!(await page.locator("#sidebar").isVisible()))
      await page.locator("#menu-toggle").click();
    await page.locator("#sidebar #fiscal-switch summary").click();
    await page
      .locator('#fiscal-switch button[data-fiscal="' + id + '"]')
      .click();
    await page.waitForFunction(
      () => !document.querySelector('article[aria-busy="true"]'),
    );
  };
  const createYear = async (label, start, end) => {
    await chooseYear("");
    await button("Create fiscal year").click();
    await page.getByRole("dialog", { name: "Create fiscal year" }).waitFor();
    const f = page.locator("#fiscal-year");
    await f.locator("[name=Name]").fill(label);
    await f.locator("[name=Starts]").fill(start);
    await f.locator("[name=Ends]").fill(end);
    await submit("fiscal-year");
    await page
      .getByRole("heading", { name: "Financial overview" })
      .waitFor();
    assert.ok(
      (await page.locator("#workspace-picker").innerText()).includes(
        "General cashbook",
      ),
    );
    assert.equal(await page.locator("select[name=workspace]").count(), 0);
    return page
      .locator("#fiscal-switch [aria-current=true]")
      .getAttribute("data-fiscal");
  };
  const yearA = await createYear("Entwurf 2046", "2046-01-02", "2046-10-30");
  if (!(await page.locator("nav").isVisible())) await page.locator("#menu-toggle").click();
  const organization = page.locator("#admin-navigation").getByRole("link", { name: "Organization", exact: true });
  if (!(await organization.isVisible())) await page.locator("#admin-navigation summary").click();
  await organization.click();
  await page.getByRole("link", { name: "Data exchange", exact: true }).click();
  const previewForm = page.locator("#preview");
  await previewForm.locator("input[type=file]").setInputFiles({
    name: "training.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Date;Type;Description;Amount_Cents\n2046-01-03;expense;Training supplies;425\n"),
  });
  await previewForm.getByRole("button", { name: "Review file" }).click();
  await button("Review import row").click();
  const importForm = page.locator("#importRow");
  assert.equal(await importForm.locator("[name=kind]").inputValue(), "");
  await importForm.locator("[name=ix]").selectOption("0");
  assert.equal(await importForm.locator("[name=kind]").inputValue(), "expense");
  assert.equal(await importForm.locator("[name=date]").inputValue(), "2046-01-03");
  await importForm.locator("[name=ix]").selectOption("");
  assert.equal(await importForm.locator("[name=date]").inputValue(), "");
  await button("Cancel").click();
  await chooseYear("");
  await button("Edit fiscal year Entwurf 2046").click();
  const yearDialog = page.getByRole("dialog", {
    name: "Edit fiscal year",
  });
  assert.equal(
    await yearDialog.getByLabel("Name").inputValue(),
    "Entwurf 2046",
  );
  assert.equal(
    await yearDialog.getByLabel("Start date", { exact: true }).inputValue(),
    "2046-01-02",
  );
  assert.equal(
    await yearDialog.getByLabel("End date", { exact: true }).inputValue(),
    "2046-10-30",
  );
  await yearDialog.getByLabel("Name").fill("2046");
  await yearDialog.getByLabel("Start date", { exact: true }).fill("2046-01-01");
  await yearDialog.getByLabel("End date", { exact: true }).fill("2046-10-31");
  await submit("year-edit");
  await yearDialog.waitFor({ state: "hidden" });
  const yearRow = page
    .locator(".fiscal-year-row")
    .filter({ has: page.locator('[data-year="' + yearA + '"]') });
  assert.match(await yearRow.innerText(), /01\/01\/2046.*31\/10\/2046/);
  // Deleting a fiscal year asks once more; Cancel keeps it.
  await page.reload();
  await chooseYear("");
  await button("Edit fiscal year Irrtum " + spare).click();
  await yearDialog.getByRole("button", { name: "Delete fiscal year" }).click();
  const confirm = page.locator("dialog.confirm-step");
  await confirm.getByRole("heading", { name: "Delete this fiscal year?" }).waitFor();
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await confirm.waitFor({ state: "detached" });
  assert.ok((await call("years")).some((y) => y.ID === mistaken.ID), "A cancelled deletion removed the fiscal year.");
  await yearDialog.getByRole("button", { name: "Delete fiscal year" }).click();
  await confirm.getByRole("button", { name: "Delete fiscal year" }).click();
  await page.locator("#confirmation").filter({ hasText: "Irrtum " + spare }).waitFor();
  assert.ok(!(await call("years")).some((y) => y.ID === mistaken.ID), "The confirmed deletion kept the fiscal year.");
  await yearRow.getByRole("button", { name: "2046", exact: true }).click();
  await page.getByRole("heading", { name: "Financial overview" }).waitFor();
  const opening = button("Opening balance missing");
  const enterOpening = async (target, date, amount) => {
    await opening.click();
    const dialog = page.getByRole("dialog", {
      name: "Enter opening balance",
    });
    assert.equal(
      await dialog.locator(".booking-target strong").textContent(),
      target,
    );
    assert.equal(
      await dialog.getByLabel("Date", { exact: true }).inputValue(),
      date,
    );
    await dialog.getByLabel("Amount in EUR").fill(amount);
    await submit("record");
    await page.locator(".kpi.featured strong", { hasText: amount }).waitFor();
    // Below the figures a phone says only what is missing.
    assert.equal(await opening.count(), 0);
  };
  await enterOpening(
    "General cashbook · Fiscal year 2046",
    "2046-01-01",
    "175,50",
  );
  await go("Events");
  await button("Create event").click();
  await page.getByRole("dialog", { name: "Create event" }).waitFor();
  const event = page.locator("#event");
  await event.locator("[name=Name]").fill("Übung Sommerfest");
  await event.locator("[name=Starts]").fill("2046-08-20");
  await event.locator("[name=Ends]").fill("2046-08-21");
  await submit("event");
  const eventName = "Übung Sommerfest";
  // An event starts at zero: its change money is counted in the wallets and
  // asks for no opening balance.
  await page.getByText("Result so far", { exact: true }).waitFor();
  assert.equal(await opening.count(), 0);
  await go("Events");
  const eventRow = page
    .getByRole("listitem")
    .filter({ has: button(eventName) });
  await eventRow
    .getByText("20/08/2046 – 21/08/2046", { exact: true })
    .waitFor();
  await eventRow.getByText("Open for bookings", { exact: true }).waitFor();
  await eventRow
    .getByRole("button", { name: "Record event transaction" })
    .click();
  const eventBooking = "Festkassa " + randomUUID();
  const eventDialog = page.getByRole("dialog");
  assert.match(
    await eventDialog.locator(".booking-target").innerText(),
    /Event · Übung Sommerfest · Fiscal year 2046/,
  );
  // An event counts its cash, so a new event booking names its payment method.
  assert.deepEqual(
    await eventDialog.locator("[name=Method] option").allInnerTexts(),
    ["Cash", "Bank transfer", "Card"],
  );
  await eventDialog
    .getByLabel("Description", { exact: true })
    .fill(eventBooking);
  await eventDialog.getByLabel("Amount in EUR").fill("12,34");
  // Entered before the event, a booking takes its first day until another is chosen.
  assert.equal(await eventDialog.getByLabel("Date", { exact: true }).inputValue(), "2046-08-20");
  await eventDialog.getByLabel("Date", { exact: true }).fill("2046-08-21");
  await eventDialog
    .getByRole("button", { name: "Save", exact: true })
    .click();
  await bookingLine(page, eventBooking).waitFor().catch(async (error) => {
    throw Error((await eventDialog.locator(".entry-error").allTextContents()).join(" ") || error.message, { cause: error });
  });
  await recordBooking(page);
  const typePicker = eventDialog.locator("select[name=type]");
  await eventDialog.locator("[name=Label]").fill("Draft entry");
  await eventDialog.locator("[name=amount]").fill("18,25");
  await typePicker.focus();
  await typePicker.selectOption("expense");
  assert.equal(await eventDialog.locator("[name=Label]").inputValue(), "Draft entry");
  assert.equal(await eventDialog.locator("[name=amount]").inputValue(), "18,25");
  assert.ok(await typePicker.evaluate((element) => document.activeElement === element));
  await eventDialog.getByRole("button", { name: "Cancel", exact: true }).click();
  for (const [type, label, amount] of [
    ["expense", "Geschirr", "3,34"],
    ["outlay", "Privat bezahlte Getränke", "10,00"],
  ]) {
    await recordBooking(page);
    await eventDialog.locator("select[name=type]").selectOption(type);
    await eventDialog
      .getByLabel(type === "expense" ? "What was it for?" : "Description", {
        exact: true,
      })
      .fill(label);
    if (type === "expense")
      await eventDialog
        .getByLabel("Invoice issuer")
        .fill("Fiktiver Übungsmarkt");
    await eventDialog.getByLabel("Amount in EUR").fill(amount);
    await eventDialog.getByLabel("Date", { exact: true }).fill("2046-08-21");
    await submit("record");
    await bookingLine(page, label).waitFor();
    // An expense names whom it was paid to: in a column of its own, or below its name where there is none.
    if (type === "expense") await page.getByRole("row").filter({ has: bookingLine(page, label) }).getByText("Fiktiver Übungsmarkt", { exact: true }).filter({ visible: true }).waitFor();
  }
  // On phones the overview is the first entry of the quick navigation.
  const home = page.locator("#tabbar").getByRole("link", { name: "Overview", exact: true });
  await home.focus();
  await home.press("Enter");
  await page.getByRole("heading", { name: "Financial overview" }).waitFor();
  assert.ok(
    (await page.locator(".kpi.featured strong").innerText()).includes("175,50"),
  );
  assert.match(
    await page.locator("#workspace-picker").innerText(),
    /General cashbook · Fiscal year 2046/,
  );
  assert.equal(
    await page
      .locator("#content")
      .evaluate((el) => el === document.activeElement),
    true,
  );
  await go("Cashbook");
  await page
    .getByRole("heading", { name: "Cashbook", exact: true })
    .waitFor();
  assert.equal(
    await bookingLine(page, eventBooking).count(),
    0,
  );
  await recordBooking(page);
  const modal = page.getByRole("dialog", { name: "Record transaction" });
  await modal.waitFor();
  assert.match(
    await modal.locator(".booking-target").innerText(),
    /General cashbook · Fiscal year 2046/,
  );
  assert.ok(
    await modal.evaluate(
      (d) => d.matches(":modal") && d.contains(document.activeElement),
    ),
  );
  await page.keyboard.press("Escape");
  assert.ok(
    // The quick navigation records on a phone, and has the focus again.
    await page.locator('#tabbar [data-act="quickRecord"]').evaluate(
      (b) => b === document.activeElement,
    ),
  );
  await recordBooking(page);
  const booking = "Eintritt " + randomUUID();
  await modal.locator("select[name=type]").selectOption("income");
  const editor = page.locator("#record");
  const details = editor.locator(".record-extra > summary");
  assert.ok(await editor.locator("[name=Method]").isVisible());
  assert.ok(!(await editor.locator("[name=Reference]").isVisible()));
  await details.click();
  await editor.locator("[name=Reference]").fill("Übungsbeleg 1");
  await details.click();
  await page.locator("#record [name=Label]").fill(booking);
  await page.locator("#record [name=amount]").fill("50,00");
  await editor.locator("[name=Date]").fill("2046-09-03");
  await context.setOffline(true);
  await submit("record");
  await page
    .getByRole("alert")
    .getByText(/The server is unreachable/)
    .waitFor();
  await context.setOffline(false);
  await submit("record");
  await bookingLine(page, booking).waitFor();
  await page.reload();
  await go("Cashbook");
  await bookingLine(page, booking).waitFor();
  // On a phone a booking's buttons are in the details its name opens.
  await page
    .getByRole("row")
    .filter({ hasText: booking })
    .getByRole("button", { name: booking })
    .click();
  await page.locator("#entry-dialog").getByRole("button", { name: "Edit", exact: true }).click();
  assert.ok(await editor.getByLabel("Reason for correction").isVisible());
  await details.click();
  assert.equal(
    await editor.locator("[name=Reference]").inputValue(),
    "Übungsbeleg 1",
  );
  await editor.getByRole("button", { name: "Cancel", exact: true }).click();
  await recordBooking(page);
  const uncertain = "Wechselgeldbeleg " + randomUUID();
  await page.locator("#record [name=Label]").fill(uncertain);
  await page.locator("#record [name=amount]").fill("3,00");
  await editor.locator("[name=Date]").fill("2046-09-04");
  await page.route(
    "**/api/online?*",
    async (route) => {
      const result = await route.fetch();
      assert.equal(result.status(), 200);
      await route.abort("failed");
    },
    { times: 1 },
  );
  const checked = await holdCheck(page);
  await page.locator("#record button:not([type=button]):not([data-next])").click();
  await modal.getByText(/BONFIRE is checking whether the entry was saved/).waitFor();
  assert.ok(await editor.evaluate(form => form.inert));
  assert.ok(await modal.locator("[name=type]").isDisabled());
  checked();
  await bookingLine(page, uncertain).waitFor();
  assert.equal(
    await bookingLine(page, uncertain).count(),
    1,
  );
  assert.equal(await page.locator("#record").count(), 0);
  const yearB = await createYear("2047", "2046-11-01", "2047-12-31");
  assert.notEqual(yearA, yearB);
  await opening.click();
  const priorMode = page.getByRole("radio", { name: "Carry forward from prior year" });
  await priorMode.check();
  await page.getByText(/no confirmed closing balance/).waitFor();
  await page.getByRole("radio", { name: "Enter manually" }).check();
  assert.ok(await page.getByLabel("Amount in EUR").isVisible());
  await page.keyboard.press("Escape");
  const previousSpaces = await (
    await page.request.get(url + "/api/events?year=" + yearA)
  ).json();
  const previousLedger = previousSpaces.find((e) => e.General);
  const finish = await page.request.post(
    url + "/api/online?event=" + previousLedger.ID,
    {
      data: {
        Ops: [
          {
            ID: randomUUID(),
            Target: randomUUID(),
            Kind: "actual",
            Data: {
              Date: "2046-10-31",
              Label: "Bestätigte Zählung",
              Amount: 22850,
            },
          },
        ],
        Action: "Abschluss",
      },
    },
  );
  assert.equal(finish.status(), 200, await finish.text());
  await opening.click();
  await priorMode.check();
  const carryForm = page.locator("#year-carry");
  await carryForm.waitFor();
  assert.match(await page.locator(".year-carry-preview").innerText(), /228,50/);
  await submit("year-carry");
  await page.locator(".kpi.featured strong", { hasText: "228,50" }).waitFor();
  // Corrected through the page, the carried balance keeps its link to the prior year.
  const nextLedger = (await call("events?year=" + yearB)).find((e) => e.General);
  const carriedOpening = async () =>
    (await call("online?event=" + nextLedger.ID, {})).entries.find((r) => r.Kind === "opening");
  const beforeEdit = await carriedOpening();
  assert.equal(beforeEdit.Data.Fields.yearSource, previousLedger.ID);
  await go("Closing");
  await page
    .getByRole("row")
    .filter({ hasText: beforeEdit.Data.Label })
    .getByRole("button", { name: "Edit", exact: true })
    .click();
  await editor.getByLabel("Reason for correction").fill("Übungskorrektur");
  await submit("record");
  await editor.waitFor({ state: "detached" });
  const afterEdit = await carriedOpening();
  assert.equal(afterEdit.Revision, beforeEdit.Revision + 1);
  assert.equal(afterEdit.Data.Amount, 22850);
  for (const name of ["yearSource", "yearStamp", "yearPeriod"])
    assert.equal(afterEdit.Data.Fields[name], beforeEdit.Data.Fields[name], name);
  await go("Events");
  await page
    .getByText("There are no events in this fiscal year yet.")
    .waitFor();
  assert.equal(await button("Übung Sommerfest").count(), 0);
  assert.equal(
    await page.locator("#fiscal-switch summary small").textContent(),
    "01.11.2046 – 31.12.",
  );
  const closingFest = "Prüffest Jahresabschluss";
  const response = await page.request.post(url + "/api/events", {
    data: {
      Year: yearB,
      Name: closingFest,
      Starts: "2047-09-01",
      Ends: "2047-09-01",
    },
  });
  assert.equal(response.status(), 200);
  const fest = await response.json();
  const ledgerB = (
    await (await page.request.get(url + "/api/events?year=" + yearB)).json()
  ).find((e) => e.General);
  const counted = (Kind, Date, Amount) => ({
    ID: randomUUID(),
    Target: randomUUID(),
    Kind,
    Data: { Date, Amount, Label: "Übungszählung" },
  });
  for (const [id, ops] of [
    [
      fest.ID,
      [counted("opening", fest.Starts, 0), counted("actual", fest.Ends, 0)],
    ],
    [ledgerB.ID, [counted("actual", ledgerB.Ends, 22850)]],
  ]) {
    const setup = await page.request.post(url + "/api/online?event=" + id, {
      data: { Ops: ops },
    });
    assert.equal(
      setup.status(),
      200,
      ops[0].Kind + ": " + (await setup.text()),
    );
  }
  await go("Events");
  await button(closingFest).click();
  const closeDialog = async (name, reason, note) => {
    await button(name).click();
    const dialog = page.getByRole("dialog", { name, exact: true });
    if (reason)
      await dialog.getByLabel("Reason for reopening").fill(reason);
    if (note)
      await dialog.getByLabel("Closing note (optional)").fill(note);
    await dialog.getByRole("button", { name, exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
  };
  await page.locator(".tabs").getByRole("link", { name: "Closing", exact: true }).click();
  await page.getByText("Current closing checks passed.", { exact: true }).waitFor();
  await button("Record source question").click();
  const question = page.locator("#record");
  await question.getByLabel("Question", { exact: true }).fill("Confirm delivery reference");
  await question.getByLabel("Source reference").fill("Synthetic note 27");
  await submit("record");
  await page.getByRole("listitem").filter({hasText: "Synthetic note 27"}).waitFor();
  await closeDialog("Close event", "", "  Synthetic note agreed with the reviewers  ");
  await page.getByText("It is recorded on the closing page of the general cashbook.").waitFor();
  // The note of the closing comes back with the closed workspace, for the closing report.
  const closedFest = await page.request.post(url + "/api/online?event=" + fest.ID, { data: {} });
  assert.equal((await closedFest.json()).closingNote, "Synthetic note agreed with the reviewers");
  await button("Reopen event").waitFor();
  await go("Overview");
  await closeDialog("Close fiscal year");
  await page
    .getByText("Fiscal year closed · Read only", { exact: true })
    .waitFor();
  await go("Events");
  await button(closingFest).waitFor();
  // An administrator can still add an event to the closed year, closed from
  // the start, so cashbook bookings can be assigned to it.
  await button("Create event").click();
  const lateEvent = page.getByRole("dialog", { name: "Create event", exact: true });
  await lateEvent.getByText("This fiscal year is closed. The event is added closed", { exact: false }).waitFor();
  // One settled outside BONFIRE takes the result of its settlement sheet as
  // its one result, and is deleted again only without it.
  const sheetFest = "Abrechnungsfest " + randomUUID().slice(0, 8);
  await lateEvent.locator("[name=Name]").fill(sheetFest);
  await lateEvent.locator("[name=Starts]").fill("2047-03-01");
  await lateEvent.locator("[name=Ends]").fill("2047-03-01");
  await submit("event");
  await lateEvent.waitFor({ state: "hidden" });
  await page.getByRole("heading", { name: sheetFest, exact: true }).waitFor();
  const sheet = page.locator(".sheet-result");
  await sheet.getByRole("button", { name: "Record result", exact: true }).click();
  const record = page.getByRole("dialog", { name: "Result according to the settlement sheet", exact: true });
  await record.getByLabel("Income in EUR").fill("1234,56");
  await record.getByLabel("Expenses in EUR").fill("234,50");
  await record.getByLabel("Settlement sheet").fill("Synthetic settlement sheet");
  await record.getByLabel("Reason").fill("Settled outside BONFIRE");
  await record.getByRole("button", { name: "Save result", exact: true }).click();
  await record.waitFor({ state: "hidden" });
  await sheet.getByText("Synthetic settlement sheet", { exact: true }).waitFor();
  assert.ok((await page.locator(".kpi").allInnerTexts()).some((text) => text.includes(eur(100006))));
  // Nothing can be assigned to it then, and it cannot be deleted.
  assert.equal(await page.locator(".assigned-bookings").count(), 0);
  assert.equal(await button("Delete event …").count(), 0);
  await button("All events in the fiscal year").click();
  assert.equal(await button("Record event transaction").count(), 0);
  const sheetRow = page.getByRole("listitem").filter({ has: button(sheetFest) });
  await sheetRow.getByText("According to the settlement sheet", { exact: true }).waitFor();
  assert.deepEqual(await sheetRow.locator(".event-figures dd").allTextContents(), [eur(123456), eur(23450), eur(100006)]);
  assert.equal(await sheetRow.getByRole("button", { name: "Delete event …", exact: true }).count(), 0);
  await button(sheetFest).click();
  await sheet.getByRole("button", { name: "Remove", exact: true }).click();
  const removal = page.getByRole("dialog", { name: "Remove the result of the settlement sheet", exact: true });
  await removal.getByLabel("Reason").fill("Recorded for a test");
  await removal.getByRole("button", { name: "Remove result", exact: true }).click();
  await removal.waitFor({ state: "hidden" });
  await sheet.getByRole("button", { name: "Record result", exact: true }).waitFor();
  await page.locator(".assigned-bookings").waitFor();
  await button("All events in the fiscal year").click();
  const sheetID = (await (await page.request.get(url + "/api/events?year=" + yearB)).json()).find((e) => e.Name === sheetFest).ID;
  const removed = await page.request.post(url + "/api/events/delete", { data: { Event: sheetID } });
  assert.equal(removed.status(), 200, await removed.text());
  await button(closingFest).click();
  await page.getByRole("heading", { name: closingFest, exact: true }).waitFor();
  assert.equal(await button("Reopen event").count(), 0);
  // Its closing record gives it its result from its bookings.
  assert.equal(await page.locator(".sheet-result").count(), 0);
  await go("Overview");
  await closeDialog("Reopen fiscal year", "Korrektur im Test");
  await go("Events");
  await button(closingFest).click();
  await closeDialog("Reopen event", "Beleg ergänzen");
  await button("Close event").waitFor();
  await chooseYear(yearA);
  await go("Events");
  const figures = eventRow.locator(".event-figures");
  await figures.waitFor();
  assert.deepEqual(await figures.locator("dt").allTextContents(), [
    "Income",
    "Expenses",
    "Net result",
  ]);
  assert.match(await figures.locator("dd").nth(0).innerText(), /12,34/);
  assert.match(await figures.locator("dd").nth(1).innerText(), /3,34/);
  const listedResult = await figures.locator("dd.deficit").innerText();
  assert.equal(listedResult.replace(/[€\s]/g, "").replace("−", "-"), "-1,00");
  assert.match(await figures.locator("small").innerText(), /10,00/);
  const eventID = await button(eventName).getAttribute("data-space");
  await button(eventName).click();
  await page.getByRole("heading", { name: eventName, exact: true }).waitFor();
  assert.equal(
    await page
      .locator(".kpi")
      .filter({ hasText: "Result so far" })
      .locator("strong")
      .innerText(),
    listedResult,
  );
  await button("All transactions").click();
  await bookingLine(page, eventBooking).waitFor();
  assert.equal(
    await bookingLine(page, booking).count(),
    0,
  );
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  );
  // The books stay at the server. The browser only has a place for receipts
  // photographed without a network, and nothing is in it.
  assert.deepEqual(
    await page.evaluate(async () => {
      const wait = (asked) => new Promise((done, fail) => Object.assign(asked, { onsuccess: () => done(asked.result), onerror: () => fail(asked.error) }));
      const found = [];
      for (const { name } of await indexedDB.databases()) {
        const db = await wait(indexedDB.open(name));
        for (const store of db.objectStoreNames) found.push([name, store, await wait(db.transaction(store).objectStore(store).count())]);
        db.close();
      }
      return found;
    }),
    [["bonfire-receipts", "files", 0], ["bonfire-receipts", "receipts", 0]],
  );
  assert.deepEqual(errors, []);
  const writerName = "fest-" + randomUUID();
  const writerPassword = randomUUID();
  await createUser(admin, {
    Name: writerName,
    Password: writerPassword,
    Role: "Write",
    Event: eventID,
  });
  const restricted = await browser.newContext();
  const writer = await restricted.newPage();
  await writer.goto(url);
  await writer.locator("#login [name=user]").fill(writerName);
  await writer.locator("#login [name=pass]").fill(writerPassword);
  await writer
    .locator("#login button[type=submit], #login button:not([type])")
    .click();
  // Every fiscal year is open to Write. The year the session starts in depends on
  // the date and on other suites, so the writer picks each year itself.
  const writerYear = async (id) => {
    await writer.locator("#sidebar #fiscal-switch summary").click();
    await writer.locator('#fiscal-switch button[data-fiscal="' + id + '"]').click();
    await writer.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
  };
  // Write keeps the books of every workspace, the general cashbook included:
  // the one of 2047 is open again, the one of the event's year is closed.
  await writerYear(yearB);
  await writer
    .locator("nav")
    .getByRole("link", { name: "Cashbook", exact: true })
    .click();
  await writer.getByRole("button", { name: "Record transaction" }).waitFor();
  await writerYear(yearA);
  await writer
    .locator("nav")
    .getByRole("link", { name: "Events", exact: true })
    .click();
  await writer.getByRole("button", { name: eventName, exact: true }).click();
  await writer
    .getByRole("button", { name: "Open event transactions" })
    .click();
  await bookingLine(writer, eventBooking).waitFor();
  await writer
    .getByRole("button", { name: "Record event transaction" })
    .click();
  assert.match(
    await writer.getByRole("dialog").locator(".booking-target").innerText(),
    /Übung Sommerfest · Fiscal year 2046/,
  );
  await restricted.close();
  console.log(
    "PASS Getrennte Kassenbuch- und Veranstaltungsbuchungen, explizite Veranstaltungswahl mit Schreibrecht in allen Arbeitsbereichen, Jahreswechsel, Verbindungsabbruch und mobile Ansicht.",
  );
} finally {
  await browser.close();
}
