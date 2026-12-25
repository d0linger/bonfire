// The closing counts of twelve wallets, one after the other: each form hands
// on to the next wallet still pending, says what was just saved and never what
// is expected, and the last one shows the takings of all. The first count is
// opened from its wallet, so nobody searches a list. All names are invented.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { countID } from "../web/domain.js";
import { chromium } from "./english-browser.mjs";
import { onlineClient, unusedYears } from "./local-api.mjs";
import { chooseFiscalYear, openPage } from "./navigation.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

const origin = disposableURL(), call = await onlineClient();
const tag = randomUUID().slice(0, 8);
const [Y] = await unusedYears(call, 6100, 6999), day = Y + "-08-01";
const year = await call("years", { Name: "Counting year " + Y, Starts: Y + "-01-01", Ends: Y + "-12-31" });
const event = (name) => call("events", { Name: name + " " + tag, Year: year.ID, Starts: day, Ends: Y + "-08-02" });
const post = (to, ...Ops) => call("online?event=" + to.ID, { Ops: Ops.map((o) => ({ ID: randomUUID(), Target: randomUUID(), Base: 0, ...o })) });
const count = async (Wallet, Phase, Amount) => ({ Kind: "count", Target: await countID("count", Wallet, Phase), Data: { Date: day, Label: "Count", Wallet, Phase, Amount, Fields: { countMode: "amount" } } });
const stored = async (at) => (await call("online?event=" + at.ID, {})).entries.filter((r) => r.Kind === "count" && r.Data.Phase === "Ende").map((r) => r.Data);

// Ten tills in two bars and two on their own, opened with € 100,00 each.
const fete = await event("Counting fete"), alone = await event("Single till"), together = await event("Pooled fete"), bare = await event("Fete without wallets");
const [north, south] = [randomUUID(), randomUUID()];
const names = Array.from({ length: 12 }, (_, i) => "Till " + (i + 1)), ids = names.map(() => randomUUID());
await post(fete, ...[[north, "North bar"], [south, "South bar"]].map(([Target, Label]) => ({ Kind: "bar", Target, Data: { Date: day, Label } })));
await post(fete, ...names.map((Label, i) => ({ Kind: "wallet", Target: ids[i], Data: { Date: day, Label, Bar: i < 5 ? north : i < 10 ? south : "" } })));
await post(fete, ...(await Promise.all(ids.map((id) => count(id, "Anfang", 10000)))));
const only = randomUUID(), pair = [randomUUID(), randomUUID()];
await post(alone, { Kind: "wallet", Target: only, Data: { Date: day, Label: "Only till" } });
await post(together, ...pair.map((Target, i) => ({ Kind: "wallet", Target, Data: { Date: day, Label: "Desk " + (i + 1) } })));

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const errors = [];
try {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin);
  await page.locator("#login [name=user]").fill("leitung");
  await page.locator("#login [name=pass]").fill(testPassword());
  await page.locator("#login button:not([type=button])").click();
  await page.locator("#fiscal-switch").waitFor({ state: "attached" });
  await chooseFiscalYear(page, year.ID);
  const walletsOf = async (id) => {
    await openPage(page, "Events");
    await page.locator('[data-space="' + id + '"]').click();
    await page.locator(".tabs").getByRole("link", { name: "Wallets", exact: true }).click();
  };
  const dialog = page.locator("dialog[open]"), form = dialog.locator("#record"), title = dialog.locator("#entry-title");
  const next = form.getByRole("button", { name: "Save and next wallet", exact: true }), save = form.getByRole("button", { name: "Save", exact: true });
  const amount = form.locator("[name=amount]"), wallet = form.locator("[name=Wallet]");
  const plain = async (locator) => (await locator.innerText()).replaceAll("\u00a0", " ").trim();
  const pending = (name) => page.locator(".wallet-table").getByRole("button", { name: "Pending · Count closing balance · " + name, exact: true });

  await walletsOf(fete.ID);
  // Nothing is counted yet, so no note asks for the rest; each wallet's own
  // cell opens its count, and one closed again gives the focus back.
  assert.equal(await page.getByText("Closing count pending").count(), 0);
  await pending("Till 3").click();
  await title.waitFor();
  assert.equal(await title.innerText(), "Count closing balance · Till 3 · 1 of 12 wallets");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  assert.ok(await pending("Till 3").evaluate((b) => b === document.activeElement));

  let clicks = 0;
  const click = async (target) => {
    await target.click();
    clicks++;
  };
  await click(pending("Till 1"));
  for (const [i, name] of names.entries()) {
    await page.waitForFunction((text) => document.querySelector("dialog[open] #entry-title")?.textContent === text, "Count closing balance · " + name + " · " + (i + 1) + " of 12 wallets");
    assert.equal(await wallet.inputValue(), ids[i]);
    assert.ok(await amount.evaluate((input) => input === document.activeElement && !input.value));
    if (!i) {
      await form.locator("[name=Date]").fill(Y + "-08-02");
      await form.locator("[name=Status]").selectOption("Bestätigt");
      await amount.focus();
    }
    // The day and the status chosen first stay for the rest, and the line
    // names the wallet before: what was counted and, only now, what it took.
    assert.deepEqual([await form.locator("[name=Date]").inputValue(), await form.locator("[name=Status]").inputValue()], [Y + "-08-02", "Bestätigt"]);
    if (i) assert.equal(await plain(dialog.locator(".note")), "Saved: " + names[i - 1] + " · Closing count: € " + (149 + i) + ",00 · Cash takings: € " + (49 + i) + ",00");
    assert.doesNotMatch(await dialog.innerText(), new RegExp(name + " · Closing"));
    await page.keyboard.type(150 + i + ",00");
    if (i < 11) await click(next);
  }
  // The last wallet has none after it.
  assert.equal(await next.count(), 0);
  await click(save);
  await dialog.getByRole("heading", { name: "All wallets are counted", exact: true }).waitFor();
  assert.equal(clicks, 13);
  const rows = await dialog.locator("tbody tr").evaluateAll((list) => list.map((tr) => [...tr.cells].map((c) => c.textContent.replaceAll("\u00a0", " "))));
  assert.deepEqual(rows[0], ["All wallets", "€ 1.866,00", "€ 1.200,00", "€ 666,00"]);
  // The wallets stand as in the page's table: by bar, then by name.
  assert.deepEqual(rows.slice(1).map((r) => r[0]), names);
  assert.deepEqual(rows[12], ["Till 12", "€ 161,00", "€ 100,00", "€ 61,00"]);
  const report = await new AxeBuilder({ page }).include("dialog[open]").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) })), []);
  await dialog.locator(".actions").getByRole("button", { name: "Close", exact: true }).click();
  await dialog.waitFor({ state: "detached" });
  const counts = await stored(fete);
  assert.deepEqual(ids.map((id) => counts.find((c) => c.Wallet === id)).map((c) => [c.Amount, c.Date, c.Status]), ids.map((_, i) => [15000 + i * 100, Y + "-08-02", "Bestätigt"]));

  // Counted together, no wallet stands alone: nothing leads to a next one.
  // Counted one by one in coins and notes, the way of counting stays.
  await walletsOf(together.ID);
  await pending("Desk 1").click();
  await form.locator("[name=field_countScope]").selectOption("all");
  assert.equal(await next.isVisible(), false);
  assert.equal(await title.innerText(), "Count closing balance");
  await form.locator("[name=field_countScope]").selectOption("wallet");
  // Another wallet in hand than the one opened: the title follows the choice.
  await wallet.selectOption(pair[1]);
  assert.equal(await title.innerText(), "Count closing balance · Desk 2 · 1 of 2 wallets");
  await form.locator("[name=field_countMode]").selectOption("pieces");
  await form.locator("[name=coin5000]").fill("3");
  await next.click();
  // After the last wallet of the table the first one left follows.
  await page.waitForFunction(() => document.querySelector("dialog[open] #entry-title")?.textContent === "Count closing balance · Desk 1 · 2 of 2 wallets");
  // Without an opening count the takings are not known, and not made up.
  assert.equal(await plain(dialog.locator(".note")), "Saved: Desk 2 · Closing count: € 150,00");
  assert.equal(await form.locator("[name=field_countMode]").inputValue(), "pieces");
  assert.ok(await form.locator(".pieces input").first().evaluate((input) => input === document.activeElement));
  // Someone else counts it first: the save is refused and nothing is doubled.
  await post(together, await count(pair[0], "Ende", 2000));
  await form.locator("[name=coin5000]").fill("1");
  await save.click();
  await dialog.locator(".entry-error, .entry-status").filter({ hasText: /./ }).first().waitFor();
  assert.deepEqual((await stored(together)).map((c) => c.Amount).sort((a, b) => a - b), [2000, 15000]);
  await page.keyboard.press("Escape");
  if (await dialog.count()) await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });

  // What cannot be settled yet is said once, not wallet by wallet.
  await page.getByText("Opening and closing counts are needed to settle Desk 1, Desk 2.", { exact: true }).waitFor();

  // An event with one wallet has neither a next one nor a summary.
  await walletsOf(alone.ID);
  await page.getByRole("button", { name: "Count closing balance", exact: true }).click();
  assert.equal(await title.innerText(), "Count closing balance · Only till");
  assert.equal(await next.count(), 0);
  await amount.fill("80");
  await save.click();
  await dialog.waitFor({ state: "detached" });
  // One without a wallet is counted as a whole.
  await walletsOf(bare.ID);
  await page.getByRole("button", { name: "Count closing balance", exact: true }).click();
  assert.equal(await form.locator("[name=field_countScope]").inputValue(), "all");
  assert.equal(await wallet.isVisible() || await next.isVisible(), false);
  await amount.fill("90");
  await save.click();
  await dialog.waitFor({ state: "detached" });
  assert.deepEqual((await stored(bare)).map((c) => [c.Amount, c.Wallet || ""]), [[9000, ""]]);

  // On a phone, in German: the names of the pending wallets lead to their
  // counts, and form, buttons and summary stay within the screen.
  const phone = await event("Phone fete"), desks = [randomUUID(), randomUUID(), randomUUID()];
  await post(phone, ...desks.map((Target, i) => ({ Kind: "wallet", Target, Data: { Date: day, Label: "Geldtasche der Schießbude " + (i + 1) } })));
  await post(phone, ...(await Promise.all([count(desks[0], "Anfang", 5000), count(desks[1], "Anfang", 5000), count(desks[2], "Anfang", 5000), count(desks[0], "Ende", 9000)])));
  await page.evaluate(() => localStorage.setItem("bonfire-language", "de"));
  await page.setViewportSize({ width: 390, height: 844 });
  // A fresh start of the page, which reads the new event along.
  await page.goto("about:blank");
  await page.goto(origin + "/#Geldtaschen/" + year.ID + "/" + phone.ID);
  const fits = () => page.evaluate(() => {
    const box = document.querySelector("dialog[open]") || document.documentElement;
    return box.scrollWidth <= box.clientWidth && [...box.querySelectorAll("button")].filter((b) => b.offsetParent).every((b) => b.getBoundingClientRect().right <= innerWidth);
  });
  const named = page.locator(".note.warn").getByRole("button", { name: "Endbestand zählen · Geldtasche der Schießbude 2", exact: true });
  await named.waitFor();
  assert.ok((await named.boundingBox()).height >= 44);
  assert.ok(await fits());
  await named.click();
  assert.equal(await title.innerText(), "Endbestand zählen · Geldtasche der Schießbude 2 · 2 von 3 Geldtaschen");
  assert.ok(await fits());
  await amount.fill("70+5,50");
  await form.getByRole("button", { name: "Speichern + nächste Geldtasche", exact: true }).click();
  await dialog.getByText("Gespeichert: Geldtasche der Schießbude 2 · Endzählung: € 75,50 · Bareinnahmen: € 25,50").waitFor();
  assert.ok(await fits());
  // The form is longer than the phone; what is left to enter is in view.
  await page.waitForFunction(() => {
    const field = document.querySelector("dialog[open] [name=amount]"), box = field.getBoundingClientRect();
    return field === document.activeElement && document.elementFromPoint(box.left + 20, box.top + box.height / 2) === field;
  });
  await amount.fill("60");
  await form.getByRole("button", { name: "Speichern", exact: true }).click();
  await dialog.getByRole("heading", { name: "Alle Geldtaschen sind gezählt", exact: true }).waitFor();
  assert.ok(await fits());
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
console.log("PASS twelve wallets are counted one after the other without a list, with the takings of each once it is saved and of all at the end");
