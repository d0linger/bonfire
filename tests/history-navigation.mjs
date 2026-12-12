// Each page has its own entry in the browser's history: Back closes a dialog or
// the menu first and stays on the page, then returns to the previous page, and
// a reload opens the page and workspace it was on.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "./english-browser.mjs";
import { onlineClient } from "./local-api.mjs";
import { openSidebar } from "./navigation.mjs";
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
const tab = (page, name) => page.locator("#tabbar").getByRole("button", { name, exact: true });

try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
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
  await page.locator("#sidebar").waitFor({ state: "hidden" });
  await settled(page);
  assert.match(await hash(page), new RegExp("^#Übersicht/" + year.ID + "/"));

  await tab(page, "Cashbook").click();
  await heading(page, "Cashbook");
  assert.match(await hash(page), new RegExp("^#Journal/" + year.ID + "/"));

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
  await record.getByRole("button", { name: /Record transaction/ }).click();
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
  await page.locator("nav").getByRole("button", { name: "Contacts", exact: true }).click();
  await settled(page);
  await heading(page, "Contacts");
  await page.goBack();
  await settled(page);
  await heading(page, "Cashbook");
  assert.match(await hash(page), /^#Journal\//);
  await page.goForward();
  await settled(page);
  await heading(page, "Contacts");

  // A reload opens the event workspace and page it was on.
  await tab(page, "Events").click();
  await settled(page);
  await page.locator('[data-space="' + festival.ID + '"]').click();
  await settled(page);
  const inEvent = await hash(page);
  assert.ok(inEvent.endsWith("/" + festival.ID), "The address does not name the event: " + inEvent);
  await page.reload();
  await page.locator("#tabbar button").first().waitFor();
  await settled(page);
  assert.equal(await hash(page), inEvent);
  assert.match(await page.locator("#workspace-picker").innerText(), new RegExp(festival.Name));
  // Back after the reload returns to the event list of the year.
  await page.goBack();
  await settled(page);
  assert.ok(!(await hash(page)).includes(festival.ID), "Back stayed in the event.");

  // An address naming a workspace that does not exist opens the default one.
  await page.goto(origin + "/#Journal/" + year.ID + "/" + randomUUID());
  await page.locator("#tabbar button").first().waitFor();
  await settled(page);
  assert.equal(await page.locator("#login").count(), 0);
  assert.deepEqual(errors, []);
  console.log("PASS Back asks before a typed entry is discarded, closes dialogs and the menu first, returns to the previous page, and a reload keeps the page");
} finally {
  await browser.close();
}
