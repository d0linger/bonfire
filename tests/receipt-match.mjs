// A waiting receipt finds the booking entered before it, by the day and the
// amount in its till's code, and one tap attaches it there: from the list of
// waiting receipts on a phone, and beside the form on a computer. Where it could
// be several bookings, or one that has a receipt already, nothing is named.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "./english-browser.mjs";
import { admin, onlineClient, unusedYears } from "./local-api.mjs";

const call = await onlineClient(), base = process.env.BONFIRE_URL, tag = randomUUID().slice(0, 6);
// The days in a till's code are real ones, so the year is one gone by; every run takes the same.
const named = "Receipt match ", years = await call("years"), known = years.find((e) => e.Name.startsWith(named));
const y = known ? Number(known.Name.slice(named.length)) : (await unusedYears(call, 2016, 2024))[0];
const year = known || (await call("years", { Name: named + y, Starts: y + "-01-01", Ends: y + "-12-31" }));
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General), route = "online?event=" + ledger.ID;
await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": ledger.ID });
const entries = async () => (await call(route, {})).entries;
const book = async (Label, day, Amount, Kind = "expense") => {
  const Target = randomUUID();
  await call(route, { Ops: [{ ID: randomUUID(), Kind, Target, Base: 0, Data: { Label: Label + " " + tag, Date: y + "-" + day, Amount, Method: "Bar" } }] });
  return Target;
};
const file = Buffer.from("%PDF-1.4\n%invented\n").toString("base64");
const wait = async (day, Amount, time = "16:21") => {
  const ID = randomUUID();
  await call("waiting-receipts", { ID, Name: "till.pdf", File: file, ...(day && { Printed: y + "-" + day + "T" + time }), Amount });
  return ID;
};
const waiting = async () => (await call("waiting-receipts")).map((r) => r.ID);
const clear = async () => {
  for (const ID of await waiting()) await call("waiting-receipts/change", { ID, Remove: true });
};
await clear();
// Amounts no earlier run on this stack has used.
let last = 1000 + Math.floor(Math.random() * 98e4);
const amount = () => ++last;
const documentOf = async (id) => (await entries()).find((r) => r.ID === id && r.Kind === "attachment")?.Data;

const sending = "**/api/online?event=*";
const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const first = await browser.newContext();
assert.equal((await first.request.post(base + "/api/login", { headers: { Authorization: admin } })).status(), 200);
const storageState = await first.storageState();
async function open(phone, where) {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1360, height: 900 }, isMobile: phone, hasTouch: phone, storageState });
  const page = await context.newPage(), errors = [], dialog = page.locator("#entry-dialog"), rows = dialog.locator("[data-collected]");
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(base + "/#" + encodeURIComponent(where) + "/" + year.ID + "/" + ledger.ID);
  await page.locator("article h1").waitFor();
  await page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
  const row = (id) => dialog.locator('[data-collected="' + id + '"]');
  return {
    page, context, dialog, rows, row,
    fit: (id) => row(id).locator(".receipt-match"),
    note: (id) => row(id).locator(".collected-note"),
    attach: (id) => row(id).getByRole("button", { name: "Attach receipt" }),
    says: (text) => dialog.locator(".collected [role=status]").getByText(text).waitFor(),
    // As many as the server still has.
    counts: async () => {
      const n = (await waiting()).length;
      await dialog.locator(".collected [role=status] strong").getByText(n === 1 ? "1 receipt is waiting for its booking" : n + " receipts are waiting for their booking", { exact: true }).waitFor();
    },
    sheet: async () => {
      await page.locator('#tabbar [data-act="quickRecord"]').click();
      await page.getByRole("button", { name: "Photograph receipts" }).click();
      await dialog.locator(".collected [role=status]").getByText("Loading…").waitFor({ state: "detached" });
    },
    // What is saved waits until the test lets it through.
    hold: async () => {
      let through;
      const held = new Promise((done) => (through = done));
      await page.route(sending, async (r) => {
        if (r.request().postDataJSON()?.Ops?.length) await held;
        await r.continue();
      });
      return through;
    },
    focused: async (what) => assert.ok(await what.evaluate((node) => node === document.activeElement)),
    more: async (id, name) => {
      await row(id).locator("summary").click();
      await row(id).getByRole("button", { name, exact: true }).click();
    },
    fits: async (what) => {
      const report = await new AxeBuilder({ page }).include("#entry-dialog").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((node) => node.target) })), [], what);
      assert.ok(await dialog.evaluate((d) => document.documentElement.scrollWidth <= innerWidth && d.scrollWidth <= d.clientWidth), what + " is wider than the screen");
    },
    close: async () => {
      assert.deepEqual(errors, []);
      await context.close();
    },
  };
}

// The list on a phone: named, attached with one tap each, and nothing said where it is not clear.
async function inTheList() {
  const [a, b, c, d, e] = Array.from({ length: 5 }, amount);
  const screws = await book("Screws", "11-17", a), drinks = await book("Drinks", "12-12", b), fuel = await book("Fuel", "12-29", c);
  await book("Tent", "12-01", d), await book("Tent pegs", "12-03", d);
  const papered = await book("Paint", "12-05", e);
  await call(route, { Ops: [{ ID: randomUUID(), Kind: "attachment", Target: await wait("", 0), Base: 0, Waiting: true, Data: { Label: "Paint", Date: y + "-12-05", Reference: papered } }] });
  const [forScrews, forDrinks, forFuel, unclear, hasOne, tooFar, noCode] = [
    await wait("11-17", a), await wait("12-12", b, "11:06"), await wait("12-28", c, "08:15"), await wait("12-02", d), await wait("12-05", e), await wait("11-21", a), await wait("", 0)];
  const at = await open(true, "Übersicht"), { page, dialog, rows } = at;
  await at.sheet();
  assert.equal(await rows.count(), 7);
  assert.match(await at.fit(forScrews).innerText(), new RegExp("^Fits this booking\\s+No\\. \\d+ · Screws " + tag + "\\s+17/11/" + y + " · €\\s[\\d.]+,\\d\\d\\s+Attach receipt$"));
  assert.match(await at.fit(forFuel).innerText(), new RegExp("Fuel " + tag + "\\s+29/12/" + y));
  for (const id of [unclear, hasOne, tooFar, noCode]) assert.equal(await at.fit(id).isVisible(), false);
  assert.deepEqual([await at.note(forScrews).isVisible(), await at.note(noCode).isVisible()], [false, true]);
  await at.fits("the list on a phone");
  // Whoever still wants to note something finds it in the menu.
  await at.more(forFuel, "Add a note");
  await at.note(forFuel).fill("Pump 3");
  await page.keyboard.press("Enter");
  assert.ok(await at.fit(forFuel).isVisible() && (await at.note(forFuel).isVisible()));
  // The second is tapped while the first is on its way: both arrive, each at its own booking, and no line moves under the finger.
  const place = () => at.row(forDrinks).evaluate((r) => [...r.parentElement.children].indexOf(r)), before = await place(), go = await at.hold();
  for (const id of [forScrews, forDrinks]) {
    await at.attach(id).click();
    await at.fit(id).getByRole("button", { name: "Attaching…" }).waitFor();
  }
  go();
  for (const id of [forScrews, forDrinks]) await at.fit(id).getByText("Attached to this booking").waitFor();
  assert.equal(await place(), before);
  assert.equal(await at.row(forScrews).locator("summary").isVisible(), false);
  await at.says("5 receipts are waiting for their booking");
  for (const [id, booking, label, day] of [[forScrews, screws, "Screws", "11-17"], [forDrinks, drinks, "Drinks", "12-12"]]) {
    const { Reference, Label, Date: on, Filename } = await documentOf(id);
    assert.deepEqual({ Reference, Label, on, Filename }, { Reference: booking, Label: label + " " + tag, on: y + "-" + day, Filename: "till.pdf" });
  }
  await at.fits("the list with some attached");
  // The page behind knows it as well, and the list is without them the next time.
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  await page.locator('.task[data-act="bookReceipts"]').getByText("5 receipts are waiting for their booking").waitFor();
  await at.sheet();
  assert.equal(await rows.count(), 5);
  // Its note is saved with the receipt until then, and goes with it.
  assert.equal(await at.note(forFuel).inputValue(), "Pump 3");
  await at.attach(forFuel).click();
  await at.fit(forFuel).getByText("Attached to this booking").waitFor();
  assert.equal((await documentOf(forFuel)).Reference, fuel);
  await at.close();
  await clear();
}

// Refused, without an answer, or left in between.
async function troubles() {
  const [a, b, c, d] = Array.from({ length: 4 }, amount), clamps = await book("Clamps", "10-05", d);
  const rope = await book("Rope", "10-02", a), bolts = await book("Bolts", "10-03", b), nails = await book("Nails", "10-04", c);
  const [forRope, forBolts, forNails, again, forClamps] = [await wait("10-02", a), await wait("10-03", b), await wait("10-04", c), await wait("10-04", c), await wait("10-05", d)];
  const at = await open(true, "Übersicht"), { page, dialog } = at, alert = (id) => at.fit(id).getByRole("alert");
  await at.sheet();
  // Another account has removed it meanwhile.
  await call("waiting-receipts/change", { ID: forRope, Remove: true });
  await at.attach(forRope).focus();
  await page.keyboard.press("Enter");
  await alert(forRope).getByText("This receipt is no longer waiting: someone booked or removed it.").waitFor();
  assert.equal(await documentOf(forRope), undefined);
  await at.focused(at.attach(forRope));
  await at.fits("a refusal");
  // Saved, but the answer is lost: the next try finds that out and attaches nothing twice.
  let lost = 0;
  await page.route(sending, async (r) => {
    if (!r.request().postDataJSON()?.Ops?.length || lost++) return r.continue();
    await r.fetch();
    await r.abort();
  });
  await at.attach(forBolts).click();
  await alert(forBolts).waitFor();
  assert.equal((await documentOf(forBolts)).Reference, bolts);
  await at.attach(forBolts).click();
  await at.fit(forBolts).getByText("Attached to this booking").waitFor();
  assert.equal((await entries()).filter((r) => r.Kind === "attachment" && r.Data.Reference === bolts).length, 1);
  await page.unroute(sending);
  // Photographed twice: once one is on its way, its booking is not offered to the other. Whoever types a note there goes on typing.
  const through = await at.hold();
  assert.ok((await at.fit(forNails).isVisible()) && (await at.fit(again).isVisible()));
  await at.attach(again).click();
  await at.fit(forNails).waitFor({ state: "hidden" });
  await at.note(forNails).pressSequentially("Twi");
  through();
  await at.fit(again).getByText("Attached to this booking").waitFor();
  await page.keyboard.type("ce");
  assert.equal(await at.note(forNails).inputValue(), "Twice");
  assert.deepEqual([(await documentOf(again)).Reference, await at.fit(forNails).isVisible()], [nails, false]);
  await page.unroute(sending);
  // The books are read again after a lost answer. A booking deleted meanwhile is no longer offered, and the row says why nothing
  // was attached; so it does where someone else gave the receipt to another booking, and names that one. The one that did arrive
  // says so by now, and is no longer counted.
  const [e, f, g] = Array.from({ length: 3 }, amount), cable = await book("Cable", "10-06", e), saw = await book("Saw", "10-07", f), hose = await book("Hose", "10-08", 1);
  const [forCable, forSaw, noted] = [await wait("10-06", e), await wait("10-07", f), await wait("10-12", amount())], drills = [];
  for (const day of ["10-09", "10-10"]) {
    await book("Drill", day, g);
    drills.push(await wait(day, g));
  }
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await page.reload();
  await page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]') && document.querySelector("#tabbar"));
  await at.sheet();
  const given = (id) => call(route, { Ops: [{ ID: randomUUID(), Kind: "attachment", Target: id, Base: 0, Waiting: true, Data: { Label: "Hose", Date: y + "-10-08", Reference: hose } }] });
  const meanwhile = {
    [forCable]: () => call("events/entries", { Event: ledger.ID, Target: cable, Request: randomUUID(), Action: "remove", Reason: "Synthetic", Revision: 1 }),
    [forSaw]: () => given(forSaw),
  };
  // A note that comes too late says so, and once the books are read again the row names the booking instead.
  await given(noted);
  await at.note(noted).fill("Too late");
  await page.keyboard.press("Enter");
  const refused = at.row(noted).getByText("This receipt is no longer waiting: someone booked or removed it.");
  await refused.waitFor();
  for (const [id, says] of [[forCable, "This entry is no longer available."], [forSaw, "This receipt is no longer waiting: someone booked or removed it."]]) {
    const drill = drills.pop();
    await page.route(sending, async (r) => {
      if (!r.request().postDataJSON()?.Ops?.length) return r.continue();
      await r.fetch();
      await r.abort();
    });
    await at.attach(drill).click();
    await alert(drill).waitFor();
    await page.unroute(sending);
    await meanwhile[id]();
    await at.attach(id).click();
    await alert(id).getByText(says).waitFor();
    assert.deepEqual([await at.attach(id).count(), await at.note(id).isVisible()], [0, id === forCable]);
    if (id === forSaw) assert.match(await at.fit(id).innerText(), new RegExp("^Attached to this booking\\s+No\\. \\d+ · Hose " + tag));
    await at.focused(at.fit(id));
    assert.match(await at.fit(drill).innerText(), new RegExp("^Attached to this booking\\s+No\\. \\d+ · Drill " + tag + "[^]*\\d$"));
    await at.counts();
    await at.fit(noted).getByText("Attached to this booking").waitFor();
    assert.equal(await refused.count(), 0);
  }
  assert.deepEqual([(await documentOf(forSaw)).Reference, await documentOf(forCable)], [hose, undefined]);
  assert.equal((await entries()).find((r) => r.ID === saw).Data.Amount, f);
  await at.fits("a refusal without a booking");
  // "Done" waits for one on its way.
  const go = await at.hold();
  await at.attach(forClamps).focus();
  await page.keyboard.press("Enter");
  await at.fit(forClamps).getByRole("button", { name: "Attaching…" }).waitFor();
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await dialog.getByRole("button", { name: "Saving…", exact: true }).waitFor();
  go();
  await dialog.waitFor({ state: "hidden" });
  assert.equal((await documentOf(forClamps)).Reference, clamps);
  assert.equal((await entries()).find((r) => r.ID === rope).Data.Amount, a);
  await at.close();
  await clear();
}

// Beside the form of a new booking, where a receipt waiting on a computer opens.
async function besideTheForm() {
  const [a, b] = Array.from({ length: 2 }, amount);
  const hose = await book("Hose", "09-08", a);
  await book("Lamp", "09-09", b);
  const [forHose, forLamp, alone] = [await wait("09-08", a), await wait("09-09", b), await wait("09-10", amount())];
  const at = await open(false, "Übersicht"), { page, dialog } = at, form = dialog.locator("#record"), fit = dialog.locator(".receipt-form > .receipt-match");
  await page.locator('.task[data-act="bookReceipts"]').click();
  await dialog.getByText("Receipt 1 of 3", { exact: true }).waitFor();
  assert.match(await fit.innerText(), new RegExp("^Fits this booking\\s+No\\. \\d+ · Hose " + tag));
  await at.fits("the form with the booking it fits");
  await fit.getByRole("button", { name: "Attach receipt" }).dblclick();
  await dialog.getByText("Receipt 2 of 3", { exact: true }).waitFor();
  assert.equal((await documentOf(forHose)).Reference, hose);
  // Refused, it stands in the list of bookings with what the server says.
  await call("waiting-receipts/change", { ID: forLamp, Remove: true });
  await fit.getByRole("button", { name: "Attach receipt" }).click();
  await dialog.locator(".entry-error").getByText("This receipt is no longer waiting: someone booked or removed it.").waitFor();
  assert.match(await form.locator(".pick-row:has(input:checked)").innerText(), new RegExp("Lamp " + tag));
  await dialog.getByRole("button", { name: "Later", exact: true }).click();
  await page.locator(".confirm-step").getByRole("button", { name: "Leave for later" }).click();
  // The last one fits none: its form is as before.
  await dialog.getByText("Receipt 3 of 3", { exact: true }).waitFor();
  assert.equal(await fit.count(), 0);
  await form.locator("[name=Label]").fill("Batteries " + tag);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal((await entries()).find((r) => r.ID === alone).Data.Label, "Batteries " + tag);
  await at.close();
  await clear();
}

try {
  await inTheList();
  await troubles();
  await besideTheForm();
} finally {
  await clear();
  await browser.close();
}
console.log("Verified that a waiting receipt finds its booking by day and amount, and that one tap attaches it there.");
