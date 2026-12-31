import { testPassword } from "./test-password.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { databaseOf, disposableProject } from "./local-api.mjs";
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
await book({ Ops: [booked] });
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
// An amount changes though nobody entered it, as after an update that calculates wrongly: the books can only be read.
await api("book-checks", {});
databaseOf(disposableProject())("SET session_replication_role=replica; UPDATE entries SET data=jsonb_set(data,'{Amount}','3000') WHERE id='" + booked.Target + "'");
await api("book-checks", {});
assert.equal((await api("workplace")).books?.Holds, true);
await api("online?event=" + space.ID, { Ops: [{ ...booked, ID: randomUUID(), Target: randomUUID() }] }, 423);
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
assert.equal(restored.receipt, null);
assert.deepEqual(follows(restored), ["0 3 * * 0", 0, true, true]);
assert.equal((await book({})).nextNumber, number + 1);
assert.equal((await api("workplace")).books, null);
assert.equal((await book({ Ops: [{ ...booked, ID: randomUUID(), Target: randomUUID() }] })).entries.filter((r) => r.Kind === "income" && r.Data.Amount === 4000).length, 2);
await api("password-change", { Ticket: ticket, Password: randomUUID() }, 410);
console.log(
  "PASS Verschlüsseltes lokales Backup, Zeitplan, Download, Upload, Probe, erneute Anmeldung, Datenbankwechsel bei gesperrten Büchern, alter Stand und Sitzungswiderruf.",
);
