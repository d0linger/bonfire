// An invoice photographed page by page becomes one PDF on its booking, on a
// computer and on a phone. The cashbook then lists the booking in one line,
// and the bookings of a day in the order of their numbers.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import { listAction } from "./booking-list.mjs";
import { chromium } from "./english-browser.mjs";
import { admin, onlineClient, unusedYears } from "./local-api.mjs";

const call = await onlineClient(), base = process.env.BONFIRE_URL;
const [y] = await unusedYears(call, 5100, 5900), day = y + "-04-08";
const year = await call("years", { Name: "Page exercise " + y, Starts: y + "-01-01", Ends: y + "-12-31" });
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General), route = "online?event=" + ledger.ID;
const photo = (width, height, background) => sharp({ create: { width, height, channels: 3, background } }).jpeg().toBuffer();
const file = (name, buffer, mimeType = "image/jpeg") => ({ name, mimeType, buffer });
const pages = [file("first.jpg", await photo(300, 400, "#ffffff")), file("second.jpg", await photo(400, 300, "#eeeeee")), file("third.jpg", await photo(300, 300, "#dddddd"))];
// Synthetic noise compresses badly: three of these do not fit in their usual size.
const noise = await sharp(Buffer.from(Array.from({ length: 3000 * 2000 * 3 }, () => Math.floor(Math.random() * 256))), { raw: { width: 3000, height: 2000, channels: 3 } }).jpeg({ quality: 90 }).toBuffer();

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
try {
  await Promise.all([[1360, 900, false], [390, 844, true]].map(async ([width, height, phone]) => {
    const tag = randomUUID().slice(0, 8), errors = [];
    const context = await browser.newContext({ viewport: { width, height }, isMobile: phone, hasTouch: phone });
    assert.equal((await context.request.post(base + "/api/login", { headers: { Authorization: admin } })).status(), 200);
    // Entered one after the other on one day; their identifiers run the other way.
    const bookings = [];
    for (const [i, first] of ["e", "a", "c"].entries()) {
      const booking = { ID: first + randomUUID().slice(1), Label: "Pages " + tag + " " + (i + 1) };
      await call(route, { Ops: [{ ID: randomUUID(), Kind: "expense", Target: booking.ID, Base: 0, Data: { Date: day, Label: booking.Label, Amount: 1000 + i, Method: "Bar" } }] });
      bookings.push(booking);
    }
    const booking = bookings[1];
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    page.on("pageerror", (error) => errors.push(error.message));
    const settled = () => page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
    await page.goto(base);
    await page.locator('#fiscal-switch [data-fiscal="' + year.ID + '"]').waitFor({ state: "attached" });
    await page.evaluate((id) => document.querySelector('#fiscal-switch [data-fiscal="' + id + '"]').click(), year.ID);
    await settled();
    await page.evaluate(() => document.querySelector('nav [data-page="Journal"]').click());
    await settled();
    const line = (b) => page.locator('[data-booking-detail="' + b.ID + '"]');
    await line(booking).waitFor();
    const search = async (text) => {
      await page.locator("#filter [name=filter]").fill(text);
      await page.locator("#filter [name=filter]").press("Enter");
      await settled();
    };
    await search(tag);
    // The newest first, and within the day by number, not by identifier.
    const shown = () => page.locator("article .journal [data-booking-detail]").evaluateAll((all) => all.map((b) => b.dataset.bookingDetail));
    assert.deepEqual(await shown(), bookings.map((b) => b.ID).reverse());

    const form = page.locator("#entry-dialog #record"), input = form.locator("[name=file]"), add = form.locator("[data-add-pages]");
    const says = form.locator(".photo-size p"), list = form.locator(".photo-pages li");
    const open = async () => {
      await line(booking).click();
      await page.getByRole("dialog", { name: "Booking details" }).getByRole("button", { name: "Attach receipt", exact: true }).click();
      await input.waitFor();
    };
    const attached = async (name) => {
      for (let tries = 0; tries < 60; tries++) {
        const entry = (await call(route, {})).entries.find((r) => r.Kind === "attachment" && r.Data.Reference === booking.ID && r.Data.Filename === name);
        if (entry) return entry;
        await page.waitForTimeout(250);
      }
      throw Error(name + " was not saved.");
    };
    const stored = async (entry) => {
      const answer = await context.request.get(base + "/api/booking-evidence?" + new URLSearchParams({ event: ledger.ID, booking: booking.ID, file: entry.ID, revision: entry.Revision }));
      assert.equal(answer.status(), 200);
      return PDFDocument.load(await answer.body());
    };
    const shape = (p) => Math.round((p.getWidth() / p.getHeight()) * 100) / 100;

    // Without the connection the pages cannot be joined; saving tries again.
    await page.route("**/export.js*", (r) => r.abort());
    await open();
    await input.setInputFiles([pages[0], pages[1]]);
    await says.getByText("The server cannot be reached. Check the connection and try again.").waitFor();
    await page.unroute("**/export.js*");
    await form.locator("[name=fullPhoto]").check();
    await form.locator("[name=fullPhoto]").uncheck();
    await says.getByText(/^2 pages will be saved/).waitFor();
    await page.locator("#entry-dialog").getByRole("button", { name: "Cancel", exact: true }).click();
    await page.locator("#entry-dialog").waitFor({ state: "hidden" });

    // The first page, as from the camera, then one more, then two at once.
    await open();
    assert.equal(await add.isVisible(), false);
    await input.setInputFiles(pages[0]);
    await add.waitFor();
    assert.equal(await list.count(), 0, "one photo is a document as before");
    await add.setInputFiles(pages[1]);
    await says.getByText(/^2 pages will be saved as one PDF with \d+ kB\.$/).waitFor();
    await add.setInputFiles([pages[2], pages[0]]);
    await says.getByText(/^4 pages will be saved/).waitFor();
    assert.equal(await list.count(), 4);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    // Pages are not thrown away by one Escape.
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Discard entry" }).waitFor();
    await page.getByRole("button", { name: "Keep editing" }).click();
    assert.equal(await list.count(), 4);
    // The third page goes to the front, and the one taken twice is removed.
    await form.getByRole("button", { name: "Move page 3 forward" }).click();
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute("aria-label")), "Move page 2 forward");
    await page.keyboard.press("Enter");
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute("aria-label")), "Remove page 1");
    await form.getByRole("button", { name: "Remove page 4" }).click();
    await says.getByText(/^3 pages will be saved/).waitFor();
    await form.locator("[name=Label]").fill("Delivery note " + tag);
    await form.locator("[name=Date]").fill(y + "-04-09");
    await form.locator("button:not([type=button])").click();
    await page.locator("#confirmation").getByText("Saved. The photos were stored as one PDF; that PDF is the one archived.").waitFor();
    assert.deepEqual((await stored(await attached("third.pdf"))).getPages().map(shape), [1, 0.75, 1.33]);

    // One line for the booking, with a paperclip; its document is found with
    // it, is corrected from its details, and is listed when asked for by type.
    await settled();
    assert.deepEqual(await shown(), bookings.map((b) => b.ID).reverse());
    assert.equal(await page.locator("article .journal tbody tr").count(), 3);
    assert.equal(await page.locator("article .journal .doc-mark").count(), 1);
    await search("delivery " + tag);
    assert.deepEqual(await shown(), [booking.ID]);
    // The list of receipt slips to print finds it the same way.
    await search(tag);
    await listAction(page, "printSlips");
    const slips = page.getByRole("dialog", { name: "Print receipt slips" });
    await slips.getByLabel("Search by text, amount or date").fill("delivery");
    assert.equal(await slips.locator(".assign-row:visible").count(), 1);
    assert.equal(await slips.locator('[value="' + booking.ID + '"]').isVisible(), true);
    await slips.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.locator("#entry-dialog").waitFor({ state: "hidden" });
    await line(booking).click();
    const detail = page.getByRole("dialog", { name: "Booking details" });
    const document = detail.locator(".booking-documents li").filter({ hasText: "third.pdf · Delivery note " + tag });
    await document.getByRole("button", { name: "Edit", exact: true }).click();
    await input.waitFor();
    await page.keyboard.press("Escape");
    await page.locator("#entry-dialog").waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => document.activeElement.dataset.bookingDetail), booking.ID);

    // By their type the documents are listed themselves; so is one whose
    // booking the filter leaves out, here for its date.
    const only = async (name, value) => {
      await page.evaluate(([name, value]) => {
        const form = document.querySelector("#filter");
        form.elements[name].value = value;
        form.requestSubmit();
      }, [name, value]);
      await settled();
    };
    const of = async () => (await page.locator(".journal-basis strong").innerText()).match(/of (\d+)/)[1];
    const whole = await of();
    for (const [name, value] of [["kind", "attachment"], ["from", y + "-04-09"]]) {
      await only(name, value);
      assert.equal(await of(), whole, "the whole stays the same under a filter");
      assert.match(await page.locator("article .journal tbody").innerText(), new RegExp("Delivery note " + tag));
      assert.equal(await page.locator("article .journal tbody tr").count(), 1);
      await only(name, "");
    }
    assert.equal(await page.locator("article .journal tbody tr").count(), 3);

    // Beside a PDF a photo is removed again: the focus stays in the form.
    await open();
    await input.setInputFiles([file("bill.pdf", Buffer.from("%PDF-1.7\n"), "application/pdf"), pages[0]]);
    await form.getByRole("button", { name: "Remove page 2" }).click();
    assert.equal(await add.isVisible(), false);
    assert.equal(await page.evaluate(() => document.activeElement.name), "file");
    await page.locator("#entry-dialog").getByRole("button", { name: "Cancel", exact: true }).click();
    await page.locator("#entry-dialog").waitFor({ state: "hidden" });

    // An answer lost on the way, with a document the tab's storage cannot keep:
    // the same pages, chosen again in their order, are the same save again,
    // also where one has to be made smaller anew.
    await page.evaluate(() => {
      const store = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === "bonfire-record-draft" && /"File":"[^"]/.test(value)) throw new DOMException("Invented full storage", "QuotaExceededError");
        return store.call(this, key, value);
      };
    });
    const operations = (route) => (route.request().url().includes("/api/online?") ? route.request().postDataJSON()?.Ops || [] : []);
    let sent;
    await page.route("**/api/online?*", async (r) => {
      if (!operations(r).length) return r.continue();
      sent = operations(r);
      await r.abort("failed");
    });
    await open();
    const wide = file("large.jpg", noise);
    await input.setInputFiles([pages[1], wide]);
    await says.getByText(/^2 pages will be saved/).waitFor({ timeout: 60000 });
    const save = form.locator("button:not([type=button])");
    await save.click();
    await page.locator("#entry-error").getByText("The server did not confirm this operation.", { exact: false }).waitFor();
    await page.unroute("**/api/online?*");
    await page.reload();
    await page.getByRole("button", { name: "Resume entry" }).click();
    await page.getByText("Choose its file again and save: it is sent under the same reference.").waitFor();
    await input.setInputFiles([wide, pages[1]]);
    await save.click();
    await page.getByText("Choose the file this entry was sent with.", { exact: false }).waitFor();
    await form.getByRole("button", { name: "Move page 2 forward" }).click();
    const [resent] = await Promise.all([
      page.waitForRequest((q) => q.url().includes("/api/online?") && q.postDataJSON()?.Ops?.length > 0),
      save.click(),
    ]);
    assert.deepEqual(resent.postDataJSON().Ops, sent);
    assert.equal((await stored(await attached("second.pdf"))).getPageCount(), 2);
    await form.waitFor({ state: "detached" });
    await settled();
    await line(booking).waitFor();

    // Too large together: each page is made smaller. A PDF is not joined, and
    // a file that is no photo is named by its page.
    await open();
    await input.setInputFiles([1, 2, 3].map((n) => file("noise-" + n + ".jpg", noise)));
    await says.getByText(/^3 pages will be saved as one PDF with \d,\d MB\.$/).waitFor({ timeout: 60000 });
    await add.setInputFiles(file("bill.pdf", Buffer.from("%PDF-1.7\n"), "application/pdf"));
    await says.getByText("Only photos are joined into one document. Attach a PDF on its own.").waitFor();
    await form.getByRole("button", { name: "Remove page 4" }).click();
    await add.setInputFiles(file("broken.jpg", Buffer.from("no picture")));
    await says.getByText("Page 4 cannot be read as a photo. Remove it or take it again.").waitFor();
    await form.locator("button:not([type=button])").click();
    await page.locator("#entry-error").getByText("Page 4 cannot be read as a photo.", { exact: false }).waitFor();
    await form.getByRole("button", { name: "Remove page 4" }).click();
    await form.locator("button:not([type=button])").click();
    const large = await attached("noise-1.pdf");
    assert.ok(Number(large.Data.Fields.size) <= 4 << 20);
    assert.equal((await stored(large)).getPageCount(), 3);
    assert.deepEqual(errors, []);
    await context.close();
  }));
} finally {
  await browser.close();
}
console.log("PASS photographed pages become one PDF on a computer and a phone, and the cashbook lists a booking in one line, by number");
