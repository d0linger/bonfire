// Cashbook bookings assigned to an event: ticked in the event's dialog,
// counted in its result, marked and filtered in the cashbook, which keeps
// every booking and its totals as they were.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { chromium } from "./english-browser.mjs";
import { onlineClient } from "./local-api.mjs";
import { openPage, openSidebar } from "./navigation.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";
import { eur } from "../web/domain.js";
import { journalNumbers } from "../web/exchange.js";

const origin = disposableURL(), day = "2853-08-15", call = await onlineClient();
const year = (await call("years")).find((y) => y.Starts === day) ||
  await call("years", { Name: "Assignment practice", Starts: day, Ends: day });
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General);
const fair = await call("events", { Year: year.ID, Name: "Practice fair " + randomUUID().slice(0, 8), Starts: day, Ends: day });
// An imported journal, as the fiscal year takeover records it.
const file = Buffer.from("Synthetic journal " + randomUUID());
const source = createHash("sha256").update(file).digest("hex");
const op = (Kind, Target, Data) => ({ ID: randomUUID(), Kind, Target, Base: 0, Data: { Date: day, ...Data } });
const journal = op("import-source", "source:" + source, { Label: "Synthetic journal", Reference: source, Filename: "synthetic.xlsx", Status: "Journal", File: file.toString("base64") });
const imported = (Kind, position, Label, Amount) => op(Kind, "import:" + source + ":" + position, {
  Label, Amount, Method: "Bar", Reference: "source:" + source, Note: "Synthetic import", Fields: { sheet: "Journal", cell: String(position) },
});
// Source rows 12, 112 and 7; the last names a 12 in its description. The
// run's own word keeps a repeated run on the same installation apart.
const run = "Run" + randomUUID().slice(0, 8);
const takings = imported("income", 12, "Synthetic takings " + run, 40000);
const band = imported("expense", 112, "Synthetic band " + run, 15000);
const dues = imported("income", 7, "Synthetic dues 12 " + run, 2000);
const cashbook = "online?event=" + ledger.ID;
await call(cashbook, { Ops: [journal, takings, band, dues] });
const booked = async () => {
  const { entries } = await call(cashbook, {});
  return JSON.stringify(entries.filter((r) => r.ID.includes(source)).map((r) => [r.ID, r.Revision, r.Data]).sort());
};
const before = await booked();
// The journal number of the takings, as the reviewer's sheet gives it.
const takingsNumber = String(journalNumbers((await call(cashbook, {})).entries).find(({ row }) => row.ID === takings.Target).number);
const totals = async () => {
  const listed = (await call("events?overview=1&year=" + year.ID)).find((e) => e.ID === fair.ID);
  return [listed.ReceiptsCents, listed.PaidCents];
};

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(20000);
  await page.goto(origin);
  await page.locator("#login [name=user]").fill("leitung");
  await page.locator("#login [name=pass]").fill(testPassword());
  await page.locator("#login button:not([type=button])").click();
  await page.locator("#fiscal-switch").waitFor({ state: "attached" });
  const idle = () => page.waitForFunction(() => !document.querySelector("article[aria-busy=true]"));
  await openSidebar(page);
  await page.locator("#fiscal-switch summary").click();
  await page.locator('[data-fiscal="' + year.ID + '"]').click();
  await idle();
  await openPage(page, "Events");
  await page.locator('[data-space="' + fair.ID + '"]').click();
  await idle();
  const panel = page.locator(".assigned-bookings");
  await panel.getByText("No cashbook booking is assigned to this event.").waitFor();
  // An event without assigned bookings can be deleted; one with them cannot,
  // so neither its page nor the event list offers it.
  const cleanup = page.locator('[data-event-cleanup="' + fair.ID + '"]');
  assert.equal(await cleanup.count(), 1);

  // A bare number finds that journal number only, and the list shows it;
  // what was ticked stays ticked while the search changes.
  await panel.getByRole("button", { name: "Assign cashbook bookings" }).click();
  const dialog = page.getByRole("dialog", { name: "Assign cashbook bookings" });
  const choices = dialog.locator(".assign-row");
  const search = dialog.getByLabel("Journal number, description, date or reference");
  await search.fill(takingsNumber);
  await choices.filter({ hasText: "Synthetic takings" }).waitFor();
  await page.waitForFunction(() => document.querySelectorAll("#entry-dialog .assign-row").length === 1);
  const offered = await choices.first().innerText();
  assert.ok(offered.includes("No. " + takingsNumber + " ·") && !offered.includes("source:"), offered);
  await choices.filter({ hasText: "Synthetic takings" }).getByRole("checkbox").check();
  await search.fill(run);
  await page.waitForFunction(() => document.querySelectorAll("#entry-dialog .assign-row").length === 3);
  assert.equal(await choices.filter({ hasText: "Synthetic takings" }).getByRole("checkbox").isChecked(), true);
  await choices.filter({ hasText: "Synthetic band" }).getByRole("checkbox").check();
  await dialog.getByText("2 bookings selected · Income " + eur(40000) + " · Expenses " + eur(15000)).waitFor();
  await dialog.getByLabel("Reason").fill("Synthetic fair bookings");
  await dialog.getByRole("button", { name: "Assign selected bookings" }).click();
  await dialog.waitFor({ state: "hidden" });
  await panel.locator("tbody tr").nth(1).waitFor();
  assert.deepEqual(await totals(), [40000, 15000]);
  assert.ok((await page.locator(".kpi").allInnerTexts()).some((text) => text.includes(eur(25000))));
  await cleanup.waitFor({ state: "detached" });

  // Removing one leaves it in the cashbook and out of the result.
  await panel.locator('[data-unassign-booking="' + band.Target + '"]').click();
  const removal = page.getByRole("dialog", { name: "Remove assignment" });
  await removal.getByLabel("Reason").fill("Paid by the municipality");
  await removal.getByRole("button", { name: "Remove assignment" }).click();
  await removal.waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.querySelectorAll(".assigned-bookings tbody tr").length === 1);
  assert.deepEqual(await totals(), [40000, 0]);
  await page.getByRole("button", { name: "All events in the fiscal year" }).click();
  await idle();
  await page.locator('[data-space="' + fair.ID + '"]').waitFor();
  assert.equal(await cleanup.count(), 0);

  // The cashbook names the event at the booking and filters by it.
  await openSidebar(page);
  await page.locator("#fiscal-switch summary").click();
  await page.locator('[data-fiscal="' + year.ID + '"]').click();
  await idle();
  await openPage(page, "Cashbook");
  await idle();
  const mark = page.locator('[data-booking-detail="' + takings.Target + '"]').locator("xpath=ancestor::tr").locator(".event-mark");
  assert.equal(await mark.innerText(), "Event: " + fair.Name);
  await page.locator(".filter-box summary").click();
  await page.locator("#filter [name=event]").selectOption(fair.ID);
  await page.locator("#filter").getByRole("button", { name: "Filter", exact: true }).click();
  await idle();
  assert.equal(await page.locator(".journal tbody tr").count(), 1);
  await page.locator('[data-booking-detail="' + takings.Target + '"]').click();
  const detail = page.getByRole("dialog", { name: "Booking details" });
  await detail.getByText(fair.Name, { exact: true }).waitFor();
  await page.close();
} finally {
  await browser.close();
}
assert.equal(await booked(), before);
console.log("PASS Kassenbuchungen einer Veranstaltung zuordnen, im Ergebnis zählen, im Kassenbuch markieren und filtern, ohne das Kassenbuch zu ändern");
