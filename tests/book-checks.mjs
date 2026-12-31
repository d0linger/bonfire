// The check of the books after an update and in the night: every book the suites before have left adds up, an update that
// changes nothing says so, and one that changes an amount keeps everything read-only until the figures are as they were,
// or until an administrator accepts them. Runs after the other suites and alone, as it holds the books of all.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import sharp from "sharp";
import { recordBooking } from "./booking-list.mjs";
import { chromium } from "./english-browser.mjs";
import { admin, basic, createUser, databaseOf, disposableProject, onlineClient, unusedYears } from "./local-api.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

const origin = disposableURL(), project = disposableProject(), sql = databaseOf(project), call = await onlineClient();
const app = execFileSync("docker", ["ps", "-q", "--filter", "label=com.docker.compose.project=" + project, "--filter", "label=com.docker.compose.service=app"], { encoding: "utf8" }).trim();
const until = async (what, check) => {
  for (let i = 0; i < 300; i++) {
    const found = await check();
    if (found) return found;
    await new Promise((done) => setTimeout(done, 200));
  }
  assert.fail(what);
};

// Whatever the suites before entered, moved, closed or deleted: each book adds up.
await call("book-checks", {});
const { Last: left } = await call("book-checks");
assert.deepEqual([left.Outcome, left.Differences, left.Holds], ["same", [], false]);

const tag = randomUUID().slice(0, 8), [Y] = await unusedYears(call, 2231, 2295), day = Y + "-06-04";
const year = await call("years", { Name: "Checked " + Y, Starts: Y + "-01-01", Ends: Y + "-12-31" });
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General);
await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": ledger.ID });
const fair = await call("events", { Year: year.ID, Name: "Checked fair " + tag, Starts: day, Ends: day });
const op = (Kind, Label, Amount) => ({ ID: randomUUID(), Base: 0, Kind, Target: randomUUID(), Data: { Date: day, Label, Amount, Method: "Bar" } });
const send = (where, Ops, status) => call("online?event=" + where, { Ops, ReceiptOnly: true }, status);
const sold = op("income", "Sold " + tag, 30000);
await send(fair.ID, [op("opening", "Float", 0), sold, op("actual", "Counted", 30000)]);
await call("online?event=" + fair.ID, { Action: "Abschluss" });
await send(ledger.ID, [op("opening", "Carried over", 100000), op("expense", "Hoses " + tag, 1200)]);
const writer = "Books" + tag, reader = "Reads" + tag, password = "Keeps the books of " + tag;
await createUser(admin, { Name: writer, Password: password, Role: "Write", Event: ledger.ID });
await createUser(admin, { Name: reader, Password: password, Role: "Read", Event: ledger.ID });
// It also notes what everything adds up to.
await call("book-checks", {});

// An amount that changes without an entry, as a faulty update or a damaged disk would change it.
const quietly = (cents) => sql("SET session_replication_role=replica; UPDATE entries SET data=jsonb_set(data,'{Amount}','" + cents + "') WHERE id='" + sold.Target + "'");
// The app starts anew, and for all it can tell another release was there before.
async function update() {
  const { Last } = await call("book-checks");
  sql("UPDATE book_figures SET program='before',release='0000000 · " + Y + "-01-01'; UPDATE book_checks SET program='before'");
  execFileSync("docker", ["restart", app]);
  return until("the check of an update", async () => {
    const { Last: now } = await call("book-checks").catch(() => ({}));
    return now?.ID > Last.ID && now;
  });
}

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined }), errors = [];
async function open(account, phone, where) {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 900 }, isMobile: phone, hasTouch: phone, colorScheme: phone ? "dark" : "light" });
  assert.equal((await context.request.post(origin + "/api/login", { headers: { Authorization: account } })).status(), 200);
  const page = await context.newPage(), alarm = page.locator("#books-alarm"), dialog = page.locator("#entry-dialog");
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  const go = async (to, event = ledger.ID) => {
    await page.goto("about:blank");
    await page.goto(origin + "/#" + encodeURIComponent(to) + "/" + year.ID + "/" + event);
    await page.locator("article h1").first().waitFor();
    await page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
  };
  const fits = async (part) => {
    const report = await new AxeBuilder({ page }).include(part).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((node) => node.target) })), [], part);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), part + " is wider than the screen");
  };
  // Every figure, from the card or the system status.
  const compare = async (part) => {
    await part.getByRole("button", { name: "Compare all figures" }).click();
    await dialog.getByRole("heading", { name: "All figures compared" }).waitFor();
  };
  await go(where);
  return { page, alarm, dialog, go, fits, compare, says: async (part) => (await part.innerText()).replace(/\s+/g, " ").trim() };
}

try {
  const same = await update();
  assert.deepEqual([same.Kind, same.Outcome, same.Comparison, same.Holds], ["update", "same", "compared", false]);
  const status = await open(admin, false, "Systemstatus"), checks = status.page.locator(".ops-books");
  await checks.waitFor();
  assert.match(await status.says(checks), /^Last update · .* Books unchanged Bookings before (\d+) · now \1 .* Audit log goes on without a gap Check of the sums every night · .* All years add up/);
  await status.fits(".ops-books");
  await status.compare(checks);
  assert.match(await status.says(status.dialog), /Release 0000000 .* All figures are the same as before\. All figures now /);
  assert.deepEqual(await status.dialog.locator(".book-figures th:not([scope])").allTextContents(),
    ["Workspace", "Bookings", "Supporting documents", "Issued originals", "Opening balance", "Income", "Expenses", "Book balance", "Actual balance", "Event result"]);
  assert.equal(await status.dialog.locator("form").count(), 0);
  await status.dialog.locator(".entry-close").click();

  // One that changes an amount of the closed fair.
  quietly(29000);
  const found = await update();
  assert.deepEqual([found.Kind, found.Outcome, found.Holds], ["update", "different", true]);
  assert.deepEqual(found.Differences.map((d) => [d.ID === fair.ID, d.Figure, d.Against, d.Before, d.Now]), [
    [true, "balance", "before", 30000, 29000], [true, "income", "before", 30000, 29000], [true, "result", "before", 30000, 29000],
    [true, "income", "closing", 30000, 29000], [true, "balance", "closing", 30000, 29000],
  ]);
  await send(ledger.ID, [op("expense", "Refused " + tag, 500)], 423);

  // Whoever only reads, signing in for the first time meanwhile, opens every page and learns that nothing can be changed.
  const reads = await open(basic(reader, password), true, "Übersicht"), refused = [];
  await reads.alarm.waitFor();
  assert.equal(await reads.says(reads.alarm), "A check found a figure that is not right Until this is settled, nothing can be changed. Reading goes on.");
  await reads.fits("#books-alarm");
  reads.page.on("response", (r) => r.status() >= 400 && refused.push(r.status() + " " + r.url()));
  for (const name of ["Journal", "Veranstaltungsliste", "Dokumente", "Perioden", "Geschäftsjahre", "Konto und Sicherheit"]) await reads.go(name);
  assert.deepEqual(refused, []);
  await reads.page.clock.install();
  await reads.go("Übersicht");
  await reads.alarm.waitFor();

  // A bookkeeper sees where the difference is. What is typed into a form stays when it cannot be saved.
  const books = await open(basic(writer, password), false, "Übersicht");
  assert.match(await books.says(books.alarm), new RegExp("^After the update 5 figures are not right Checked fair " + tag + " · Book balance: before € 300,00, now € 290,00\\. 4 more figures differ\\. Until this is settled"));
  assert.equal(await books.alarm.getByRole("button", { name: "Backup from before the update" }).count(), 0);
  await books.compare(books.alarm);
  assert.match(await books.says(books.dialog), /approved with € 300,00, now € 290,00\. .*An administrator decides whether the figures are right/);
  assert.equal(await books.dialog.locator("form").count(), 0);
  await books.dialog.locator(".entry-close").click();
  await books.go("Journal");
  await recordBooking(books.page);
  const form = books.dialog.locator("#record");
  await form.locator("[name=Label]").fill("Late takings " + tag);
  await form.locator("[name=Date]").fill(day);
  await form.locator("[name=amount]").fill("12,50");
  const save = () => form.locator('button[type="submit"], button:not([type])').first().click();
  await save();
  await books.dialog.getByText("The books can only be read at the moment").waitFor();
  assert.deepEqual([await form.locator("[name=Label]").inputValue(), await form.locator("[name=amount]").inputValue()], ["Late takings " + tag, "12,50"]);

  // A receipt photographed meanwhile stays on the phone and goes out later.
  const phone = await open(admin, true, "Übersicht"), here = (await call("waiting-receipts")).length;
  await phone.page.locator('#tabbar [data-act="quickRecord"]').click();
  await phone.page.getByRole("button", { name: "Photograph receipts" }).click();
  const picture = await sharp({ create: { width: 600, height: 800, channels: 3, background: "#ffffff" } }).jpeg().toBuffer();
  await phone.dialog.locator('[data-collect="photo"]').setInputFiles({ name: "photo.jpg", mimeType: "image/jpeg", buffer: picture });
  await phone.dialog.getByText("The books can only be read right now. The receipt stays on this phone, even if you close BONFIRE.").waitFor();
  await phone.dialog.getByRole("button", { name: "Done", exact: true }).click();
  assert.equal((await call("waiting-receipts")).length, here);

  // Checked again, it stays so. Once the figures are as they were, everybody can work again.
  await phone.compare(phone.alarm);
  assert.ok(await phone.dialog.locator(".entry-close").evaluate((node) => node === document.activeElement), "no keyboard covers the figures");
  await phone.fits("#entry-dialog");
  const again = phone.dialog.getByRole("button", { name: "Check again" });
  await Promise.all([phone.page.waitForResponse((r) => r.url().endsWith("/api/book-checks") && r.request().method() === "GET"), again.click()]);
  await phone.dialog.locator("#book-decision").waitFor();
  assert.ok((await call("book-checks")).Last.ID > found.ID);
  quietly(30000);
  await again.click();
  await phone.page.getByText("Checked: every figure is as it was, and all years add up.").waitFor();
  assert.deepEqual([await phone.dialog.isVisible(), await phone.alarm.count()], [false, 0]);
  // An overview left open says so by itself, for every account.
  await reads.page.clock.fastForward(302000);
  await reads.alarm.waitFor({ state: "detached" });
  await phone.page.evaluate(() => void dispatchEvent(new Event("online")));
  await until("the receipt has arrived", async () => (await call("waiting-receipts")).length === here + 1);
  await save();
  await until("the booking is saved", async () => (await call("online?event=" + ledger.ID, {})).entries.some((r) => r.Data.Label === "Late takings " + tag && r.Data.Amount === 1250));
  await books.go("Übersicht");
  assert.equal(await books.alarm.count(), 0);

  // What changes without an update is found as well. An administrator who knows why accepts it.
  await call("book-checks", {});
  quietly(28000);
  await status.go("Systemstatus");
  await checks.getByRole("button", { name: "Check now" }).click();
  const decision = status.dialog.locator("#book-decision");
  await decision.waitFor();
  assert.match(await status.says(status.dialog), new RegExp("Checked fair " + tag + " · Book balance: before € 300,00, now € 280,00"));
  await decision.locator("[name=reason]").fill("Two coupons were paid back");
  await decision.locator("[name=password]").fill("something else");
  await decision.getByRole("button", { name: "Accept the figures" }).click();
  await status.dialog.getByText("Check your current password.").waitFor();
  await decision.locator("[name=password]").fill(testPassword());
  await decision.getByRole("button", { name: "Accept the figures" }).click();
  await status.page.getByText("The figures are accepted. Everybody can work again.").waitFor();
  assert.match(await status.says(checks), /All years add up/);
  // The last update's own difference is only called settled: these figures are not the former ones.
  await status.compare(checks);
  assert.match(await status.says(status.dialog), /now € 290,00\. .*Settled since then All figures now/);
  await status.dialog.locator(".entry-close").click();
  await send(ledger.ID, [op("expense", "Entered " + tag, 700)]);
  const line = (await call("admin/audit?q=" + encodeURIComponent("Differing figures accepted"))).rows[0];
  assert.match(line.Action, /^Differing figures accepted/);
  // The closing still says something else, which is settled with it.
  await call("book-checks", {});
  assert.equal((await call("book-checks")).Last.Holds, false);
  assert.equal((await call("workplace")).books, null);

  assert.deepEqual(errors, []);
  console.log("PASS check of the books: after the other suites, an update that changes nothing, one that changes an amount, read-only until settled, both ways out");
} finally {
  await browser.close();
}
