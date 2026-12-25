// Every page of the program is reached by clicks. The names an address may
// carry come from the program itself, so a page left without a menu entry, as
// the sponsors' page once was, is found here: opened by its address, each
// leads to a page the menus and the pages' own buttons lead to as well.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { adminTabs, consolePages, eventTabs, modules, onlineEventTabs, sectionOf } from "../web/workplace.js";
import { chromium } from "./english-browser.mjs";
import { onlineClient, unusedYears } from "./local-api.mjs";
import { chooseFiscalYear } from "./navigation.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

const origin = disposableURL(), call = await onlineClient();
const [Y] = await unusedYears(call, 7000, 7999);
const year = await call("years", { Name: "Page year " + Y, Starts: Y + "-01-01", Ends: Y + "-12-31" });
const event = await call("events", { Name: "Page fete " + randomUUID().slice(0, 8), Year: year.ID, Starts: Y + "-06-20", Ends: Y + "-06-20" });
const names = new Set([
  ...[modules, eventTabs, onlineEventTabs, adminTabs, consolePages].flat().map(([name]) => name),
  ...[...String(sectionOf).matchAll(/"([^"]+)"/g)].map(([, name]) => name),
  "Konto und Sicherheit",
]);
// The device's setup has no address, and online nothing leads to it.
names.delete("Einrichtung");
assert.ok(names.size > 20 && names.has("Sponsoring") && names.has("Vorlagen"), [...names].join());

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const errors = [];
try {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  context.setDefaultTimeout(15000);
  // Also those of the tabs the addresses are opened in.
  context.on("weberror", (event) => errors.push(event.page()?.url() + ": " + event.error().message));
  const page = await context.newPage();
  await page.goto(origin);
  await page.locator("#login [name=user]").fill("leitung");
  await page.locator("#login [name=pass]").fill(testPassword());
  await page.locator("#login button:not([type=button])").click();
  await page.locator("#fiscal-switch").waitFor({ state: "attached" });
  await chooseFiscalYear(page, year.ID);
  // A page with its workspace: the cashbook and an event have some of the
  // same pages, and a way to one of them is none to the other.
  const pageOf = (hash) => {
    const [name, , space] = decodeURIComponent(hash.slice(1)).split("/");
    return name + (space === event.ID ? " of the event" : "");
  };
  const place = async (tab = page) => {
    await tab.waitForFunction(() => location.hash && !document.querySelector('article[aria-busy="true"]'));
    return pageOf(await tab.evaluate(() => location.hash));
  };

  // From the overview, each entry of a menu, tab or page that leads on is
  // clicked once in either workspace, then those of the pages it opened.
  const reached = new Set([await place()]), clicked = new Set(), places = [await page.evaluate(() => location.hash)];
  const arrive = (wanted) =>
    page.waitForFunction(
      ([names, space]) => {
        const [name, , at] = decodeURIComponent(location.hash.slice(1)).split("/");
        return names.includes(name) && (!space || at === space) && !document.querySelector('article[aria-busy="true"]');
      },
      wanted,
    );
  for (const from of places) {
    const back = async () => {
      if ((await page.evaluate(() => location.hash)) === from) return;
      await page.evaluate((hash) => (location.hash = hash), from);
      await arrive([[decodeURIComponent(from.slice(1).split("/")[0])], from.split("/")[2]]);
    };
    await back();
    // The list of events fills in after its page stands.
    if (from.startsWith("#Veranstaltungsliste")) await page.locator('[data-space="' + event.ID + '"]').waitFor();
    const entries = await page.locator(':is(nav, .tabs, article) :is([data-page], [data-act="accountSecurity"], [data-space="' + event.ID + '"])').evaluateAll((list) =>
      list.map((e) => {
        const [attribute, value] = ["page", "act", "space"].filter((k) => e.dataset[k]).map((k) => [k, e.dataset[k]])[0];
        return [["nav", ".tabs", "article"].find((r) => e.closest(r)) + " [data-" + attribute + '="' + value + '"]', attribute, value];
      }),
    );
    for (const [selector, attribute, value] of entries) {
      const key = selector + (from.includes(event.ID) ? " of the event" : "");
      if (clicked.has(key)) continue;
      clicked.add(key);
      await back();
      const entry = page.locator(selector).first();
      if (selector.startsWith("nav") && !(await entry.isVisible())) await page.locator("#admin-navigation summary").click();
      await entry.click();
      await arrive(
        attribute === "space" ? [["Veranstaltungen"], value]
        : attribute === "act" ? [["Konto und Sicherheit"]]
        : [[value === "Wallet list" ? "Geldtaschenliste" : value, value === "Veranstaltungen" && "Veranstaltungsliste"]],
      );
      const at = await place();
      if (reached.has(at)) continue;
      reached.add(at);
      places.push(await page.evaluate(() => location.hash));
    }
  }
  await page.locator("#fiscal-switch summary").click();
  await page.locator("#fiscal-switch .fiscal-manage").click();
  await arrive([["Geschäftsjahre"]]);
  reached.add(await place());

  // Each name as the address of a new tab, in the cashbook and, for the
  // event's own pages, in the event. The cashbook's menus leave those out, as
  // hardly one has wallets or prices of its own; there the way to the event's
  // page is enough.
  const own = [...eventTabs, ...onlineEventTabs].map(([name]) => name);
  const addresses = [...names].flatMap((name) => (own.includes(name) ? [[name, ""], [name, event.ID]] : [[name, ""]]));
  const lost = [];
  await Promise.all(Array.from({ length: 4 }, async () => {
    const tab = await context.newPage();
    for (let next; (next = addresses.shift());) {
      const [name, space] = next;
      await tab.goto("about:blank");
      await tab.goto(origin + "/#" + [name === "Wallet list" ? "Geldtaschenliste" : name, year.ID, space].map(encodeURIComponent).join("/"));
      await tab.locator("article h1, article h2").first().waitFor();
      const at = await place(tab);
      // The address of a page of the event opens that event, not the cashbook.
      const found = space ? at.endsWith(" of the event") && reached.has(at) : reached.has(at) || reached.has(at + " of the event");
      if (!found) lost.push(name + (space && " of the event") + " → " + at);
    }
  }));
  assert.deepEqual(lost, [], "Only an address leads to these pages. Reached by clicks: " + [...reached].join(", "));
  assert.deepEqual(errors, []);
  console.log("PASS each of " + names.size + " page names leads to one of the " + reached.size + " pages the menus reach");
} finally {
  await browser.close();
}
