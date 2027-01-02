// Backups in a real S3-compatible storage: what is uploaded is read back, tested
// and, on schedule, tested in turn with the local ones. A copy that was damaged in
// the storage is found then and named. The seal of the audit log lies beside them.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { admin } from "./local-api.mjs";

const url = new URL(process.env.BONFIRE_URL);
assert.ok(url.hostname === "127.0.0.1" && url.port && url.port !== "8137");
assert.equal(process.env.BONFIRE_S3_TEST, "isolated");
const login = await fetch(new URL("/api/login", url), {
  method: "POST",
  headers: { Authorization: admin },
});
assert.equal(login.status, 200);
const cookie = login.headers.getSetCookie()[0].split(";")[0];
const endpoint = new URL("/api/admin/backup", url);
async function state() {
  const response = await fetch(endpoint.href + "?files=all", {
    headers: { Cookie: cookie },
  });
  assert.equal(response.status, 200);
  return response.json();
}
const send = (body) => fetch(endpoint, {
  method: "POST",
  headers: { Cookie: cookie, "Content-Type": "application/json" },
  body: JSON.stringify(body),
});
async function run(action, name, target = "s3") {
  const response = await send({ action, target, name });
  assert.equal(response.status, 202, await response.text());
  for (let i = 0; i < 180; i++) {
    const result = await state();
    if (!result.active && result.recent?.[0]?.action === action) {
      assert.equal(result.recent[0].outcome, "ok", result.recent[0].message);
      return result;
    }
    await delay(500);
  }
  throw new Error("Zeitüberschreitung beim S3-Auftrag " + action);
}

assert.equal((await state()).s3Configured, true);
await run("test");
// After new bookings and kept in steps: each backup cleans up the bucket, and
// those of the last day stay.
const plan = await send({ action: "schedule", target: "s3", bookings: true, steps: true });
assert.equal(plan.status, 200, await plan.text());
const earlier = (await run("backup")).recent[0].message;
const saved = await run("backup");
const name = saved.recent[0].message;
assert.ok(saved.files.some((file) => file.name === earlier && file.target === "s3"));
assert.ok(Date.parse(saved.s3.saved.at) && !saved.local.saved, JSON.stringify([saved.s3, saved.local]));
assert.ok(
  saved.files.some((file) => file.name === name && file.target === "s3"),
);
// The storage holds the size and the checksum that were sent.
assert.equal(saved.s3.upload, "same");
const download = await fetch(
  endpoint.href + "/file?target=s3&name=" + encodeURIComponent(name),
  { headers: { Cookie: cookie } },
);
assert.equal(download.status, 200);
const bytes = Buffer.from(await download.arrayBuffer());
assert.equal(bytes.subarray(0, 8).toString(), "BONFIRE2");
const verified = await run("probe", name);
assert.equal(verified.receipt.Name, name);
assert.match(verified.receipt.Hash, /^[a-f0-9]{64}$/);
assert.ok(verified.tests.s3.passed);
assert.deepEqual([verified.tests.s3.failed, verified.recent[0].name], [undefined, name]);

// One byte of the newest copy changes in the storage. The next scheduled test is
// the local backup's turn, which was not tested yet; the one after it finds it.
const local = (await run("backup", undefined, "local")).recent[0].message;
const project = process.env.COMPOSE_PROJECT_NAME;
assert.ok(project, "The test needs its own Compose project.");
const inStorage = (script) => execFileSync("docker", ["compose", "-p", project, "-f", "compose.yaml", "-f", "tests/compose.s3.yaml", "exec", "-T", "s3test", "sh", "-ec", script], { encoding: "utf8" });
// The worker sealed the audit log soon after its start: one small file, which is no
// archive and whose name says what stands in it.
let sealed = await state();
for (let i = 0; i < 180 && !sealed.logSeals?.at; i++) {
  await delay(500);
  sealed = await state();
}
const { at, since, altered: unmatched, late } = sealed.logSeals;
assert.ok(Date.parse(at) && Date.parse(since) && Math.abs(Date.parse(at) - Date.parse(since)) < 60000, JSON.stringify(sealed.logSeals));
assert.deepEqual([unmatched, late], [null, false]);
const seals = inStorage("find /data/review-archive/fiscal-test/bonfire-log-seals -type f").trim().split("\n");
assert.equal(seals.length, 1, seals.join());
const ends = /\/[0-9a-f]{32}\/\d{8}T\d{6}Z-operations-([1-9]\d*)-([0-9a-f]{64})-finance-(\d+)-([0-9a-f]{64}|)\.json$/.exec(seals[0]);
assert.ok(ends, seals[0]);
assert.deepEqual(JSON.parse(inStorage("cat " + seals[0])).chains.map((end) => [end.lane, String(end.position), end.digest]), [["Betrieb", ends[1], ends[2]], ["Finanzen", ends[3], ends[4]]]);
assert.ok(sealed.files.length >= 2 && sealed.files.every((file) => /^bonfire-.*\.enc$/.test(file.name)), sealed.files.map((file) => file.name).join());
const object = inStorage("find /data/review-archive -name " + name).trim(), middle = Math.floor(bytes.length / 2);
assert.match(object, /^\/data\/\S+$/);
inStorage("printf '\\" + ((bytes[middle] ^ 1) >>> 0).toString(8).padStart(3, "0") + "' | dd of=" + object + " bs=1 seek=" + middle + " conv=notrunc 2>/dev/null");
const altered = Buffer.from(await (await fetch(endpoint.href + "/file?target=s3&name=" + name, { headers: { Cookie: cookie } })).arrayBuffer());
assert.deepEqual([altered.length, altered.findIndex((byte, i) => byte !== bytes[i]), altered.subarray(middle + 1).equals(bytes.subarray(middle + 1))], [bytes.length, middle, true]);
const schedule = async (target, cron) => assert.equal((await send({ action: "schedule", target, cron, days: 30 })).status, 200);
await schedule("local", "0 2 1 1 *");
assert.deepEqual((await state()).testTurn, ["local", "s3"]);
await schedule("probe", "@every 5s");
const tested = async (target) => {
  for (let i = 0; i < 300; i++) {
    const now = await state(), last = now.recent[0];
    if (!now.active && last.action === "probe" && last.target === target && last.actor === "service/system") return now;
    await delay(500);
  }
  throw new Error("No scheduled test of " + target + ".");
};
const first = await tested("local");
assert.deepEqual([first.recent[0].outcome, first.recent[0].name, first.testTurn], ["ok", local, ["s3", "local"]]);
const second = await tested("s3");
assert.deepEqual([second.recent[0].outcome, second.recent[0].name, second.recent[0].message], ["failed", name, "The backup is incomplete, unreadable or encrypted with another key."]);
assert.deepEqual([second.probe.outcome, second.tests.s3.passed, second.testTurn], ["failed", verified.tests.s3.passed, ["local", "s3"]]);
// It ended after it began.
assert.ok(Date.parse(second.tests.s3.failed) >= Date.parse(second.recent[0].at));
await schedule("probe", "");
console.log(
  "PASS S3-Verbindung, verschlüsseltes Objekt, Prüfung nach dem Hochladen, Download, Wiederherstellungsproben im Wechsel, eine beschädigte Kopie und das Siegel des Audit-Logs",
);
