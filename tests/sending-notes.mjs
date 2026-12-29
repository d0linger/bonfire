// Each issued original says whether it went out: by email, by post or handed
// over, and on which day. What was not sent yet is one click away, is noted
// one by one, several at once, or right after its email was prepared, and a
// note can be changed and removed. On a computer and on a phone. Every name
// and number here is invented.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { today as dayInVienna } from "../web/domain.js";
import { chromium } from "./english-browser.mjs";
import { admin, createUser, onlineClient, unusedYears } from "./local-api.mjs";

const call = await onlineClient(), base = process.env.BONFIRE_URL;
// Documents are never dated ahead, so these years are past.
const years = await unusedYears(call, 1981, 2015, 2);
// The page's day is Vienna's, whatever the clock where this runs says.
const today = dayInVienna();
const shown = (day) => day.slice(8, 10) + "/" + day.slice(5, 7) + "/" + day.slice(0, 4);
const plain = (text) => text.replace(/\s+/g, " ").trim();

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
try {
  // One after the other: originals are rendered here, which takes its time.
  for (const [n, [width, height, phone]] of [[1360, 900, false], [390, 844, true]].entries()) {
    const y = years[n], day = y + "-06-01", tag = randomUUID().slice(0, 6);
    const op = (Kind, Label, Data, Target = randomUUID()) => ({ ID: randomUUID(), Kind, Target, Base: 0, Data: { Label, Date: day, ...Data } });
    const year = await call("years", { Name: "Mailing exercise " + y, Starts: y + "-01-01", Ends: y + "-12-31" });
    const ledger = (await call("events?year=" + year.ID)).find((e) => e.General);
    await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": ledger.ID });
    const fair = await call("events", { Name: "Mailing fair " + tag, Year: year.ID, Starts: day, Ends: day }), path = "online?event=" + fair.ID;
    const entries = async () => (await call(path, {})).entries;
    const organization = op("organization", "Synthetic fire brigade", {
      Address: "Practice lane 1\n1111 Practice town",
      Fields: { holder: "Synthetic fire brigade", bank: "Practice bank", IBAN: "AT611904300234573201", place: "Practice town", legal: "Synthetic tax note", donationLegal: "Synthetic donation note" },
    }, "organization");
    const sponsor = op("contact", "Banner firm " + tag, { Address: "Sample road 3\n1111 Sample town", Fields: { email: "office-" + tag + "@example.invalid" } });
    const donor = op("contact", "Synthetic donor " + tag, { Address: "Sample road 5\n1111 Sample town", Fields: { given: "Synthetic", family: "Donor " + tag, birth: "1985-06-09" } });
    const wallet = op("wallet", "Practice purse");
    const claims = ["First", "Second", "Third"].map((name) => op("sponsorship", name + " banner", { Amount: 10000, Contact: sponsor.Target, Fields: { service: "Banner at the fair", due: day } }));
    const gift = op("donation", "Synthetic gift", { Amount: 5500, Method: "Bar", Wallet: wallet.Target, Contact: donor.Target });
    await call(path, { Ops: [donor] }, 200, { "X-Bonfire-Donor": "true" });
    await call(path, { Ops: [organization, sponsor, wallet, ...claims, gift] });
    const number = {};
    for (const claim of claims) {
      const next = (await call(path, {})).nextNumber;
      await call(path, { Ops: [op("original", "Issue original", { Number: next, Reference: claim.Target, Fields: {}, Note: JSON.stringify({ profile: "invoice_transfer_a4", language: "de", date: day }) }, "original:" + claim.Target)] });
      number[claim.Data.Label] = next;
    }
    const noteOf = async (subject) => (await entries()).find((r) => r.Kind === "dispatch" && r.Data.Reference.startsWith("original:" + subject.Target));

    const context = await browser.newContext({ viewport: { width, height }, isMobile: phone, hasTouch: phone, acceptDownloads: true }), errors = [];
    assert.equal((await context.request.post(base + "/api/login", { headers: { Authorization: admin } })).status(), 200);
    // The mail program is not opened here, only what it would be handed.
    await context.addInitScript(() => {
      window.mails = [];
      const click = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () {
        if (this.href.startsWith("mailto:")) window.mails.push(this.href);
        else click.call(this);
      };
    });
    const page = await context.newPage(), dialog = page.locator("#entry-dialog"), form = dialog.locator("#sending");
    page.setDefaultTimeout(15000);
    page.on("pageerror", (error) => errors.push(error.message));
    const open = async (view, name) => {
      await view.goto("about:blank");
      await view.goto(base + "/#" + name + "/" + year.ID + "/" + fair.ID);
      await view.locator("article h1").waitFor();
      await view.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
    };
    const rows = page.locator(".originals tbody tr"), row = (number) => rows.filter({ has: page.locator("td:first-child", { hasText: new RegExp("^" + number + "$") }) });
    const state = async (number) => plain(await row(number).locator(".sending").innerText());
    const waiting = page.locator('[data-act="unsentOnly"]');
    const save = async () => {
      await form.locator("button:not([type])").click();
      await form.waitFor({ state: "detached" });
    };
    const visible = () => rows.evaluateAll((all) => all.filter((tr) => tr.getClientRects().length).map((tr) => tr.cells[0].textContent));
    const audit = async (what) => {
      const report = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).exclude("#proof-sheet").analyze();
      assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((node) => node.target) })), [], width + " " + what);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), width + " " + what + " is wider than the screen");
    };

    // A donation's receipt is issued here, says that it was not sent yet, and
    // is noted right there as handed over.
    await open(page, "Dokumente");
    await page.locator("#documents .doc-tile", { has: page.locator('[name="doc"][value="receipt"]') }).click();
    await page.locator('#doc-fields [name="donation"]').selectOption(gift.Target);
    const issued = page.locator("#doc-actions");
    await issued.getByRole("button", { name: "Issue original" }).click();
    const file = page.waitForEvent("download");
    await issued.getByRole("button", { name: "Yes, issue" }).click();
    await file;
    await issued.locator(".doc-issued").getByText("Not sent yet").waitFor();
    assert.equal(await waiting.innerText(), "Not sent yet (4)");
    await issued.getByRole("button", { name: "Record sending" }).click();
    // The way is asked for, never assumed.
    assert.deepEqual([await form.locator("[name=way]").inputValue(), await form.locator("[name=date]").inputValue()], ["", today]);
    await audit("a sending");
    await form.locator("[name=way]").selectOption("hand");
    await save();
    await issued.getByText("Handed over in person").waitFor();
    assert.ok(await issued.locator("[data-sending]").evaluate((b) => b === document.activeElement));
    let note = await noteOf(gift);
    assert.deepEqual([note.Data.Status, note.Data.Fields.way, note.Data.Date, note.Data.Note], ["Extern übergeben", "hand", today, "Handed over in person"]);
    const receipt = String(number["Third banner"] + 1);
    assert.equal(await state(receipt), "Handed over in person " + shown(today) + " Change");
    assert.equal(await waiting.innerText(), "Not sent yet (3)");

    // The search reads what a line says, not the buttons every line has.
    for (const [words, found] of [["record sending", 0], ["correct", 0], ["in person", 1], ["", 4]]) {
      await page.locator("#original-search").fill(words);
      assert.equal((await visible()).length, found, words);
    }
    // Those not sent yet, one click away. The search goes with it.
    await waiting.click();
    assert.equal(await waiting.getAttribute("aria-pressed"), "true");
    assert.deepEqual(await visible(), claims.map((claim) => String(number[claim.Data.Label])).reverse());
    await audit("the originals not sent yet");
    const first = number["First banner"], second = number["Second banner"], third = number["Third banner"];
    // An email just prepared is asked about. Not yet means that nothing is noted.
    const prepare = async (of) => {
      const pdf = page.waitForEvent("download");
      await row(of).getByRole("button", { name: "Prepare email" }).click();
      await pdf;
    };
    await prepare(first);
    await dialog.getByRole("heading", { name: "Was the email sent?" }).waitFor();
    await form.locator("..").getByText("The PDF is saved; attach it to the email that opened.").waitFor();
    assert.equal(await form.locator("[name=way]").inputValue(), "email");
    await form.getByRole("button", { name: "Not yet" }).click();
    await form.waitFor({ state: "detached" });
    assert.equal(await waiting.innerText(), "Not sent yet (3)");
    assert.equal(await noteOf(claims[0]), undefined);
    await prepare(first);
    await save();
    // It leaves the list of those not sent yet, which stays narrowed.
    assert.equal(await waiting.innerText(), "Not sent yet (2)");
    assert.deepEqual(await visible(), [String(third), String(second)]);
    assert.ok(await waiting.evaluate((b) => b === document.activeElement));
    await waiting.click();
    assert.equal((await visible()).length, 4);
    assert.equal(await state(first), "By email " + shown(today) + " Change");
    // Sent already, a second email asks nothing.
    await prepare(first);
    await page.locator("#confirmation").getByText("The PDF is saved; attach it to the email that opened.").waitFor();
    assert.equal(await dialog.evaluate((d) => d.open), false);
    assert.equal((await page.evaluate(() => window.mails)).length, 3);

    // Several at once, of the same day and way. Nothing is ticked ahead.
    await page.locator('[data-act="sendingSeveral"]').click();
    await form.getByText("0 of 2 ticked").waitFor();
    await form.locator("[name=way]").selectOption("post");
    await form.locator("button:not([type])").click();
    await dialog.locator(".entry-error").getByText("Tick at least one document.").waitFor();
    await form.getByRole("button", { name: "All" }).click();
    await form.getByText("2 of 2 ticked").waitFor();
    await form.locator("[name=date]").fill(day);
    await form.locator("[name=note]").fill("Registered letters");
    await audit("several sendings");
    // The answer of this save is lost: the records are read again, and what
    // arrived is not saved a second time as something new.
    const lose = async (route) => {
      if (!route.request().postDataJSON()?.Ops?.length) return route.continue();
      await route.fetch();
      await route.abort();
    };
    await page.route("**/api/online?*", lose);
    await form.locator("button:not([type])").click();
    const again = dialog.locator(".entry-error").getByRole("button", { name: "Refresh entries" });
    await again.waitFor({ timeout: 40000 });
    await page.unroute("**/api/online?*", lose);
    await again.click();
    await waiting.waitFor({ state: "detached" });
    if (await dialog.evaluate((d) => d.open)) await page.keyboard.press("Escape");
    for (const one of [second, third]) assert.equal(await state(one), "By post " + shown(day) + " Registered letters Change");

    // A note is changed, and removed.
    await row(second).getByRole("button", { name: "Change" }).click();
    assert.deepEqual(await Promise.all(["way", "date", "note"].map((name) => form.locator("[name=" + name + "]").inputValue())), ["post", day, "Registered letters"]);
    await form.locator("[name=way]").selectOption("email");
    await form.locator("[name=note]").fill("");
    await save();
    assert.equal(await state(second), "By email " + shown(day) + " Change");
    note = await noteOf(claims[1]);
    assert.deepEqual([note.Revision, note.Data.Status, note.Data.Fields.way], [2, "Extern versandt", "email"]);
    await row(second).getByRole("button", { name: "Change" }).click();
    await form.getByRole("button", { name: "Remove record" }).click();
    await form.waitFor({ state: "detached" });
    assert.equal(await state(second), "Not sent yet Record sending");
    assert.equal((await noteOf(claims[1])).Data.Status, "Vermerk aufgehoben");
    await waiting.getByText("Not sent yet (1)").waitFor();
    assert.equal(await page.locator('[data-act="sendingSeveral"]').count(), 0);

    // A correction takes the place of what it replaces, and has to go out itself.
    await row(first).getByRole("button", { name: "Correct" }).click();
    await dialog.getByLabel("Reason").fill("Address corrected");
    const corrected = page.waitForEvent("download");
    await dialog.locator("button:not([type=button])").click();
    await corrected;
    await waiting.getByText("Not sent yet (2)").waitFor();
    const replaced = rows.filter({ hasText: "Replaced by no." });
    assert.equal(plain(await replaced.locator(".sending").innerText()), "By email " + shown(today) + " Change");

    // The overview of the sponsorships says the same and notes it the same way.
    await open(page, "Zahlungen");
    const claim = page.locator(".claim-original").filter({ hasText: String(second) });
    assert.equal(plain(await claim.innerText()), "No. " + second + " Not sent yet Record sending");
    assert.equal(await page.getByRole("button", { name: "Record handover" }).count(), 0);
    await claim.getByRole("button", { name: "Record sending" }).click();
    await form.locator("[name=way]").selectOption("post");
    await save();
    assert.equal(plain(await claim.innerText()), "No. " + second + " By post " + shown(today) + " Change");
    await audit("the sponsorships");

    // A note from before says what it said then, and keeps its words when the way is added.
    const kept = await noteOf(claims[2]);
    await call(path, { Ops: [{ ID: randomUUID(), Kind: "dispatch", Target: kept.ID, Base: kept.Revision, Data: { Label: kept.Data.Label, Date: day, Reference: kept.Data.Reference, Status: "Extern übergeben", Note: "Given to the owner" } }] });
    await open(page, "Dokumente");
    assert.equal(await state(third), "Handed over externally " + shown(day) + " Given to the owner Change");
    await row(third).getByRole("button", { name: "Change" }).click();
    assert.deepEqual([await form.locator("[name=way]").inputValue(), await form.locator("[name=note]").inputValue()], ["", "Given to the owner"]);
    await form.locator("[name=way]").selectOption("hand");
    await save();
    assert.equal(await state(third), "Handed over in person " + shown(day) + " Given to the owner Change");

    // A donation's receipt is handed out once its details are unlocked, which
    // reads the page anew: the question stays open and the note is saved.
    note = await noteOf(gift);
    await call(path, { Ops: [{ ID: randomUUID(), Kind: "dispatch", Target: note.ID, Base: note.Revision, Data: { Label: note.Data.Label, Date: day, Reference: note.Data.Reference, Status: "Vermerk aufgehoben", Note: "Note removed" } }] });
    await open(page, "Dokumente");
    assert.equal(await state(receipt), "Not sent yet Record sending");
    await prepare(receipt);
    await dialog.getByRole("heading", { name: "Was the email sent?" }).waitFor();
    await save();
    assert.equal(await state(receipt), "By email " + shown(today) + " Change");
    assert.ok(await row(receipt).locator("[data-sending]").evaluate((b) => b === document.activeElement));

    // A Read account sees what is missing and notes nothing.
    const reader = "mailing-reader-" + tag, secret = "read " + randomUUID();
    await createUser(admin, { Name: reader, Password: secret, Role: "Read", Event: fair.ID });
    const desk = await browser.newContext({ viewport: { width, height } });
    assert.equal((await desk.request.post(base + "/api/login", { headers: { Authorization: "Basic " + Buffer.from(reader + ":" + secret).toString("base64") } })).status(), 200);
    const view = await desk.newPage();
    view.on("pageerror", (error) => errors.push(error.message));
    await open(view, "Dokumente");
    await view.locator('[data-act="unsentOnly"]').getByText("Not sent yet (1)").waitFor();
    assert.equal(await view.locator('[data-sending], [data-act="sendingSeveral"]').count(), 0);
    await desk.close();
    // In a closed workspace nothing can be noted any more, so nothing asks for it.
    await page.route("**/api/online?*", async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...(await response.json()), closed: true } });
    });
    await open(page, "Dokumente");
    await rows.first().waitFor();
    assert.equal(await page.locator('[data-sending], [data-act="unsentOnly"], [data-act="sendingSeveral"]').count(), 0);
    assert.equal(await state(second), "By post " + shown(today));
    assert.equal(plain(await rows.first().locator(".sending").innerText()), "No dispatch record");
    await page.unroute("**/api/online?*");

    // What is noted elsewhere while the form is open stays as it is and is
    // named; the others are noted all the same.
    const elsewhere = async (claim, Data) => {
      const now = await noteOf(claim);
      await call(path, { Ops: [{ ID: randomUUID(), Kind: "dispatch", Target: now.ID, Base: now.Revision, Data: { Label: now.Data.Label, Date: day, Reference: now.Data.Reference, ...Data } }] });
    };
    const none = { Status: "Vermerk aufgehoben", Note: "Note removed" }, post = { Status: "Extern versandt", Note: "By post", Fields: { way: "post" } };
    for (const claim of [claims[1], claims[2]]) await elsewhere(claim, none);
    await open(page, "Dokumente");
    await page.locator('[data-act="sendingSeveral"]').click();
    await form.getByRole("button", { name: "All" }).click();
    await form.locator("[name=way]").selectOption("hand");
    await elsewhere(claims[1], post);
    await save();
    await page.locator("#confirmation").getByText("The sending is recorded. Changed meanwhile and left as it is: no. " + second + ".", { exact: true }).waitFor();
    assert.deepEqual([await state(second), await state(third)], ["By post " + shown(day) + " Change", "Handed over in person " + shown(today) + " Change"]);
    await row(third).getByRole("button", { name: "Change" }).click();
    await form.locator("[name=way]").selectOption("email");
    await elsewhere(claims[2], post);
    await save();
    await page.locator("#confirmation").getByText("Changed meanwhile and left as it is: no. " + third + ".", { exact: true }).waitFor();
    assert.equal(await state(third), "By post " + shown(day) + " Change");
    assert.deepEqual(errors, []);
    await context.close();
  }
} finally {
  await browser.close();
}
console.log("PASS: originals say whether and how they went out; those not sent yet are listed and noted one by one or together");
