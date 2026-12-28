// While the server restarts, the proxy in front of it answers with a page of
// its own, and for a moment the database may be out. A page opened or reloaded
// meanwhile says that it waits and goes on by itself where it was, instead of
// a sign-in form that could not work either. A save says what is certain: one
// the server says changed nothing leaves the form open and can be sent again
// at once, one without an answer of the server waits until the entries were
// checked. The browser's own words for a lost connection and the proxy's page
// show nowhere. Every booking here is invented.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { chromium } from "./english-browser.mjs";
import { onlineClient, unusedYears, within } from "./local-api.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";
import { holdCheck } from "./navigation.mjs";

const origin = disposableURL(), call = await onlineClient();
const tag = randomUUID().slice(0, 8);
const [Y] = await unusedYears(call, 2300, 2380);
const year = await call("years", { Name: "Restart practice " + Y, Starts: Y + "-01-01", Ends: Y + "-12-31" });
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General);
await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": ledger.ID });
const stored = async (label) => (await call("online?event=" + ledger.ID, {})).entries.filter((r) => r.Data.Label === label).length;
const address = "#Journal/" + year.ID + "/" + ledger.ID;
// What a proxy answers for a server that is not there.
const proxyPage = { status: 502, contentType: "text/html", body: "<html><head><title>502 Bad Gateway</title></head><body><center><h1>502 Bad Gateway</h1></center></body></html>" };
const nothingChanged = "The server could not carry this out. This attempt changed nothing. Try again.";
// Begins an answer and falls silent in the middle of it.
const halting = createServer((_, response) => {
  response.writeHead(200, { "Content-Type": "application/json" });
  response.write("[");
}).listen(0, "127.0.0.1");
await once(halting, "listening");

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const errors = [];
try {
  for (const viewport of [{ width: 1360, height: 900 }, { width: 390, height: 844 }]) {
    const at = " at " + viewport.width + " px";
    const context = await browser.newContext({ viewport, hasTouch: viewport.width < 600 });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on("pageerror", (error) => errors.push(error.message));
    const dialog = page.locator("dialog[open]"), form = dialog.locator("#record");
    const button = (scope, name) => scope.getByRole("button", { name, exact: true });
    const card = page.getByRole("heading", { name: "BONFIRE is not answering", exact: true });
    const cashbook = page.getByRole("heading", { name: "Cashbook", exact: true });
    const idle = () => page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
    const plain = async (where) => assert.doesNotMatch(await page.locator("body").innerText(), /Failed to fetch|Load failed|NetworkError|Bad Gateway|<html/, where + at);
    const signIn = async () => {
      await page.locator("#login [name=user]").fill("leitung");
      await page.locator("#login [name=pass]").fill(testPassword());
      await page.locator("#login button:not([type=button])").click();
    };
    const waiting = async (where) => {
      await card.waitFor();
      assert.equal(await page.locator("#login").count(), 0, where + ": a sign-in form shows" + at);
      assert.equal(await page.evaluate(() => location.hash), address, where + ": the address changed" + at);
      await plain(where);
    };
    const fill = async (label) => {
      await page.locator("main").getByRole("button", { name: "Record transaction", exact: true }).first().click();
      await form.locator("[name=Label]").fill(label);
      await form.locator("[name=Date]").fill(Y + "-03-04");
      await form.locator("[name=amount]").fill("8,10");
    };
    // Keeps a request waiting until it is released, and answers it then. The
    // pause gives the page time to do what it must not do with the answer.
    const hold = async (pattern, answer, before = 0) => {
      const arrived = Promise.withResolvers(), late = Promise.withResolvers(), answered = Promise.withResolvers();
      let left = before;
      await page.route(pattern, async (route) => {
        if (left-- > 0) return route.continue();
        arrived.resolve();
        await late.promise;
        await route.fulfill(answer).catch(() => {});
        answered.resolve();
      }, { times: before + 1 });
      return {
        arrival: () => within(arrived.promise, "The page never asked for " + pattern + at),
        release: async () => {
          late.resolve();
          await within(answered.promise, "The late answer to " + pattern + " never left" + at);
          await page.waitForTimeout(500);
        },
      };
    };
    const refusal = { status: 401, contentType: "application/json", body: JSON.stringify({ message: "Sign in again." }) };
    await page.goto(origin + "/" + address);
    await signIn();
    await cashbook.waitFor();
    await idle();

    // An entry is open when the page is reloaded while the server restarts.
    const kept = "Kept entry " + viewport.width + " " + tag;
    await fill(kept);
    let down = proxyPage, asked = 0;
    const start = "**/api/workplace*";
    await page.route(start, (route) => (asked++, down ? route.fulfill(down) : route.continue()));
    await page.reload();
    await waiting("A reload during the restart");
    // The page asks again by itself; the card stays as it is meanwhile, and
    // with it the place of the keyboard.
    await button(page, "Try again now").focus();
    await page.waitForRequest(start);
    await page.waitForTimeout(200);
    assert.ok(await button(page, "Try again now").evaluate((b) => b === document.activeElement), "The card was drawn again" + at);
    down = null;
    await dialog.getByText("This tab had an entry open before the page was reloaded.", { exact: false }).waitFor();
    assert.equal(await card.count(), 0);
    await button(dialog, "Resume entry").click();
    await form.waitFor();
    assert.equal(await form.locator("[name=Label]").inputValue(), kept);
    assert.equal(await form.locator("[name=amount]").inputValue(), "8,10");
    await button(dialog, "Save").click();
    await dialog.waitFor({ state: "detached" });
    assert.equal(await stored(kept), 1);

    // The database fails after the session was found: the same card, and the
    // button goes on at once.
    const later = "**/api/online?*";
    await page.route(later, (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ message: "The database operation failed." }) }));
    await page.reload();
    await waiting("A failure on the way to the page");
    await page.unroute(later);
    await button(page, "Try again now").click();
    await cashbook.waitFor();
    await idle();

    // So does the proxy's page instead of the workspace the address names,
    // which is read after the default one: that one does not open in its place.
    let read = 0;
    await page.route(later, (route) => (read++ ? route.fulfill(proxyPage) : route.continue()), { times: 2 });
    await page.reload();
    await waiting("A failure before the workspace of the address");
    await cashbook.waitFor();
    assert.equal(await page.evaluate(() => location.hash), address, "Another workspace opened" + at);
    await idle();

    // Asked for, the sign-in form comes at once although an attempt still
    // waits for an answer: about the session, about the years, or about the
    // workspace the address names, which it reads after the first one. What
    // that attempt gets later neither replaces the form nor undoes the sign-in.
    // Until the page is open nobody asks how long the sign-in lasts either: a
    // refusal would show the form beside an attempt still under way.
    let lasting = 0;
    await page.route("**/api/session", (route) => (lasting++, route.continue()));
    for (const [held, before] of [[start, 0], ["**/api/years", 0], [later, 1]]) {
      down = proxyPage;
      await page.reload();
      await waiting("A reload before " + held);
      const request = await hold(held, proxyPage, before);
      if (held !== start) down = null;
      const known = lasting;
      await button(page, "Try again now").click();
      await request.arrival();
      await page.waitForTimeout(200);
      assert.equal(lasting, known, "The session was asked about before the page was open" + at);
      await button(page, "Go to sign-in").click();
      await page.locator("#login").waitFor();
      down = null;
      // Longer than the pause before its next attempt.
      const since = asked;
      await page.waitForTimeout(5500);
      assert.equal(await page.locator("#login").count(), 1, "The sign-in form asked for was replaced" + at);
      assert.equal(asked, since, "The page went on trying behind the sign-in form" + at);
      await signIn();
      await cashbook.waitFor();
      await idle();
      await request.release();
      await fill("After " + held);
      await button(dialog, "Cancel").click();
      await dialog.waitFor({ state: "detached" });
    }

    assert.ok(lasting > 0, "The session was never asked about" + at);

    // An attempt that has failed leaves nothing on its way either: the refusal
    // of what it asked beside the question that failed comes after the next
    // sign-in.
    const beside = await hold("**/api/events", refusal);
    await page.route("**/api/years", async (route) => {
      await beside.arrival();
      down = proxyPage;
      await route.fulfill(proxyPage);
    }, { times: 1 });
    await page.reload();
    await waiting("A failure beside an open question");
    await button(page, "Go to sign-in").click();
    await page.locator("#login").waitFor();
    down = null;
    await signIn();
    await cashbook.waitFor();
    await idle();
    await beside.release();
    assert.equal(await page.locator("#login").count(), 0, "A late refusal undid the sign-in" + at);
    await fill("After a late refusal");
    await button(dialog, "Cancel").click();
    await dialog.waitFor({ state: "detached" });

    // Nor does a refusal undo the next sign-in that belongs to the one before,
    // under which an open page had asked.
    const before = await hold("**/api/session", refusal);
    await page.reload();
    await cashbook.waitFor();
    await idle();
    await before.arrival();
    await page.request.post(origin + "/api/logout");
    await page.locator("main").getByRole("button", { name: "Refresh entries", exact: true }).click();
    await page.locator("#login").waitFor();
    await signIn();
    await cashbook.waitFor();
    await idle();
    await before.release();
    assert.equal(await page.locator("#login").count(), 0, "A refusal of the sign-in before undid the next one" + at);

    // A sign-in that has ended still asks for a new one at once.
    await page.request.post(origin + "/api/logout");
    await page.reload();
    await page.locator("#login").waitFor();
    assert.equal(await card.count(), 0, "An ended sign-in looks like a restart" + at);
    await signIn();
    await cashbook.waitFor();
    await idle();
    await page.unroute(start);

    // The server says that this attempt changed nothing: the form stays open,
    // and the next Save records the entry once.
    const refused = "Refused entry " + viewport.width + " " + tag;
    await fill(refused);
    await page.route(later, (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ message: nothingChanged, code: "unchanged" }) }), { times: 1 });
    await button(dialog, "Save").click();
    await dialog.getByText(nothingChanged, { exact: false }).waitFor();
    assert.ok(await form.evaluate((f) => !f.inert), "The form is locked although nothing was stored" + at);
    assert.equal(await button(dialog, "Refresh entries").count(), 0);
    assert.equal(await stored(refused), 0);
    await button(dialog, "Save").click();
    await dialog.waitFor({ state: "detached" });
    assert.equal(await stored(refused), 1);

    // The proxy's page says nothing about the save: it may have arrived. The
    // page looks it up by itself, and it is booked once.
    const lost = "Lost answer " + viewport.width + " " + tag;
    await fill(lost);
    await page.route(later, async (route) => {
      await route.fetch();
      await route.fulfill(proxyPage);
    }, { times: 1 });
    const checked = await holdCheck(page);
    await button(dialog, "Save").click();
    await dialog.getByText("BONFIRE is checking whether the entry was saved", { exact: false }).waitFor();
    assert.ok(await form.evaluate((f) => f.inert), "An unconfirmed entry can be changed" + at);
    await plain("A save without an answer");
    checked();
    await dialog.waitFor({ state: "detached" });
    await page.locator("#confirmation").getByText("BONFIRE checked that the entry is stored once.", { exact: false }).waitFor();
    assert.equal(await stored(lost), 1);

    // Reading again without a connection says so in the page's words.
    await page.route(later, (route) => route.abort("failed"), { times: 1 });
    await page.locator("main").getByRole("button", { name: "Refresh entries", exact: true }).click();
    await page.getByText("The server cannot be reached. Check the connection and try again.", { exact: false }).first().waitFor();
    await plain("A reading without an answer");

    // A server that falls silent in the middle of a start, without closing the
    // connection, counts as not answering after a while, also within an answer
    // it has begun. The page tries again.
    await page.clock.install();
    for (const begun of [false, true]) {
      const silent = "http://127.0.0.1:" + halting.address().port + "/", taken = Promise.withResolvers();
      // An answer begun has reached the page before its clock runs on.
      if (begun) page.waitForResponse((response) => response.url() === silent).then(taken.resolve, taken.reject);
      await page.route("**/api/years", (route) => (begun ? route.continue({ url: silent }) : taken.resolve()), { times: 1 });
      await page.reload();
      await within(taken.promise, "The start never asked for the years" + at);
      await page.waitForTimeout(300);
      await page.clock.runFor(20001);
      await waiting(begun ? "A server fallen silent within an answer" : "A server fallen silent");
      await page.clock.runFor(2001);
      await cashbook.waitFor();
    }
    await context.close();
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  halting.closeAllConnections();
  halting.close();
}
console.log("PASS a restarting server: the page waits and goes on by itself, and a save says what is certain");
