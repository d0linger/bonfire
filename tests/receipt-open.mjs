// A receipt opens in the app installed on a phone or tablet, where a link to it
// would leave the app without the sign-in. The page fetches it itself: a photo
// shows above the booking's details, a PDF is saved on the device. On a computer
// it opens in a tab, from the installed app as well.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import sharp from "sharp";
import { chromium } from "./english-browser.mjs";
import { admin, onlineClient, unusedYears } from "./local-api.mjs";

const call = await onlineClient(), base = process.env.BONFIRE_URL;
const op = (Kind, Data, Target = randomUUID()) => ({ ID: randomUUID(), Kind, Target, Base: 0, Data });
const [y] = await unusedYears(call, 6100, 6900), day = y + "-03-05";
const year = await call("years", { Name: "Receipt exercise " + y, Starts: y + "-01-01", Ends: y + "-12-31" });
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General), route = "online?event=" + ledger.ID;
const pdf = Buffer.from("%PDF-1.4\n%invented receipt\n");
const photo = await sharp({ create: { width: 900, height: 1600, channels: 3, background: "#dddddd" } }).jpeg().toBuffer();
const booking = op("expense", { Date: day, Label: "Lifting bags checked", Amount: 8750, Method: "Bar" });
const attached = (Filename, File) => op("attachment", { Date: day, Label: Filename, Filename, Reference: booking.Target, File: File.toString("base64") });
const paper = attached("90000001_CHECK.PDF", pdf), picture = attached("till slip.jpg", photo);
await call(route, { Ops: [booking] });
await call(route, { Ops: [paper] });
await call(route, { Ops: [picture] });

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
// The installed app: what else a query asks for, the browser answers itself.
const visit = async ([width, height, touch]) => {
  const context = await browser.newContext({ viewport: { width, height }, isMobile: touch, hasTouch: touch, acceptDownloads: true }), errors = [];
  assert.equal((await context.request.post(base + "/api/login", { headers: { Authorization: admin } })).status(), 200);
  await context.addInitScript(() => {
    const asked = window.matchMedia.bind(window);
    window.matchMedia = (query) => asked(query.replace("(display-mode: standalone)", "(min-width: 1px)"));
  });
  const page = await context.newPage(), dialog = page.locator("#entry-dialog");
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(base + "/#Journal/" + year.ID + "/" + ledger.ID);
  await page.locator('[data-booking-detail="' + booking.Target + '"]').click();
  const receipt = (file, name = "Open receipt") => dialog.locator("li").filter({ hasText: file.Data.Filename }).getByRole("link", { name });
  await receipt(paper).waitFor();
  return { context, page, dialog, receipt, errors };
};
try {
  await Promise.all([[390, 844, true], [1024, 768, true]].map(async (size) => {
    const { context, page, dialog, receipt, errors } = await visit(size);
    // No window goes to the server for a file: it would arrive without the sign-in.
    const elsewhere = [];
    context.on("request", (request) => request.isNavigationRequest() && elsewhere.push(request.url()));
    for (const [file, name, content] of [[paper, "Open receipt", pdf], [picture, "Download", photo]]) {
      const [saved, asked] = await Promise.all([
        page.waitForEvent("download"),
        page.waitForRequest((request) => request.url().includes("/api/booking-evidence?")),
        receipt(file, name).click(),
      ]);
      assert.equal(saved.suggestedFilename(), file.Data.Filename);
      assert.ok(asked.headers()["x-bonfire-account"]);
      const parts = [];
      for await (const part of await saved.createReadStream()) parts.push(part);
      assert.deepEqual(Buffer.concat(parts), content);
      // Said beside the link, so it is in view on a phone as well.
      const said = dialog.locator("li").filter({ hasText: file.Data.Filename }).getByRole("status");
      await said.getByText("Saved on this device, in its downloads.").waitFor();
      assert.ok(await said.evaluate((line) => line.getBoundingClientRect().bottom <= innerHeight));
    }

    const shown = page.getByRole("dialog", { name: picture.Data.Filename }), image = shown.getByRole("img", { name: "Photo of the receipt" });
    const close = [
      () => shown.getByRole("button", { name: "Close" }).click(),
      () => page.keyboard.press("Escape"),
      () => page.evaluate(() => history.back()),
    ];
    for (const way of close) {
      await receipt(picture).click();
      await image.waitFor();
      await page.waitForFunction(() => document.querySelector(".receipt-photo img").naturalWidth === 900);
      assert.ok(await shown.evaluate((d) => d.scrollWidth <= d.clientWidth && document.documentElement.scrollWidth <= innerWidth), size[0] + " the photo is wider than the screen");
      if (way === close[0]) {
        const report = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
        assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((node) => node.target) })), [], String(size[0]));
      }
      await way();
      await shown.waitFor({ state: "detached" });
      // The details stay open below it, and the keyboard returns to the link.
      assert.ok(await receipt(picture).evaluate((link) => link === document.activeElement));
    }
    // Back once more closes the details, and the cashbook stays.
    const list = page.url();
    await page.evaluate(() => history.back());
    await dialog.waitFor({ state: "hidden" });
    assert.equal(page.url(), list);
    await page.locator('[data-booking-detail="' + booking.Target + '"]').click();
    // What the server says is said in the details.
    await page.route("**/api/booking-evidence?*", (route) => route.fulfill({ status: 404, contentType: "text/plain", body: "This supporting file is unavailable." }));
    await receipt(picture).click();
    await dialog.locator(".entry-error").getByText("This supporting file is unavailable.").waitFor();
    await page.unroute("**/api/booking-evidence?*");
    // A sign-in that has ended leads to the sign-in form.
    await context.clearCookies();
    await receipt(picture).click();
    await page.locator(".signed-out-note").waitFor();
    assert.equal(await page.locator("dialog[open]").count(), 0);
    assert.deepEqual(elsewhere, []);
    assert.deepEqual(errors, []);
    await context.close();
  }));

  const { context, page, receipt, errors } = await visit([1360, 900, false]);
  const address = new URL(await receipt(picture).getAttribute("href"), base).href;
  const [tab] = await Promise.all([context.waitForEvent("page"), receipt(picture).click()]);
  await tab.waitForURL(address);
  assert.equal(await tab.evaluate(() => document.images[0].naturalWidth), 900);
  // From elsewhere the same link opens nothing, although somebody is signed in.
  await context.route("http://elsewhere.invalid/", (request) => request.fulfill({ contentType: "text/html", body: '<a href="' + address.replaceAll("&", "&amp;") + '">Receipt</a>' }));
  await tab.goto("http://elsewhere.invalid/");
  const [answer] = await Promise.all([tab.waitForResponse(address), tab.getByText("Receipt").click()]);
  assert.equal(answer.status(), 401);
  assert.equal(await page.locator("dialog[open]").count(), 1);
  assert.deepEqual(errors, []);
  console.log("PASS a receipt opens in the app installed on a phone or tablet, and in a tab on a computer");
} finally {
  await browser.close();
}
