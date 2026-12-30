// All sponsors' invoices in one run: who is listed and ticked, one day for all
// of them, one question with the numbers, then one original after the other and
// one PDF to print. What fails ends the run and stays ticked, a lost answer
// counts as what the records say, and Stop ends it after the current one. Every
// name and amount here is invented.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { PDFDocument } from "pdf-lib";
import { chromium } from "./english-browser.mjs";
import { admin, basic, createUser, onlineClient, unusedYears, within } from "./local-api.mjs";

const call = await onlineClient(), base = process.env.BONFIRE_URL, tag = randomUUID().slice(0, 8);
// Long past, so that a document can be dated before a booking.
const [y] = await unusedYears(call, 1700, 1790);
const year = await call("years", { Name: String(y), Starts: y + "-01-01", Ends: y + "-12-31" });
const fair = async (Name) => call("events", { Name: Name + " " + tag, Year: year.ID, Starts: y + "-06-01", Ends: y + "-06-02" });
const op = (Kind, Label, Data, Target = randomUUID()) => ({ ID: randomUUID(), Kind, Target, Base: 0, Data: { Date: y + "-03-01", Label, ...Data } });
const save = (space, ...Ops) => call("online?event=" + space.ID, { Ops });
const records = (space) => call("online?event=" + space.ID, {});
const originals = async (space) => (await records(space)).entries.filter((r) => r.Kind === "original").sort((a, b) => a.Data.Number - b.Data.Number);
const contact = (Label, Address = "Yard 3\n1111 Exampleton") => op("contact", Label + " " + tag, { Address });
const alder = contact("Alder Bakery"), birch = contact("Birch Garage"), cedar = contact("Cedar Inn", ""), dogwood = contact("Dogwood Metals"), elm = contact("Elm Paints");
const claim = (who, Label, Amount, Fields = {}, more = {}) => op("sponsorship", Label, { Amount, ...(who && { Contact: who.Target }), Fields: { pledge: "Zugesagt", ...Fields }, ...more });
const paid = (of, Amount, day = "-04-02") => op("payment", of.Data.Label, { Amount, Method: "Überweisung", Reference: of.Target, Date: y + day });

const spring = await fair("Spring fair");
const banner = claim(alder, "Banner", 25000), poster = claim(birch, "Poster", 40000, { pledge: "Offen" }), leaflet = claim(cedar, "Leaflet", 10000), tent = claim(dogwood, "Tent", 15000),
  nobody = claim(null, "Without a sponsor", 5000), gone = claim(elm, "Withdrawn", 7000, { pledge: "Zurückgezogen" }), whole = claim(elm, "Paid in full", 8000), cash = claim(elm, "In cash", 9000, { settlement: "cash" });
const organization = op("organization", "Synthetic fire brigade", {
  Address: "Practice lane 1\n1111 Practice town",
  Fields: { holder: "Synthetic fire brigade", bank: "Practice bank", IBAN: "AT611904300234573201", place: "Practice town", legal: "Synthetic tax note" },
}, "organization");
await save(spring, organization, alder, birch, cedar, dogwood, elm);
await save(spring, banner, poster, leaflet, tent, nobody, gone, whole, cash);
await save(spring, paid(tent, 5000), paid(whole, 8000), paid(cash, 9000, "-04-03"));

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined }), errors = [];
const plain = (text) => text.replace(/[\s\u00a0]+/g, " ").trim();
async function open(space, { phone = false, account = admin } = {}) {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 1000 }, isMobile: phone, hasTouch: phone });
  assert.equal((await context.request.post(base + "/api/login", { headers: { Authorization: account } })).status(), 200);
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(base + "/#Dokumente/" + year.ID + "/" + space.ID);
  await page.locator("#doc-actions button, #doc-fields p").first().waitFor();
  const form = page.locator("#documents"), actions = page.locator("#doc-actions"), turn = page.locator("#proof-turn"), count = page.locator("#run-count");
  const at = {
    context, page, form, actions, turn, count,
    settled: () => page.waitForFunction(() => document.querySelector("article h1") && !document.querySelector('article[aria-busy="true"]')),
    box: (of) => form.locator('[name="invoices"][value="' + of.Target + '"]'),
    rows: async () => (await form.locator(".doc-run .assign-row").allInnerTexts()).map(plain),
    says: async () => plain(await count.innerText()),
    told: async () => plain(await actions.innerText()),
    press: (name) => actions.getByRole("button", { name, exact: true }).click(),
    // Each invoice is drawn before the question comes.
    check: async (name) => {
      await at.press(name);
      await at.settled();
    },
    // The sheet shows whose invoice it is, once it is drawn.
    shows: async (who, place) => {
      await page.frameLocator("#proof-sheet iframe").getByText(who.Data.Label).first().waitFor();
      if (place) assert.equal(plain(await turn.innerText()), place);
    },
    notice: (text) => page.locator("#notice").filter({ hasText: text }).waitFor(),
    // The file that follows a click: its name and what each page says.
    file: async (click) => {
      const wait = page.waitForEvent("download", { timeout: 40000 });
      await click();
      const file = await wait.catch(async (cause) => { throw Error("No file: " + (await page.locator("#notice").innerText()), { cause }); });
      return { name: file.suggestedFilename(), ...(await read(await readFile(await file.path()))) };
    },
    fits: async (what) => {
      const report = await new AxeBuilder({ page }).include("article").exclude("#proof-sheet").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((node) => node.target) })), [], what);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), what + " is wider than the screen");
    },
  };
  return at;
}
async function read(bytes) {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs"), task = getDocument({ data: new Uint8Array(bytes), verbosity: 0 }), pdf = await task.promise, pages = [];
  for (let n = 1; n <= pdf.numPages; n++) pages.push(plain((await (await pdf.getPage(n)).getTextContent()).items.map((item) => item.str).join(" ")));
  await task.destroy();
  return { pages, duplex: String((await PDFDocument.load(bytes)).catalog.getViewerPreferences()?.getDuplex()) };
}
// What the page sends to issue an original, let through or not.
const issuing = (route) => route.request().postDataJSON()?.Ops?.some((one) => one.Kind === "original");
const saves = "**/api/online?event=*";

try {
  // Who gets one by transfer: neither the withdrawn pledge nor what is paid or
  // comes in cash. What lacks something cannot be ticked and says what.
  const at = await open(spring), { page, form, actions, turn, box } = at;
  assert.equal(await form.locator('[name="sponsorship"]').inputValue(), "several");
  assert.equal(await at.says(), "3 of 5 sponsors · € 800,00");
  assert.deepEqual(await at.rows(), [
    "Alder Bakery " + tag + " € 250,00 Banner",
    "Birch Garage " + tag + " € 400,00 Poster · Pledge open",
    "Cedar Inn " + tag + " € 100,00 Leaflet · Address missing",
    "Dogwood Metals " + tag + " € 150,00 Tent · € 50,00 already paid",
    "Without a sponsor € 50,00 No contact chosen",
  ]);
  assert.deepEqual([await box(nobody).isDisabled(), await box(leaflet).isDisabled(), await box(leaflet).isChecked(), await box(poster).isChecked()], [true, true, false, true]);
  await at.shows(alder, "1 of 3");
  await at.fits("the list");

  // Every one of them can be looked at, and the one just ticked is shown.
  await turn.getByRole("button", { name: "Previous document" }).click();
  await at.shows(dogwood, "3 of 3");
  await turn.getByRole("button", { name: "Next document" }).click();
  await at.shows(alder, "1 of 3");
  await box(poster).uncheck();
  assert.equal(await at.says(), "2 of 5 sponsors · € 400,00");
  await box(poster).check();
  await at.shows(birch, "2 of 3");
  await form.getByRole("button", { name: "None", exact: true }).click();
  assert.equal(await at.says(), "0 of 5 sponsors · € 0,00");
  assert.equal(await at.told(), "Issue original Tick at least one.");
  await page.locator("#proof-note").getByText("Nothing to preview yet.").waitFor();
  assert.ok(await turn.isHidden() && (await actions.getByRole("button", { name: "Issue original" }).isDisabled()));
  await form.getByRole("button", { name: "All", exact: true }).click();
  assert.equal(await at.says(), "3 of 5 sponsors · € 800,00");
  // Ticks outlast another document, one sponsorship and the other way to pay.
  await box(tent).uncheck();
  await form.locator(".doc-tile", { hasText: "Thank-you letter" }).click();
  await form.locator(".doc-tile", { hasText: "Sponsorship invoice" }).click();
  await form.locator('[name="sponsorship"]').selectOption(tent.Target);
  await at.shows(dogwood);
  assert.ok(await turn.isHidden());
  await actions.getByRole("button", { name: "Draft as PDF" }).waitFor();
  await form.locator('[name="sponsorship"]').selectOption("several");
  await form.locator('[name="method"]').selectOption("cash");
  assert.equal(await at.says(), "3 of 3 payments · € 220,00");
  await form.locator('[name="method"]').selectOption("transfer");
  assert.equal(await at.says(), "2 of 5 sponsors · € 650,00");
  await box(tent).check();

  // One day for all of them, checked with each before the first is issued.
  const day = form.locator('[name="issueDate"]'), today = await day.inputValue();
  await day.fill(y + "-01-05");
  await actions.getByText("Alder Bakery " + tag + " · The document date cannot be earlier than its booking.").waitFor();
  assert.ok(await actions.getByRole("button", { name: "Issue 3 originals" }).isDisabled());
  await day.fill(Number(today.slice(0, 4)) + 1 + "-12-31");
  await actions.getByText("The document date cannot be in the future.").waitFor();
  await day.fill(today);
  await at.check("Issue 3 originals");
  const first = (await records(spring)).nextNumber, question = "Issue 3 originals? No. " + first + " to " + (first + 2) + " Together € 800,00. After that there is one PDF to print, with one invoice per sponsor. Issued invoices can only be corrected. Yes, issue 3 Cancel";
  assert.equal(await at.told(), question);
  await at.fits("the question");
  await at.press("Cancel");
  assert.equal(await at.told(), "Issue 3 originals The originals receive receipt numbers " + first + " to " + (first + 2) + " and are archived. After that they can only be corrected.");

  // One unticked while the others are being checked: they are asked about with a click of their own.
  await page.evaluate((id) => {
    for (const what of ['[data-act="docConfirm"]', '[name="invoices"][value="' + id + '"]']) document.querySelector(what).click();
  }, tent.Target);
  await at.settled();
  assert.match(await at.told(), /^Issue 2 originals The originals receive receipt numbers /);
  await box(tent).check();

  // An address that does not fit its window shows before the question.
  const long = { ...birch, ID: randomUUID(), Base: 1, Data: { ...birch.Data, Address: Array.from({ length: 12 }, (_, i) => "Line " + i).join("\n"), Note: "Many lines" } };
  await save(spring, long);
  await page.reload();
  await at.shows(alder, "1 of 3");
  await at.check("Issue 3 originals");
  await actions.getByText("Birch Garage " + tag + " · The recipient address exceeds the address window. Check its length and line breaks.").waitFor();
  assert.ok(await actions.getByRole("button", { name: "Issue 3 originals" }).isDisabled());
  await actions.getByRole("button", { name: "Open contacts" }).waitFor();
  await save(spring, { ...birch, ID: randomUUID(), Base: 2, Data: { ...birch.Data, Note: "As before" } });
  await page.reload();
  await at.shows(alder, "1 of 3");

  // Someone corrected an address since the question: it comes again.
  await at.check("Issue 3 originals");
  await save(spring, { ...birch, ID: randomUUID(), Base: 3, Data: { ...birch.Data, Address: "Yard 4\n1111 Exampleton", Note: "Moved" } });
  await at.press("Yes, issue 3");
  await at.notice("The details of this document have changed. Check them and confirm again.");
  await at.settled();
  assert.equal(await at.told(), question);
  assert.deepEqual(await originals(spring), []);
  const made = await at.file(() => at.press("Yes, issue 3"));
  assert.equal(made.name, "Invoices_Spring-fair-" + tag + "_" + first + "-" + (first + 2) + ".pdf");
  assert.equal(made.duplex, "Simplex");
  assert.deepEqual(made.pages.map((text, i) => [text.includes([alder, birch, dogwood][i].Data.Label), text.includes(String(first + i)), text.includes("Yard 4")]), [[true, true, false], [true, true, true], [true, true, false]]);
  await at.settled();
  assert.deepEqual((await originals(spring)).map((r) => [r.Data.Number, r.Data.Reference, r.Data.Date]), [banner, poster, tent].map((of, i) => [first + i, of.Target, today]));
  assert.equal(await at.told(), "3 originals were issued: No. " + first + " to " + (first + 2) + ". Download PDF (3 invoices) Issue original First add what the list says is missing.");
  assert.equal(await at.says(), "0 of 2 sponsors · € 0,00");
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "Download PDF (3 invoices)");
  await at.fits("the result");

  // Handed out once more, which is noted for each of them, and one corrected
  // since as it is in force.
  const noted = page.waitForRequest((request) => request.postDataJSON()?.Prints?.length === 3);
  const again = await at.file(() => at.press("Download PDF (3 invoices)"));
  await within(noted, "the three prints are not noted");
  assert.deepEqual([again.name, again.pages], [made.name, made.pages]);
  await page.locator(".originals tbody tr", { hasText: "Alder Bakery" }).getByRole("button", { name: "Correct" }).click();
  await page.getByRole("dialog").getByLabel("Reason").fill("Wrong wording");
  await at.file(() => page.getByRole("dialog").locator("button:not([type=button])").click());
  await at.settled();
  const current = await at.file(() => at.press("Download PDF (3 invoices)"));
  assert.equal(current.name, "Invoices_Spring-fair-" + tag + "_" + (first + 1) + "-" + (first + 3) + ".pdf");
  assert.deepEqual([current.pages[0].includes(String(first + 3)), current.pages[0].includes("Alder Bakery"), current.pages.slice(1)], [true, true, made.pages.slice(1)]);

  // What lacks an address leads to its contact, and Back to the run. With an
  // address it is ticked, and the last one left is a run of one.
  await form.getByRole("button", { name: "Address missing" }).click();
  await page.locator("#contact-who h2").getByText(cedar.Data.Label).waitFor();
  await page.locator("#contact-detail").getByRole("button", { name: "Edit" }).click();
  for (const [name, text] of [["street", "Yard 5"], ["zip", "1111"], ["town", "Exampleton"]]) await page.locator("#entry-dialog [name=field_" + name + "]").fill(text);
  await page.locator("#entry-dialog [name=Note]").fill("Address found");
  await page.locator("#entry-dialog #record button:not([type=button])").click();
  await page.locator("#entry-dialog").waitFor({ state: "hidden" });
  await page.goBack();
  await box(leaflet).waitFor();
  assert.equal(await at.says(), "1 of 2 sponsors · € 100,00");
  await at.check("Issue original");
  assert.match(await at.told(), new RegExp("Issue original no\\. " + (first + 4) + "\\? € 100,00\\. An issued invoice can only be corrected\\. Yes, issue Cancel$"));
  const one = await at.file(() => at.press("Yes, issue"));
  assert.deepEqual([one.name.endsWith("-" + (first + 4) + ".pdf"), one.pages.length, one.pages[0].includes("Yard 5")], [true, 1, true]);
  await at.settled();
  assert.match(await at.told(), new RegExp("^1 original was issued: No\\. " + (first + 4) + "\\. Download PDF Issue original"));
  // Payments received get the invoice that confirms them, unless their
  // sponsorship has its invoice already.
  await form.locator('[name="method"]').selectOption("cash");
  assert.equal(await at.says(), "2 of 2 payments · € 170,00");
  await at.check("Issue 2 originals");
  const confirmed = await at.file(() => at.press("Yes, issue 2"));
  assert.deepEqual(confirmed.pages.map((text) => [text.includes("per Überweisung erhalten"), text.includes("Wir ersuchen um Überweisung")]), [[true, false], [true, false]]);
  await at.settled();
  await actions.getByText("2 originals were issued").waitFor();
  await form.getByText("No payment is waiting for its invoice.").waitFor();
  await at.context.close();

  // A refusal ends the run: what was issued comes as its PDF, the others stay
  // ticked and are issued by the next click.
  const autumn = await fair("Autumn fair"), four = [alder, birch, cedar, dogwood].map((who, i) => claim(who, "Stand " + (i + 1), 10000));
  await save(autumn, ...four);
  const next = await open(autumn), begin = (await records(autumn)).nextNumber;
  let sent = 0;
  const saving = async (each) => {
    sent = 0;
    await next.page.unroute(saves);
    await next.page.route(saves, (route) => (issuing(route) ? each(route, ++sent) : route.continue()));
  };
  await saving((route, n) => (n === 2 ? route.fulfill({ status: 503, json: { message: "The renderer is busy. Try again shortly.", code: "unchanged" } }) : route.continue()));
  await next.check("Issue 4 originals");
  const part = await next.file(() => next.press("Yes, issue 4"));
  assert.deepEqual([part.name.endsWith("-" + begin + ".pdf"), part.pages.length], [true, 1]);
  await next.notice("Birch Garage " + tag + " · The renderer is busy. Try again shortly.");
  await next.settled();
  assert.equal(sent, 2);
  assert.equal(await next.told(), "1 original was issued: No. " + begin + ". The others are still ticked. Download PDF Issue 3 originals The originals receive receipt numbers " + (begin + 1) + " to " + (begin + 3) + " and are archived. After that they can only be corrected.");

  // Where only the answer was lost the records tell, and the run goes on; all
  // in the language they were checked in, whichever is chosen meanwhile.
  await saving(async (route, n) => {
    if (n < 3) await next.page.locator("#language-mode").click();
    if (n !== 2) return route.continue();
    await route.fetch();
    await route.abort();
  });
  await next.check("Issue 3 originals");
  const rest = await next.file(() => next.press("Yes, issue 3"));
  await next.settled();
  assert.deepEqual([rest.name, rest.pages.length, sent], ["Invoices_Autumn-fair-" + tag + "_" + (begin + 1) + "-" + (begin + 3) + ".pdf", 3, 3]);
  assert.deepEqual((await originals(autumn)).map((r) => [r.Data.Number, r.Data.Reference, JSON.parse(r.Data.Note).language]), four.map((of, i) => [begin + i, of.Target, "en"]));
  assert.equal(await next.told(), "3 originals were issued: No. " + (begin + 1) + " to " + (begin + 3) + ". Download PDF (3 invoices)");
  await next.form.getByText("No sponsorship is waiting for its invoice.").waitFor();
  await next.context.close();

  // On a phone: Stop ends the run after the one being issued.
  const winter = await fair("Winter fair"), three = [alder, birch, cedar].map((who, i) => claim(who, "Booth " + (i + 1), 10000));
  await save(winter, ...three);
  const phone = await open(winter, { phone: true }), stop = phone.actions.getByRole("button", { name: "Stop after this one" }), start = (await records(winter)).nextNumber;
  await phone.fits("the list on a phone");
  await phone.check("Issue 3 originals");
  await phone.fits("the question on a phone");
  await phone.page.route(saves, async (route) => {
    if (!issuing(route)) return route.continue();
    assert.equal(await phone.told(), "Issuing original 1 of 3 … Alder Bakery " + tag + " Stop after this one");
    assert.ok(await phone.box(three[1]).evaluate((box) => !!box.closest("[inert]")));
    // The second click of a double click on "Yes" stops nothing.
    await stop.dispatchEvent("click", { detail: 2 });
    assert.ok(await stop.isEnabled());
    await stop.click();
    await phone.actions.getByRole("button", { name: "Stopping after this one …" }).waitFor();
    await route.continue();
  });
  const stopped = await phone.file(() => phone.press("Yes, issue 3"));
  await phone.settled();
  assert.deepEqual([stopped.pages.length, (await originals(winter)).length, plain(await phone.page.locator("#notice").innerText())], [1, 1, ""]);
  assert.match(await phone.told(), new RegExp("^1 original was issued: No\\. " + start + "\\. The others are still ticked\\. Download PDF Issue 2 originals"));
  await phone.page.unroute(saves);

  // Another account issued one since the question.
  const writer = "run-writer-" + tag, reader = "run-reader-" + tag, password = randomUUID();
  await createUser(admin, { Name: writer, Password: password, Role: "Write", Event: winter.ID });
  await createUser(admin, { Name: reader, Password: password, Role: "Read", Event: winter.ID });
  const other = await onlineClient(basic(writer, password)), winterPath = "online?event=" + winter.ID;
  await phone.check("Issue 2 originals");
  await other(winterPath, { Ops: [{ ID: randomUUID(), Kind: "original", Target: "original:" + three[1].Target, Base: 0, Data: {
    Label: "Issue original", Date: today, Number: (await other(winterPath, {})).nextNumber, Reference: three[1].Target, Fields: {}, Note: JSON.stringify({ profile: "invoice_transfer_a4", language: "en", date: today }),
  } }] });
  await phone.press("Yes, issue 2");
  await phone.notice("Birch Garage " + tag + " · An original has been issued for this booking in the meantime.");
  await phone.settled();
  assert.deepEqual([await phone.rows(), (await originals(winter)).length], [["Cedar Inn " + tag + " € 100,00 Booth 3"], 2]);
  await phone.context.close();

  // Reading access sees one sponsorship at a time, as before.
  await save(winter, paid(three[0], 10000), paid(three[2], 10000));
  const reading = await open(winter, { account: basic(reader, password) });
  assert.deepEqual(await reading.form.locator('[name="sponsorship"] option').evaluateAll((options) => options.map((one) => one.value).includes("several")), false);
  assert.equal(await reading.form.locator(".doc-run").count(), 0);
  // Several letters can be looked through before they are printed.
  await reading.form.locator(".doc-tile", { hasText: "Thank-you letter" }).click();
  for (const who of [three[0], three[2]]) await reading.form.locator('[name="recipients"][value="' + who.Target + '"]').check();
  await reading.shows(cedar, "2 of 2");
  await reading.turn.getByRole("button", { name: "Next document" }).click();
  await reading.shows(alder, "1 of 2");
  await reading.context.close();
} finally {
  await browser.close();
}
assert.deepEqual(errors, []);
console.log("PASS invoice run");
