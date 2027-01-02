import { testPassword } from "./test-password.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { today } from "../web/domain.js";
import { chromium } from "./english-browser.mjs";
import { checkBooks, databaseOf, disposableProject } from "./local-api.mjs";
import { sheetOf } from "./sheet.mjs";
const base = process.env.BONFIRE_URL;
if (
  !base ||
  new URL(base).hostname !== "127.0.0.1" ||
  !new URL(base).port ||
  new URL(base).port === "8137" ||
  process.env.BONFIRE_BACKUP_RESTORE_TEST !== "isolated"
)
  throw Error(
    "Ausschließlich mit einer eigens erstellten Testinstallation auf Zufallsport ausführen.",
  );
let password =
  testPassword();
let login = process.env.BONFIRE_TEST_LOGIN || "leitung";
let cookie = "";
async function signIn() {
  const r = await fetch(base + "/api/login", {
    method: "POST",
    headers: {
      Authorization:
        "Basic " + Buffer.from(login + ":" + password).toString("base64"),
    },
  });
  assert.equal(r.status, 200);
  cookie = r.headers.getSetCookie()[0].split(";")[0];
}
async function api(path, body, status = 200) {
  const r = await fetch(base + "/api/" + path, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await r.text();
  assert.equal(r.status, status, t.slice(0, 120));
  return status < 300 ? JSON.parse(t) : null;
}
async function waitJob(action, outcome = "ok") {
  for (let i = 0; i < 240; i++) {
    const state = await api("admin/backup");
    if (!state.active && state.recent?.[0]?.action === action) {
      assert.equal(state.recent[0].outcome, outcome, state.recent[0].message);
      return state;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw Error("Auftrag nicht abgeschlossen: " + action);
}
await signIn();
await api("admin/backup");
const user = "probe-" + randomUUID().slice(0, 6) + "@example.invalid",
  pw = randomUUID();
const modify = (v) =>
  api("admin/users", { Reason: "Isolierte Restore-Prüfung", CurrentPassword: password, ...v });
await modify({
  Action: "create",
  Login: user,
  Label: "Übungsleitung",
  Role: "Admin",
  Password: pw,
  Events: [],
});
const row = (await api("admin/users")).users.find((u) => u.ID === user);
const alias = "alias-" + user;
await modify({
  Action: "edit",
  ID: user,
  Version: row.Version,
  Login: alias,
  Label: "Übungsleitung",
  Role: "Admin",
  Events: [],
});
login = alias;
password = pw;
await signIn();
const year = await api("years", {
  Name: "Aufbewahrung " + randomUUID(),
  Starts: "2581-01-01",
  Ends: "2581-01-31",
});
const [space] = await api("events?year=" + year.ID);
const book = (body) => api("online?event=" + space.ID, body),
  actor = await book({});
const booked = { ID: randomUUID(), Target: randomUUID(), Kind: "income", Data: { Date: "2581-01-02", Label: "Vor dem Backup gebucht", Amount: 4000, Method: "Bar" } };
const spent = (Label, Amount) => ({ ID: randomUUID(), Target: randomUUID(), Kind: "expense", Data: { Date: "2581-01-03", Label, Amount, Method: "Bar", Fields: { issuer: "Sample shop" } } });
const corrected = spent("Corrected later", 1500), deleted = spent("Deleted later", 2500), answered = spent("With a receipt by link", 900);
await book({ Ops: [booked, corrected, deleted, answered] });
// Somebody is asked for a receipt: the link may be withdrawn after the backup. Somebody else has sent one.
await api("admin/receipt-links", { Allowed: true, CurrentPassword: password });
const picture = Buffer.from([0xff, 0xd8, 0xff, 0xe0]).toString("base64");
const linkFor = async ({ Target }) => (await api("receipt-requests", { Event: space.ID, Booking: Target })).Secret;
const behind = async (link, receipt) => (await fetch(base + "/api/receipt-link", {
  headers: { "X-Bonfire-Link": link, "Content-Type": "application/json" }, ...(receipt && { method: "POST", body: JSON.stringify(receipt) }),
})).status;
const open = await linkFor(corrected), used = await linkFor(answered);
assert.deepEqual([await behind(open), await behind(used, { Name: "by-link.jpg", File: picture, Preview: picture })], [200, 200]);
const unassigned = async () => (await api("waiting-receipts")).map((r) => r.Name).sort();
// The suites before this one may have left some.
const others = await unassigned();
assert.ok(!others.includes("by-link.jpg"));
const tempUser = "wechsel-" + user;
await modify({
  Action: "create",
  Login: tempUser,
  Label: "Anmeldetest",
  Role: "Write",
  Password: pw,
  MustChange: true,
  Events: [space.ID],
});
const waiting = await fetch(base + "/api/login", {
  method: "POST",
  headers: {
    Authorization:
      "Basic " + Buffer.from(tempUser + ":" + pw).toString("base64"),
  },
});
const ticket = (await waiting.json()).passwordChange;
assert.ok(ticket);
await api(
  "admin/backup",
  { action: "schedule", target: "local", cron: "99 * * * *", days: 30 },
  422,
);
await api("admin/backup", {
  action: "schedule",
  target: "local",
  cron: "0 2 * * *",
  days: 14,
});
assert.equal((await api("admin/backup")).schedules.local.days, 14);
// The backup below follows this one, and the restore leaves it as it is.
await api("admin/backup", { action: "schedule", target: "local", bookings: true, steps: true });
const follows = ({ schedules: { local } }) => [local.cron, local.days, local.bookings, local.steps];
assert.deepEqual(follows(await api("admin/backup")), ["0 3 * * 0", 0, true, true]);
await api("admin/backup", { action: "backup", target: "local" }, 202);
const saved = await waitJob("backup"),
  name = saved.recent[0].message;
assert.ok(saved.files.some((f) => f.name === name));
assert.ok(Date.parse(saved.local.saved.at) <= Date.parse(saved.local.lastSuccess) && !saved.local.new, JSON.stringify(saved.local));
const download = await fetch(
  base + "/api/admin/backup/file?target=local&name=" + encodeURIComponent(name),
  { headers: { Cookie: cookie } },
);
assert.equal(download.status, 200);
const bytes = Buffer.from(await download.arrayBuffer());
assert.equal(bytes.subarray(0, 8).toString(), "BONFIRE2");
assert.equal(bytes.includes(Buffer.from("PGDMP")), false);
const damaged = Buffer.from(bytes);
damaged[damaged.length - 1] ^= 1;
const failedUpload = await fetch(base + "/api/admin/backup/upload", {
  method: "POST",
  headers: { Cookie: cookie },
  body: damaged,
});
assert.equal(failedUpload.status, 200);
await api(
  "admin/backup",
  { action: "probe", target: "upload", name: (await failedUpload.json()).name },
  202,
);
await waitJob("probe", "failed");
const failures = await api("admin/audit?outcome=Fehlgeschlagen");
const failure = failures.rows.find(
  (r) => r.Action === "Backup · probe failed" && r.Subject === "upload",
);
assert.ok(failure);
const auditLink = await api(
  "admin/audit?q=" + encodeURIComponent("#" + failure.ID),
);
assert.ok(auditLink.rows.some((r) => r.ID === failure.ID));
const upload = await fetch(base + "/api/admin/backup/upload", {
  method: "POST",
  headers: { Cookie: cookie },
  body: bytes,
});
assert.equal(upload.status, 200);
const imported = (await upload.json()).name;
await api(
  "admin/backup",
  { action: "probe", target: "upload", name: imported },
  202,
);
await waitJob("probe");
await api("admin/backup", { action: "probe", target: "local", name }, 202);
const verified = await waitJob("probe");
assert.equal(verified.receipt.Name, name);
assert.ok(verified.receipt.Hash.length === 64);
const marker = "Restore-Test-" + randomUUID();
await api("years", { Name: marker, Starts: "2580-01-01", Ends: "2580-02-01" });
const date = "2581-01-02",
  bill = {
    ID: randomUUID(),
    Target: randomUUID(),
    Kind: "sponsorship",
    Data: { Date: date, Label: "Bargeldbeleg im Test", Amount: 300 },
  };
const contact = { ID: randomUUID(), Target: randomUUID(), Kind: "contact", Data: { Date: date, Label: "Sample donor", Address: "Fixture Street 1\n1000 Exampletown" } };
const organization = { ID: randomUUID(), Target: "organization", Kind: "organization", Data: { Date: date, Label: "Sample brigade", Address: "Fixture Street 2\n1000 Exampletown", Fields: { IBAN: "AT000000000000000000", holder: "Sample brigade", legal: "Test statement" } } };
Object.assign(bill.Data, { Contact: contact.Target, Fields: { service: "Synthetic service", due: date } });
await book({ Ops: [contact, organization, bill] });
const number = actor.nextNumber;
const original = {
  ID: randomUUID(),
  Target: "original:" + bill.Target,
  Kind: "original",
  Data: {
    Date: date,
    Label: "Übungsbeleg",
    Reference: bill.Target,
    Number: number,
    Note: JSON.stringify({
      profile: "invoice_transfer_a4",
      subject: bill.Target,
      number,
    }),
  },
};
await book({ Ops: [original] });
await book({ Ops: [{ ...corrected, ID: randomUUID(), Base: 1, Data: { ...corrected.Data, Amount: 1700, Note: "Typing mistake" } }] });
await api("events/entries", { Action: "remove", Event: space.ID, Target: deleted.Target, Revision: 1, Request: randomUUID(), Reason: "Entered twice" });
await api("waiting-receipts", { ID: randomUUID(), Name: "till.jpg", File: picture, Preview: picture });
// An amount changes though nobody entered it, as after an update that calculates wrongly: the books can only be read.
await checkBooks(api);
databaseOf(disposableProject())("SET session_replication_role=replica; UPDATE entries SET data=jsonb_set(data,'{Amount}','3000') WHERE id='" + booked.Target + "'");
await checkBooks(api);
assert.equal((await api("workplace")).books?.Holds, true);
await api("online?event=" + space.ID, { Ops: [{ ...booked, ID: randomUUID(), Target: randomUUID() }] }, 423);
// Before the restore is confirmed, the dialog lists what it takes away. A list that cannot be read keeps nobody from it.
const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const [session, value] = cookie.split("=");
  await context.addCookies([{ name: session, value, url: base }]);
  const page = await context.newPage(), errors = [];
  page.setDefaultTimeout(20000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/admin/backup/lost?*", (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "The backup service is unreachable." }) }), { times: 1 });
  await page.goto(base + "/#Backup");
  await page.getByRole("button", { name: "Restore", exact: true }).click();
  await page.getByRole("button", { name: "Prepare restore", exact: true }).click();
  const box = page.locator(".bk-lost"), clean = (text) => text.replace(/\s+/g, " ").trim();
  await box.getByText("What is missing afterwards could not be listed.").waitFor();
  assert.ok(await page.getByRole("button", { name: "Restore database", exact: true }).isEnabled());
  await box.getByRole("button", { name: "Retry", exact: true }).click();
  await box.locator("h3").first().waitFor();
  assert.deepEqual(await box.locator("h3").allInnerTexts(), [
    "Missing afterwards: 1 booking · 1 waiting receipt", "Changed since, afterwards as in the backup again: 1 booking", "Deleted since, afterwards there again: 1 booking",
  ]);
  assert.deepEqual((await box.locator("li").allInnerTexts()).map(clean), [
    "02/01/2581 Bargeldbeleg im Test € 3,00", "03/01/2581 Corrected later −€ 17,00", "03/01/2581 Deleted later −€ 25,00",
  ]);
  const [file] = await Promise.all([page.waitForEvent("download"), box.getByRole("button", { name: "Save list as Excel", exact: true }).click()]);
  assert.equal(file.suggestedFilename(), "After the backup of " + today(new Date(verified.receipt.Manifest.Created)) + ".xlsx");
  const { cells } = sheetOf(await readFile(await file.path()));
  assert.deepEqual([2, 3, 4, 5].map((n) => [..."AEFMO"].map((letter) => cells.get(letter + n)?.v ?? "")), [
    ["Missing", "Bargeldbeleg im Test", 3, "Sample donor", ""], ["As in the backup", "Corrected later", -17, "Sample shop", ""],
    ["There again", "Deleted later", -25, "Sample shop", ""], ["Missing", "till.jpg", "", "", 1],
  ]);
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    assert.equal(await page.locator(".bk-dialog").evaluate((d) => d.scrollWidth - d.clientWidth), 0, "the dialog is wider than the screen at " + width);
  }
  assert.deepEqual((await new AxeBuilder({ page }).include(".bk-dialog").analyze()).violations.map((v) => v.id), []);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
await api("admin/backup/lost?hash=another", undefined, 409);
const { Known, Entries: lost } = await api("admin/backup/lost?hash=" + verified.receipt.Hash);
assert.ok(Known);
// The backup from before can be restored all the same.
await api(
  "admin/backup",
  {
    action: "promote",
    target: "local",
    name,
    confirmation: "RESTORE",
    password: "definitely incorrect",
  },
  403,
);
await api(
  "admin/backup",
  {
    action: "promote",
    target: "local",
    name,
    confirmation: "RESTORE",
    password,
  },
  202,
);
let revoked = false;
for (let i = 0; i < 180; i++) {
  const res = await fetch(base + "/api/workplace", {
    headers: { Cookie: cookie },
  });
  if (res.status === 401) {
    revoked = true;
    break;
  }
  await new Promise((r) => setTimeout(r, 500));
}
assert.ok(revoked, "Alte Sitzung blieb gültig");
for (let i = 0; i < 30; i++) {
  try {
    await signIn();
    break;
  } catch (e) {
    if (i === 29) throw e;
    await new Promise((r) => setTimeout(r, 300));
  }
}
const restored = await waitJob("promote");
assert.ok(!(await api("years")).some((y) => y.Name === marker));
// The links have ended. The receipt that came through one is kept, among those without a booking.
assert.deepEqual([await behind(open), await behind(used)], [410, 410]);
assert.deepEqual(await unassigned(), [...others, "by-link.jpg"].sort());
assert.equal(restored.receipt, null);
assert.deepEqual(follows(restored), ["0 3 * * 0", 0, true, true]);
const books = await book({}), entries = new Map(books.entries.map((r) => [r.ID, r.Data.Amount]));
assert.equal(books.nextNumber, number + 1);
// What the list said is what became of each entry.
assert.deepEqual(lost.map((e) => [e.State, e.ID, e.Data.Amount, entries.get(e.ID)]), [
  ["missing", bill.Target, 300, undefined], ["changed", corrected.Target, 1700, 1500], ["back", deleted.Target, 2500, 2500],
]);
assert.equal((await api("workplace")).books, null);
assert.equal((await book({ Ops: [{ ...booked, ID: randomUUID(), Target: randomUUID() }] })).entries.filter((r) => r.Kind === "income" && r.Data.Amount === 4000).length, 2);
await api("password-change", { Ticket: ticket, Password: randomUUID() }, 410);
console.log(
  "PASS Verschlüsseltes lokales Backup, Zeitplan, Download, Upload, Probe, Liste der danach fehlenden Einträge samt Excel-Datei, erneute Anmeldung, Datenbankwechsel bei gesperrten Büchern, alter Stand und Sitzungswiderruf.",
);
