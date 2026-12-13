// A receipt photo larger than the server takes is reduced in the browser
// before it is saved, on a computer and on a phone; the reduced JPEG is the
// file stored. A PDF and a photo within the limit are sent as they are.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { chromium } from "./english-browser.mjs";
import { onlineClient } from "./local-api.mjs";
import { openPage, openSidebar } from "./navigation.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

const origin = disposableURL(), day = "2853-03-14", call = await onlineClient();
const year =
  (await call("years")).find((y) => y.Starts === day) ||
  (await call("years", { Name: "Receipt photo practice", Starts: day, Ends: day }));
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General);
const route = "online?event=" + ledger.ID;
// Synthetic noise compresses badly, so the photo stays above 4 MiB.
const noise = (width, height) =>
  sharp(Buffer.from(Array.from({ length: width * height * 3 }, () => Math.floor(Math.random() * 256))), {
    raw: { width, height, channels: 3 },
  })
    .jpeg({ quality: 100 })
    .toBuffer();
const large = await noise(3000, 2000);
assert.ok(large.length > 4 << 20, "The synthetic photo is not above the limit: " + large.length);
const small = await noise(800, 600);
// A large screenshot within the limit, in a format the server does not take.
const screenshot = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: { r: 230, g: 240, b: 250 } } }).webp().toBuffer();
assert.ok(screenshot.length < 4 << 20);

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
try {
  for (const [width, height, phone] of [[1360, 900, false], [390, 844, true]]) {
    const caption = "Photo receipt " + randomUUID().slice(0, 8);
    const booking = randomUUID();
    await call(route, { Ops: [{ ID: randomUUID(), Kind: "expense", Target: booking, Base: 0, Data: { Date: day, Label: caption, Amount: 1250, Method: "Bar" } }] });
    const context = await browser.newContext({ viewport: { width, height }, isMobile: phone, hasTouch: phone });
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(origin);
    await page.locator("#login [name=user]").fill("leitung");
    await page.locator("#login [name=pass]").fill(testPassword());
    await page.locator("#login button:not([type=button])").click();
    await page.locator("#fiscal-switch").waitFor({ state: "attached" });
    await openSidebar(page);
    await page.locator("#fiscal-switch summary").click();
    await page.locator('[data-fiscal="' + year.ID + '"]').click();
    await page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
    await openPage(page, "Cashbook");
    await page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));

    const attach = async (file) => {
      await page.locator('[data-booking-detail="' + booking + '"]').click();
      const detail = page.getByRole("dialog", { name: "Booking details" });
      await detail.getByRole("button", { name: "Attach receipt", exact: true }).click();
      const form = page.locator("#entry-dialog #record");
      await form.locator("[name=file]").setInputFiles(file);
      await form.getByText("A photo larger than 4 MiB is reduced before it is saved", { exact: false }).waitFor();
      await form.locator("button:not([type=button])").click();
    };

    // Over the limit: reduced to a JPEG within it, and the confirmation says so
    // politely, not as an alert.
    await attach({ name: "till-photo.jpeg", mimeType: "image/jpeg", buffer: large });
    const confirmed = page.locator("#confirmation");
    await confirmed.getByText("The photo was reduced to stay within 4 MiB", { exact: false }).waitFor();
    assert.equal(await confirmed.getAttribute("role"), "status");
    assert.equal(await page.locator("#notice").innerText(), "");
    let entries = (await call(route, {})).entries;
    const reduced = entries.find((r) => r.Kind === "attachment" && r.Data.Reference === booking);
    assert.equal(reduced.Data.Filename, "till-photo.jpg");
    assert.ok(Number(reduced.Data.Fields.size) <= 4 << 20);
    await page.locator('[data-booking-detail="' + booking + '"]').click();
    const detail = page.getByRole("dialog", { name: "Booking details" });
    const link = detail.getByRole("link", { name: "Open receipt" }).first();
    const stored = await page.request.get(new URL(await link.getAttribute("href"), origin).href);
    assert.equal(stored.status(), 200);
    const meta = await sharp(Buffer.from(await stored.body())).metadata();
    // The first step that fits: 2400, 2000 or 1600 pixels on the long side.
    assert.equal(meta.format, "jpeg");
    assert.ok([2400, 2000, 1600].includes(meta.width), "Unexpected width " + meta.width);
    assert.equal(meta.height, Math.round((meta.width * 2) / 3));
    await page.keyboard.press("Escape");
    await detail.waitFor({ state: "hidden" });

    // Within the limit: stored byte for byte as chosen.
    await attach({ name: "small.jpg", mimeType: "image/jpeg", buffer: small });
    await page.locator("#entry-dialog").waitFor({ state: "hidden" });
    let kept;
    for (let tries = 0; !kept && tries < 40; tries++) {
      if (tries) await page.waitForTimeout(250);
      entries = (await call(route, {})).entries;
      kept = entries.find((r) => r.Kind === "attachment" && r.Data.Reference === booking && r.Data.Filename === "small.jpg");
    }
    assert.ok(kept, "The small photo was not saved.");
    assert.equal(await confirmed.innerText(), "", "A photo within the limit is not reported as reduced.");
    assert.equal(Number(kept.Data.Fields.size), small.length);

    // A WebP within the limit is stored as a JPEG of at most 2400 pixels, and the confirmation says so.
    await attach({ name: "screen.webp", mimeType: "image/webp", buffer: screenshot });
    await confirmed.getByText("The picture was stored as a JPEG of at most 2400 pixels", { exact: false }).waitFor();
    let converted;
    for (let tries = 0; !converted && tries < 40; tries++) {
      if (tries) await page.waitForTimeout(250);
      converted = (await call(route, {})).entries.find((r) => r.Kind === "attachment" && r.Data.Reference === booking && r.Data.Filename === "screen.jpg");
    }
    assert.ok(converted, "The screenshot was not saved as a JPEG.");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "The page is wider than the screen.");
    assert.deepEqual(errors, []);
    await context.close();
  }
} finally {
  await browser.close();
}
console.log("PASS receipt photos over 4 MiB are reduced before saving on a computer and a phone; a WebP within the limit becomes a JPEG and says so; smaller JPEGs stay as chosen");
