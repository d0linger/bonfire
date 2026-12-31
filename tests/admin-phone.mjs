// The administration's lists on a phone, a tablet held upright and a computer,
// in German: a word is never cut in two, and no list needs scrolling sideways,
// so each archive's buttons are in view. Only the name of an archive and an
// address, one long word each, may go on in the next line.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "./english-browser.mjs";
import { onlineClient } from "./local-api.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

const origin = disposableURL(), call = await onlineClient();
const states = () => call("admin/backup?files=all");
// One archive, one finished job and a person with a long address to show.
const login = "kassier-" + randomUUID() + "@feuerwehr-musterort.example";
await call("admin/users", {
  Action: "create", Login: login, Label: "Kassierin mit einem langen Namen", Role: "Write", Password: randomUUID(), Events: [],
  Reason: "Synthetic phone check.", CurrentPassword: testPassword(),
});
await call("admin/backup", { action: "backup", target: "local" }, 202);
let saved;
for (const end = Date.now() + 60000; ; ) {
  saved = await states();
  if (!saved.active && saved.recent?.[0]?.action === "backup") break;
  assert.ok(Date.now() < end, "The backup did not finish.");
  await new Promise((done) => setTimeout(done, 500));
}
assert.equal(saved.recent[0].outcome, "ok", saved.recent[0].message);
// A finished backup says the name of its archive.
const archiveName = saved.recent[0].message;
assert.ok(saved.files.some((file) => file.name === archiveName), archiveName);

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const errors = [];
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  await context.addInitScript(() => {
    if (location.protocol.startsWith("http")) localStorage.setItem("bonfire-language", "de");
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin);
  await page.locator("#login [name=user]").fill("leitung");
  await page.locator("#login [name=pass]").fill(testPassword());
  await page.locator("#login button:not([type=button])").click();
  await page.locator("#fiscal-switch").waitFor({ state: "attached" });
  // An address given while the page still starts is not taken.
  await page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));

  // The words shown on more than one line, and what sticks out of the screen.
  const faults = () => page.evaluate(() => {
    const cut = [], out = [], main = document.querySelector("article");
    const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const box = node.parentElement;
      if (!box.checkVisibility()) continue;
      const long = box.closest(".bk-name, .account-person small"), edge = box.closest(".list")?.getBoundingClientRect().right;
      for (const word of node.data.matchAll(/[\p{L}\p{N}.:,]+/gu)) {
        const range = document.createRange();
        range.setStart(node, word.index);
        range.setEnd(node, word.index + word[0].length);
        if (!long && new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size > 1) cut.push(word[0]);
        // The end of a line is rounded.
        if (range.getBoundingClientRect().right > edge + 1) out.push(word[0]);
      }
    }
    for (const item of main.querySelectorAll(".list :is(button, a, td)"))
      if (item.checkVisibility() && item.getBoundingClientRect().right > innerWidth) out.push(item.textContent.trim().slice(0, 40));
    return { cut, out, wide: document.documentElement.scrollWidth > innerWidth };
  });
  const fine = { cut: [], out: [], wide: false };
  // At 768 and 1010 pixels the navigation stands beside the list: there it is
  // narrower than on a window of 700, and just wide enough for a table.
  const fits = async (list, what) => {
    for (const width of [360, 390, 700, 768, 1010, 1360]) {
      await page.setViewportSize({ width, height: 844 });
      assert.deepEqual(await faults(), fine, what + " at " + width);
      assert.ok(await list.evaluate((el) => el.scrollWidth <= el.clientWidth), what + " scroll sideways at " + width + " pixels.");
    }
    await page.setViewportSize({ width: 390, height: 844 });
  };

  await page.goto(origin + "/#Backup");
  const list = page.locator(".bk .list");
  await list.locator("tbody tr").first().waitFor();
  const archive = list.locator("tbody tr").filter({ hasText: archiveName });
  await fits(list, "backup files");
  // Each figure of the card says what it is, as the hidden headings do.
  assert.deepEqual(await archive.locator("td[data-label]").evaluateAll((cells) => cells.map((c) => c.dataset.label)), ["Ziel", "Größe"]);
  for (const name of ["Herunterladen", "Wiederherstellung testen"]) {
    const box = await archive.getByText(name, { exact: true }).boundingBox();
    assert.ok(box.height >= 44, name);
  }

  // A backup and a restore that failed, with the longest word a message has in
  // German, each run by someone with a long address that nowhere offers a
  // break, and by one with a long name.
  const names = [login.replaceAll("-", ""), "Kassierin " + "Musterfrau-Beispielhuber ".repeat(5).trim()];
  await page.route("**/api/admin/backup*", async (route) => {
    const response = await route.fetch(), answer = await response.json(), done = answer.recent[0];
    const failed = { ...done, action: "restore", outcome: "failed", message: "Legacy archive unreadable or larger than 128 MiB. Use the external restore procedure." };
    answer.recent = names.flatMap((actor) => [{ ...done, actor }, { ...failed, actor }]);
    await route.fulfill({ response, json: answer });
  });
  await page.reload();
  await page.locator('[data-backup-tab="jobs"]').click();
  await page.getByRole("heading", { name: "Auftragsverlauf", exact: true }).waitFor();
  for (const name of names) await list.getByText(name, { exact: true }).first().waitFor();
  await list.getByText("Wiederherstellungsverfahren").first().waitFor();
  await fits(list, "jobs");
  await page.unroute("**/api/admin/backup*");

  await page.goto(origin + "/#Benutzer");
  const person = page.locator(".account-console tbody tr").filter({ hasText: login });
  await person.waitFor();
  await fits(page.locator(".account-console .list"), "user accounts");
  assert.deepEqual(await person.locator("td").evaluateAll((cells) => cells.map((c) => c.dataset.label)), ["Rolle", "Anmeldeverfahren", "Zugriff"]);
  assert.deepEqual(errors, []);
  console.log("PASS on a phone, a tablet and a computer every archive, job and user account shows whole words and its buttons");
} finally {
  await browser.close();
}
