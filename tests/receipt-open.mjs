// A receipt opens in the app installed on a phone or tablet, where a link to it
// would leave the app without the sign-in. The page fetches it itself: a photo
// or a PDF shows above the booking's details, and a PDF that cannot be shown is
// saved on the device. A phone's browser that shows no PDF opens them the same
// way. On a computer it opens in a tab, from the installed app as well.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import sharp from "sharp";
import { chromium } from "./english-browser.mjs";
import { admin, onlineClient, unusedYears } from "./local-api.mjs";
import { lockedPdf, scanHeight, scanWidth, scannedPdf, typedPdf } from "./receipt-samples.mjs";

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
const bill = attached("Rechnung 4711.pdf", await typedPdf(["Garage door repaired", "Terms of payment"]));
const locked = attached("locked.pdf", await lockedPdf()), damaged = attached("damaged.pdf", await scannedPdf("damaged")), half = attached("half.pdf", await scannedPdf("fax", "damaged", "tiles"));
const scans = [];
for (const kind of ["fax", "jbig2", "jpeg2000"]) scans.push(attached(kind + ".pdf", await scannedPdf(kind)));
for (const one of [booking, paper, picture, bill, locked, damaged, half, ...scans]) await call(route, { Ops: [one] });

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
// The installed app: what else a query asks for, the browser answers itself.
const visit = async ([width, height, touch], installed = true) => {
  const context = await browser.newContext({ viewport: { width, height }, isMobile: touch, hasTouch: touch, acceptDownloads: true }), errors = [];
  assert.equal((await context.request.post(base + "/api/login", { headers: { Authorization: admin } })).status(), 200);
  await context.addInitScript((standalone) => {
    const asked = window.matchMedia.bind(window);
    if (standalone) window.matchMedia = (query) => asked(query.replace("(display-mode: standalone)", "(min-width: 1px)"));
    else Object.defineProperty(navigator, "pdfViewerEnabled", { get: () => false });
  }, installed);
  const page = await context.newPage(), dialog = page.locator("#entry-dialog");
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(base + "/#Journal/" + year.ID + "/" + ledger.ID);
  await page.locator('[data-booking-detail="' + booking.Target + '"]').click();
  const receipt = (file, name = "Open receipt") => dialog.locator("li").filter({ hasText: file.Data.Filename }).getByRole("link", { name });
  await receipt(paper).waitFor();
  const plain = async (what) => {
    const report = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((node) => node.target) })), [], width + " " + what);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), width + " " + what + " is wider than the screen");
  };
  return { context, page, dialog, receipt, errors, plain };
};
// Whether these spots of the page shown are dark, given in the scan's own points.
const dark = (page, spots) => page.evaluate(([at, w, h]) => {
  const canvas = document.querySelector(".pdf-page canvas"), ink = canvas.getContext("2d");
  return at.map(([x, y]) => ink.getImageData(Math.round((x / w) * canvas.width), Math.round((y / h) * canvas.height), 1, 1).data[0] < 100);
}, [spots, scanWidth, scanHeight]);
const contents = async (saved) => {
  const parts = [];
  for await (const part of await saved.createReadStream()) parts.push(part);
  return Buffer.concat(parts);
};
// The pages of a PDF, one at a time, enlarged and saved.
async function readsPdf({ page, receipt, plain }, width) {
  const shown = page.getByRole("dialog", { name: bill.Data.Filename }), sheet = shown.locator(".pdf-page"), count = shown.locator(".pdf-keys [role=status]");
  const press = (name) => shown.getByRole("button", { name, exact: true }), drawn = () => page.waitForFunction(() => document.querySelector(".pdf-page:not([aria-busy]) canvas"));
  const words = () => sheet.locator(".visually-hidden").textContent(), wide = () => sheet.evaluate((box) => box.scrollWidth > box.clientWidth);
  await receipt(bill).click();
  await sheet.getByRole("img", { name: "Page 1 of 2" }).waitFor();
  assert.deepEqual([await count.textContent(), await words(), await press("Previous page").isDisabled(), await press("Zoom out").isDisabled(), await wide()], ["Page 1 of 2", "Garage door repaired", true, true, false]);
  // The letters it only names are drawn: ink stands where the line is.
  const ink = () => sheet.locator("canvas").evaluate((canvas) => {
    const { data } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
    let found = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] < 100) found++;
    return found / (data.length / 4);
  });
  assert.ok(await ink() > 0.001);
  await plain("a PDF");
  // By the keyboard, whose place is the page once a key is at its end.
  await press("Next page").press("Enter");
  await sheet.getByRole("img", { name: "Page 2 of 2" }).waitFor();
  assert.ok(await sheet.evaluate((box) => box === document.activeElement));
  assert.deepEqual([await count.textContent(), await words(), await press("Next page").isDisabled()], ["Page 2 of 2", "Terms of payment", true]);
  const before = await sheet.locator("canvas").evaluate((canvas) => canvas.width);
  await press("Zoom in").click();
  await press("Zoom in").click();
  await drawn();
  await page.waitForFunction((width) => document.querySelector(".pdf-page canvas").width > width * 1.9, before);
  assert.ok(await wide());
  await plain("an enlarged PDF");
  // Several pages asked for in a row end at the last one.
  await press("Zoom out").click();
  await press("Previous page").click();
  await sheet.getByRole("img", { name: "Page 1 of 2" }).waitFor();
  assert.equal(await words(), "Garage door repaired");
  const [saved] = await Promise.all([page.waitForEvent("download"), press("Download").click()]);
  assert.equal(saved.suggestedFilename(), bill.Data.Filename);
  assert.deepEqual(await contents(saved), Buffer.from(bill.Data.File, "base64"));
  await shown.getByText("Saved on this device, in its downloads.").waitFor();
  if (width < 500) {
    // Turned sideways the page is drawn anew at its new width, its keys in reach.
    const narrow = await sheet.locator("canvas").evaluate((canvas) => canvas.width);
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForFunction((width) => document.querySelector(".pdf-page:not([aria-busy]) canvas")?.width > width * 1.5, narrow);
    assert.ok(await press("Download").evaluate((b) => b.getBoundingClientRect().bottom <= innerHeight));
    await page.setViewportSize({ width: 390, height: 844 });
  }
  // Closed, it gives the memory of its picture back.
  const last = await sheet.locator("canvas").elementHandle();
  await page.keyboard.press("Escape");
  await shown.waitFor({ state: "detached" });
  await page.waitForFunction((canvas) => canvas.width === 0, last);
}
try {
  await Promise.all([[390, 844, true], [1024, 768, true]].map(async (size) => {
    const at = await visit(size), { context, page, dialog, receipt, errors, plain } = at;
    // No window goes to the server for a file: it would arrive without the sign-in.
    const elsewhere = [];
    context.on("request", (request) => request.isNavigationRequest() && elsewhere.push(request.url()));
    // One that is damaged or locked goes to the device, as does what is to be saved.
    for (const [file, name, content] of [[paper, "Open receipt", pdf], [picture, "Download", photo], ...[locked, damaged].map((one) => [one, "Open receipt", Buffer.from(one.Data.File, "base64")])]) {
      const [saved, asked] = await Promise.all([
        page.waitForEvent("download"),
        page.waitForRequest((request) => request.url().includes("/api/booking-evidence?")),
        receipt(file, name).click(),
      ]);
      assert.equal(saved.suggestedFilename(), file.Data.Filename);
      assert.ok(asked.headers()["x-bonfire-account"]);
      assert.deepEqual(await contents(saved), content);
      // Said beside the link, so it is in view on a phone as well.
      const said = dialog.locator("li").filter({ hasText: file.Data.Filename }).getByRole("status");
      await said.getByText((name === "Download" ? "" : "This file cannot be shown here. ") + "Saved on this device, in its downloads.", { exact: true }).waitFor();
      assert.ok(await said.evaluate((line) => line.getBoundingClientRect().bottom < innerHeight + 1));
      assert.equal(await page.locator("dialog[open]").count(), 1);
    }
    await readsPdf(at, size[0]);
    // Scans are decoded here, whatever the scanner made of the page.
    for (const scan of scans) {
      const shown = page.getByRole("dialog", { name: scan.Data.Filename });
      await receipt(scan).click();
      await shown.getByRole("img", { name: "Page 1 of 1" }).waitFor();
      assert.deepEqual(await dark(page, [[160, 65], [240, 400], [160, 110], [60, 400]]), [true, true, false, false], scan.Data.Filename);
      assert.equal(await shown.locator("[data-turn]").count(), 0);
      await shown.getByRole("button", { name: "Close" }).click();
    }
    // Where only a later page cannot be read, the others can.
    const rest = page.getByRole("dialog", { name: half.Data.Filename });
    await receipt(half).click();
    const unread = rest.getByText("This page cannot be shown here. The downloaded file has it.");
    await rest.getByRole("img", { name: "Page 1 of 3" }).waitFor();
    for (const place of ["Page 2 of 3", "Page 3 of 3"]) {
      await rest.getByRole("button", { name: "Next page" }).click();
      await rest.getByText(place, { exact: true }).waitFor();
      await rest.locator(".pdf-page:not([aria-busy])").waitFor();
      assert.equal(await unread.count(), 1, place);
    }
    for (let i = 0; i < 2; i++) await rest.getByRole("button", { name: "Previous page" }).click();
    await rest.getByRole("img", { name: "Page 1 of 3" }).waitFor();
    assert.deepEqual(await dark(page, [[160, 65], [60, 400]]), [true, false]);
    // The details closed below take the receipt with them.
    await dialog.evaluate((d) => d.close());
    await rest.waitFor({ state: "detached" });
    await page.locator('[data-booking-detail="' + booking.Target + '"]').click();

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
      if (way === close[0]) await plain("the photo");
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
    // While one loads slowly the details can be closed, and it no longer shows. Each waits until it is let through.
    let letThrough, held;
    const hold = () => (held = new Promise((done) => (letThrough = done)));
    hold();
    await page.route("**/api/booking-evidence?*", async (route) => {
      await held;
      await route.continue();
    });
    await receipt(bill).click();
    await dialog.getByText("Loading…").waitFor();
    await dialog.getByRole("button", { name: "Back to entries" }).click();
    await dialog.waitFor({ state: "hidden" });
    await page.locator('[data-booking-detail="' + booking.Target + '"]').click();
    await Promise.all([page.waitForResponse((answer) => answer.url().includes("/api/booking-evidence?")), letThrough()]);
    // Of two asked for in a row, the later one shows, also once the other has arrived.
    hold();
    await receipt(bill).click();
    await receipt(picture).click();
    letThrough();
    await image.waitFor();
    await page.waitForFunction(() => ![...document.querySelectorAll("dialog [role=status]")].some((line) => line.textContent === "Loading…"));
    assert.equal(await page.locator("dialog[open]").count(), 2);
    assert.ok(await image.isVisible());
    await page.keyboard.press("Escape");
    await page.unroute("**/api/booking-evidence?*");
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

  // A phone's browser without a PDF viewer opens the PDF here, a photo in a tab.
  {
    const { context, page, receipt, errors } = await visit([390, 844, true], false);
    await receipt(bill).click();
    await page.getByRole("dialog", { name: bill.Data.Filename }).getByRole("img", { name: "Page 1 of 2" }).waitFor();
    await page.evaluate(() => history.back());
    await page.locator(".receipt-pdf").waitFor({ state: "detached" });
    const [tab] = await Promise.all([context.waitForEvent("page"), receipt(picture).click()]);
    await tab.waitForLoadState();
    assert.equal(await tab.evaluate(() => document.images[0].naturalWidth), 900);
    assert.equal(await page.locator("dialog[open]").count(), 1);
    assert.deepEqual(errors, []);
    await context.close();
  }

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
  console.log("PASS a receipt opens in the app installed on a phone or tablet, a PDF page by page, and in a tab on a computer");
} finally {
  await browser.close();
}
