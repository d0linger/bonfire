// An administrator sees on the overview, on a computer and on a phone, when a
// backup or restore test failed or is overdue, and reaches the backup page
// from there. So it is with a missing backup key, which holds every backup and
// restore until its copy is back. An account that is not an administrator never
// reads the status. So are a disk filling up, an installation without backups
// and a copy of the key not checked for long; the copy is checked in the browser
// against the worker's real key, and only its checksum is sent.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { chromium } from "./english-browser.mjs";
import { admin, createUser, onlineClient, within } from "./local-api.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

const origin = disposableURL(), day = "2854-05-20", call = await onlineClient();
const noKey = "The backup key is missing, damaged or not the one of the archives here. Backups and restores wait until the right copy is in place.";
const year =
  (await call("years")).find((y) => y.Starts === day) ||
  (await call("years", { Name: "Backup warning practice", Starts: day, Ends: day }));
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General);
const writer = "backup-watch-" + randomUUID().slice(0, 8), writerPassword = testPassword() + "-w";
await createUser(admin, { Name: writer, Password: writerPassword, Role: "Write", Event: ledger.ID });

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const open = async (viewport, phone, login, password, answer) => {
  const context = await browser.newContext({ viewport, isMobile: phone, hasTouch: phone });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const errors = [], reads = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/admin/backup") reads.push(request.url());
  });
  if (answer)
    await page.route("**/api/admin/backup?files=none", (route) =>
      route.fulfill({ status: answer.status || 200, contentType: "application/json", body: JSON.stringify(answer.body ?? {}) }),
    );
  await page.goto(origin);
  await page.locator("#login [name=user]").fill(login);
  await page.locator("#login [name=pass]").fill(password);
  await page.locator("#login button:not([type=button])").click();
  await page.locator("#fiscal-switch").waitFor({ state: "attached" });
  await page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
  return { context, page, errors, reads };
};

try {
  for (const [width, height, phone] of [[1360, 900, false], [390, 844, true]]) {
    // A failed local backup without a schedule and a restore test two hours
    // late; S3 has lost its settings.
    const failing = {
      s3Configured: false,
      local: { enabled: false, outcome: "failed" },
      s3: { enabled: false, outcome: "failed" },
      probe: { enabled: true, outcome: "ok", overdue: 2 * 3600 + 120 },
    };
    let { context, page, errors } = await open({ width, height }, phone, "leitung", testPassword(), { body: failing });
    const box = page.locator("#backup-check");
    await box.waitFor();
    assert.equal(await box.getAttribute("role"), "status");
    assert.deepEqual(await box.locator("li").allInnerTexts(), [
      "Local volume · The last run failed.",
      "Restore test · Overdue for 2 hours.",
    ]);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "The page is wider than the screen.");
    await box.getByRole("button", { name: "Open backup", exact: true }).click();
    await page.locator("article .admin-console").getByRole("heading", { name: "Backup", exact: true, level: 1 }).waitFor();
    assert.ok(await box.isHidden(), "The warning stays on the backup page.");
    assert.deepEqual(errors, []);
    await context.close();

    // A backup that was written but left something undone is told as well.
    ({ context, page, errors } = await open({ width, height }, phone, "leitung", testPassword(), {
      body: { local: { enabled: true, outcome: "warning" }, probe: { enabled: true, outcome: "warning", overdue: 3 * 3600 } },
    }));
    await page.locator("#backup-check").waitFor();
    assert.deepEqual(await page.locator("#backup-check li").allInnerTexts(), ["Local volume · The last run ended with a note.", "Restore test · Overdue for 3 hours."]);
    await context.close();

    // So are a missing key and a restore the worker has not completed, whatever ran since.
    ({ context, page, errors } = await open({ width, height }, phone, "leitung", testPassword(), {
      body: { local: { enabled: true, outcome: "ok" }, keyMissing: true, restorePending: true, recent: [{ action: "test", outcome: "failed" }, { action: "promote", outcome: "warning" }] },
    }));
    await page.locator("#backup-check").waitFor();
    assert.deepEqual(await page.locator("#backup-check li").allInnerTexts(), [noKey, "A restore is still being completed."]);
    await context.close();

    // A failure the worker repeats by itself, no backups, a disk filling up and
    // a copy of the key that was never checked.
    ({ context, page, errors } = await open({ width, height }, phone, "leitung", testPassword(), {
      body: { local: { enabled: true, outcome: "failed", retryAt: "2854-05-20T10:00:00Z" }, unprotected: true, keyCopy: { due: true },
        space: { low: true, free: 1.9 * 1024 ** 3, total: 2 ** 40, full: new Date(Date.now() + 23.5 * 86400000).toISOString() } },
    }));
    await page.locator("#backup-check").waitFor();
    assert.deepEqual(await page.locator("#backup-check li").allInnerTexts(), [
      "No backup was made for more than a week, and no schedule is set up.",
      "The storage for backups lasts for about 23 more days. Make room or shorten the retention.",
      "Check your own copy of the backup key. Without it nobody can open the backups once this host is lost.",
      "Local volume · The last run failed. BONFIRE tries again by itself.",
    ]);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "The page is wider than the screen.");
    assert.deepEqual(errors, []);
    await context.close();

    // On time, and late by less than the alert's 15 minutes: no warning.
    ({ context, page, errors } = await open({ width, height }, phone, "leitung", testPassword(), {
      body: { local: { enabled: true, outcome: "ok", overdue: 600 }, probe: { enabled: true, outcome: "ok" } },
    }));
    // The warning is busy while it reads the status and done once it has painted the answer.
    await page.locator('#backup-check[aria-busy="false"]').waitFor({ state: "attached" });
    assert.ok(await page.locator("#backup-check").isHidden(), "A backup on time raised a warning.");
    await context.close();

    // A backup service that does not answer is a finding of its own.
    ({ context, page, errors } = await open({ width, height }, phone, "leitung", testPassword(), {
      status: 503,
      body: "unavailable",
    }));
    await page.locator("#backup-check li").getByText("The backup service does not answer.", { exact: true }).waitFor();
    await context.close();
  }

  // The real status of this installation's worker is read without a warning
  // about the service itself.
  const real = await open({ width: 1360, height: 900 }, false, "leitung", testPassword());
  let { context, page, errors, reads } = real;
  await page.locator('#backup-check[aria-busy="false"]').waitFor({ state: "attached" });
  assert.equal(reads.length, 1, "The status was not read exactly once: " + reads.join(", "));
  assert.equal(await page.locator("#backup-check li").getByText("The backup service does not answer.").count(), 0);
  // The backup page asks about a running job again after an answer that failed.
  let asked = 0;
  const recovered = Promise.withResolvers();
  await page.route("**/api/admin/backup?files=all", async (route) => {
    const turn = ++asked;
    if (turn === 2) return route.fulfill({ status: 503, body: "Synthetic outage." });
    const response = await route.fetch(), state = await response.json();
    await route.fulfill({ response, json: { ...state, active: turn === 1 } });
    if (turn === 3) recovered.resolve();
  });
  await page.goto(origin + "/#Backup");
  await page.getByText("Synthetic outage.").waitFor();
  await within(recovered.promise, "The backup page stopped asking about the job.");
  await page.getByText("Synthetic outage.").waitFor({ state: "detached" });
  // So it does after a refresh by hand that failed, also without a job. What a
  // failed save says stays until the next step, whatever the reading does.
  let down = true, asks = 0;
  const files = "**/api/admin/backup?files=all", save = "**/api/admin/backup";
  await page.route(files, (route) => (asks++, down ? route.fulfill({ status: 503, body: "Second outage." }) : route.continue()));
  await page.route(save, (route) => route.fulfill({ status: 503, body: "Not saved." }));
  const readAgain = async () => { const seen = asks; while (asks === seen) await page.waitForTimeout(100); await page.waitForTimeout(500); };
  const refresh = page.getByRole("button", { name: "Refresh", exact: true });
  await page.getByRole("button", { name: "Schedules and destinations", exact: true }).click();
  await refresh.click();
  await page.getByText("Second outage.").waitFor();
  await page.getByRole("button", { name: "Save schedule", exact: true }).first().click();
  await page.getByText("Not saved.").waitFor();
  await readAgain();
  await page.getByText("Not saved.").waitFor();
  down = false;
  await readAgain();
  await page.getByText("Not saved.").waitFor();
  down = true;
  await refresh.click();
  await page.getByText("Second outage.").waitFor();
  down = false;
  await page.getByText("Second outage.").waitFor({ state: "detached" });
  // A restore that is not settled is asked about until its result stands there,
  // and what holds for all destinations stands above the page's tabs.
  let settled = false;
  const restoring = async (route) => {
    const response = await route.fetch(), state = await response.json();
    const restore = { job: "synthetic", action: "promote", target: "local", at: "2854-05-20T10:00:00Z", actor: "leitung" };
    await route.fulfill({ response, json: { ...state, active: false, keyMissing: !settled, restorePending: !settled, keyCopy: { due: false },
      recent: [{ ...restore, ...(settled ? { outcome: "ok", message: "Restore complete. Sign in again." } : { outcome: "warning", message: "The restore could not be confirmed. The restored database may already be in use; the worker checks again." }) }] } });
  };
  await page.route(files, restoring);
  await page.getByRole("button", { name: "Restore tests and history", exact: true }).click();
  await refresh.click();
  await page.getByText("The restore could not be confirmed.").waitFor();
  assert.deepEqual(await page.locator(".ops-warning").allInnerTexts(), [noKey, "A restore is still being completed."]);
  settled = true;
  await page.getByText("Restore complete. Sign in again.").waitFor();
  assert.equal(await page.locator(".ops-warning").count(), 0);
  await page.unroute(files, restoring);
  // A reading that fails after a later one answered says nothing any more.
  const held = Promise.withResolvers(), late = async (route) => { await page.unroute(files, late); await held.promise; await route.fulfill({ status: 503, body: "Late outage." }); };
  await page.route(files, late);
  await refresh.click();
  const answered = readAgain();
  await refresh.click();
  await answered;
  held.resolve();
  await page.waitForTimeout(500);
  assert.equal(await page.getByText("Late outage.").count(), 0);
  await page.unroute(files);
  await page.unroute(save);
  await page.unroute("**/api/admin/backup?files=all");
  // The operator's copy is compared with the key the worker really uses. The
  // browser sends its checksum, never the file.
  await page.getByRole("button", { name: "Backups", exact: true }).click();
  const project = process.env.COMPOSE_PROJECT_NAME;
  assert.ok(project, "The test needs its own Compose project.");
  const key = execFileSync("docker", ["compose", "-p", project, "exec", "-T", "backup", "cat", "/var/lib/bonfire-key/backup.key"]);
  assert.equal(key.length, 32);
  const sent = [];
  page.on("request", (request) => request.method() === "POST" && sent.push(request.postData()));
  const other = Buffer.from(key);
  other[3] ^= 1;
  await page.getByRole("button", { name: "Check copy", exact: true }).click();
  const check = page.locator("dialog.bk-dialog");
  const choose = async (buffer) => {
    await check.getByLabel("Copy of the key").setInputFiles({ name: "backup.key", mimeType: "application/octet-stream", buffer });
    await check.getByRole("button", { name: "Check copy", exact: true }).click();
  };
  await choose(Buffer.concat([key, Buffer.from("\n")]));
  await check.getByText("This file is not a copy of one.").waitFor();
  assert.deepEqual(sent, []);
  await choose(other);
  await check.getByText("This file is not the key in use.").waitFor();
  await choose(key);
  await check.waitFor({ state: "detached" });
  await page.getByText("Your copy is the key in use.").waitFor();
  assert.deepEqual(sent.map((body) => JSON.parse(body)), [other, key].map((file) => ({ action: "keycopy", copy: createHash("sha256").update(file).digest("hex") })));
  const box = page.locator("section").filter({ has: page.getByRole("heading", { name: "Your copy of the key", exact: true }) });
  await box.getByText("Fits", { exact: true }).waitFor();
  assert.match(await box.innerText(), /Fits\s+Last checked [^]*Next reminder: \d\d\/\d\d\/\d{4}/);
  const kept = await call("admin/backup?files=none");
  assert.equal(kept.keyCopy.due, false);
  assert.ok(Date.parse(kept.keyCopy.next) - Date.parse(kept.keyCopy.at) === 180 * 86400000 && kept.keyCopy.actor === "leitung", JSON.stringify(kept.keyCopy));
  const next = new Date(kept.keyCopy.next).toLocaleDateString("en-GB", { timeZone: "Europe/Vienna" });
  assert.ok((await box.innerText()).includes("Next reminder: " + next));
  assert.ok(kept.space.free > 0 && kept.space.low === false, JSON.stringify(kept.space));
  // System status names a job that ended with a note, also one without a schedule.
  await page.route("**/api/admin/backup", async (route) => {
    const response = await route.fetch(), state = await response.json();
    const last = { enabled: false, outcome: "warning", lastAttempt: "2854-05-20T10:00:00Z", lastSuccess: "2854-05-20T10:00:00Z" };
    await route.fulfill({ response, json: { ...state, s3Configured: false, local: { ...last, outcome: "ok" }, s3: last, probe: last, keyMissing: true, restorePending: true } });
  });
  await page.goto(origin + "/#Systemstatus");
  await page.locator(".ops-warning").getByText("A backup job ended with a note.").waitFor();
  await page.locator(".ops-warning").getByText("A restore is still being completed.").waitFor();
  assert.equal(await page.locator(".ops-warning").first().innerText(), noKey);
  // So does the row of its target; S3 without its settings runs no more.
  assert.match(await page.locator(".ops-admin").innerText(), /Local backup\s+Schedule off[^]*S3 backup\s+Schedule off[^]*Restore test\s+Done with a note/);
  await page.unroute("**/api/admin/backup");
  await page.route("**/api/admin/backup", (route) => route.fulfill({ json: { s3Configured: false, s3: { enabled: false, outcome: "failed", overdue: 3 * 86400, lastSuccess: "2854-05-17T10:00:00Z" },
    local: { enabled: false, outcome: "warning", lastAttempt: "2854-05-20T10:00:00Z", lastSuccess: "2854-05-20T10:00:00Z" } } }));
  await page.locator(".ops-admin").getByRole("button", { name: "Refresh", exact: true }).click();
  await page.waitForFunction(() => /Local backup\s+Done with a note[^]*S3 backup\s+Overdue/.test(document.querySelector(".ops-admin").innerText));
  assert.match(await page.locator(".ops-warning").first().innerText(), /^A backup job ended with a note\./);
  await page.unroute("**/api/admin/backup");
  assert.deepEqual(errors, []);
  await context.close();

  // A Write account books but has no backups: the status is not read.
  ({ context, page, errors, reads } = await open({ width: 390, height: 844 }, true, writer, writerPassword));
  // No read starts, so there is nothing to wait for: the pause shows that none starts late.
  await page.waitForTimeout(1500);
  assert.equal(await page.locator("#backup-check").getAttribute("aria-busy"), null);
  assert.deepEqual(reads, []);
  assert.ok(await page.locator("#backup-check").isHidden());
  assert.deepEqual(errors, []);
  await context.close();
} finally {
  await browser.close();
}
console.log("PASS backup warning on the overview for administrators on a computer and a phone, none on time or for other roles");
