// Filters of the booking lists: whom a booking is with, amounts, and what
// counts as income or expense; the overview's figures lead to them, the
// address carries them, and an account keeps some by name. On a computer and
// on a phone.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "./english-browser.mjs";
import { admin, basic, createUser, onlineClient, unusedYears } from "./local-api.mjs";

const call = await onlineClient(), base = process.env.BONFIRE_URL;
const op = (Kind, Data, Target = randomUUID()) => ({ ID: randomUUID(), Kind, Target, Base: 0, Data });
const years = await unusedYears(call, 5300, 6000, 2);
const plain = (text) => text.replace(/\s+/g, " ").trim();

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
try {
  await Promise.all([[1360, 900, false], [390, 844, true]].map(async ([width, height, phone], n) => {
    const y = years[n], day = (monthDay) => y + "-" + monthDay, tag = randomUUID().slice(0, 6);
    const year = await call("years", { Name: "Filter exercise " + y, Starts: day("01-01"), Ends: day("12-31") });
    const ledger = (await call("events?year=" + year.ID)).find((e) => e.General);
    const fair = await call("events", { Name: "Fair " + tag, Year: year.ID, Starts: day("06-01"), Ends: day("06-02") });
    for (const e of [ledger, fair]) await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": e.ID });
    const send = (e, ...Ops) => call("online?event=" + e.ID, { Ops });
    const firm = op("contact", { Date: day("01-01"), Label: "Pump works " + tag }), helper = "Helper " + tag;
    await send(ledger, firm,
      op("opening", { Date: day("01-01"), Label: "Opening balance", Amount: 842000 }),
      op("income", { Date: day("02-01"), Label: "Membership", Amount: 50000, Method: "Überweisung", Category: "Dues" }),
      op("income", { Date: day("03-01"), Label: "Hall rent", Amount: 7500, Method: "Bar", Fields: { payer: helper } }),
      op("donation", { Date: day("03-05"), Label: "Collection box", Amount: 2500, Method: "Bar" }),
      op("refund", { Date: day("03-06"), Label: "Dues paid twice", Amount: 1000, Method: "Überweisung" }),
      op("expense", { Date: day("03-10"), Label: "Hose", Amount: 9900, Method: "Karte", Contact: firm.Target }),
      op("expense", { Date: day("04-10"), Label: "Coupling", Amount: 10000, Method: "Karte", Fields: { issuer: "pump  WORKS " + tag } }),
      op("bill", { Date: day("04-20"), Label: "Pump service", Amount: 36000, Contact: firm.Target }));
    await send(fair, op("expense", { Date: day("06-01"), Label: "Tent", Amount: 30000, Method: "Bar", Contact: firm.Target }), op("income", { Date: day("06-01"), Label: "Tickets", Amount: 40000, Method: "Bar" }));

    const context = await browser.newContext({ viewport: { width, height }, isMobile: phone, hasTouch: phone }), errors = [];
    const signIn = async (authorization) => assert.equal((await context.request.post(base + "/api/login", { headers: { Authorization: authorization } })).status(), 200);
    await signIn(admin);
    const watched = async () => {
      const opened = await context.newPage();
      opened.setDefaultTimeout(12000);
      opened.on("pageerror", (error) => errors.push(error.message));
      return opened;
    };
    const page = await watched(), dialog = page.locator("#entry-dialog"), box = page.locator("#filter");
    const settled = (where = page) => where.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
    const audit = async (what) => {
      const report = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((node) => node.target) })), [], width + " " + what);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), width + " " + what + " is wider than the screen");
    };
    const texts = async (selector, where = page) => (await where.locator(selector).allInnerTexts()).map(plain);
    const chips = (where = page) => texts(".chips .chip", where), listed = async (where = page) => (await texts(".booking-description", where)).sort();
    const sums = () => texts(".sums dd"), entries = async () => (await texts(".journal-basis p strong"))[0];
    const at = (e, query = "") => "#" + (e === ledger ? "Journal" : "Zahlungen") + "/" + year.ID + "/" + e.ID + query;
    const address = (where = page) => where.evaluate(() => decodeURIComponent(location.hash));
    const show = async (...choices) => {
      if (!(await box.locator(".filter-box").evaluate((d) => d.open))) await box.locator(".filter-box > summary").click();
      for (const [name, value] of choices) {
        const input = box.locator("[name=" + name + "]");
        if (["min", "max", "from", "until", "filter"].includes(name)) await input.fill(value);
        else await input.selectOption(value);
      }
      await box.getByRole("button", { name: "Filter", exact: true }).click();
      await settled();
    };
    const clear = () => page.locator('[data-clear-filter="*"]').first().click();

    // The overview: a figure leads to the entries it counts, whose sum it is.
    await page.goto(base + "/#Übersicht/" + year.ID + "/" + ledger.ID);
    // On a phone the figure itself is the way there.
    const tile = (name) => page.locator(".kpi", { has: page.getByText(name, { exact: true }) }), link = (name) => (phone ? tile(name) : tile(name).locator(".kpi-link"));
    await tile("Book balance").waitFor();
    await settled();
    assert.deepEqual(await texts(phone ? ".kpi" : ".kpi-link"), phone
      ? ["Book balance € 8.811,00", "Income € 590,00", "Expenses € 199,00", "Net receipts € 391,00"]
      : ["Calculated: 8.420,00 + 391,00", "Show 4 bookings", "Show 2 bookings", "Calculated: 590,00 − 199,00"]);
    await audit("overview");
    await link("Income").click();
    await settled();
    assert.deepEqual(await listed(), ["Collection box", "Dues paid twice", "Hall rent · " + helper, "Membership"].map((text) => text.split(" · ")[0]));
    assert.deepEqual([await entries(), (await sums())[0], await chips(), await address()], ["4 entries", "€ 590,00", ["Counts as: Income"], at(ledger, "?flow=income")]);
    await page.goBack();
    await link("Expenses").click();
    await settled();
    assert.deepEqual([await listed(), (await sums())[1]], [["Coupling", "Hose"], "€ 199,00"]);
    // What a balance is made of opens the whole list, whatever was filtered before.
    await page.goBack();
    await link("Book balance").click();
    await settled();
    assert.deepEqual([await chips(), await entries(), await address()], [[], "8 entries", at(ledger)]);

    // Whom a booking is with: chosen from those of the list, a typed name that is the contact's included.
    if (!(await box.locator(".filter-box").evaluate((d) => d.open))) await box.locator(".filter-box > summary").click();
    assert.deepEqual(await texts("#filter [name=partner] option"), ["All", helper + " (1)", "Pump works " + tag + " (3)"]);
    await show(["partner", firm.Target], ["min", "99,00+1"]);
    assert.deepEqual([await listed(), await chips(), await sums()],
      [["Coupling", "Pump service"], ["Business partner: Pump works " + tag, "Amount from: € 100,00"], ["€ 0,00", "€ 100,00", "-€ 100,00"]]);
    assert.equal(await box.locator("[name=min]").inputValue(), "100,00");
    await audit("filters");
    await show(["max", "100"]);
    assert.deepEqual(await listed(), ["Coupling"]);
    await show(["max", "99"]);
    await page.getByText("Check the amounts: the first is higher than the second.", { exact: true }).waitFor();
    assert.deepEqual(await listed(), ["Coupling"]);
    await page.locator('[data-clear-filter="max"]').click();
    await page.locator('[data-clear-filter="min"]').click();
    assert.deepEqual(await listed(), ["Coupling", "Hose", "Pump service"]);

    // The address brings the filters back after a reload, for Back and for a
    // link; the search stays with this tab's history.
    await show(["filter", "pump"], ["kind", "bill"]);
    const filters = "?partner=" + firm.Target + "&kind=bill", both = ["Search: “pump”", "Business partner: Pump works " + tag, "Transaction type: Incoming invoice"];
    assert.deepEqual([await chips(), await address()], [both, at(ledger, filters)]);
    const steps = await page.evaluate(() => history.length);
    await page.reload();
    await box.waitFor();
    await settled();
    assert.deepEqual([await chips(), await listed(), await address()], [both, ["Pump service"], at(ledger, filters)]);
    assert.equal(await page.evaluate(() => history.length), steps);
    await page.evaluate((hash) => (location.hash = hash), "#Kontakte/" + year.ID + "/" + ledger.ID);
    await page.locator("article h1", { hasText: "Contacts" }).waitFor();
    assert.equal(await page.locator("#filter [name=filter]").inputValue(), "");
    await page.goBack();
    await box.locator(".filter-box").waitFor();
    await settled();
    assert.deepEqual(await chips(), both);
    const other = await watched();
    await other.goto(base + "/" + at(ledger, filters + "&search=hose&bar=&min=x&colour=red"));
    await other.locator("#filter").waitFor();
    await settled(other);
    assert.deepEqual([await chips(other), await address(other)], [both.slice(1), at(ledger, filters)]);
    // A typed name stays out of the address as the search does, and comes back with the tab's history.
    await other.evaluate((hash) => (location.hash = hash), at(ledger));
    await other.waitForFunction(() => !document.querySelector(".chips .chip"));
    await other.locator(".filter-box > summary").click();
    await other.locator("#filter [name=partner]").selectOption(helper.toLowerCase());
    await other.locator("#filter").getByRole("button", { name: "Filter", exact: true }).click();
    await settled(other);
    assert.deepEqual([await chips(other), await address(other)], [["Business partner: " + helper], at(ledger)]);
    await other.reload();
    await other.locator(".chips .chip").waitFor();
    assert.deepEqual(await chips(other), ["Business partner: " + helper]);
    await other.close();

    // Kept by name: offered beside the quick filters, set while exactly in force.
    const star = (name) => page.locator("[data-kept]", { hasText: name }), pressed = (name) => star(name).getAttribute("aria-pressed");
    const keep = async (name) => {
      await page.getByRole("button", { name: "Save this filter …" }).click();
      await dialog.locator("[name=name]").fill(name);
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
    };
    await page.getByRole("button", { name: "Save this filter …" }).click();
    assert.equal(plain(await dialog.locator("p").first().innerText()), both.join(" · "));
    await dialog.getByText("Offered in every workspace.", { exact: true }).waitFor();
    await audit("saving a filter");
    await page.keyboard.press("Escape");
    await keep("Pump bills");
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await pressed("Pump bills"), "true");
    assert.equal(await page.evaluate(() => document.activeElement.dataset.kept), "Pump bills");
    assert.equal(await page.getByRole("button", { name: "Save this filter …" }).count(), 0);
    await star("Pump bills").click();
    assert.deepEqual([await chips(), await pressed("Pump bills")], [[], "false"]);
    await show(["from", day("03-01")], ["until", day("03-31")]);
    await keep("pump  BILLS");
    await dialog.locator(".entry-error").getByText("A saved filter with this name exists already.", { exact: true }).waitFor();
    await dialog.locator("[name=name]").fill("March");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    await star("Pump bills").click();
    assert.deepEqual([await chips(), await pressed("March"), await pressed("Pump bills")], [both, "false", "true"]);
    // One with days belongs to its workspace; the other is offered in the event too.
    await page.goto(base + "/" + at(fair));
    await page.waitForFunction((id) => location.hash.includes(id), fair.ID);
    await box.waitFor();
    await settled();
    assert.deepEqual(await texts("[data-kept]"), ["★ Pump bills"]);
    await page.getByRole("button", { name: "Rename or delete …" }).click();
    assert.deepEqual(await texts("#entry-dialog .kept-filter small"), ["Belongs to another workspace"]);
    await audit("saved filters");
    await dialog.locator("[name=name0]").fill("March");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await dialog.locator(".entry-error").getByText("A saved filter with this name exists already.", { exact: true }).waitFor();
    await dialog.locator("[name=name0]").fill("Bills of the pump works");
    await dialog.getByLabel("Delete").nth(1).check();
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.deepEqual(await texts("[data-kept]"), ["★ Bills of the pump works"]);
    await page.reload();
    await box.waitFor();
    await settled();
    assert.deepEqual(await texts("[data-kept]"), ["★ Bills of the pump works"]);
    // What another tab saved meanwhile stays, and each name goes to its own filter.
    const store = (more) => page.evaluate((more) => {
      const key = Object.keys(localStorage).find((name) => name.startsWith("bonfire-filters:"));
      localStorage.setItem(key, JSON.stringify([...more, ...JSON.parse(localStorage.getItem(key))]));
    }, more);
    await page.getByRole("button", { name: "Rename or delete …" }).click();
    await store([{ name: "Other tab", space: "", query: "?kind=income" }]);
    await dialog.locator("[name=name0]").fill("Pump works");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.deepEqual(await texts("[data-kept]"), ["★ Other tab", "★ Pump works"]);
    // So does another list it saved under the name of one deleted here.
    await page.getByRole("button", { name: "Rename or delete …" }).click();
    await page.evaluate(() => {
      const key = Object.keys(localStorage).find((name) => name.startsWith("bonfire-filters:"));
      localStorage.setItem(key, localStorage.getItem(key).replace("?kind=income", "?kind=expense"));
    });
    await dialog.getByLabel("Delete").nth(0).check();
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.deepEqual(await texts("[data-kept]"), ["★ Other tab", "★ Pump works"]);
    // Or in another workspace.
    await store([{ name: "Hall", space: "", query: "?kind=income" }]);
    await page.getByRole("button", { name: "Rename or delete …" }).click();
    await page.evaluate((id) => {
      const key = Object.keys(localStorage).find((name) => name.startsWith("bonfire-filters:"));
      localStorage.setItem(key, JSON.stringify(JSON.parse(localStorage.getItem(key)).map((one) => (one.name === "Hall" ? { ...one, space: id } : one))));
    }, fair.ID);
    await dialog.getByLabel("Delete").nth(0).check();
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.deepEqual(await texts("[data-kept]"), ["★ Hall", "★ Other tab", "★ Pump works"]);
    await page.evaluate(() => {
      const key = Object.keys(localStorage).find((name) => name.startsWith("bonfire-filters:"));
      localStorage.setItem(key, JSON.stringify(JSON.parse(localStorage.getItem(key)).filter((one) => one.name !== "Hall")));
    });
    // With no room for another, saving one offers those there are.
    await store(Array.from({ length: 18 }, (_, i) => ({ name: "Filter " + i, space: "", query: "?kind=income" })));
    await star("Pump works").click();
    await show(["min", "1,00"]);
    await page.getByRole("button", { name: "Save this filter …" }).click();
    await dialog.getByText("You have saved 20 filters, the most there can be. Delete one first.", { exact: true }).waitFor();
    for (let i = 0; i < 19; i++) await dialog.getByLabel("Delete").nth(i).check();
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    await keep("From one euro");
    await dialog.waitFor({ state: "hidden" });
    assert.deepEqual(await texts("[data-kept]"), ["★ Pump works", "★ From one euro"]);

    // An address can name a day no calendar has: the list opens without it.
    await page.goto("about:blank");
    await page.goto(base + "/" + at(ledger, "?from=" + y + "-99-99&until=1" + y + "-01-01&kind=income"));
    await box.waitFor();
    await settled();
    assert.deepEqual([await chips(), await listed()], [["Transaction type: Income received"], ["Hall rent", "Membership"]]);
    // The details name the partner and lead to its bookings.
    await page.goto(base + "/" + at(ledger));
    await page.waitForFunction((id) => location.hash.includes(id), ledger.ID);
    await settled();
    await page.locator(".booking-description", { hasText: "Coupling" }).click();
    await dialog.getByText("Business partner", { exact: true }).waitFor();
    await dialog.getByRole("button", { name: "Show all 3 entries" }).click();
    await dialog.waitFor({ state: "hidden" });
    await settled();
    assert.deepEqual([await chips(), await listed()], [["Business partner: Pump works " + tag], ["Coupling", "Hose", "Pump service"]]);

    // Another account in this tab finds the filters of the address at most.
    await show(["filter", "hose"]);
    const reader = "reader-" + tag, secret = randomUUID() + "Aa1!";
    await createUser(admin, { Name: reader, Password: secret, Role: "Read", Event: ledger.ID });
    await signIn(basic(reader, secret));
    await page.reload();
    await box.waitFor();
    await settled();
    assert.deepEqual([await chips(), await texts("[data-kept]")], [["Business partner: Pump works " + tag], []]);
    await clear();
    assert.deepEqual(await chips(), []);
    assert.deepEqual(errors, [], width);
    await context.close();
  }));
  console.log("PASS filters by partner, amount and kind of figure stay in the address and can be kept by name");
} finally {
  await browser.close();
}
