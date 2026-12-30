// Each page has its own entry in the browser's history: Back closes a dialog or
// the menu first and stays on the page, then returns to the previous page, and
// a reload opens the page and workspace it was on. An entry of the navigation
// is a link to where a plain click on it leads, so it opens the same page in a
// new tab.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "./english-browser.mjs";
import { onlineClient } from "./local-api.mjs";
import { navEntry, openSidebar } from "./navigation.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

const origin = disposableURL(), day = "2862-06-14", call = await onlineClient();
const year =
  (await call("years")).find((y) => y.Starts === day) ||
  (await call("years", { Name: "History practice", Starts: day, Ends: day }));
const festival = await call("events", { Name: "History fair " + randomUUID().slice(0, 8), Year: year.ID, Starts: day, Ends: day });

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const settled = (page) => page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
const heading = (page, name) => page.locator("article h1", { hasText: name }).first().waitFor();
const hash = (page) => page.evaluate(() => decodeURIComponent(location.hash));
const tab = (page, name) => navEntry(page.locator("#tabbar"), name);
// The mark beside the page's name in the top bar is the icon the navigation
// shows for the current page, never a picture.
const markIsPageIcon = async (page) => {
  assert.equal(await page.locator("#station img").count(), 0);
  assert.equal(
    await page.locator("#station svg").innerHTML(),
    await page.locator('nav [data-page][aria-current="page"] svg').first().innerHTML(),
  );
};
async function signIn(page) {
  await page.locator("#login [name=user]").fill("leitung");
  await page.locator("#login [name=pass]").fill(testPassword());
  await page.locator("#login button:not([type=button])").click();
  await page.locator("#fiscal-switch").waitFor({ state: "attached" });
}

try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin);
  await signIn(page);
  await openSidebar(page);
  await page.locator("#fiscal-switch summary").click();
  await page.locator('[data-fiscal="' + year.ID + '"]').click();
  await page.locator("#sidebar").waitFor({ state: "hidden" });
  await settled(page);
  assert.match(await hash(page), new RegExp("^#Übersicht/" + year.ID + "/"));
  await markIsPageIcon(page);
  const overviewMark = await page.locator("#station svg").innerHTML();

  await tab(page, "Cashbook").click();
  await heading(page, "Cashbook");
  assert.match(await hash(page), new RegExp("^#Journal/" + year.ID + "/"));
  await markIsPageIcon(page);
  assert.notEqual(await page.locator("#station svg").innerHTML(), overviewMark);

  // Back closes the open dialog and stays on the cashbook.
  await tab(page, "Record").click();
  await page.getByRole("dialog", { name: "Record" }).waitFor();
  await page.goBack();
  // The dialog element stays in the page; Back only closes it.
  await page.waitForFunction(() => !document.querySelector("#entry-dialog[open]"), null, { timeout: 5000 })
    .catch(() => assert.fail("Back left the dialog open."));
  await heading(page, "Cashbook");
  assert.match(await hash(page), /^#Journal\//);

  // A typed entry is not lost to Back, Android's back gesture included: the
  // first Back asks, as Escape does, and a second one discards it.
  await tab(page, "Record").click();
  const record = page.getByRole("dialog", { name: "Record" });
  await record.waitFor();
  await record.getByRole("button", { name: /Another transaction/ }).click();
  await record.locator('#record [name="amount"]').fill("12,34");
  await page.goBack();
  await record.locator(".discard-check").waitFor();
  assert.equal(await record.locator('#record [name="amount"]').inputValue(), "12,34");
  assert.match(await hash(page), /^#Journal\//);
  await page.goBack();
  await page.waitForFunction(() => !document.querySelector("#entry-dialog[open]"), null, { timeout: 5000 })
    .catch(() => assert.fail("A second Back left the dialog open."));
  await heading(page, "Cashbook");

  // Back closes the menu and stays on the cashbook.
  await page.locator("#menu-toggle").click();
  await page.locator("nav").waitFor();
  await page.goBack();
  await page.locator("nav").waitFor({ state: "hidden" });
  await heading(page, "Cashbook");

  // Back and Forward move between pages.
  await page.locator("#menu-toggle").click();
  await page.locator("nav").getByRole("link", { name: "Contacts", exact: true }).click();
  await settled(page);
  await heading(page, "Contacts");
  await page.goBack();
  await settled(page);
  await heading(page, "Cashbook");
  assert.match(await hash(page), /^#Journal\//);
  await page.goForward();
  await settled(page);
  await heading(page, "Contacts");
  await markIsPageIcon(page);

  // A reload opens the event workspace and page it was on.
  await tab(page, "Events").click();
  await settled(page);
  await page.locator('[data-space="' + festival.ID + '"]').click();
  await settled(page);
  const inEvent = await hash(page);
  assert.ok(inEvent.endsWith("/" + festival.ID), "The address does not name the event: " + inEvent);
  const read = [];
  page.on("request", (request) => {
    const { pathname, searchParams } = new URL(request.url());
    if (pathname === "/api/online") read.push(searchParams.get("event"));
  });
  await page.reload();
  await page.locator("#tabbar :is(button, a)").first().waitFor();
  await settled(page);
  assert.equal(await hash(page), inEvent);
  // It reads that event's entries and no other workspace's on the way.
  assert.deepEqual(read, [festival.ID]);
  assert.match(await page.locator("#workspace-picker").innerText(), new RegExp(festival.Name));
  // In the event, the bar's Cashbook leads to the general cashbook of the year.
  const fromEvent = await tab(page, "Cashbook").getAttribute("href");
  assert.match(fromEvent, new RegExp("^#Journal/" + year.ID + "/[0-9a-f-]{36}$"));
  assert.ok(!fromEvent.endsWith(festival.ID), "The cashbook link stays in the event: " + fromEvent);
  // Back after the reload returns to the event list of the year.
  await page.goBack();
  await settled(page);
  assert.ok(!(await hash(page)).includes(festival.ID), "Back stayed in the event.");

  // An address chosen while the page still loads, as from a bookmark, is the one that opens.
  let answer;
  const late = new Promise((done) => (answer = done)), entries = "**/api/online?*";
  await page.route(entries, async (route) => {
    await late;
    await route.continue();
  });
  read.length = 0;
  await Promise.all([page.waitForRequest(entries), page.reload()]);
  const chosen = "/#Kontakte/" + year.ID + "/" + festival.ID;
  await page.goto(origin + chosen);
  answer();
  await heading(page, "Contacts");
  await settled(page);
  assert.equal("/" + (await hash(page)), chosen);
  assert.equal(read.at(-1), festival.ID);
  await page.unroute(entries);

  // An address naming a workspace that does not exist opens the overview of the
  // default one, a year's its general cashbook.
  for (const [address, opens] of [["Journal/" + year.ID + "/" + randomUUID(), /^#Übersicht\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/], ["Kontakte/" + year.ID, new RegExp("^#Kontakte/" + year.ID + "/[0-9a-f-]{36}$")]]) {
    await page.goto("about:blank");
    read.length = 0;
    await page.goto(origin + "/#" + address);
    await page.locator("#tabbar :is(button, a)").first().waitFor();
    await settled(page);
    assert.equal(await page.locator("#login").count(), 0);
    assert.match(await hash(page), opens);
    assert.notEqual((await hash(page)).split("/").pop(), festival.ID);
    assert.deepEqual(read, [(await hash(page)).split("/").pop()], address);
  }

  // On a computer, a middle click opens the sidebar's Cashbook in a new tab
  // and leaves this one in the event; the new tab shows what a plain click
  // shows.
  const desk = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const desktop = await desk.newPage();
  desktop.setDefaultTimeout(12000);
  desktop.on("pageerror", (error) => errors.push(error.message));
  await desktop.goto(origin + "/" + inEvent);
  await signIn(desktop);
  await settled(desktop);
  assert.equal(await hash(desktop), inEvent);
  const cashbook = desktop.locator("nav").getByRole("link", { name: "Cashbook", exact: true });
  assert.equal(await cashbook.getAttribute("href"), fromEvent);
  const [opened] = await Promise.all([desk.waitForEvent("page"), cashbook.click({ button: "middle" })]);
  opened.on("pageerror", (error) => errors.push(error.message));
  await opened.locator("#fiscal-switch").waitFor({ state: "attached" });
  await settled(opened);
  await heading(opened, "Cashbook");
  assert.equal(await hash(desktop), inEvent, "The middle click left the event in this tab.");
  await cashbook.click();
  await settled(desktop);
  await heading(desktop, "Cashbook");
  assert.equal(await hash(desktop), fromEvent);
  assert.equal(await hash(opened), fromEvent);
  assert.equal(await opened.locator("#workspace-picker").innerText(), await desktop.locator("#workspace-picker").innerText());
  // Ctrl (⌘ on a Mac) and a click open it in a new tab as well, and nothing here changes.
  await Promise.all([
    desk.waitForEvent("page"),
    desktop.locator("nav").getByRole("link", { name: "Contacts", exact: true }).click({ modifiers: ["ControlOrMeta"] }),
  ]);
  assert.equal(await hash(desktop), fromEvent);
  await desk.close();
  assert.deepEqual(errors, []);
  console.log("PASS Back asks before a typed entry is discarded, closes dialogs and the menu first, returns to the previous page, a reload keeps the page, and a navigation link opens the same page in a new tab");
} finally {
  await browser.close();
}
