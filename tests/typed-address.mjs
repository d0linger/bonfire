// An address typed or pasted into the tab while an action runs opens once it
// is done: one that names only a page opens in the fiscal year the action
// chose, and of two typed meanwhile the later one opens. An address typed
// while an earlier one is still opening takes over, and Back then leads to
// the earlier one and the page before, each once. Back pressed meanwhile is
// not taken and keeps the typed address, also where it leads to an address
// typed before, and one typed while a booking is saved in its dialog opens
// once the save is done.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "./english-browser.mjs";
import { onlineClient, unusedYears } from "./local-api.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";
const origin = disposableURL(), call = await onlineClient();
const [A, B] = await unusedYears(call, 7000, 8000, 2);
const ya = await call("years", { Name: "Typed address " + A, Starts: A + "-01-01", Ends: A + "-12-31" });
const yb = await call("years", { Name: "Typed address " + B, Starts: B + "-01-01", Ends: B + "-12-31" });
const la = (await call("events?year=" + ya.ID)).find((e) => e.General);
const lb = (await call("events?year=" + yb.ID)).find((e) => e.General);
await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": la.ID });
const label = "Typed address booking " + randomUUID().slice(0, 8);
const booking = { ID: randomUUID(), Kind: "expense", Target: randomUUID(), Base: 0, Data: { Date: A + "-05-05", Label: label, Amount: 1234, Method: "Überweisung", Category: "Insurance" } };
await call("online?event=" + la.ID, { Ops: [booking] });
const fair = await call("events", { Year: ya.ID, Name: "Typed address fair " + A, Starts: A + "-06-01", Ends: A + "-06-01" });
const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const errors = [];
const page = await (await browser.newContext({ viewport: { width: 1360, height: 900 } })).newPage();
page.setDefaultTimeout(15000);
page.on("pageerror", (error) => errors.push(error.message));
await page.goto(origin + "/#Journal/" + ya.ID + "/" + la.ID);
await page.locator("#login [name=user]").fill("leitung");
await page.locator("#login [name=pass]").fill(testPassword());
await page.locator("#login button:not([type=button])").click();
await page.waitForFunction(() => location.hash.startsWith("#Journal") && document.querySelector('article[aria-busy="false"]'));
// Requests to the server are held back while slow is set, so the action
// they belong to is still running when the address is typed.
let slow = false;
await page.route("**/api/**", async (route) => { if (slow) await new Promise((r) => setTimeout(r, 2500)); await route.continue().catch(() => {}); });
// Waits until the page named is open in the fiscal year named, shown as the
// current entry of the navigation (an event's pages under Events) and of the
// fiscal year switch, and no action runs any more.
const opened = (name, year, entry = name) =>
  page.waitForFunction(
    ([name, year, entry]) => {
      const [current, chosen] = decodeURIComponent(location.hash).slice(1).split("/");
      return (
        current === name &&
        chosen === year &&
        document.querySelector('article[aria-busy="false"]') &&
        document.querySelector('nav [data-page="' + entry + '"][aria-current="page"]') &&
        document.querySelector('#fiscal-switch [data-fiscal="' + year + '"][aria-current="true"]')
      );
    },
    [name, year, entry],
  );
async function slowSwitch(id) {
  slow = true;
  await page.locator("#fiscal-switch summary").click();
  await page.locator('#fiscal-switch [data-fiscal="' + id + '"]').click();
  await page.waitForFunction(() => document.querySelector('article[aria-busy="true"]'));
  slow = false;
}
// 1. A page-only address opens in the year the running switch chose.
await slowSwitch(yb.ID);
await page.goto(origin + "/#Kontakte");
await opened("Kontakte", yb.ID);
// 2. Two addresses typed while a switch runs: the later one opens.
await slowSwitch(ya.ID);
await page.goto(origin + "/#Journal/" + yb.ID);
await page.goto(origin + "/#Spenden/" + ya.ID + "/" + la.ID);
await opened("Spenden", ya.ID);
// 3. An address typed while another typed one, naming no fiscal year, is
// still opening: the later one opens, and Back leads to the earlier one in
// the year it was typed in, then to the page before.
slow = true;
await page.goto(origin + "/#Zahlungen//" + fair.ID);
await page.waitForFunction(() => document.querySelector('article[aria-busy="true"]'));
slow = false;
await page.goto(origin + "/#Journal/" + yb.ID + "/" + lb.ID);
await opened("Journal", yb.ID);
await page.goBack();
await opened("Zahlungen", ya.ID, "Veranstaltungen");
await page.goBack();
await opened("Spenden", ya.ID);
// 4. Back pressed while a typed address waits is not taken, and the typed
// address still opens.
await slowSwitch(yb.ID);
await page.goto(origin + "/#Kontakte");
await page.goBack();
await opened("Kontakte", yb.ID);
// 5. Back pressed while two typed addresses wait leads to the earlier one,
// but is not taken: the later one opens. The earlier one keeps the fiscal
// year the switch chose, also when Forward reaches it from another year.
await slowSwitch(ya.ID);
await page.goto(origin + "/#Kontakte");
await page.goto(origin + "/#Spenden");
await page.goBack();
await opened("Spenden", ya.ID);
await page.evaluate(() => history.go(-2));
await opened("Kontakte", yb.ID);
await page.goForward();
await opened("Kontakte", ya.ID);
// 6. An address typed while a booking is saved in its dialog opens once the
// save is done and the dialog closed.
await page.goto(origin + "/#Journal/" + ya.ID + "/" + la.ID);
await opened("Journal", ya.ID);
await page.locator('[data-booking-detail="' + booking.Target + '"]').click();
await page.locator("#entry-dialog").getByRole("button", { name: "Use as new booking" }).click();
await page.locator("#record [name=Date]").fill(A + "-06-06");
slow = true;
await page.locator("#record").getByRole("button", { name: "Save", exact: true }).click();
await page.waitForFunction(() => document.querySelector('article[aria-busy="true"]'));
slow = false;
await page.goto(origin + "/#Kontakte/" + ya.ID + "/" + la.ID);
await opened("Kontakte", ya.ID);
assert.equal(await page.locator("#entry-dialog[open]").count(), 0);
const copies = (await call("online?event=" + la.ID, {})).entries.filter((r) => r.Kind === "expense" && r.Data.Label === label);
assert.equal(copies.length, 2);
await browser.close();
assert.deepEqual(errors, []);
console.log("PASS a typed address waits for a running action or save, opens in its fiscal year, gives way to a later one, outlasts an ignored Back, also to an earlier typed address, and keeps Back in order");
