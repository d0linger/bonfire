// A booking entered in the wrong place moves with its receipts, which open
// where it is now. An event whose bookings have receipts can be cleared, entry
// by entry or at once, and deleted.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "./english-browser.mjs";
import { admin, basic, createUser, onlineClient, unusedYears } from "./local-api.mjs";

const call = await onlineClient(), base = process.env.BONFIRE_URL;
const [y] = await unusedYears(call, 7900, 8400), day = y + "-03-05";
const year = await call("years", { Name: "Moves " + y, Starts: y + "-01-01", Ends: y + "-12-31" });
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General), at = (event) => "online?event=" + event.ID;
await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": ledger.ID });
const op = (Kind, Data, Target = randomUUID()) => ({ ID: randomUUID(), Kind, Target, Base: 0, Data: { Date: day, ...Data } });
const spent = (Label, Amount) => op("expense", { Label, Amount, Method: "Bar", Fields: { issuer: "Test smithy" } });
const receipt = (booking, Filename) => op("attachment", { Label: Filename, Filename, Reference: booking.Target, File: Buffer.from("%PDF-1.4\n%invented " + Filename + "\n").toString("base64") });
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 12);
// Each booking of a workspace with the files the server gives out for it.
const kept = async (event) => {
  const { entries } = await call(at(event), {}), found = {};
  for (const booking of entries.filter((r) => r.Kind === "expense")) {
    const files = entries.filter((r) => r.Kind === "attachment" && r.Data.Reference === booking.ID);
    found[booking.Data.Label] = await Promise.all(files.map(async (f) => {
      const opened = await fetch(base + "/api/booking-evidence?" + new URLSearchParams({ event: event.ID, booking: booking.ID, file: f.ID, revision: f.Revision }), { headers: { Cookie: session } });
      assert.equal(opened.status, 200);
      return f.Data.Filename + " " + digest(Buffer.from(await opened.arrayBuffer()));
    }));
    found[booking.Data.Label].sort();
  }
  assert.equal(entries.filter((r) => r.Kind === "attachment").length, Object.values(found).flat().length, "A receipt has no booking.");
  return found;
};
const named = (...names) => names.map((name) => name + " " + digest(Buffer.from("%PDF-1.4\n%invented " + name + "\n")));
const writer = "Mover" + y, password = "Moves the bookings of " + y;
await createUser(admin, { Name: writer, Password: password, Role: "Write", Event: ledger.ID });
const session = (await fetch(base + "/api/login", { method: "POST", headers: { Authorization: basic(writer, password) } })).headers.getSetCookie()[0].split(";")[0];

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
try {
  await Promise.all([[1180, 820, false], [390, 844, true]].map(async ([width, height, touch]) => {
    const tag = touch ? " by phone" : " at the desk";
    const fair = await call("events", { Name: "Fair" + tag, Year: year.ID, Starts: day, Ends: day });
    const bags = spent("Bags" + tag, 8750), hoses = spent("Hoses" + tag, 5200), tent = spent("Tent" + tag, 9900), lamps = spent("Lamps" + tag, 700);
    for (const one of [bags, hoses, receipt(bags, "front" + tag + ".pdf"), receipt(bags, "back" + tag + ".pdf"), receipt(hoses, "hoses" + tag + ".pdf")]) await call(at(ledger), { Ops: [one] });
    for (const one of [tent, lamps, receipt(tent, "tent" + tag + ".pdf"), receipt(lamps, "lamps" + tag + ".pdf")]) await call(at(fair), { Ops: [one] });

    const context = await browser.newContext({ viewport: { width, height }, isMobile: touch, hasTouch: touch }), errors = [];
    assert.equal((await context.request.post(base + "/api/login", { headers: { Authorization: basic(writer, password) } })).status(), 200);
    const page = await context.newPage(), dialog = page.locator("#entry-dialog"), ask = page.locator("dialog.confirm-step"), says = page.locator("#confirmation");
    page.setDefaultTimeout(15000);
    page.on("pageerror", (error) => errors.push(error.message));
    const plain = async (what) => {
      const report = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((node) => node.target) })), [], width + " " + what);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), width + " " + what + " is wider than the screen");
    };
    // Two receipts go with the booking, one is called by its name.
    await page.goto(base + "/#Journal/" + year.ID + "/" + ledger.ID);
    for (const [booking, act, along] of [[bags, "Move booking and receipts", "The receipts go with it."], [hoses, "Move booking and receipt", "The receipt goes with it."]]) {
      await page.locator('[data-booking-detail="' + booking.Target + '"]').click();
      const box = dialog.locator("details.booking-manage"), move = box.locator("#booking-move");
      await box.getByText("Delete or move").click();
      await move.getByLabel("Move to event").selectOption(fair.ID);
      await move.getByLabel("Reason for moving").fill("Belongs to the fair");
      await move.getByText(along, { exact: true }).waitFor();
      if (booking === bags) await plain("the details");
      await move.getByRole("button", { name: act, exact: true }).click();
      await says.getByText("The booking was moved to Fair" + tag + ".").waitFor();
      await page.locator('[data-booking-detail="' + booking.Target + '"]').waitFor({ state: "detached" });
    }
    assert.deepEqual(await kept(fair), {
      [bags.Data.Label]: named("back" + tag + ".pdf", "front" + tag + ".pdf"), [hoses.Data.Label]: named("hoses" + tag + ".pdf"),
      [tent.Data.Label]: named("tent" + tag + ".pdf"), [lamps.Data.Label]: named("lamps" + tag + ".pdf"),
    });

    // The event's cleanup names a receipt with its booking, not beside it.
    await page.goto(base + "/#Veranstaltungsliste/" + year.ID + "/" + ledger.ID);
    const open = () => page.locator('[data-event-cleanup="' + fair.ID + '"]').click(), box = page.getByRole("dialog", { name: fair.Name });
    await open();
    const single = box.locator("#event-cleanup"), choice = single.locator("[name=Target] option");
    await box.getByText("5 receipts go with their bookings.").waitFor();
    assert.equal(await choice.count(), 4);
    const pick = async (booking, action) => {
      const value = await choice.filter({ hasText: booking.Data.Label }).getAttribute("value");
      await single.locator("[name=Target]").selectOption(value);
      await single.locator("[name=Destination]").selectOption(action);
      await single.getByLabel("Reason", { exact: true }).fill("Synthetic order");
      await single.getByText("The receipt goes with it.").waitFor();
    };
    await pick(hoses, ledger.ID);
    await plain("the cleanup");
    await single.getByRole("button", { name: "Move entry" }).click();
    await box.getByText(hoses.Data.Label + " was moved.").waitFor();
    await pick(tent, "remove");
    await single.getByRole("button", { name: "Remove entry" }).click();
    await ask.getByText("The receipt is kept with the deleted booking.").waitFor();
    await ask.getByRole("button", { name: "Remove entry" }).click();
    await box.getByText(tent.Data.Label + " was removed.").waitFor();
    assert.equal(await choice.count(), 2);
    assert.deepEqual((await kept(ledger))[hoses.Data.Label], named("hoses" + tag + ".pdf"));
    // What is left goes at once, with its receipts, and the event after it.
    await box.getByLabel("Reason for removing all entries").fill("Synthetic order");
    await box.getByText("3 receipts go with their bookings.").waitFor();
    await box.getByRole("button", { name: "Remove all and delete" }).click();
    await ask.getByRole("button", { name: "Remove all and delete" }).click();
    await says.getByText(fair.Name + " was deleted.").waitFor();
    assert.equal((await call("events?year=" + year.ID)).some((e) => e.ID === fair.ID), false);
    // The receipts that went back open where their booking is.
    assert.deepEqual((await kept(ledger))[hoses.Data.Label], named("hoses" + tag + ".pdf"));
    assert.deepEqual(errors, []);
    await context.close();
  }));
} finally {
  await browser.close();
}
assert.ok((await call("admin/audit/integrity")).chains.every((c) => c.OK));
console.log("PASS bookings moved with their receipts, and events cleared and deleted whose bookings have receipts, on a computer and a phone");
