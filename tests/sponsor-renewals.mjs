// Last year's sponsors stand on this year's Sponsoring page, so a receivable
// can start from each: with its sponsor, text, amount and type. One already
// renewed says so. Every name and amount here is invented.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "./english-browser.mjs";
import { onlineClient, unusedYears } from "./local-api.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

const origin = disposableURL(), call = await onlineClient();
const tag = randomUUID().slice(0, 8);
const [E, L] = await unusedYears(call, 5000, 6000, 2);
const yearOf = async (starts, Name) => {
  const year = await call("years", { Name, Starts: starts, Ends: starts.slice(0, 4) + "-12-31" });
  const ledger = (await call("events?year=" + year.ID)).find((e) => e.General);
  return { year, ledger };
};
const earlier = await yearOf(E + "-01-01", "Renewal year " + E), later = await yearOf(L + "-01-01", "Renewal year " + L);
const contact = randomUUID(), sponsorName = "Synthetic Bakery " + tag;
await call("online?event=" + earlier.ledger.ID, {
  Ops: [{ ID: randomUUID(), Kind: "contact", Target: contact, Base: 0, Data: { Date: E + "-01-02", Label: sponsorName } }],
});
const name = "Renewal fete " + tag;
const source = await call("events", { Year: earlier.year.ID, Name: name, Starts: E + "-06-20", Ends: E + "-06-21" });
const claim = (Label, Amount, Data = {}) => ({
  ID: randomUUID(), Kind: "sponsorship", Target: randomUUID(), Base: 0,
  Data: { Date: E + "-05-02", Label, Amount, ...Data },
});
await call("online?event=" + source.ID, {
  Ops: [claim("Banner at the stage", 25000, { Contact: contact, Fields: { claimType: "invoice" } }), claim("Programme advert " + tag, 12000),
    claim("Withdrawn advert " + tag, 8000, { Fields: { pledge: "Zurückgezogen" } })],
});
const copied = await call("manage", { Action: "copy", Target: name, Start: L + "-06-19", End: L + "-06-20", Year: later.year.ID, CopyKinds: ["wallet"] },
  200, { "X-Bonfire-Event": source.ID });

// The list is for accounts that keep the books; a cashbook has none, and a
// withdrawn pledge is not offered again.
const answer = await call("events/renewals?event=" + copied);
assert.equal(answer.event, name);
assert.deepEqual(answer.sponsors.map((s) => [s.ContactLabel, s.Label, s.Amount, s.ClaimType || ""]).sort(), [
  ["", "Programme advert " + tag, 12000, ""],
  [sponsorName, "Banner at the stage", 25000, "invoice"],
]);
assert.deepEqual((await call("events/renewals?event=" + later.ledger.ID)).sponsors, []);

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const errors = [];
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin + "/#Sponsoring/" + later.year.ID + "/" + copied);
  await page.locator("#login [name=user]").fill("leitung");
  await page.locator("#login [name=pass]").fill(testPassword());
  await page.locator("#login button:not([type=button])").click();
  const panel = page.locator("#renewals");
  await panel.getByRole("heading", { name: "Last year's sponsors" }).waitFor();
  await panel.getByText("From " + name + ": 2 of 2 not renewed yet.").waitFor();
  const row = panel.locator("tr", { hasText: sponsorName });
  await row.getByRole("button", { name: "Create receivable" }).click();
  const form = page.locator("dialog[open] #record");
  await form.waitFor();
  assert.equal(await form.locator("[name=Label]").inputValue(), "Banner at the stage");
  assert.equal(await form.locator("[name=amount]").inputValue(), "250,00");
  assert.equal(await form.locator("[name=Contact]").inputValue(), contact);
  // The type goes along: an outgoing invoice stays one.
  assert.equal(await form.locator("[name=field_claimType]").inputValue(), "invoice");
  await form.locator("[name=Date]").fill(L + "-05-03");
  await form.locator("button:not([type=button]):not([data-next])").click();
  await form.waitFor({ state: "detached" });
  await panel.getByText("From " + name + ": 1 of 2 not renewed yet.").waitFor();
  await row.getByText("Renewed").waitFor();
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
// A sponsor merged into another contact, which was merged in turn, renews as
// the contact the merges led to.
const [middle, last] = [randomUUID(), randomUUID()];
await call("online?event=" + earlier.ledger.ID, {
  Ops: [middle, last].map((Target, i) => ({ ID: randomUUID(), Kind: "contact", Target, Base: 0, Data: { Date: E + "-01-03", Label: "Synthetic Bakery " + ["middle", "last"][i] + " " + tag } })),
});
const mergeAway = async (From, To) => {
  const Seen = (await call("contacts/usage?contact=" + From)).bookings.map((u) => ({ Event: u.Event, ID: u.ID, Revision: u.Revision }));
  return call("contacts/merge", { From, To, Reason: "Invented merge", Seen }, 200, {});
};
await mergeAway(contact, middle);
await mergeAway(middle, last);
const banner = (await call("events/renewals?event=" + copied)).sponsors.find((s) => s.Label === "Banner at the stage");
assert.deepEqual([banner.Contact, banner.ContactLabel], [last, "Synthetic Bakery last " + tag]);
console.log("PASS last year's sponsors can be renewed from the Sponsoring page, also after a merge of a merge");
