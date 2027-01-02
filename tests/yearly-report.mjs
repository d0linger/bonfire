// The cashbook as an Excel file and as rows to paste: the yearly report with
// its balances and auditors, and the bookings a list shows. On a computer and
// on a phone. Every name and amount here is invented.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { listAction } from "./booking-list.mjs";
import { chromium } from "./english-browser.mjs";
import { admin, basic, createUser, onlineClient, unusedYears } from "./local-api.mjs";
import { sheetOf } from "./sheet.mjs";

const call = await onlineClient(), base = process.env.BONFIRE_URL;
const op = (Kind, Data, Target = randomUUID()) => ({ ID: randomUUID(), Kind, Target, Base: 0, Data });
const years = await unusedYears(call, 2171, 2224, 3);
const plain = (text) => text.replace(/\s+/g, " ").trim();
const serial = (day) => (Date.parse(day) - Date.UTC(1899, 11, 30)) / 86400000;

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
try {
  // One after the other: the pages of a browser share its clipboard.
  for (const [n, [width, height, phone]] of [[1360, 900, false], [390, 844, true]].entries()) {
    const y = years[n], day = (monthDay) => y + "-" + monthDay, tag = randomUUID().slice(0, 6), errors = [];
    const year = await call("years", { Name: "Report exercise " + y, Starts: day("01-01"), Ends: day("12-31") });
    const ledger = (await call("events?year=" + year.ID)).find((e) => e.General);
    await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": ledger.ID });
    const firm = op("contact", { Date: day("01-01"), Label: "Pump works " + tag });
    await call("online?event=" + ledger.ID, { Ops: [
      firm,
      op("opening", { Date: day("01-01"), Label: "Opening balance", Amount: 842000 }),
      op("income", { Date: day("02-01"), Label: "Membership", Amount: 50000, Method: "Überweisung", Category: "Dues" }),
      op("expense", { Date: day("03-10"), Label: "=Hose\twith coupling", Amount: 9900, Method: "Karte", Contact: firm.Target }),
      op("donation", { Date: day("03-15"), Label: "Collection box", Amount: 2550, Method: "Bar", Status: "Anonym", Contact: firm.Target }),
      op("bill", { Date: day("04-20"), Label: "Pump service", Amount: 36000, Contact: firm.Target }),
      op("bill", { Date: day("04-21"), Label: "Hose service", Amount: 12000, Contact: firm.Target }),
    ] });
    for (const [Name, Opening] of [["Savings " + tag, 500000], ["Bank " + tag, 342000]]) {
      const ID = await call("fire-accounts", { Action: "create", Name });
      const account = typeof ID === "string" ? ID : ID.ID;
      await call("fire-accounts", { Action: "link", ID: account, Event: ledger.ID });
      await call("fire-accounts", { Action: "count", ID: account, Year: year.ID, Opening, Actual: null, Revision: 0 });
    }

    const context = await browser.newContext({ viewport: { width, height }, isMobile: phone, hasTouch: phone, permissions: ["clipboard-read", "clipboard-write"] });
    const signIn = async (authorization) => assert.equal((await context.request.post(base + "/api/login", { headers: { Authorization: authorization } })).status(), 200);
    await signIn(admin);
    const page = await context.newPage(), dialog = page.locator("#entry-dialog"), done = page.locator(".rows-done");
    page.setDefaultTimeout(12000);
    page.on("pageerror", (error) => errors.push(error.message));
    const audit = async (what) => {
      const report = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((node) => node.target) })), [], width + " " + what);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), width + " " + what + " is wider than the screen");
    };
    const saved = async (press) => {
      const [file] = await Promise.all([page.waitForEvent("download"), press()]);
      return { name: file.suggestedFilename(), ...sheetOf(await readFile(await file.path())) };
    };
    const at = (place, query = "") => base + "/#" + place + "/" + year.ID + "/" + ledger.ID + query;

    // The list: every booking on it goes, and a word says what stays.
    await page.goto(at("Journal"));
    const copy = () => listAction(page, "copyRows"), save = () => listAction(page, "saveRows");
    await copy();
    await done.getByText("3 bookings copied").waitFor();
    assert.equal(plain(await done.innerText()), "3 bookings copied Not included, being neither income nor expense: 2 × Incoming invoice, 1 × Opening balance");
    const pasted = [["2", "01.02." + y, "", "Membership", "", "500,00"], ["3", "10.03." + y, "Pump works " + tag, "'=Hose with coupling", "99,00", ""], ["4", "15.03." + y, "", "Collection box", "", "25,50"]];
    const clipboard = async () => (await page.evaluate(() => navigator.clipboard.readText())).split(/\r?\n/).map((line) => line.split("\t"));
    assert.deepEqual(await clipboard(), pasted);
    await audit("copied rows");
    const list = await saved(save);
    await done.getByText("3 bookings saved as Excel").waitFor();
    assert.match(list.name, /^Bookings \d{4}-\d\d-\d\d\.xlsx$/);
    assert.deepEqual([1, 2, 3, 4, 5].map(list.row), [
      ["No.", "Date", "Invoice", "Subject", "Expenses", "Income"],
      [2, serial(day("02-01")), "", "Membership", "", 500],
      // Text of a cell is never a formula, so it stays as it was typed.
      [3, serial(day("03-10")), "Pump works " + tag, "=Hose\twith coupling", 99, ""],
      [4, serial(day("03-15")), "", "Collection box", "", 25.5],
      ["", "Total", "", "", 99, 525.5],
    ]);
    // A filtered list gives what it shows.
    await page.goto(at("Journal", "?flow=income"));
    await page.locator(".chips .chip", { hasText: "Income" }).waitFor();
    assert.equal(await done.innerText(), "");
    await copy();
    await done.getByText("2 bookings copied").waitFor();
    assert.deepEqual(await clipboard(), [pasted[0], pasted[2]]);
    // A browser that refuses to copy is no success.
    await page.evaluate(() => (navigator.clipboard.writeText = () => Promise.reject(Error("refused"))));
    await copy();
    await page.locator("#notice", { hasText: "This browser did not let BONFIRE copy. Save the rows as Excel instead." }).waitFor();
    assert.equal(await done.innerText(), "");

    // The yearly report: every booking of the year, the balances typed for the
    // day and the auditors; what stays empty is left to the sheet.
    await page.goto(at("Berichte"));
    await page.getByRole("button", { name: "Yearly report as an Excel file" }).click();
    await dialog.getByLabel("Bookings up to").fill(day("12-31"));
    await dialog.getByLabel("First cash auditor").fill("Karl Winter");
    await dialog.getByLabel("Place of the audit").fill("Practice town");
    await dialog.getByLabel("Balance · Savings " + tag).fill("5000,00");
    await audit("yearly report");
    const report = await saved(() => dialog.getByRole("button", { name: "Save Excel file" }).click());
    await dialog.waitFor({ state: "hidden" });
    assert.equal(report.name, "Yearly report Report exercise " + y + ".xlsx");
    assert.deepEqual([report.right("Cash balance on " + day("01-01")).v, report.right("Total").v, report.right("Profit").v, report.right("Book balance").v], [8420, 525.5, 426.5, 8846.5]);
    const first = Number(report.find("No.").slice(1)) + 1;
    assert.deepEqual([0, 1, 2].map((i) => report.row(first + i)), [2, 3, 4].map(list.row));
    // One balance is missing, so there is no sum of them yet.
    const [savings, bank] = [...report.cells].filter(([, c]) => ["Savings " + tag, "Bank " + tag].includes(c.v)).slice(2).map(([place, c]) => [c.v, report.cells.get("F" + place.slice(1))?.v]).sort(([a], [b]) => b.localeCompare(a));
    assert.deepEqual([savings, bank, report.right("Cash balance on " + day("12-31")).v], [["Savings " + tag, 5000], ["Bank " + tag, undefined], ""]);
    assert.ok(report.find("Karl Winter") && report.find("Cash auditor"));
    // A second opening balance that contradicts the first leaves both open, whatever the accounts state.
    if (phone) {
      await call("online?event=" + ledger.ID, { Ops: [op("opening", { Date: day("02-02"), Label: "Another balance", Amount: 100 })] });
      await page.reload();
      await page.getByRole("button", { name: "Yearly report as an Excel file" }).click();
      await dialog.getByLabel("Bookings up to").fill(day("12-31"));
      const open = await saved(() => dialog.getByRole("button", { name: "Save Excel file" }).click());
      const stated = (what) => (open.find(what) ? open.right(what)?.v ?? "" : "not in the report");
      assert.deepEqual(["Cash balance on " + day("01-01"), "Profit", "Book balance"].map(stated), ["", 426.5, ""]);
    } else {
      // With account assignment it is the account whose own contradict each other, and the total with it.
      const on = (monthDay) => years[2] + "-" + monthDay, split = await call("years", { Name: "Report accounts " + years[2], Starts: on("01-01"), Ends: on("12-31") });
      const book = (await call("events?year=" + split.ID)).find((e) => e.General);
      await call("manage", { Action: "accounts", Accounts: true }, 200, { "X-Bonfire-Event": book.ID });
      const [till, vault] = ["Till " + tag, "Vault " + tag].map((Label) => op("account", { Date: on("01-01"), Label }));
      const opening = (account, monthDay, Amount) => op("opening", { Date: on(monthDay), Label: "Opening balance", Amount, Account: account.Target });
      await call("online?event=" + book.ID, { Ops: [till, vault, opening(till, "01-01", 10000), opening(vault, "01-01", 70000), opening(till, "03-01", 9000)] });
      // The page knows the years there were when it was loaded.
      await page.goto("about:blank");
      await page.goto(base + "/#Berichte/" + split.ID + "/" + book.ID);
      await page.getByRole("button", { name: "Yearly report as an Excel file" }).click();
      await dialog.getByLabel("Bookings up to").fill(on("12-31"));
      const open = await saved(() => dialog.getByRole("button", { name: "Save Excel file" }).click());
      const opened = [...open.cells].filter(([, c]) => [till, vault].some((x) => x.Data.Label === c.v)).slice(0, 2).map(([place, c]) => [c.v, open.cells.get("F" + place.slice(1))?.v]);
      assert.deepEqual(new Map(opened), new Map([["Vault " + tag, 700], ["Till " + tag, undefined]]));
      assert.ok(open.find("Cash balance on " + on("01-01")));
      assert.equal(open.right("Cash balance on " + on("01-01"))?.v ?? "", "");
      // Nor does the status report state what that account opened with.
      await page.locator('[data-cash-report="status"]').click();
      const [file] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "Download PDF" }).click()]);
      const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs"), pdf = await getDocument({ data: new Uint8Array(await readFile(await file.path())), verbosity: 0 }).promise;
      const printed = (await (await pdf.getPage(1)).getTextContent()).items.map((item) => plain(item.str)).filter(Boolean);
      const beside = (label) => printed.flatMap((text, i) => (text === label ? [printed[i + 1]] : []));
      assert.deepEqual([beside("Till " + tag), beside("Vault " + tag), beside("Opening balance")], [["—", "—"], ["€ 700,00", "€ 700,00"], ["—"]]);
    }

    // Who may only read takes the listed bookings along too, and no report.
    if (!phone) {
      const reader = "reader-" + tag, password = randomUUID();
      await createUser(admin, { Name: reader, Password: password, Role: "Read", Event: ledger.ID });
      await signIn(basic(reader, password));
      // A page still open for another account asks to sign in again, with the address it had.
      await page.goto("about:blank");
      await page.goto(at("Journal"));
      await copy();
      await done.getByText("3 bookings copied").waitFor();
      assert.equal(await page.getByRole("button", { name: /receipt slips/ }).count(), 0);
      // The address of the reports leads to the closing page instead, which has no way to them either.
      await page.goto(at("Berichte"));
      await page.locator("article h1", { hasText: "Closing" }).waitFor();
      assert.equal(await page.locator('[data-cash-report], [data-page="Berichte"]').count(), 0);
    }
    assert.deepEqual(errors, []);
    await context.close();
  }
} finally {
  await browser.close();
}
console.log("PASS the yearly report and the listed bookings leave BONFIRE as Excel files and as rows to paste");
