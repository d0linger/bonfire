// The restore tests of the local backups and of those in S3 on the page Backup,
// the overview and the system status, on a computer and on phones. No S3 storage
// is here, so the worker's answers are made up on top of its real ones;
// tests/admin-s3.mjs drives the worker with a real storage.
import assert from "node:assert/strict";
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "./english-browser.mjs";
import { admin } from "./local-api.mjs";
import { disposableURL } from "./test-password.mjs";

const origin = disposableURL();
const archive = (n) => "bonfire-2826122" + n + "T010000Z-" + String(n).repeat(32) + ".dump.enc";
const at = (day, time) => "2826-12-" + day + "T" + time + ":00Z";
const times = { cron: "0 4 * * 0", days: 30, since: at("01", "03:00") };
const made = {
  s3Configured: true, s3Error: "", active: false, files: [],
  keyMissing: false, restorePending: false, unprotected: false, space: null, keyCopy: { due: false },
  schedules: { local: { ...times, cron: "0 2 * * *" }, s3: { ...times, cron: "30 2 * * *" }, probe: times },
  local: { enabled: true, outcome: "ok", lastSuccess: at("28", "01:00") },
  s3: { enabled: true, outcome: "ok", lastSuccess: at("28", "01:30"), upload: "same" },
  probe: { enabled: true, outcome: "ok", lastSuccess: at("27", "03:05"), lastAttempt: at("27", "03:00"), next: "2827-01-03T03:00:00Z" },
  tests: {
    local: { tried: at("27", "03:00"), passed: at("27", "03:05") },
    s3: { tried: at("20", "03:00"), passed: at("20", "03:12") },
  },
  testTurn: ["s3", "local"],
  recent: [
    { job: "2", action: "probe", target: "s3", at: at("27", "03:00"), outcome: "failed", actor: "service/system", name: archive(7), message: "The backup is incomplete, unreadable or encrypted with another key." },
    { job: "1", action: "backup", target: "s3", at: at("27", "01:30"), outcome: "ok", actor: "service/system", name: archive(7), message: archive(7) },
  ],
};
// The test of S3 failed on Sunday; the one a week before passed.
const failed = { ...made, probe: { ...made.probe, outcome: "ok" }, testTurn: ["local", "s3"], tests: { ...made.tests, s3: { ...made.tests.s3, tried: at("24", "03:00"), failed: at("24", "03:00"), untested: 36 } } };

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
try {
  for (const [width, colorScheme] of [[1360, "light"], [390, "light"], [320, "dark"]]) {
    const phone = width < 700, errors = [];
    const context = await browser.newContext({ viewport: { width, height: 900 }, isMobile: phone, hasTouch: phone, colorScheme });
    assert.equal((await context.request.post(origin + "/api/login", { headers: { Authorization: admin } })).status(), 200);
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    page.on("pageerror", (error) => errors.push(error.message));
    let answer = made;
    await page.route("**/api/admin/backup**", async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...(await response.json()), ...answer } });
    });
    await page.goto(origin + "/#Backup");
    const tile = page.locator(".bk-stats > div").last(), tab = (name) => page.locator(".bk .tabs").getByRole("button", { name, exact: true }).click();
    const show = async (state) => {
      answer = state;
      const read = page.waitForResponse((response) => response.url().includes("/api/admin/backup?files=all"));
      await page.getByRole("button", { name: "Refresh", exact: true }).click();
      await (await read).finished();
      await page.waitForTimeout(200);
    };
    const fits = (where) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth).then((yes) => assert.ok(yes, "The page is wider than the screen: " + where + " at " + width));
    await tile.getByText("Restore tested", { exact: true }).waitFor();
    const said = async (...lines) => assert.deepEqual((await tile.innerText()).split(/\s*\n\s*/), ["Restore tested", ...lines]);
    await said("Local", "27/12/2826, 04:05", "S3", "20/12/2826, 04:12", "Next test: S3, 03/01/2827");
    const s3 = page.locator("section").filter({ has: page.getByRole("heading", { name: "S3 storage", exact: true }) });
    assert.match(await s3.innerText(), /Last uploaded\s+28\/12\/2826, 02:30\s+Size and checksum match/);
    await fits("Backups");
    const report = await new AxeBuilder({ page }).include(".bk").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) })), []);

    // A failure keeps the date of the last test that passed beside its own.
    await show(failed);
    await said("Local", "27/12/2826, 04:05", "S3", "20/12/2826, 04:12", "Failed · 24/12/2826, 04:00", "Next test: Local, 03/01/2827");
    await page.locator(".ops-warning").getByText("No restore test has passed with the S3 backup for 36 days. Test it by hand.", { exact: true }).waitFor();
    await fits("a failure");
    // Never tested, tests by hand only, a test under way, and one of an uploaded file.
    const never = { ...made, tests: { local: {}, s3: {} } }, probe = (more) => ({ ...never, probe: { ...made.probe, ...more } });
    await show(probe({ enabled: false, next: undefined }));
    await said("Local", "Not tested yet", "S3", "Not tested yet", "Next test: None scheduled");
    await show(probe({ outcome: "running" }));
    await said("Local", "Not tested yet", "S3", "Not tested yet", "Running");
    await show(probe({ outcome: "failed" }));
    await said("Local", "Not tested yet", "S3", "Not tested yet", "Failed · 27/12/2826, 04:00");
    // One whose record could not be saved.
    await show(probe({ outcome: "warning" }));
    await said("Local", "Not tested yet", "S3", "Not tested yet", "Done with a note · 27/12/2826, 04:00");
    for (const [upload, text] of [["size", "The size matches, the storage gives no checksum to compare"], ["unread", "Could not be checked"]]) {
      await show({ ...made, s3: { ...made.s3, upload } });
      assert.ok((await s3.innerText()).includes(text), upload);
    }
    // After an upload that failed, the row still names the one before by its time.
    await show({ ...made, s3: { ...made.s3, outcome: "failed", lastAttempt: at("29", "01:30") } });
    assert.match(await s3.innerText(), /S3 storage\s+Failed[^]+Last uploaded\s+28\/12\/2826, 02:30\s+Size and checksum match/);
    await show({ ...made, s3: { ...made.s3, upload: undefined } });
    assert.ok(!(await s3.innerText()).includes("Last uploaded"));
    // Without S3 the failed test of the local backup counts just the same, though an
    // uploaded file passed since.
    const alone = { ...made, s3Configured: false, tests: { local: made.tests.local }, testTurn: ["local"] };
    await show(alone);
    await said("Local", "27/12/2826, 04:05", "Next test: Local, 03/01/2827");
    await show({ ...alone, probe: { ...made.probe, outcome: "ok" }, tests: { local: { ...made.tests.local, failed: at("27", "04:30") } } });
    await said("Local", "27/12/2826, 04:05", "Failed · 27/12/2826, 05:30", "Next test: Local, 03/01/2827");

    // The history names the archive a test opened, and that of a backup once.
    await tab("Restore tests and history");
    const rows = page.locator(".bk .card-list tbody tr"), count = async (row, text) => (await rows.nth(row).innerText()).split(text).length - 1;
    assert.deepEqual([await count(0, archive(7)), await count(0, "encrypted with another key"), await count(1, archive(7))], [1, 1, 1]);
    await fits("the history");

    // The schedule says which backup is tested.
    await tab("Schedules and destinations");
    const note = page.locator('[data-bk-form="schedule"]').filter({ has: page.locator('[value="probe"]') }).locator("p.muted:not([data-gap])");
    for (const [testTurn, text] of [[["s3", "local"], /^The tests take turns: .+ downloaded for its test\.$/], [["s3"], /^The test downloads the newest backup from S3 storage/], [["local"], /^The test restores the newest local backup\.$/]]) {
      await show({ ...made, testTurn });
      assert.match(await note.innerText(), text);
    }
    const [test, refresh] = await Promise.all(["Test S3 connection", "Refresh"].map((name) => page.getByRole("button", { name, exact: true }).boundingBox()));
    assert.ok(refresh.x - test.x - test.width >= 8 || refresh.y - test.y - test.height >= 8, "The buttons touch: " + JSON.stringify([test, refresh]));
    await fits("the schedules");

    // The overview and the system status count the failure too, though the last test passed.
    answer = failed;
    await page.goto("about:blank");
    await page.goto(origin + "/#Übersicht");
    const box = page.locator("#backup-check");
    await box.waitFor();
    assert.deepEqual(await box.locator("li").allInnerTexts(), ["No restore test has passed with the S3 backup for 36 days. Test it by hand.", "Restore test from S3 storage · The last run failed."]);
    await page.goto(origin + "/#Systemstatus");
    const status = page.locator(".ops-admin");
    await status.getByText("Backup or restore test failed.").waitFor();
    assert.match(await status.innerText(), /Restore test\s+Failed · 24 Dec 2826, 04:00:00/);
    // Both failed: neither is named alone.
    answer = { ...failed, tests: { local: { ...failed.tests.local, failed: at("27", "03:00") }, s3: { ...failed.tests.s3, untested: undefined } } };
    await page.goto("about:blank");
    await page.goto(origin + "/#Übersicht");
    await box.waitFor();
    assert.deepEqual(await box.locator("li").allInnerTexts(), ["Restore test · The last run failed."]);
    assert.deepEqual(errors, []);
    await context.close();
  }
} finally {
  await browser.close();
}
console.log("PASS restore tests of the local backups and of S3 in turn, their failures, the check of an upload, on a computer and phones");
