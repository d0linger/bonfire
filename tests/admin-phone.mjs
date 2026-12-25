// The administration's lists on a phone, in German: a word is never cut in
// two, no page is wider than the screen, and each archive's buttons are there
// without scrolling sideways. Only the name of an archive and an address, one
// long word each, may go on in the next line.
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

  // The words shown on more than one line, and what sticks out of the screen.
  const faults = () => page.evaluate(() => {
    const cut = [], out = [], main = document.querySelector("article");
    const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const box = node.parentElement;
      if (!box.checkVisibility() || box.closest(".bk-name, .account-person small")) continue;
      for (const word of node.data.matchAll(/[\p{L}\p{N}.:,]+/gu)) {
        const range = document.createRange();
        range.setStart(node, word.index);
        range.setEnd(node, word.index + word[0].length);
        if (new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size > 1) cut.push(word[0]);
      }
    }
    for (const item of main.querySelectorAll(".list :is(button, a, td)"))
      if (item.checkVisibility() && item.getBoundingClientRect().right > innerWidth) out.push(item.textContent.trim().slice(0, 40));
    return { cut, out, wide: document.documentElement.scrollWidth > innerWidth };
  });
  const fine = { cut: [], out: [], wide: false };

  await page.goto(origin + "/#Backup");
  const list = page.locator(".bk .list");
  await list.locator("tbody tr").first().waitFor();
  const archive = list.locator("tbody tr").filter({ hasText: archiveName });
  assert.deepEqual(await faults(), fine, "backup files");
  // Each figure of the card says what it is, as the hidden headings do.
  assert.deepEqual(await archive.locator("td[data-label]").evaluateAll((cells) => cells.map((c) => c.dataset.label)), ["Ziel", "Größe"]);
  for (const name of ["Herunterladen", "Wiederherstellung testen"]) {
    const box = await archive.getByText(name, { exact: true }).boundingBox();
    assert.ok(box.height >= 44, name);
  }

  await page.locator('[data-backup-tab="jobs"]').click();
  await page.getByRole("heading", { name: "Auftragsverlauf", exact: true }).waitFor();
  assert.deepEqual(await faults(), fine, "job history");

  await page.goto(origin + "/#Benutzer");
  const person = page.locator(".account-console tbody tr").filter({ hasText: login });
  await person.waitFor();
  assert.deepEqual(await faults(), fine, "user accounts");
  assert.deepEqual(await person.locator("td").evaluateAll((cells) => cells.map((c) => c.dataset.label)), ["Rolle", "Anmeldeverfahren", "Zugriff"]);
  assert.deepEqual(errors, []);
  console.log("PASS on a phone every archive, job and user account shows whole words and its buttons");
} finally {
  await browser.close();
}
