// An address typed or pasted into the tab while an action runs opens once it
// is done: read again then, so one that names only a page opens in the fiscal
// year the action chose, and of two typed meanwhile the later one opens. An
// address typed while an earlier one is still opening takes over, and Back
// then leads to the earlier one and the page before, each once.
import assert from "node:assert/strict";
import { chromium } from "./english-browser.mjs";
import { onlineClient, unusedYears } from "./local-api.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";
const origin = disposableURL(), call = await onlineClient();
const [A, B] = await unusedYears(call, 7000, 8000, 2);
const ya = await call("years", { Name: "Typed address " + A, Starts: A + "-01-01", Ends: A + "-12-31" });
const yb = await call("years", { Name: "Typed address " + B, Starts: B + "-01-01", Ends: B + "-12-31" });
const la = (await call("events?year=" + ya.ID)).find((e) => e.General);
const lb = (await call("events?year=" + yb.ID)).find((e) => e.General);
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
await browser.close();
assert.deepEqual(errors, []);
console.log("PASS a typed address waits for a running action, opens in its fiscal year, gives way to a later one and keeps Back in order");
