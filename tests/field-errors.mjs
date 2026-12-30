// A refused save marks the field the server names, on a computer and on a
// phone: the field says it is invalid, points at the message and has the
// keyboard, and typing in it takes the mark away. A server error names the
// request, so the log line can be found.
import assert from "node:assert/strict";
import { recordBooking } from "./booking-list.mjs";
import { chromium } from "./english-browser.mjs";
import { onlineClient } from "./local-api.mjs";
import { openPage, openSidebar } from "./navigation.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

const origin = disposableURL(), date = "2541-03-09";
const call = await onlineClient();
const year =
  (await call("years")).find((item) => item.Starts === date) ||
  (await call("years", { Name: "Field errors", Starts: date, Ends: date }));
const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const button = (root, name) => root.getByRole("button", { name, exact: true });

async function cashbook(width, height) {
  const phone = width < 600;
  const context = await browser.newContext({ viewport: { width, height }, isMobile: phone, hasTouch: phone });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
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
  await page.waitForFunction(() => !document.querySelector("article[aria-busy=true]"));
  await openPage(page, "Cashbook");
  await recordBooking(page);
  await page.locator("#record [name=Label]").fill("Refused on purpose");
  await page.locator("#record [name=Date]").fill(date);
  await page.locator("#record [name=amount]").fill("8,10");
  return { context, page, errors };
}

// The next save is answered as given; returns the request's Accept header.
async function answerOnce(page, status, body, headers = {}) {
  let accept = null;
  await page.route(
    "**/api/online?*",
    async (route) => {
      accept = route.request().headers().accept;
      await route.fulfill({ status, contentType: "application/json; charset=utf-8", headers, body: JSON.stringify(body) });
    },
    { times: 1 },
  );
  return () => accept;
}

try {
  for (const [width, height] of [[1360, 900], [390, 844]]) {
    const { context, page, errors } = await cashbook(width, height);
    const dialog = page.getByRole("dialog");
    const amount = page.locator("#record [name=amount]");
    const alert = page.locator("#entry-error");

    const accept = await answerOnce(page, 422, { message: "Enter a valid amount in cents.", code: "amount_invalid", field: "Amount" });
    await button(dialog, "Save").click();
    await alert.getByText("Enter a valid amount in cents.", { exact: true }).waitFor();
    assert.match(accept(), /application\/json/, "The save did not ask for a JSON refusal.");
    assert.equal(await amount.getAttribute("aria-invalid"), "true");
    assert.ok((await amount.getAttribute("aria-describedby")).split(" ").includes("entry-error"));
    assert.equal(await page.evaluate(() => document.activeElement?.name), "amount", "The keyboard is not on the named field.");
    await amount.fill("8,20");
    assert.equal(await amount.getAttribute("aria-invalid"), null, "Typing kept the field marked.");
    assert.ok(!((await amount.getAttribute("aria-describedby")) || "").includes("entry-error"));

    // The field the server names wins over the words of the message.
    await answerOnce(page, 422, { message: "Check the amount and the date.", code: "date_invalid", field: "Date" });
    await button(dialog, "Save").click();
    await alert.getByText("Check the amount and the date.", { exact: true }).waitFor();
    assert.equal(await page.locator("#record [name=Date]").getAttribute("aria-invalid"), "true");
    assert.equal(await amount.getAttribute("aria-invalid"), null);

    // A server error leaves the save unconfirmed and names the first part of
    // the request's ID.
    // It fails the page's own check as well, so the person is asked to look.
    await page.route("**/api/online?*", (route) => route.fulfill({
      status: 500, contentType: "application/json", headers: { "X-Request-ID": "0123abcd-0000-4000-8000-000000000000" },
      body: JSON.stringify({ message: "The database operation failed." }),
    }));
    await button(dialog, "Save").click();
    await alert.getByText("Check the server records after reconnecting. · Reference 0123abcd", { exact: false }).waitFor();
    assert.equal(await page.locator('#record [aria-invalid="true"]').count(), 0, "A server error marked a field.");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "The page is wider than the screen.");
    assert.deepEqual(errors, []);
    await context.close();
  }
} finally {
  await browser.close();
}
console.log("PASS refused saves mark the named field on a computer and a phone; server errors name their request");
