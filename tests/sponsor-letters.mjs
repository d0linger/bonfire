// Asking last year's sponsors again by letter: who is listed and ticked, what
// a letter says, one PDF and one Word file for all of them, the wording that
// can be changed, and the ways in and out. Every name and amount here is
// invented.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { strFromU8, unzipSync } from "fflate";
import { chromium } from "./english-browser.mjs";
import { admin, basic, createUser, onlineClient, unusedYears } from "./local-api.mjs";

const call = await onlineClient(), base = process.env.BONFIRE_URL, tag = randomUUID().slice(0, 8);
// Word files carry the time they were made, which has to lie before 2100. The first year has no sponsors at all.
const [B, E, L] = await unusedYears(call, 2050, 2095, 3);
const yearOf = async (y) => {
  const year = await call("years", { Name: "Asking " + y, Starts: y + "-01-01", Ends: y + "-12-31" });
  return { year, ledger: (await call("events?year=" + year.ID)).find((e) => e.General) };
};
await yearOf(B);
const earlier = await yearOf(E), later = await yearOf(L), name = "Asking fete " + tag;
const op = (Kind, Label, Data = {}, Target = randomUUID()) => ({ ID: randomUUID(), Kind, Target, Base: 0, Data: { Date: E + "-03-01", Label, ...Data } });
const save = (space, ...Ops) => call("online?event=" + space.ID, { Ops });
const contact = (Label, Data = { Address: "Yard 3\n1111 Exampleton" }) => op("contact", Label + " " + tag, Data);
const alder = contact("Alder Bakery"), birch = contact("Birch Garage"), cedar = contact("Cedar Inn", {}), dogwood = contact("Dogwood Metals"), elm = contact("Elm Paints"),
  fir = contact("Fir Timber", { Address: "Yard 9\n1111 Exampleton", Fields: { salutation: "Liebe Frau Muster!" } });
const claim = (who, Label, Amount, Fields = {}) => op("sponsorship", Label, { Amount, Contact: who.Target, Fields: { pledge: "Zugesagt", claimType: "sponsor", ...Fields } });
const paid = (of, Amount = of.Data.Amount) => op("payment", of.Data.Label, { Amount, Method: "Überweisung", Reference: of.Target, Date: E + "-04-02" });

const source = await call("events", { Year: earlier.year.ID, Name: name, Starts: E + "-06-20", Ends: E + "-06-21" });
await save(earlier.ledger, op("organization", "Synthetic fire brigade", { Address: "Practice lane 1\n1111 Practice town", Fields: { place: "Practice town", purpose: "Synthetic purpose." } }, "organization"), alder, birch, cedar, dogwood, elm, fir);
const banner = claim(alder, "Banner", 25000), leaflet = claim(alder, "Leaflet", 5000), poster = claim(birch, "Poster", 40000), tent = claim(cedar, "Tent", 15000),
  stage = claim(dogwood, "Stage", 9000), pledged = claim(elm, "Pledged only", 7000), tyres = claim(birch, "Tyres", 6000, { claimType: "invoice" });
await save(source, banner, leaflet, poster, tent, stage, pledged, tyres);
// Of the poster only a part came in.
await save(source, paid(banner), paid(leaflet), paid(poster, 30000), paid(tent), paid(stage), paid(tyres));
const board = claim(fir, "Yearly board", 12000);
await save(earlier.ledger, board, paid(board));
const next = { ID: await call("manage", { Action: "copy", Target: name, Start: L + "-06-19", End: L + "-06-20", Year: later.year.ID, CopyKinds: ["wallet"] }, 200, { "X-Bonfire-Event": source.ID }) };
// Dogwood has agreed for this year already.
await save(next, op("sponsorship", "Stage", { Date: L + "-01-05", Amount: 9000, Contact: dogwood.Target, Fields: { pledge: "Zugesagt", claimType: "sponsor", renews: source.ID + "/" + stage.Target } }));

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined }), errors = [];
const plain = (text) => text.replace(/[\s\u00a0]+/g, " ").trim();
async function open(space, { phone = false, account = admin, year = later.year.ID, now = "" } = {}) {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 1000 }, isMobile: phone, hasTouch: phone });
  assert.equal((await context.request.post(base + "/api/login", { headers: { Authorization: account } })).status(), 200);
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on("pageerror", (error) => errors.push(error.message));
  if (now) await page.clock.setFixedTime(now);
  await page.goto(base + "/#Dokumente/" + year + "/" + space.ID);
  await page.locator("article h1").waitFor();
  const form = page.locator("#documents"), actions = page.locator("#doc-actions"), count = page.locator("#run-count"), sheet = page.frameLocator("#proof-sheet iframe");
  return {
    context, page, form, actions, count, sheet, turn: page.locator("#proof-turn"),
    tile: form.locator(".doc-tile", { hasText: "Ask sponsors" }),
    box: (of) => form.locator('[name="asked"][value="' + of.Target + '"]'),
    rows: async () => (await form.locator(".doc-run .assign-row").allInnerTexts()).map((text) => plain(text).replaceAll(" " + tag, "")),
    says: async (text) => count.filter({ hasText: text }).waitFor(),
    shows: async (text) => sheet.getByText(text).first().waitFor(),
    // The file that follows a click.
    file: async (button) => {
      const wait = page.waitForEvent("download", { timeout: 40000 });
      await actions.getByRole("button", { name: button, exact: true }).click();
      const file = await wait.catch(async (cause) => { throw Error("No file: " + (await page.locator("#notice").innerText()), { cause }); });
      return { name: file.suggestedFilename(), bytes: new Uint8Array(await readFile(await file.path())) };
    },
    fits: async (what) => {
      const report = await new AxeBuilder({ page }).include("article").exclude("#proof-sheet").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((node) => node.target) })), [], what);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), what + " is wider than the screen");
    },
  };
}
async function pagesOf(data) {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs"), task = getDocument({ data, verbosity: 0 }), pdf = await task.promise, pages = [];
  for (let n = 1; n <= pdf.numPages; n++) pages.push(plain((await (await pdf.getPage(n)).getTextContent()).items.map((item) => item.str).join(" ")));
  await task.destroy();
  return pages;
}
// What each letter of a Word file says, a space between its paragraphs. Each is a section of its own.
const lettersOf = (bytes) => strFromU8(unzipSync(bytes)["word/document.xml"]).split("</w:sectPr>").slice(0, -1).map((letter) =>
  plain(letter.split("</w:p>").map((part) => [...part.matchAll(/<w:t(?: [^>]*)?>([^<]*)</g)].map(([, text]) => text).join("")).join(" ")));

try {
  // The event's sponsors of last year, and whom a letter cannot ask. Dogwood
  // is not among them, nor what Birch paid for goods.
  const at = await open(next), { page, form, actions, turn, box, tile } = at;
  assert.ok(await actions.getByRole("button").first().isVisible() && !(await tile.locator("input").isChecked()), "the page opens on another document");
  await tile.click();
  await at.says("3 of 4");
  assert.deepEqual(await at.rows(), [
    "Alder Bakery · Banner, Leaflet € 300,00",
    "Birch Garage · Poster € 300,00",
    "Cedar Inn · Tent € 150,00 Address missing",
    "Elm Paints Nothing was paid",
  ]);
  assert.deepEqual([await box(elm).isDisabled(), await box(elm).isChecked(), await box(cedar).isChecked()], [true, false, true]);
  await at.shows("Alder Bakery " + tag);
  assert.equal(plain(await turn.innerText()), "1 of 3");
  await at.fits("the list");

  // One file with a letter each. What it says of a sponsor is what was paid.
  const until = await form.locator('[name="until"]').inputValue();
  assert.ok(until > new Date().toISOString().slice(0, 10));
  const pdf = await at.file("3 letters as one PDF"), pages = await pagesOf(pdf.bytes);
  assert.match(pdf.name, new RegExp("^Ask-sponsors_Asking-fete-" + tag + "_[\\d-]+\\.pdf$"));
  assert.equal(pages.length, 3);
  assert.match(pages[0], new RegExp("Alder Bakery " + tag + " Yard 3 1111 Exampleton .*" + name + ": Dürfen wir wieder auf Sie zählen\\? Sehr geehrte Damen und Herren,"));
  assert.ok(pages[0].includes("im Jahr " + E + " haben Sie unsere Veranstaltung „" + name + "“ mit € 300,00 unterstützt (Banner, Leaflet)."), pages[0]);
  assert.ok(pages[0].includes("Am 19. und 20. Juni " + L + " feiern wir wieder. Synthetic purpose."), pages[0]);
  assert.match(pages[0], /Mit freundlichen Grüßen Kommandant Kassier Antwort an Synthetic fire brigade, Practice lane 1, 1111 Practice town/);
  assert.ok(pages[1].includes("mit € 300,00 unterstützt (Poster)") && !pages[1].includes("Tyres"), pages[1]);
  assert.match(pages[2], new RegExp("Cedar Inn " + tag + " Practice town, "));
  // The Word file holds the same three, each with its own slip.
  const word = await at.file("Download Word"), letters = lettersOf(word.bytes), asked = [[alder, "Banner, Leaflet", "€ 300,00"], [birch, "Poster", "€ 300,00"], [cedar, "Tent", "€ 150,00"]];
  assert.match(word.name, /\.docx$/);
  assert.equal(letters.length, asked.length);
  for (const [i, [who, gifts, sum]] of asked.entries()) {
    for (const says of [who.Data.Label, "mit " + sum + " unterstützt (" + gifts + ").", "Antwort an Synthetic fire brigade", "Wie " + E + ": " + gifts + ", " + sum]) assert.ok(letters[i].includes(says), says + " / " + letters[i]);
    for (const [other] of asked) assert.equal(letters[i].includes(other.Data.Label), other === who, letters[i]);
  }

  // Unticked ones get none. The one ticked last is shown.
  await box(birch).uncheck();
  await at.says("2 of 4");
  assert.equal((await pagesOf((await at.file("2 letters as one PDF")).bytes)).length, 2);
  await box(birch).check();
  await at.shows("Birch Garage " + tag);
  assert.equal(plain(await turn.innerText()), "2 of 3");
  await form.getByRole("button", { name: "None", exact: true }).click();
  await at.says("0 of 4");
  await page.locator("#proof-note").getByText("Choose at least one recipient.").waitFor();
  assert.ok(await actions.getByRole("button", { name: "Download PDF" }).isDisabled() && (await turn.isHidden()));
  await box(alder).check();
  assert.match((await at.file("Download PDF")).name, new RegExp("^Ask-sponsors_Alder-Bakery-" + tag));
  await form.getByRole("button", { name: "None", exact: true }).click();
  await form.getByRole("button", { name: "All", exact: true }).click();
  await at.says("3 of 4");

  // The day to answer by: one's own, none, and not one that is over.
  await form.locator('[name="until"]').fill(L + "-02-03");
  await at.shows("Bitte geben Sie uns bis 03. Februar " + L + " Bescheid.");
  await form.locator('[name="until"]').fill("");
  await at.shows("Bitte geben Sie uns Bescheid.");
  await form.locator('[name="until"]').fill("2020-01-01");
  await page.locator("#proof-note").getByText("The day to reply by is in the past.").waitFor();
  assert.ok(await actions.getByRole("button", { name: "3 letters as one PDF" }).isDisabled());
  // The choices outlast another document.
  await form.locator('[name="until"]').fill(until);
  await box(cedar).uncheck();
  await form.locator(".doc-tile", { hasText: "Thank-you letter" }).click();
  await tile.click();
  await at.says("2 of 4");

  // The wording is changed on the templates page and stands once approved.
  await page.goto(base + "/#Vorlagen/" + later.year.ID + "/" + next.ID);
  await page.locator('[data-template="sponsor_request_a4"]').click();
  const editor = page.locator("#template"), proof = page.frameLocator("#proof-sheet iframe");
  await proof.getByText("Muster GmbH").first().waitFor();
  await editor.locator('[name="Note"]').fill("Synthetic new tent.");
  await editor.getByLabel(/^Signatures, separated by commas/).fill("Chair, Treasurer, Secretary");
  await proof.getByText("Synthetic new tent.").waitFor();
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await page.locator(".doc-editor-head .st").filter({ hasText: "Customized · Version 1" }).waitFor();
  await page.goto(base + "/#Dokumente/" + later.year.ID + "/" + next.ID);
  await tile.click();
  await at.shows(/Synthetic new tent\. Bitte geben Sie uns bis/);
  await at.shows("Secretary");
  assert.equal(await at.sheet.getByText("Synthetic purpose.").count(), 0);

  // A contact without an address is one click away, last year's sponsors too.
  await form.getByRole("button", { name: "Address missing" }).click();
  await page.locator("#contact-detail h2").filter({ hasText: "Cedar Inn " + tag }).waitFor();
  await page.goBack();
  // Who was left out stays left out.
  await at.says("2 of 4");
  await actions.getByRole("button", { name: "Go to last year's sponsors" }).click();
  const shortcut = page.locator("#renewals").getByRole("button", { name: "Ask by letter" });
  await shortcut.waitFor();
  // From there the letter is chosen, whatever document was before.
  await page.goBack();
  const thanks = form.locator(".doc-tile", { hasText: "Thank-you letter" });
  await thanks.click();
  await thanks.locator("input:checked").waitFor({ state: "attached" });
  await page.goForward();
  await shortcut.click();
  await at.says("2 of 4");
  assert.ok(await tile.locator("input").isChecked());
  // Whoever was left out stays left out with the contact it is merged into, until that one is ticked again.
  await page.goto(base + "/#Kontakte/" + later.year.ID + "/" + next.ID);
  await page.locator('[data-contact="' + cedar.Target + '"]').click();
  const who = page.locator("#contact-who"), merging = page.locator("dialog[open]:not(.confirm-step)");
  await who.locator(".menu > summary").click();
  await who.getByRole("button", { name: "Merge" }).click();
  await merging.getByLabel("Contact to keep").selectOption(alder.Target);
  await merging.getByLabel("Reason").fill("Entered twice");
  await merging.getByRole("button", { name: "Merge contact" }).click();
  await page.locator(".confirm-step").getByRole("button", { name: "Merge contact" }).click();
  await who.getByRole("heading", { name: alder.Data.Label }).waitFor();
  await page.goto(base + "/#Dokumente/" + later.year.ID + "/" + next.ID);
  await at.says("1 of 3");
  assert.deepEqual((await at.rows()).slice(0, 2), ["Alder Bakery · Banner, Tent, Leaflet € 450,00", "Birch Garage · Poster € 300,00"]);
  assert.deepEqual([await box(alder).isChecked(), await box(birch).isChecked()], [false, true]);
  await box(alder).check();
  await at.says("2 of 3");
  await at.context.close();

  // The cashbook asks its own sponsors, for an event of this year or for none.
  // The day to answer by follows the event, until one is chosen by hand.
  const book = await open(later.ledger, { phone: true, now: L + "-05-25T10:00:00Z" });
  let fail = true;
  await book.page.route("**/api/events/renewals?*", (route) => (fail ? route.abort() : route.continue()));
  await book.tile.click();
  await book.form.getByText("Last year's sponsors could not be loaded.").waitFor();
  fail = false;
  await book.form.getByRole("button", { name: "Try again" }).click();
  await book.says("1 of 1");
  assert.deepEqual(await book.rows(), ["Fir Timber · Yearly board € 120,00"]);
  await book.fits("the list on a phone");
  await book.shows("Liebe Frau Muster!");
  await book.shows(/^Im vergangenen Jahr haben Sie uns mit/);
  await book.shows(/^Auch diesmal bitten wir Sie um Ihre Unterstützung\./);
  const occasion = book.form.locator('[name="occasion"]'), answer = book.form.locator('[name="until"]');
  assert.equal(await answer.inputValue(), L + "-06-22");
  await occasion.selectOption({ label: name });
  await book.shows(name + ": Dürfen wir wieder auf Sie zählen?");
  await book.shows("Bitte geben Sie uns bis 18. Juni " + L + " Bescheid.");
  await book.shows("Wie im Vorjahr: Yearly board, € 120,00");
  assert.equal(await answer.inputValue(), L + "-06-18");
  await answer.fill(L + "-06-10");
  await occasion.selectOption("");
  await book.shows("Bitte geben Sie uns bis 10. Juni " + L + " Bescheid.");
  assert.equal(await answer.inputValue(), L + "-06-10");
  await book.context.close();

  // Who had no sponsors last year is told so, and who only reads is not asked.
  const first = await open(earlier.ledger, { year: earlier.year.ID });
  await first.tile.click();
  await first.form.getByText("No sponsors were recorded last year.").waitFor();
  assert.equal(plain(await first.actions.innerText()), "");
  await first.page.locator("#proof-note").getByText("Nothing to preview yet.").waitFor();
  await first.context.close();
  const reader = "ask-reader-" + tag, password = randomUUID() + "-Aa1!";
  await createUser(admin, { Name: reader, Password: password, Role: "Read", Event: next.ID });
  const looking = await open(next, { account: basic(reader, password) });
  await looking.form.locator(".doc-tile", { hasText: "Thank-you letter" }).waitFor();
  assert.equal(await looking.tile.count(), 0);
  await looking.context.close();
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
console.log("sponsor letters ok");
