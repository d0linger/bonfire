import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { admin, basic } from "./local-api.mjs";
const url = new URL(process.env.BONFIRE_URL);
if (!["localhost", "127.0.0.1"].includes(url.hostname) || url.port === "8137")
  throw Error("Isolierter Teststack erforderlich.");
async function login(auth) {
  const r = await fetch(new URL("/api/login", url), {
    method: "POST",
    headers: { Authorization: auth },
  });
  assert.equal(r.status, 200);
  return r.headers.getSetCookie()[0].split(";")[0];
}
async function api(path, cookie, body, status = 200) {
  const res = await fetch(new URL("/api/" + path, url), {
    method: body === undefined ? "GET" : "POST",
    headers: { Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const txt = await res.text();
  assert.equal(res.status, status, txt.slice(0, 100));
  return status === 200 ? JSON.parse(txt) : null;
}
const manager = await login(admin);
await api("admin/audit", "", undefined, 401);
const day = "2225-12-01",
  suffix = randomUUID().slice(0, 8);
let year = (await api("years", manager)).find(
  (y) => y.Starts === day && y.Ends === day,
);
year ??= await api("years", manager, {
  Name: "Auditjahr",
  Starts: day,
  Ends: day,
});
const create = (Name) =>
  api("events", manager, { Name, Year: year.ID, Starts: day, Ends: day });
const e = await create("Auditprobe " + suffix),
  other = await create("Zweiter Prüfbereich " + suffix);
const operation = {
  ID: randomUUID(),
  Target: randomUUID(),
  Kind: "income",
  Data: { Date: day, Label: "Eintritt", Amount: 4000 },
};
const send = (op) => api("online?event=" + e.ID, manager, { Ops: [op] });
await send(operation);
const correction = {
  ...operation,
  ID: randomUUID(),
  Base: 1,
  Data: { ...operation.Data, Amount: 5000, Note: "Zählbeleg abgeglichen." },
};
await send(correction);
const filtered = await api(
  "admin/audit?event=" + e.ID + "&q=" + operation.Target,
  manager,
);
const diff = filtered.rows.find((r) => r.Action === "Financial transaction corrected");
const accepted = await api(
  "admin/audit?event=" + e.ID + "&outcome=Übernommen",
  manager,
);
assert.ok(
  accepted.rows.length &&
    accepted.rows.every((row) => row.Outcome === "Accepted"),
);
assert.equal(
  (await api("admin/audit?event=" + e.ID + "&outcome=Konflikt", manager)).rows
    .length,
  0,
);
assert.equal(diff.PreviousCents, 4000);
assert.equal(diff.Cents, 5000);
assert.equal(diff.Base, 1);
assert.equal(diff.Revision, 2);
assert.equal(diff.Reason, "Sensitive detail withheld.");
assert.equal(diff.Source, "Online workspace");
const exported = await api(
  "admin/audit/export?event=" + e.ID + "&action=berichtigt",
  manager,
  {},
);
assert.ok(exported.csv.includes("4000;5000"));
assert.ok(!exported.csv.includes(correction.Data.Note));
const localizedExport = await api(
  "admin/audit/export?event=" + e.ID + "&action=corrected&outcome=Accepted",
  manager,
  {},
);
assert.equal(localizedExport.csv, exported.csv);
const sensitive = "Passwort: fiktives-Testgeheimnis";
await send({
  ...correction,
  ID: randomUUID(),
  Base: 2,
  Data: { ...correction.Data, Amount: 5100, Note: sensitive },
});
const safe = await api("admin/audit/export?event=" + e.ID, manager, {});
assert.ok(!safe.csv.includes(sensitive));
assert.ok(safe.csv.includes("Sensitive detail withheld"));
// Historical conflict decisions are retained when an installation switches to online mode.
const donation = { ...operation, Kind: "donation", ID: randomUUID(), Target: randomUUID() };
await send(donation);
const project = process.env.COMPOSE_PROJECT_NAME;
assert.match(project, /^bonfire-online-[a-f0-9]{32}$/);
const legacyReason = "Synthetic private donor detail";
execFileSync("docker", ["compose", "-p", project, "exec", "-T", "db", "psql", "-X", "-v", "ON_ERROR_STOP=1",
  "-U", "bonfire", "-d", "bonfire", "-v", "event=" + e.ID, "-v", "operation=" + donation.ID, "-v", "reason=" + legacyReason],
  { input: "INSERT INTO audit(event,username,action,subject) SELECT :'event'::uuid,'leitung',decision || ': ' || :'reason',:'operation' FROM unnest(ARRAY['beibehalten','übernehmen']) AS decision;" });
// Older installations store management reasons as a space-delimited suffix.
const managementActions = {
  "Arbeitsbereich wieder geöffnet": "Workspace reopened",
  "Geschäftsjahr wieder geöffnet": "Fiscal year reopened",
  "Kontozuordnung aktiviert": "Account assignment enabled",
  "Kontozuordnung deaktiviert": "Account assignment disabled",
};
const reason = "Correct closing date · verified";
const managementSubject = "management-" + randomUUID();
execFileSync("docker", ["compose", "-p", project, "exec", "-T", "db", "psql", "-X", "-v", "ON_ERROR_STOP=1",
  "-U", "bonfire", "-d", "bonfire", "-v", "event=" + e.ID, "-v", "prefixes=" + JSON.stringify(Object.keys(managementActions)),
  "-v", "subject=" + managementSubject, "-v", "reason=" + reason], {
  input: `INSERT INTO audit(event,username,action,subject)
    SELECT :'event'::uuid,'leitung',prefix || suffix,:'subject'
    FROM jsonb_array_elements_text(:'prefixes'::jsonb) AS actions(prefix)
    CROSS JOIN (VALUES (''),(' '),(' ' || :'reason')) AS reasons(suffix);`,
});
const managementFilter = "?event=" + e.ID + "&q=" + managementSubject;
const managementRows = (await api("admin/audit" + managementFilter, manager)).rows;
const managementCSV = (await api("admin/audit/export" + managementFilter, manager, {})).csv;
for (const label of Object.values(managementActions)) {
  const matches = managementRows.filter(row => row.Action === label);
  assert.deepEqual(matches.map(row => row.Reason).sort(), ["", "", "Sensitive detail withheld."]);
  assert.ok(managementCSV.includes(label));
  assert.ok(!managementCSV.includes(reason));
}
const otherExport = await api("admin/audit/export?event=" + other.ID, manager, {});
assert.ok(otherExport.csv.includes(other.Name));
for (const Role of ["Read", "Write"]) {
  const Name = "audit-" + Role.toLowerCase() + suffix,
    Password = randomUUID();
  await api("admin/users", manager, { Action: "create", Login: Name, Label: "", Role, Password, Reason: "Test account", Events: [e.ID], CurrentPassword: process.env.BONFIRE_ADMIN_PASSWORD });
  const cookie = await login(basic(Name, Password));
  await api("admin/status", cookie, undefined, 403);
  await api("admin/audit/integrity", cookie, undefined, 403);
  await api("admin/audit/integrity", cookie, {}, 403);
  const allowedExport = await api("admin/audit/export?event=" + e.ID, cookie, {});
  assert.ok(allowedExport.csv.includes(e.Name));
  assert.ok(!allowedExport.csv.includes(legacyReason));
  const decisions = (await api("admin/audit?event=" + e.ID, cookie)).rows.filter(r => ["Kept existing version","Accepted incoming version"].includes(r.Action));
  assert.equal(decisions.length, 2);
  assert.ok(decisions.every(r => r.Kind === "donation" && r.Reason === "Sensitive detail withheld."));
  const scoped = await api("admin/audit", cookie);
  assert.ok(scoped.rows.length);
  // Sign-ins, accounts and backups belong to the installation: only Admin sees them.
  assert.equal((await api("admin/audit?action=" + encodeURIComponent("Anmeldung erfolgreich"), cookie)).rows.length, 0);
  const otherRows = (await api("admin/audit?event=" + other.ID, cookie)).rows;
  const otherCSV = (await api("admin/audit/export?event=" + other.ID, cookie, {})).csv;
  if (Role === "Read") {
    assert.ok(scoped.rows.every((row) => row.Event === e.Name));
    assert.equal(otherRows.length, 0);
    assert.ok(!otherCSV.includes(other.Name));
  } else {
    // Write keeps the books of every workspace and sees their history.
    assert.ok(otherRows.length);
    assert.ok(otherCSV.includes(other.Name));
  }
}
assert.ok((await api("admin/audit?action=" + encodeURIComponent("Anmeldung erfolgreich"), manager)).rows.length);
// The server checks the log by itself, the first time as soon as it runs.
const { checks } = await api("admin/audit/integrity", manager);
assert.ok(checks.some((check) => !check.By && check.Outcome === "intact"));
const proof = await api("admin/audit/integrity", manager, {});
assert.equal(proof.Outcome, "intact");
assert.equal(proof.Chains.length, 2);
assert.ok(proof.Chains.every((c) => c.OK && c.Entries > 0));
const kept = (await api("admin/audit/integrity", manager)).checks;
assert.equal(kept.length, checks.length + 1);
assert.deepEqual([kept[0].Outcome, kept[0].Chains, Date.parse(kept[0].At)], ["intact", proof.Chains, Date.parse(proof.At)]);
assert.ok(kept[0].By);
const state = await api("admin/status", manager);
assert.ok(state.databaseBytes > 0);
assert.ok(state.sessions > 0);
assert.ok(state.schema >= 70);
await api("logout", manager, {});
await api("admin/audit", manager, undefined, 401);
console.log(
  "PASS financial revisions, bilingual audit filters, CSV, sensitive data, role visibility, sessions, both audit chains and live status.",
);
