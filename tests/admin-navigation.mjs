import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chromium } from "./english-browser.mjs";
import { admin, auditFixture, onlineClient } from "./local-api.mjs";
import { chooseFiscalYear, openSidebar } from "./navigation.mjs";

const auditEvent = await auditFixture("2745-05-02");
const call = await onlineClient();
const privateReason = "Reviewed synthetic workspace account allocation.";
await call("manage", { Action: "accounts", Accounts: true, Reason: privateReason }, 200, {
  "X-Bonfire-Event": auditEvent.ID,
});
const history = await call("admin/audit?event=" + auditEvent.ID);
const decision = history.rows.find(row => row.HasDecision && row.Action === "Account assignment enabled");
assert.ok(decision);
assert.ok(!JSON.stringify(history).includes(privateReason));
const oldDevice = randomUUID();
const project = process.env.COMPOSE_PROJECT_NAME;
assert.match(project, /^bonfire-online-[a-f0-9]{32}$/);
execFileSync("docker", ["compose", "-p", project, "exec", "-T", "db", "psql", "-X", "-q", "-v", "ON_ERROR_STOP=1",
  "-U", "bonfire", "-d", "bonfire", "-v", "device=" + oldDevice, "-v", "event=" + auditEvent.ID], {
  input: "INSERT INTO devices(id,username,event,name,secret,expires) VALUES(:'device','leitung',:'event','Synthetic legacy device','unused',now());",
});
const incidents = [
  ["incident", "initial incident explanation", "Synthetic initial assessment."],
  ["incomplete", "latest incident explanation", "Synthetic follow-up assessment."],
];
for (const [Action, , Reason] of incidents) {
  await call("manage", { Action, Reason, Target: oldDevice }, 200, { "X-Bonfire-Event": auditEvent.ID });
}
const url = new URL(process.env.BONFIRE_URL);
assert.ok(
  ["localhost", "127.0.0.1"].includes(url.hostname) && url.port !== "8137",
);
const password = Buffer.from(admin.slice(6), "base64")
  .toString()
  .slice("leitung:".length);
const browser = await chromium.launch({
  executablePath: process.env.BONFIRE_BROWSER || undefined,
});
try {
  const context = await browser.newContext({
    viewport: { width: 1360, height: 900 },
    colorScheme: "light",
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(url.href);
  // The switch steps through light, dark and the system's setting and names
  // the one in use.
  const appearance = page.locator("#theme-mode");
  const background = (locator) =>
    locator.evaluate((el) => getComputedStyle(el).backgroundColor);
  const checkScheme = async (scheme, preference = scheme) => {
    await page.waitForFunction(
      (value) => document.documentElement.dataset.theme === value,
      scheme,
    );
    assert.equal(
      await background(page.locator("body")),
      scheme === "dark" ? "rgb(23, 26, 32)" : "rgb(244, 245, 247)",
    );
    assert.equal(
      await appearance.getAttribute("aria-label"),
      "Colour scheme: " + { light: "Light", dark: "Dark", system: "As the system" }[preference],
    );
  };
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await appearance.isVisible());
  assert.ok(await page.locator("#menu-toggle").isHidden());
  assert.ok(await page.locator("#connection").isHidden());
  await page.setViewportSize({ width: 1360, height: 900 });
  await checkScheme("light", "system");
  await page.emulateMedia({ colorScheme: "dark" });
  await checkScheme("dark", "system");
  await appearance.press("Space");
  await checkScheme("light");
  await page.reload();
  await checkScheme("light");
  const other = await context.newPage();
  await other.goto(url.href);
  await other.locator("#theme-mode").click();
  await checkScheme("dark");
  await page.emulateMedia({ colorScheme: "light" });
  await checkScheme("dark");
  // The third state follows the system again, also in the other tab, and
  // forgets the stored choice.
  await other.locator("#theme-mode").click();
  await checkScheme("light", "system");
  await page.emulateMedia({ colorScheme: "dark" });
  await checkScheme("dark", "system");
  assert.equal(await page.evaluate(() => localStorage.getItem("bonfire-theme")), null);
  await other.close();
  await appearance.click();
  await checkScheme("light");
  await appearance.click();
  await checkScheme("dark");
  await page.locator("#login [name=user]").fill("leitung");
  await page.locator("#login [name=pass]").fill(password);
  await page.locator("#login button").click();
  await chooseFiscalYear(page, auditEvent.Year);
  await page.locator('nav [data-page="Veranstaltungen"]').click();
  await page.locator('[data-space="' + auditEvent.ID + '"]').click();
  await page.locator('article button[data-page="Perioden"]').first().click();
  const incidentPanel = page.locator("article").getByText("Synthetic legacy device", { exact: true });
  await incidentPanel.waitFor();
  for (const [index, [, label, reason]] of incidents.entries()) {
    await page.setViewportSize({ width: index === 0 ? 1360 : 390, height: 900 });
    assert.equal(await page.getByText(reason, { exact: true }).count(), 0);
    await page.getByRole("button", { name: "View " + label, exact: true }).click();
    await page.getByText(reason, { exact: true }).waitFor();
    await page.getByRole("button", { name: "Hide " + label, exact: true }).click();
    assert.equal(await page.getByText(reason, { exact: true }).count(), 0);
  }
  await page.setViewportSize({ width: 1360, height: 900 });
  const group = page.locator("#admin-navigation");
  await group.locator("summary").click();
  const view = page.locator("article .admin-console").first();
  for (const name of ["Backup", "Users", "Audit log", "System status"]) {
    await group.getByRole("link", { name, exact: true }).click();
    await view.getByRole("heading", { name, exact: true, level: 1 }).waitFor();
    assert.equal(await page.locator("#workspace-picker select").count(), 0);
    // The top bar's mark is the icon of this page's entry.
    assert.equal(
      await page.locator("#station svg").innerHTML(),
      await group.getByRole("link", { name, exact: true }).locator("svg").innerHTML(),
    );
    if (name === "Backup") {
      await view
        .getByRole("button", { name: "Restore", exact: true })
        .click();
      await view.locator("dialog[open]").waitFor();
      await page.keyboard.press("Escape");
    }
    if (name === "Users") {
      await view
        .getByRole("button", { name: "Sign-in policy", exact: true })
        .click();
      await view
        .getByRole("heading", { name: "Sign-in policy", exact: true })
        .waitFor();
    }
    if (name === "Audit log") {
      await view
        .locator("button[data-entry]")
        .first()
        .waitFor();
      const create = view.getByRole("button", { name: "CREATE", exact: true }).first();
      await create.click();
      const changeDetail = view.locator("#" + (await create.getAttribute("aria-controls")));
      const changes = changeDetail.getByRole("table", { name: "Field changes" });
      await changes.getByRole("columnheader", { name: "Before" }).waitFor();
      await changes.getByRole("columnheader", { name: "After" }).waitFor();
      assert.ok(await changes.locator("tbody tr").count() > 0);
      await create.click();
      const decisionRow = view.locator('[data-entry="' + decision.ID + '"]');
      await decisionRow.click();
      const privateDetail = view.locator("#audit-detail-" + decision.ID);
      assert.equal(await privateDetail.getByText(privateReason, { exact: true }).count(), 0);
      await privateDetail.getByRole("button", { name: /explanation/i }).click();
      await privateDetail.getByText(privateReason, { exact: true }).waitFor();
      await decisionRow.click();
      const panel = view.locator(".ops-panel").first();
      assert.equal(await background(panel), "rgb(34, 39, 48)");
      // Dark leads to the system's setting, here light.
      await page.emulateMedia({ colorScheme: "light" });
      await appearance.click();
      await checkScheme("light", "system");
      assert.equal(await background(panel), "rgb(255, 255, 255)");
      for (const width of [1360, 390]) {
        await page.setViewportSize({ width, height: 900 });
        const entry = view.locator("button[data-entry]").first();
        await entry.focus();
        const before = await entry.boundingBox();
        await entry.press("Enter");
        const detail = view.locator(
          "#" + (await entry.getAttribute("aria-controls")),
        );
        await detail
          .getByRole("heading", {
            name: "Event " + (await entry.getAttribute("data-entry")),
            exact: true,
          })
          .waitFor();
        assert.ok(
          await entry.evaluate(
            (b) =>
              document.activeElement === b &&
              b.closest("tr").nextElementSibling.id ===
                b.getAttribute("aria-controls"),
          ),
        );
        assert.ok(Math.abs((await entry.boundingBox()).y - before.y) < 2);
        await entry.press("Space");
        assert.equal(await entry.getAttribute("aria-expanded"), "false");
        assert.equal(await detail.isVisible(), false);
      }
      await page.setViewportSize({ width: 1360, height: 900 });
      const entry = view.locator("button[data-entry]").first();
      const id = await entry.getAttribute("data-entry");
      await view.getByLabel("Search", { exact: true }).fill("#" + id);
      await view.getByRole("button", { name: "Filter", exact: true }).click();
      await view.locator("#audit-detail-" + id).waitFor();
      assert.equal(
        await view
          .locator('[data-entry="' + id + '"]')
          .getAttribute("aria-expanded"),
        "true",
      );
      await view.getByLabel("Search", { exact: true }).fill("");
      await view.getByText("More filters", { exact: true }).click();
      await view
        .getByLabel("Outcome", { exact: true })
        .selectOption("Konflikt");
      await Promise.all([
        page.waitForResponse(
          (res) =>
            new URL(res.url()).searchParams.get("outcome") === "Konflikt" &&
            res.status() === 200,
        ),
        view.getByRole("button", { name: "Filter", exact: true }).click(),
      ]);
      await view
        .getByRole("button", { name: "Verify audit chains", exact: true })
        .click();
      await view.getByText("Verified at", { exact: true }).waitFor();
    }
  }
  // On a phone the switch moves into the menu. From the system's setting it goes to light, then to dark.
  await page.setViewportSize({ width: 390, height: 844 });
  await appearance.waitFor({ state: "hidden" });
  await openSidebar(page);
  await appearance.click();
  await checkScheme("light");
  await appearance.click();
  await checkScheme("dark");
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await group.getByRole("link", { name: "Backup", exact: true }).click();
  await view
    .getByRole("button", { name: "Back up now", exact: true })
    .waitFor();
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  assert.deepEqual(errors, []);
  console.log(
    "PASS Verwaltungsnavigation, Restore-Dialog, Benutzeransicht, Auditprüfung und mobile Ansicht",
  );
} finally {
  await browser.close();
}
