// A large receipt photo is reduced in the browser before it is saved, on a
// computer and on a phone, and loses the place it was taken; the form says so
// and offers full resolution. A small photo keeps its picture as it is.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import sharp from "sharp";
import { chromium } from "./english-browser.mjs";
import { onlineClient } from "./local-api.mjs";
import { openPage, openSidebar } from "./navigation.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";
import { barePicture } from "../web/photo.js";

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
    .withExif({ IFD0: { Make: "Invented camera" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "48/1 12/1 3000/100" } })
    .jpeg({ quality: 100 })
    .toBuffer();
const large = await noise(3000, 2000);
assert.ok(large.length > 4 << 20, "The synthetic photo is not above the limit: " + large.length);
const small = await noise(400, 300), medium = await noise(1000, 800);
assert.ok(small.length < 700_000 && medium.length > 700_000 && medium.length < 4 << 20, small.length + " " + medium.length);
// A large screenshot within the limit, in a format the server does not take.
const screenshot = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: { r: 230, g: 240, b: 250 } } }).webp().toBuffer();
assert.ok(screenshot.length < 4 << 20);
// Damaged from its second segment on, with the place it was taken still inside.
const damaged = Buffer.concat([small.subarray(0, small.indexOf(Buffer.from([0xff, 0xdb]))), Buffer.alloc(2000)]);
assert.ok(damaged.includes("Invented camera") && barePicture(new Uint8Array(damaged)) === null);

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

    const attach = async (file, full = false) => {
      await page.locator('[data-booking-detail="' + booking + '"]').click();
      const detail = page.getByRole("dialog", { name: "Booking details" });
      await detail.getByRole("button", { name: "Attach receipt", exact: true }).click();
      const form = page.locator("#entry-dialog #record");
      await form.locator("[name=file]").setInputFiles(file);
      await form.getByText("Photos are saved without the place they were taken, large ones reduced.", { exact: false }).waitFor();
      const box = form.locator(".photo-size");
      if (file.buffer === small || file.buffer === damaged) {
        await page.waitForTimeout(300);
        assert.equal(await box.isVisible(), false, "A small photo offers a choice it does not need.");
      } else await box.getByText(file.buffer === screenshot ? /^Will be saved as a JPEG with / : /^Will be reduced from .+ to .+\.$/).waitFor();
      if (full) {
        await box.getByRole("checkbox", { name: "Keep full resolution, for a receipt that is hard to read" }).check();
        await box.getByText(/^Will be saved in full resolution with /).waitFor();
      }
      await form.locator("button:not([type=button])").click();
    };

    // Over the limit: reduced to a JPEG within it, and the confirmation says so
    // politely, not as an alert.
    await attach({ name: "till-photo.jpeg", mimeType: "image/jpeg", buffer: large });
    const confirmed = page.locator("#confirmation");
    await confirmed.getByText("Saved. The photo was reduced; the reduced picture is the one archived.", { exact: true }).waitFor();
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
    assert.equal(meta.exif, undefined, "The stored photo still says where it was taken.");
    assert.ok([2400, 2000, 1600].includes(meta.width), "Unexpected width " + meta.width);
    assert.equal(meta.height, Math.round((meta.width * 2) / 3));
    await page.keyboard.press("Escape");
    await detail.waitFor({ state: "hidden" });

    // Small: only what the phone wrote beside the picture is left out.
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
    const bare = Buffer.concat(barePicture(new Uint8Array(small)));
    assert.ok(bare.length < small.length);
    assert.equal(kept.Data.Fields.sha256, createHash("sha256").update(bare).digest("hex"));

    // In full resolution when asked for.
    await attach({ name: "full.jpg", mimeType: "image/jpeg", buffer: medium }, true);
    await page.locator("#entry-dialog").waitFor({ state: "hidden" });
    let whole;
    for (let tries = 0; !whole && tries < 40; tries++) {
      if (tries) await page.waitForTimeout(250);
      whole = (await call(route, {})).entries.find((r) => r.Kind === "attachment" && r.Data.Reference === booking && r.Data.Filename === "full.jpg");
    }
    assert.equal(whole?.Data.Fields.sha256, createHash("sha256").update(Buffer.concat(barePicture(new Uint8Array(medium)))).digest("hex"));

    // A WebP within the limit is stored as a JPEG of at most 2400 pixels, and the confirmation says so.
    await attach({ name: "screen.webp", mimeType: "image/webp", buffer: screenshot });
    await confirmed.getByText("Saved. The picture was stored as a JPEG; that picture is the one archived.", { exact: true }).waitFor();
    let converted;
    for (let tries = 0; !converted && tries < 40; tries++) {
      if (tries) await page.waitForTimeout(250);
      converted = (await call(route, {})).entries.find((r) => r.Kind === "attachment" && r.Data.Reference === booking && r.Data.Filename === "screen.jpg");
    }
    assert.ok(converted, "The screenshot was not saved as a JPEG.");

    // A damaged one is refused: nobody could look at it, and it would keep the place it was taken.
    await attach({ name: "damaged.jpg", mimeType: "image/jpeg", buffer: damaged });
    await page.locator("#entry-error").getByText("This photo cannot be read. Take it again or choose another file.", { exact: true }).waitFor();
    assert.deepEqual((await call(route, {})).entries.filter((r) => r.Data.Filename === "damaged.jpg"), []);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "The page is wider than the screen.");
    assert.deepEqual(errors, []);
    await context.close();
  }
} finally {
  await browser.close();
}
console.log("PASS large receipt photos are reduced before saving on a computer and a phone, or kept in full resolution on request; a WebP becomes a JPEG and says so; no stored photo says where it was taken, and a damaged one is refused");
