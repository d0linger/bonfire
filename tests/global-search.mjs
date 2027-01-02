// One search covers every workspace an account may open: Ctrl+K or the
// sidebar's entry opens it on a computer, More on a phone. A hit names its
// fiscal year and workspace and opens them on the page that lists it, with the
// booking's details. The single keys N, / and ? act outside fields and dialogs
// and can be turned off; Ctrl+K still leads back to the switch.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "./english-browser.mjs";
import { admin, basic, createUser, onlineClient } from "./local-api.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

const origin = disposableURL(), call = await onlineClient();
const yearOf = async (Name, day) =>
  (await call("years")).find((y) => y.Starts === day) || call("years", { Name, Starts: day, Ends: day });
const springDay = "2871-03-14", autumnDay = "2872-10-03";
const spring = await yearOf("Search spring", springDay), autumn = await yearOf("Search autumn", autumnDay);
const ledger = (await call("events?year=" + spring.ID)).find((e) => e.General);
const fair = await call("events", { Year: autumn.ID, Name: "Search fair " + randomUUID().slice(0, 6), Starts: autumnDay, Ends: autumnDay });
const mark = "Glowworm" + randomUUID().slice(0, 6);
const payer = "Ferncliff" + randomUUID().slice(0, 6);
const income = (Label, Date, Data = {}) => ({
  ID: randomUUID(), Kind: "income", Target: randomUUID(), Base: 0, Data: { Label, Date, Amount: 4250, Method: "Bar", ...Data },
});
await call("online?event=" + ledger.ID, { Ops: [income(mark + " rent", springDay)] });
await call("online?event=" + fair.ID, { Ops: [income(mark + " tickets", autumnDay, { Fields: { payer } })] });
// Without digits, which a search for a house number would find.
const person = "Cressida" + randomUUID().slice(0, 8).replace(/\d/g, (n) => "ghijklmnop"[n]);
await call("online?event=" + ledger.ID, {
  Ops: [{ ID: randomUUID(), Kind: "contact", Target: randomUUID(), Base: 0, Data: { Label: person, Date: springDay, Category: "Tinkers", Address: "Glow Lane 17", Note: "Wickmaker" } }],
});

// A Read account granted the fair finds the fair's booking and nothing else.
const reader = "search-reader-" + randomUUID().slice(0, 8), readerPassword = randomUUID();
await createUser(admin, { Name: reader, Password: readerPassword, Role: "Read", Event: fair.ID });
const asReader = await onlineClient(basic(reader, readerPassword));
assert.deepEqual((await asReader("search", { Query: mark })).hits.map((h) => h.Label), [mark + " tickets"]);
await asReader("search", { Query: "x" }, 422);

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const errors = [];
const settled = (page) => page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
const openDialog = (page) => page.waitForFunction(() => document.querySelector("#entry-dialog[open]"));
// The search shares the dialog with the booking: a hit has opened once the
// dialog holds something other than the search, at the hit's address.
async function hitOpened(page, address) {
  await page.waitForFunction(() => document.querySelector("#entry-dialog[open]:not(.search-dialog)"));
  try {
    await page.waitForFunction((want) => decodeURIComponent(location.hash) === want, address);
  } catch (error) {
    const seen = await page.evaluate(() => ({ hash: decodeURIComponent(location.hash), state: history.state, title: document.querySelector("#entry-title")?.textContent }));
    throw new Error("Expected " + address + ", saw " + JSON.stringify(seen), { cause: error });
  }
}
const noDialog = (page) => page.waitForFunction(() => !document.querySelector("dialog[open]"));
async function signIn(page) {
  page.setDefaultTimeout(12000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin);
  await page.locator("#login [name=user]").fill("leitung");
  await page.locator("#login [name=pass]").fill(testPassword());
  await page.locator("#login button:not([type=button])").click();
  await page.locator("#fiscal-switch").waitFor({ state: "attached" });
  await settled(page);
}
async function checkView(page, where) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), where + " is wider than the screen.");
  const report = await new AxeBuilder({ page })
    .include("#entry-dialog")
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) })), [], where);
}
// Searches for the run's word and waits for both bookings.
async function searchBoth(page) {
  const dialog = page.getByRole("dialog", { name: "Search everywhere" });
  await dialog.waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("name")), "query");
  await dialog.getByRole("searchbox").fill("x");
  await dialog.getByText("Enter at least two characters.").waitFor();
  await dialog.getByRole("searchbox").fill(mark);
  await dialog.getByText("2 hits", { exact: true }).waitFor();
  const hits = dialog.locator(".search-hit");
  assert.equal(await hits.count(), 2);
  // A hit reads from its left edge, not from the middle of the button.
  for (const [hit, title] of await hits.evaluateAll((list) =>
    list.map((h) => [h.getBoundingClientRect().left, h.querySelector(".hit-title").getBoundingClientRect().left])))
    assert.ok(title - hit <= 16, "A hit's text does not start at its left edge: " + (title - hit) + " px.");
  return { dialog, hits };
}

try {
  // On a computer, Ctrl+K opens the search; a hit in another fiscal year opens
  // that year's event on its payments, with the booking's details.
  const desk = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await desk.newPage();
  await signIn(page);
  await page.keyboard.press("Control+K");
  const { dialog, hits } = await searchBoth(page);
  const ticketHit = hits.filter({ hasText: mark + " tickets" });
  const place = await ticketHit.innerText();
  assert.match(place, new RegExp("Search autumn · " + fair.Name));
  assert.match(place, /42,50/);
  await checkView(page, "The search on a computer");
  await ticketHit.click();
  await hitOpened(page, "#Zahlungen/" + autumn.ID + "/" + fair.ID);
  assert.match(await page.locator("#entry-dialog").innerText(), new RegExp(mark + " tickets"));
  await page.keyboard.press("Escape");
  await noDialog(page);

  // Words, an amount and a date find a booking together, in any order; the hit
  // names the field its line does not show. The list on the page searches alike.
  await page.keyboard.press("Control+K");
  await dialog.waitFor();
  await dialog.getByRole("searchbox").fill("3.10. 42,50 " + payer.toLowerCase());
  await dialog.getByText("1 hit", { exact: true }).waitFor();
  assert.equal(await dialog.locator(".hit-found").innerText(), "Payer: " + payer);
  await checkView(page, "A hit found by its payer");
  await dialog.getByRole("searchbox").fill(payer + " >42,50");
  await dialog.getByText("No booking and no contact with “" + payer + " >42,50”.", { exact: true }).waitFor();
  // Escape would first empty the search field.
  await dialog.locator(".entry-close").click();
  await noDialog(page);
  const listed = async (query) => {
    await page.locator("#filter [name=filter]").fill(query);
    await page.keyboard.press("Enter");
    await page.locator(".chips .chip").filter({ hasText: query }).waitFor();
    return page.locator("article [data-booking-detail]").evaluateAll((all) => new Set(all.map((b) => b.dataset.bookingDetail)).size);
  };
  assert.equal(await listed(payer + " 42,50 3.10.2872"), 1);
  assert.equal(await listed(payer + " <42,50"), 0);
  await page.getByRole("button", { name: "Clear all filters", exact: true }).first().click();

  // N records with the page's Record button, / goes to the page's search, and
  // in a field the same keys are typed.
  assert.equal(await page.locator('article [aria-keyshortcuts="N"]').count(), 1);
  await page.locator("article h1").first().click();
  await page.keyboard.press("n");
  await openDialog(page);
  await page.keyboard.press("Escape");
  await noDialog(page);
  // In a narrow window that button is in the quick navigation.
  const wide = page.viewportSize();
  await page.setViewportSize({ width: 500, height: wide.height });
  await page.locator("article h1").first().click();
  await page.keyboard.press("n");
  await page.locator("#entry-dialog [data-quick-kind]").first().waitFor();
  await page.keyboard.press("Escape");
  await noDialog(page);
  await page.setViewportSize(wide);
  await page.locator("article h1").first().click();
  await page.keyboard.press("/");
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-keyshortcuts")), "/");
  await page.keyboard.type("n?");
  assert.equal(await page.evaluate(() => document.activeElement.value), "n?");
  assert.equal(await page.locator("dialog[open]").count(), 0);
  // The list followed the search, and does so back.
  await page.locator(".chips .chip").waitFor();
  await page.locator("#filter [name=filter]").fill("");
  await page.locator(".chips").waitFor({ state: "detached" });

  // ? lists the shortcuts; with the single keys off, N does nothing, and
  // Ctrl+K leads back to the switch.
  await page.locator("article h1").first().click();
  await page.keyboard.press("?");
  const help = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await help.waitFor();
  await checkView(page, "The shortcuts on a computer");
  await help.getByRole("checkbox", { name: "Single-key shortcuts N, / and ?" }).uncheck();
  await page.keyboard.press("Escape");
  await noDialog(page);
  await page.locator("article h1").first().click();
  await page.keyboard.press("n");
  await page.keyboard.press("?");
  await page.waitForTimeout(300);
  assert.equal(await page.locator("dialog[open]").count(), 0, "A single key acted while turned off.");
  assert.equal(await page.locator("article [aria-keyshortcuts]").count(), 0);
  await page.keyboard.press("Control+K");
  await dialog.waitFor();
  await dialog.getByRole("button", { name: "Keyboard shortcuts" }).click();
  await help.getByRole("checkbox", { name: "Single-key shortcuts N, / and ?" }).check();
  await page.keyboard.press("Escape");
  await noDialog(page);
  assert.equal(await page.locator('article [aria-keyshortcuts="N"]').count(), 1);

  // A fiscal year and cashbook created after this page loaded its lists, with
  // more bookings of one name than the journal lists at first: in ascending
  // order the newest is past them, and its hit opens it all the same.
  const taken = new Set((await call("years")).map((y) => y.Starts.slice(0, 4)));
  let overflowYear = 0;
  while (!overflowYear || taken.has(String(overflowYear))) overflowYear = 6000 + Math.floor(Math.random() * 1000);
  const late = await call("years", { Name: "Search overflow " + overflowYear, Starts: overflowYear + "-01-01", Ends: overflowYear + "-12-31" });
  const lateLedger = (await call("events?year=" + late.ID)).find((e) => e.General);
  await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": lateLedger.ID });
  const many = "Firefly" + randomUUID().slice(0, 6);
  const older = Array.from({ length: 200 }, () => income(many, overflowYear + "-02-01"));
  const newest = income(many, overflowYear + "-11-30");
  newest.Data.Amount = 9900;
  await call("online?event=" + lateLedger.ID, { Ops: [...older, newest] });
  await page.locator('article [data-column="date"]').click();
  await settled(page);
  await page.keyboard.press("Control+K");
  await dialog.waitFor();
  await dialog.getByRole("searchbox").fill(many);
  const first = dialog.locator(".search-hit").first();
  await first.filter({ hasText: /99,00/ }).waitFor();
  await first.click();
  await hitOpened(page, "#Journal/" + late.ID + "/" + lateLedger.ID);
  assert.match(await page.locator("#entry-dialog").innerText(), /99,00/);
  await page.keyboard.press("Escape");
  await noDialog(page);
  // A booking entered in the open workspace elsewhere, as in another tab,
  // is read in before its hit opens.
  const elsewhere = "Moth" + randomUUID().slice(0, 6);
  await call("online?event=" + lateLedger.ID, { Ops: [income(elsewhere + " stall", overflowYear + "-12-01")] });
  await page.keyboard.press("Control+K");
  await dialog.waitFor();
  await dialog.getByRole("searchbox").fill(elsewhere);
  await dialog.getByText("1 hit", { exact: true }).waitFor();
  await dialog.locator(".search-hit").first().click();
  await hitOpened(page, "#Journal/" + late.ID + "/" + lateLedger.ID);
  assert.match(await page.locator("#entry-dialog").innerText(), new RegExp(elsewhere + " stall"));
  await page.keyboard.press("Escape");
  await noDialog(page);

  // A contact is found by its name, group and address, which the hit names, and
  // opens on its page. The list there follows the same rules: a house number
  // counts as a whole, and the date and the note of a contact, which show
  // nowhere, find nothing.
  await page.keyboard.press("Control+K");
  await dialog.waitFor();
  const hidden = [person + " lane 1", person + " 2871", person + " wickmaker"];
  for (const query of hidden) {
    await dialog.getByRole("searchbox").fill(query);
    await dialog.getByText("No booking and no contact with “" + query + "”.", { exact: true }).waitFor();
    await dialog.getByRole("searchbox").fill(person + " tinkers lane 17");
    await dialog.getByText("1 hit", { exact: true }).waitFor();
  }
  assert.deepEqual(await dialog.locator(".hit-found").allInnerTexts(), ["Group: Tinkers", "Address: Glow Lane 17"]);
  await dialog.locator(".search-hit").click();
  await page.waitForFunction((want) => decodeURIComponent(location.hash).startsWith(want), "#Kontakte/" + spring.ID + "/" + ledger.ID + "?contact=");
  await noDialog(page);
  assert.ok((await page.locator("#contact-who").innerText()).includes(person));
  const people = async (query, count) => {
    await page.locator("[name=contactSearch]").fill(query);
    assert.equal(await page.locator("#contact-list li:not([hidden])", { hasText: person }).count(), count, query);
  };
  for (const query of hidden) {
    await people(query, 0);
    await people(person + " tinkers lane 17", 1);
  }
  await desk.close();

  // On a phone, the bar at the top holds the search; a hit in the other year
  // opens that year's general cashbook with the booking's details.
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const mobile = await phone.newPage();
  await signIn(mobile);
  await mobile.locator(".topbar").getByRole("button", { name: "Search everywhere" }).click();
  const found = await searchBoth(mobile);
  await checkView(mobile, "The search on a phone");
  await found.hits.filter({ hasText: mark + " rent" }).click();
  await hitOpened(mobile, "#Journal/" + spring.ID + "/" + ledger.ID);
  assert.match(await mobile.locator("#entry-dialog").innerText(), new RegExp(mark + " rent"));
  assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "The booking on a phone is wider than the screen.");
  await phone.close();

  // Shown in German, a hit names the general cashbook in German; a
  // workspace its users named keeps its name.
  const german = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  await german.addInitScript(() => localStorage.setItem("bonfire-language", "de"));
  const deutsch = await german.newPage();
  await signIn(deutsch);
  await deutsch.keyboard.press("Control+K");
  await deutsch.locator("#global-search [name=query]").fill(mark);
  await deutsch.locator(".search-hit").nth(1).waitFor();
  const places = await deutsch.locator(".search-hit .hit-place").allInnerTexts();
  assert.ok(places.includes("Search spring · Allgemeines Kassenbuch"), JSON.stringify(places));
  assert.ok(places.includes("Search autumn · " + fair.Name), JSON.stringify(places));
  await deutsch.locator("#global-search [name=query]").fill(payer);
  assert.equal(await deutsch.locator(".search-hit .hit-found").innerText(), "Zahler: " + payer);
  await german.close();
  assert.deepEqual(errors, []);
  console.log("PASS search across workspaces and years on a computer and a phone, by words, amount and date with the field a hit was found in, contacts by name, group and address, Read access limits, keyboard shortcuts N, / and ? and their switch, Ctrl+K, the general cashbook named in German");
} finally {
  await browser.close();
}
