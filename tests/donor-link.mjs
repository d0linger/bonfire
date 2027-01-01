// A donation of a closed workspace whose donor is missing: the review names
// it by date, text and workspace and says what it lacks, and a donor assigned
// to it from the open general cashbook makes it reportable, while the closed
// donation itself stays as it was. Every name, date and amount is invented.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { chromium } from "./english-browser.mjs";
import { admin, basic, createUser, onlineClient, unusedYears } from "./local-api.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

const origin = disposableURL(), call = await onlineClient();
const tag = randomUUID().slice(0, 6);
const [Y] = await unusedYears(call, 1900, 1980);
const day = Y + "-05-04", period = "Donor link " + tag;
const year = await call("years", { Name: "Donor link practice " + Y, Starts: Y + "-01-01", Ends: Y + "-12-31" });
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General);
await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": ledger.ID });
const fair = await call("events", { Year: year.ID, Name: "Donor link fair " + tag, Starts: day, Ends: day });
const other = await call("events", { Year: year.ID, Name: "Donor link open fair " + tag, Starts: day, Ends: day });
const donor = (event) => ({ "X-Bonfire-Event": event, "X-Bonfire-Donor": "true" });
const op = (Kind, Target, Data, Base = 0) => ({ ID: randomUUID(), Kind, Target, Base, Data: { Date: day, ...Data } });
const send = (where, Ops, status = 200, headers = donor(where)) => call("online?event=" + where, { Ops }, status, headers);
const review = async () => call("donation-reports", { Action: "Vorschau", Period: period }, 200, donor(ledger.ID));

// The contacts come from the fair, so the cashbook sees them through no booking of its own.
const person = randomUUID(), company = randomUUID();
await send(fair.ID, [
  op("contact", person, { Label: "Erna Invented " + tag, Fields: { given: "Erna", family: "Invented " + tag, birth: "1880-02-03" } }),
  op("contact", company, { Label: "Invented company " + tag }),
]);
// One donation without a donor, one naming a company: both left out.
const [bare, named, elsewhere] = [randomUUID(), randomUUID(), randomUUID()];
await send(fair.ID, [
  op("donation", bare, { Label: "Gift at the gate " + tag, Amount: 2000, Method: "Bar", Fields: { reporting: period } }),
  op("donation", named, { Label: "Gift by Erna " + tag, Amount: 3000, Method: "Bar", Contact: company, Fields: { reporting: period } }),
]);
await send(other.ID, [op("donation", elsewhere, { Label: "Open gift " + tag, Amount: 1000, Method: "Bar", Fields: { reporting: period } })]);
// Closing needs an opening and an observed balance, here the two gifts in cash.
await send(fair.ID, [op("opening", randomUUID(), { Label: "Opening", Amount: 0 }), op("actual", randomUUID(), { Label: "Observed balance", Amount: 5000 })]);
await call("online?event=" + fair.ID, { Action: "Abschluss" });

let preview = await review();
assert.equal(preview.daten.Spenden.length, 0);
assert.equal(preview.daten.Ausgeschlossen.length, 3);
const detail = (id) => preview.details.find((d) => d.Vorgang === id);
assert.deepEqual([detail(bare).Datum, detail(bare).Bezeichnung, detail(bare).Abgeschlossen, detail(bare).OhneKontakt], [day, "Gift at the gate " + tag, true, true]);
assert.equal(detail(named).OhneKontakt, false);
assert.equal(detail(elsewhere).Abgeschlossen, false);
const digest = preview.sha256;

// The closed donation itself cannot be changed.
await send(fair.ID, [op("donation", named, { Label: "Gift by Erna " + tag, Amount: 3000, Method: "Bar", Contact: person, Note: "Donor corrected", Fields: { reporting: period } }, 1)], 403);
// The assignment needs donor access, the general cashbook, a closed donation and a reason.
// The key is hashed as the page and the server hash it, so a long donation ID fits.
const key = (space, id) => "donor-link:" + createHash("sha256").update(space + "|" + id).digest("hex").slice(0, 32);
const link = (id, space, Contact, Base = 0, Note = "Donor named on the slip") =>
  op("donor-link", key(space, id), { Label: "Donor assignment", Contact, Reference: id, Note, Fields: { workspace: space, revision: "1" } }, Base);
await send(ledger.ID, [link(named, fair.ID, person)], 403, { "X-Bonfire-Event": ledger.ID });
await send(other.ID, [link(named, fair.ID, person)], 422);
await send(ledger.ID, [link(elsewhere, other.ID, person)], 422);
await send(ledger.ID, [link(named, fair.ID, person, 0, "")], 422);
// Its label names nothing: it is read without donor access.
await send(ledger.ID, [{ ...link(named, fair.ID, person), Data: { ...link(named, fair.ID, person).Data, Label: "Donor of " + named } }], 422);
// A contact the directory does not hold is refused by the booking check itself.
await send(ledger.ID, [link(named, fair.ID, randomUUID())], 409);
await send(ledger.ID, [{ ...link(named, fair.ID, person), Target: key(fair.ID, bare) }], 422);
// An assignment names the revision of the donation it was made for.
await send(ledger.ID, [{ ...link(named, fair.ID, person), Data: { ...link(named, fair.ID, person).Data, Fields: { workspace: fair.ID, revision: "2" } } }], 409);
// Assigned, the donation is reportable for that donor; its booking is unchanged.
await send(ledger.ID, [link(named, fair.ID, person)]);
preview = await review();
assert.deepEqual(preview.daten.Spenden.map((l) => [l.Vorgang, l.Kontakt, l.Person.Vorname, l.BetragCent]), [[named, person, "Erna", 3000]]);
assert.equal(preview.daten.Ausgeschlossen.length, 2);
assert.notEqual(preview.sha256, digest);
const closed = (await call("online?event=" + fair.ID, {})).entries.find((r) => r.ID === named);
assert.equal(closed.Data.Contact, company);
// Without donor access the assignment shows only that it exists.
const plain = (await call("online?event=" + ledger.ID, {})).entries.find((r) => r.Kind === "donor-link");
assert.deepEqual([plain.Data.Contact, plain.Data.Reference, plain.Data.Fields, plain.Data.Note].map((v) => v || undefined), [undefined, undefined, undefined, undefined]);
// Its label is the fixed one.
assert.equal(plain.Data.Label, "Donor assignment");
// Nor does it make its contact visible to an account granted the cashbook alone.
const reader = "donor-link-reader-" + tag, readerPassword = randomUUID();
await createUser(admin, { Name: reader, Password: readerPassword, Role: "Read", Event: ledger.ID });
const asReader = await onlineClient(basic(reader, readerPassword));
const seen = await asReader("online?event=" + ledger.ID, {});
assert.equal(seen.entries.some((r) => r.ID === person), false);
assert.equal(seen.entries.some((r) => r.Kind === "donor-link"), true);
assert.equal((await asReader("search", { Query: "Erna Invented " + tag })).hits.length, 0);
// The workspace list names an assignment by its label and date alone.
const listed = (await asReader("workplace?event=" + ledger.ID)).entries.filter((r) => r.Kind === "donor-link");
assert.ok(listed.length > 0 && listed.every((r) => Object.keys(r.Data).sort().join() === "Date,Label"), JSON.stringify(listed));
// Which contact one was merged into is set by a merge alone: a save that
// names one keeps none.
const unmerged = randomUUID();
await send(ledger.ID, [op("contact", unmerged, { Label: "Plain contact " + tag, Fields: { mergedInto: person } })]);
const stored = (await call("online?event=" + ledger.ID, {}, 200, donor(ledger.ID))).entries.find((r) => r.ID === unmerged);
assert.equal(stored?.Data.Fields?.mergedInto, undefined, JSON.stringify(stored));
// A merge leaves an assignment with the contact it names, as a closed booking.
const usage = await call("contacts/usage?contact=" + person);
assert.ok(usage.bookings.every((b) => b.Kind !== "donor-link" && b.kind !== "donor-link"), JSON.stringify(usage.bookings));
// Another fiscal year's general cashbook cannot assign the same donation again.
const [Z] = await unusedYears(call, 1900, 1980);
const nextYear = await call("years", { Name: "Donor link practice " + Z, Starts: Z + "-01-01", Ends: Z + "-12-31" });
const nextLedger = (await call("events?year=" + nextYear.ID)).find((e) => e.General);
assert.match(await send(nextLedger.ID, [{ ...link(named, fair.ID, company), Data: { ...link(named, fair.ID, company).Data, Date: Z + "-05-04" } }], 409), /another fiscal year/);

// In the page, the donation of the closed fair takes a donor from the contacts, beside it.
const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const errors = [];
try {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin + "/#Spenden/" + year.ID + "/" + ledger.ID);
  await page.locator("#login [name=user]").fill("leitung");
  await page.locator("#login [name=pass]").fill(testPassword());
  await page.locator("#login button:not([type=button])").click();
  const unlock = page.getByRole("button", { name: "Unlock reporting data for this session" });
  await unlock.first().click();
  const load = page.locator("#donorLoad");
  await load.waitFor();
  await load.locator("[name=period]").fill(period);
  await load.locator("button:not([type=button])").click();
  // That of the open fair is corrected there; from here it can only be noted as not to be reported.
  const open = page.locator(".donor-open li");
  await open.first().waitFor();
  assert.deepEqual(await open.filter({ hasText: "Open gift " + tag }).getByRole("button").allInnerTexts(), ["Not to be reported"]);
  await open.filter({ hasText: "Gift at the gate " + tag }).getByRole("button", { name: /Add details/ }).click();
  const dialog = page.locator("dialog[open] #donor-details");
  await dialog.waitFor();
  assert.match(await page.locator("dialog[open]").innerText(), /The donation stays as its fiscal year was closed/);
  await dialog.getByText("From contacts").click();
  await dialog.locator("[name=Contact]").selectOption(person);
  await dialog.locator("button:not([type=button])").click();
  await dialog.waitFor({ state: "detached" });
  await page.locator("table").filter({ hasText: "Reportable donations" }).locator("tr").filter({ hasText: "Erna" }).nth(1).waitFor();
  // Reportable now, both assigned donations can still have their donor changed here.
  assert.equal(await page.locator("table").filter({ hasText: "Reportable donations" }).getByRole("button", { name: "Change donor" }).count(), 2);
  await context.close();
  preview = await review();
  assert.deepEqual(preview.daten.Spenden.map((l) => l.Vorgang).sort(), [bare, named].sort());
  assert.deepEqual(errors, []);
  console.log("PASS donor assignment: excluded donations named by date, text and workspace with what they lack, a donor assigned in the open general cashbook to a closed donation, which stays unchanged");
} finally {
  await browser.close();
}
