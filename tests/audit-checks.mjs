// The checks of the audit log on the system status, the audit log and the overview:
// the weekly one the server made by itself, one by hand, and what administrators
// see where lines were altered. The altered log is made up on top of the real
// answers; server/audit_checks_test.go alters a real one.
import assert from "node:assert/strict";
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "./english-browser.mjs";
import { admin } from "./local-api.mjs";
import { disposableURL } from "./test-password.mjs";

const origin = disposableURL();
const at = (day) => "2826-12-" + day + "T03:00:00Z";
const chains = (operations, finance, first) => [
  { Lane: "Operations", Entries: operations, OK: true, First: 0 },
  { Lane: "Finance", Entries: finance, OK: first === undefined, First: first || 0 },
];
const check = (day, Outcome = "intact", first, By = "") => ({ At: at(day), By, Outcome, Chains: Outcome === "unfinished" ? [] : chains(120, 531, Outcome === "broken" ? first : undefined) });
const altered = [check("27", "broken", 412), check("20"), check("15", "intact", undefined, "Kassier Übung"), check("13"), check("06")];

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
try {
  for (const [width, colorScheme] of [[1360, "light"], [390, "light"], [320, "dark"]]) {
    const phone = width < 700, errors = [];
    const context = await browser.newContext({ viewport: { width, height: 900 }, isMobile: phone, hasTouch: phone, colorScheme });
    assert.equal((await context.request.post(origin + "/api/login", { headers: { Authorization: admin } })).status(), 200);
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    page.on("pageerror", (error) => errors.push(error.message));
    let made = null, logSeals = null, silent = "";
    await page.route("**/api/admin/audit/integrity", (route) => (silent === "checks" ? route.abort() : made && route.request().method() === "GET" ? route.fulfill({ json: { checks: made } }) : route.continue()));
    // The backups of the test stack are not the subject here.
    await page.route("**/api/admin/backup**", async (route) => {
      if (silent === "backups") return route.abort();
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...(await response.json()), local: { outcome: "ok" }, s3: {}, probe: {}, tests: {}, keyMissing: false, restorePending: false, unprotected: false, space: null, keyCopy: null, logSeals } });
    });
    const open = async (name) => {
      await page.goto("about:blank");
      await page.goto(origin + "/#" + name);
    };
    const status = page.locator(".ops-admin"), list = status.locator(".ops-checked"), first = list.locator("li").first();
    const log = page.locator("#log-check");
    const fits = (where) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth).then((yes) => assert.ok(yes, "The page is wider than the screen: " + where + " at " + width));
    const accessible = async (part) => {
      const report = await new AxeBuilder({ page }).include(part).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) })), []);
    };

    // The server checks by itself once a week, the first time as soon as it runs.
    // Runs after the other suites: nothing they did may break the log.
    await open("Systemstatus");
    await list.waitFor();
    const lines = await list.locator("li").allTextContents();
    assert.ok(lines.some((line) => /Automatic.*Intact · \d+ entries$/.test(line)), lines.join(" | "));
    assert.match(await status.innerText(), /Integrity check\s+Intact · /);
    assert.equal(await status.locator(".ops-altered").count(), 0);

    // One by hand is kept with the account that asked for it.
    await open("Audit-Log");
    await page.getByRole("button", { name: "Verify audit chains", exact: true }).click();
    const proof = page.locator(".ops-panel").filter({ has: page.getByRole("heading", { name: "Integrity check", exact: true }) });
    await proof.waitFor();
    assert.match(await proof.innerText(), /Audit chain Operations\s+Intact · \d+ entries\s+Audit chain Finance\s+Intact · \d+ entries\s+Verified at/);
    await open("Systemstatus");
    await list.waitFor();
    assert.match(await first.innerText(), /^\d\d\/\d\d\/\d{4}, \d\d:\d\d\s+(?!Automatic).+\s+Intact · \d+ entries$/);
    assert.equal(await first.locator('[translate="no"]').count(), 1);
    await accessible(".ops-admin");
    await fits("the system status");

    // An altered log: the status names the check that found it and opens the line.
    made = altered;
    await open("Systemstatus");
    const notice = status.locator(".ops-altered");
    await notice.waitFor();
    const text = "Something is wrong with the audit log: lines were altered or are missing. Found by the check of 27/12/2826, 04:00.";
    assert.equal(await notice.locator("strong").innerText(), text);
    assert.match(await status.innerText(), /Integrity check\s+Not intact · 27 Dec 2826, 04:00:00/);
    assert.equal(await list.locator("li").count(), 5);
    assert.equal(await list.locator("li:visible").count(), 4);
    assert.match(await first.innerText(), /^27\/12\/2826, 04:00\s+Automatic\s+Not intact · 651 entries$/);
    assert.match(await list.locator("li").nth(2).innerText(), /Kassier Übung/);
    await list.getByText("Earlier checks", { exact: true }).click();
    assert.equal(await list.locator("li:visible").count(), 5);
    await accessible(".ops-admin");
    await fits("an altered log");
    await notice.getByRole("button", { name: "Open entry #412", exact: true }).click();
    await page.getByRole("heading", { name: "Audit log", exact: true }).waitFor();
    assert.equal(await page.locator('.ops-filter [name="q"]').inputValue(), "#412");

    // The overview tells it, without a way to put it aside, until a check is intact.
    await open("Übersicht");
    await log.waitFor();
    assert.equal((await log.locator("p").innerText()).trim(), text);
    assert.deepEqual(await log.getByRole("button").allInnerTexts(), ["Open system status"]);
    assert.ok(await log.evaluate((box) => box.classList.contains("altered")));
    await accessible("#log-check");
    await fits("the notice");
    await log.getByRole("button").click();
    await notice.waitFor();
    assert.ok(await log.isHidden());

    // Lines missing at the end leave none to open; a check without an end takes the finding back no more than it adds one.
    made = [check("28", "unfinished"), check("27", "broken", 0), check("20")];
    await open("Systemstatus");
    await notice.waitFor();
    assert.equal(await notice.getByRole("button").count(), 0);
    assert.match(await status.innerText(), /Integrity check\s+Not completed · 28 Dec 2826/);
    assert.match(await first.innerText(), /Not completed$/);
    made = [check("28", "unfinished"), check("20")];
    await open("Übersicht");
    await log.waitFor();
    assert.equal((await log.locator("p").innerText()).trim(), "The weekly check of the audit log could not be completed. BONFIRE tries again by itself.");
    assert.ok(!(await log.evaluate((box) => box.classList.contains("altered"))));
    for (const checks of [[check("28"), ...altered], []]) {
      made = checks;
      await open("Übersicht");
      await page.locator('#backup-check[aria-busy="false"]').waitFor({ state: "attached" });
      assert.ok(await log.isHidden(), "A log in order raised a notice.");
    }
    await open("Systemstatus");
    await status.getByText("No check yet", { exact: true }).waitFor();
    // Without an S3 storage nothing is said of its seals.
    assert.equal(await status.getByText("Seals in the S3 storage", { exact: true }).count(), 0);

    // A seal there tells an altered log although the checks found it right in itself.
    made = [check("27"), check("20")];
    const seals = async (answer) => {
      logSeals = answer;
      await open("Systemstatus");
      await list.waitFor();
      return (await status.locator(".ops-row").filter({ hasText: "Seals in the S3 storage" }).locator("b").innerText()).trim();
    };
    assert.equal(await seals({ late: false }), "None yet");
    assert.equal(await seals({ late: false, at: "2826-12-28T03:20:04Z", since: "2826-11-30T23:30:00Z", altered: null }), "Intact · last on 28 Dec 2826, 04:20:04 · since 01/12/2826");
    await accessible(".ops-admin");
    await fits("the seals");
    // After a restore none may count until the next one is there.
    assert.equal(await seals({ late: false, at: "2826-12-28T03:20:04Z", since: null, altered: null }), "Intact · last on 28 Dec 2826, 04:20:04");
    assert.equal(await status.locator(".ops-altered").count(), 0);
    assert.equal(await seals({ late: false, at: "2826-12-28T03:20:04Z", since: "2826-11-30T23:30:00Z", altered: "2826-12-24T03:20:04Z" }), "Not intact · 24 Dec 2826, 04:20:04");
    const sealed = "Something is wrong with the audit log: lines were altered or are missing. It does not match its seal of 24/12/2826, 04:20 in the S3 storage.";
    assert.equal(await notice.locator("strong").innerText(), sealed);
    assert.equal(await notice.getByRole("button").count(), 0);
    await open("Übersicht");
    await log.waitFor();
    assert.equal((await log.locator("p").innerText()).trim(), sealed);
    assert.ok(await log.evaluate((box) => box.classList.contains("altered")));
    // Each of the two answers counts for itself: the overview tells of the seal although the checks do not answer, and of them without the seals.
    made = altered;
    for (const [missing, told] of [["checks", sealed], ["backups", text]]) {
      silent = missing;
      await open("Übersicht");
      await log.waitFor();
      assert.equal((await log.locator("p").innerText()).trim(), told);
    }
    [silent, made] = ["", [check("27"), check("20")]];
    // For days none got there: that is put to right with the storage.
    logSeals = { late: true, at: "2826-12-24T03:20:04Z", since: "2826-11-30T23:30:00Z", altered: null };
    await open("Übersicht");
    await page.locator("#backup-check").getByText("No seal of the audit log has reached the S3 storage for more than three days.", { exact: true }).waitFor();
    assert.ok(await log.isHidden());
    assert.deepEqual(errors, []);
    await context.close();
  }
} finally {
  await browser.close();
}
console.log("PASS the weekly check of the audit log, one by hand, an altered log on the status and the overview, on a computer and phones");
