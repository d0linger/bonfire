import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
// Unlike the other suites this one starts without a stored language.
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { listAction } from "./booking-list.mjs";
import { admin, onlineClient } from "./local-api.mjs";

// German is the default, the language control switches in place, and the choice is kept.
const first = "2831-04-06",
  second = "2831-04-07";
const call = await onlineClient();
const year = await call("years", { Name: "Language exercise", Starts: first, Ends: second });
const ledger = (await call("events")).find((e) => e.Year === year.ID && e.General);
// A second fiscal year without records shows the journal's empty state.
const idle = await call("years", { Name: "Language exercise, idle", Starts: "2832-04-06", Ends: "2832-04-07" });
assert.ok(ledger, "The fiscal year needs its general cashbook.");
// The idle year assigns accounts, so its booking form offers accounts to choose.
const idleLedger = (await call("events")).find((e) => e.Year === idle.ID && e.General);
await call("manage", { Action: "accounts", Accounts: true, Reason: "Synthetic language exercise." }, 200, {
  "X-Bonfire-Event": idleLedger.ID,
});
let seq = 0;
const rec = (Kind, Label, Data = {}) => ({
  ID: randomUUID(),
  Seq: ++seq,
  Target: randomUUID(),
  Base: 0,
  Kind,
  Data: { Date: first, Label, ...Data },
});
// These descriptions read like interface wording and must stay the user's own words.
// The last one is what the application itself calls an opening count, written here by a person.
const ownWords = ["Version 7", "Save", "Opening count"];
await call("online?event=" + ledger.ID, {
  Ops: [
    rec("opening", "Opening balance", { Amount: 10000 }),
    rec("income", ownWords[0], { Date: second, Amount: 5000, Method: "Bar", Category: "Fest" }),
    rec("expense", ownWords[1], { Amount: 1250, Method: "Überweisung", Category: "Einkauf" }),
    rec("income", ownWords[2], { Date: second, Amount: 300, Method: "Bar", Category: "Fest" }),
  ],
});

const base = process.env.BONFIRE_URL;
const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  const language = () => page.evaluate(() => [document.documentElement.lang, localStorage.getItem("bonfire-language")]);
  // Names inside sentences travel in an invisible frame that must never stay in a text or an attribute
  // of the page. A form that still waits in a <template> keeps it until the form is opened.
  const unframed = async (where) =>
    assert.deepEqual(
      await page.evaluate(() => {
        const frame = /[⁢⁣]/;
        const left = [];
        const walker = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
        for (let node = walker.currentNode; node; node = walker.nextNode()) {
          if (node.nodeType === Node.TEXT_NODE) {
            if (frame.test(node.data)) left.push(node.data);
          } else {
            for (const attribute of node.attributes) if (frame.test(attribute.value)) left.push(attribute.name + "=" + attribute.value);
            if (typeof node.value === "string" && frame.test(node.value)) left.push("value of " + node.name);
            // Without a value attribute a list entry would submit its text, which follows the language.
            if (node.tagName === "OPTION" && !node.hasAttribute("value")) left.push("option without a value: " + node.textContent);
          }
        }
        return left;
      }),
      [],
      "A name frame stayed on the page: " + where,
    );
  const control = page.locator("#language-mode");

  // A first visit opens in German and stores nothing until the person chooses.
  await page.goto(base);
  await page.getByRole("button", { name: "Anmelden", exact: true }).waitFor();
  assert.deepEqual(await language(), ["de", null]);
  // The tab names the page, in the page's language.
  assert.equal(await page.title(), "Anmeldung · BONFIRE");
  assert.equal(await page.getByLabel("Passwort", { exact: true }).count(), 1);
  assert.equal((await control.innerText()).trim(), "EN");
  assert.equal(await control.getAttribute("aria-label"), "EN – switch to English");

  // The control rewrites the page in place and names the language it leads to.
  const form = await page.locator("#login").elementHandle();
  await control.click();
  await page.getByRole("button", { name: "Sign in", exact: true }).waitFor();
  assert.deepEqual(await language(), ["en", "en"]);
  assert.equal(await page.title(), "Sign-in · BONFIRE");
  assert.equal((await control.innerText()).trim(), "DE");
  assert.equal(await control.getAttribute("aria-label"), "DE – auf Deutsch umstellen");
  assert.ok(await form.evaluate((node) => node.isConnected), "Switching the language must not rebuild the form.");
  await page.reload();
  await page.getByRole("button", { name: "Sign in", exact: true }).waitFor();
  assert.deepEqual(await language(), ["en", "en"]);
  await control.click();
  await page.getByRole("button", { name: "Anmelden", exact: true }).waitFor();
  assert.deepEqual(await language(), ["de", "de"]);

  const login = await context.request.post(base + "/api/login", { headers: { Authorization: admin } });
  assert.equal(login.status(), 200);
  const settled = () => page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
  await page.goto(base);
  // The first Tab of a page reaches the skip link, which leads to the content.
  await page.locator("#fiscal-switch summary").waitFor();
  await settled();
  await page.keyboard.press("Tab");
  const skip = page.locator("a.skip");
  assert.equal(await page.evaluate(() => document.activeElement.className), "skip");
  assert.equal((await skip.innerText()).trim(), "Zum Inhalt springen");
  assert.ok((await skip.boundingBox()).y >= 0, "The focused skip link is on the screen.");
  const place = await page.evaluate(() => [location.hash, history.length]);
  await page.keyboard.press("Enter");
  assert.equal(await page.evaluate(() => document.activeElement.id), "content");
  await settled();
  // The jump adds no history entry, so the address still names the page.
  assert.deepEqual(await page.evaluate(() => [location.hash, history.length]), place);
  await page.locator("#fiscal-switch summary").click();
  await page.locator('#fiscal-switch [data-fiscal="' + year.ID + '"]').click();
  await settled();
  const cashbook = page.locator('nav [data-page="Journal"]');
  assert.equal((await cashbook.innerText()).trim(), "Kassenbuch");
  await cashbook.click();
  await page.getByRole("heading", { name: "Kassenbuch", exact: true }).waitFor();

  // Interface wording is German; stored values such as the payment method follow it.
  const table = page.locator(".journal");
  assert.deepEqual(
    (await table.locator("thead th").allInnerTexts()).map((text) => text.trim()).filter(Boolean),
    ["Datum", "Nr.", "Bezeichnung", "Geschäftspartner", "Eingang", "Ausgang"],
  );
  assert.equal(await page.getByLabel("Nach Text, Betrag oder Datum suchen").getAttribute("placeholder"), "Suchen: Getränke 87,50 · 12.3. · >500");
  const row = (label) => table.locator("tbody tr").filter({ has: page.getByRole("button", { name: label, exact: true }) });
  // At this width the column says whether it came in or went out; the words are read where the line has two rows.
  assert.match(await row(ownWords[0]).textContent(), /Einnahme[\s\S]*Bar/);
  assert.match(await row(ownWords[1]).textContent(), /Ausgabe[\s\S]*Überweisung/);
  assert.equal(await table.getByText("Speichern", { exact: true }).count(), 0, "A description was translated.");
  assert.equal(await table.getByText("Fassung 7", { exact: true }).count(), 0, "A description was translated.");
  assert.equal(await row(ownWords[2]).count(), 1, "A description was translated.");
  // The three bookings and the opening balance.
  assert.match(await table.locator("tfoot").innerText(), /Summen der 4 angezeigten Einträge/);
  await unframed("German cashbook");
  await page.getByRole("button", { name: "Buchung erfassen", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("heading", { name: "Buchung erfassen", exact: true }).waitFor();
  assert.equal(await dialog.getByRole("button", { name: "Speichern", exact: true }).count(), 1);
  assert.ok((await dialog.locator("[name=type] option").allInnerTexts()).includes("Ausgabe"));
  // The headings of the option groups are attributes and follow the language as well.
  assert.deepEqual(await dialog.locator("[name=type] optgroup").evaluateAll((groups) => groups.map((g) => g.label)),
    ["Am häufigsten", "Alltag", "Bei Veranstaltungen", "Sonderfälle"]);
  assert.equal(await dialog.locator('[name=type] option[value="income"]').innerText(), "Einnahme");
  // The destination names the fiscal year inside a sentence; the name stays, the wording follows.
  assert.match(await dialog.locator(".booking-target").innerText(), /Allgemeines Kassenbuch · Geschäftsjahr Language exercise/);
  await unframed("German record dialog");
  await dialog.getByRole("button", { name: "Abbrechen", exact: true }).click();

  const report = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  assert.deepEqual(
    report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) })),
    [],
    "German cashbook",
  );

  // English is one click away and needs no reload; German wording takes no extra width on a phone.
  await control.click();
  await page.getByRole("heading", { name: "Cashbook", exact: true }).waitFor();
  // The name stands beside what the page says of it, here how it was paid.
  assert.match(await row(ownWords[0]).innerText(), /\tVersion 7 Cash\t/);
  assert.match(await table.locator("tfoot").innerText(), /Totals of the 4 entries shown/);
  await unframed("English cashbook");
  await control.click();
  await page.getByRole("heading", { name: "Kassenbuch", exact: true }).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Mehr", exact: true }).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "German cashbook at phone width");
  // The date heading stays in view as the sort control once the other headings are hidden.
  const dates = () => table.locator("tbody tr td:first-child").allInnerTexts();
  const shown = await dates();
  // At phone width the menu above the list turns its order.
  await listAction(page, "journalOrder");
  assert.deepEqual(await dates(), [...shown].reverse());
  for (const [key, title] of [
    ["Übersicht", "Finanzübersicht"],
    ["Perioden", "Abschluss"],
  ]) {
    // The quick navigation holds the main pages; "More" opens the rest.
    const tab = page.locator('#tabbar [data-page="' + key + '"]');
    if (await tab.count()) await tab.click();
    else {
      await page.locator("#menu-toggle").click();
      await page.locator('nav [data-page="' + key + '"]').click();
    }
    await page.getByRole("heading", { name: title, exact: true }).first().waitFor();
    await settled();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), title + " at phone width");
    await unframed(title);
  }
  // The closing form waits in a template and names the fiscal year once it opens.
  await page.getByRole("button", { name: "Geschäftsjahr abschließen", exact: true }).click();
  await dialog.getByText(/^Language exercise · /).waitFor();
  await dialog.getByLabel("Abschlussvermerk (optional)").waitFor();
  await unframed("closing form");
  await dialog.getByRole("button", { name: "Abbrechen", exact: true }).click();
  // Stacked table cells take their caption from an attribute, which follows the language too.
  const caption = (label) =>
    page.locator('.recon td[data-label="' + label + '"]').first().evaluate((cell) => getComputedStyle(cell, "::before").content);
  assert.equal(await caption("Buchbestand"), '"Buchbestand"');
  // The narrowest phones wrap the top bar; "More" opens the rest of the navigation between it
  // and the quick navigation, and nothing scrolls sideways.
  await page.setViewportSize({ width: 320, height: 700 });
  await page.locator("#menu-toggle").click();
  const [barEnd, sheetStart, sheetEnd, tabsStart] = await page.evaluate(() => {
    const sheet = document.querySelector("#sidebar").getBoundingClientRect();
    return [
      document.querySelector(".topbar").getBoundingClientRect().bottom,
      sheet.top,
      sheet.bottom,
      document.querySelector("#tabbar").getBoundingClientRect().top,
    ];
  });
  assert.ok(sheetStart >= barEnd - 1, "The navigation reaches " + (barEnd - sheetStart) + "px into the bar.");
  assert.ok(Math.abs(tabsStart - sheetEnd) < 1, "The navigation ends " + (tabsStart - sheetEnd) + "px above the quick navigation.");
  await page.locator("#menu-toggle").click();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Closing at 320px");

  // An empty journal offers to clear filters only while a search or filter is active.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator("#fiscal-switch summary").click();
  await page.locator('#fiscal-switch [data-fiscal="' + idle.ID + '"]').click();
  await settled();
  await page.locator('nav [data-page="Journal"]').click();
  await page.getByRole("heading", { name: "Kassenbuch", exact: true }).waitFor();
  const search = page.getByLabel("Nach Text, Betrag oder Datum suchen");
  await search.fill("Miete");
  await search.press("Enter");
  await page.getByText("In diesem Arbeitsbereich passt nichts zu Suche und Filtern.", { exact: true }).waitFor();
  await page.locator('[data-clear-filter="filter"]').click();
  await page.getByText("Keine Einträge.", { exact: true }).waitFor();
  assert.equal(await page.locator("[data-clear-filter]").count(), 0, "Nothing is left to clear once the search is removed.");
  // A search term that reads like interface wording stays what the person typed, in the marker and its label.
  await search.fill("Cash");
  await search.press("Enter");
  const marker = page.locator('[data-clear-filter="filter"]');
  assert.equal((await marker.innerText()).trim(), "Suche: „Cash“");
  assert.equal(await marker.getAttribute("aria-label"), "Filter entfernen – Suche: “Cash”");
  await unframed("German search marker");
  await control.click();
  await page.getByRole("heading", { name: "Cashbook", exact: true }).waitFor();
  assert.equal((await marker.innerText()).trim(), "Search: “Cash”");
  assert.equal(await marker.getAttribute("aria-label"), "Remove filter – Search: “Cash”");
  await unframed("English search marker");
  await control.click();
  await page.getByRole("heading", { name: "Kassenbuch", exact: true }).waitFor();
  await marker.click();
  await page.getByText("Keine Einträge.", { exact: true }).waitFor();
  // A transfer without its source names the empty field by its German label.
  await page.getByRole("button", { name: "Buchung erfassen", exact: true }).click();
  await dialog.locator("[name=type]").selectOption("transfer");
  const source = dialog.getByRole("combobox", { name: "Konto / Quelle", exact: true });
  assert.equal(await source.getAttribute("aria-required"), "true");
  assert.equal(await dialog.getByRole("combobox", { name: "Zielkonto", exact: true }).getAttribute("aria-required"), "true");
  await dialog.getByLabel("Bezeichnung", { exact: true }).fill("Umbuchung zur Probe");
  await dialog.getByLabel("Betrag in EUR", { exact: true }).fill("5");
  await dialog.locator("[name=Date]").fill("2832-04-06");
  await dialog.getByRole("button", { name: "Speichern", exact: true }).click();
  await dialog.getByRole("alert").getByText("Bitte „Konto / Quelle“ ausfüllen.", { exact: true }).waitFor();
  await unframed("German required field message");
  await dialog.getByRole("button", { name: "Abbrechen", exact: true }).click();

  // The role list reads German and still submits the roles the server knows.
  await page.evaluate(() => document.querySelector('[data-page="Benutzer"]').click());
  await page.locator('[data-account-action="create"]').click();
  const roles = page.locator('dialog[open] select[name="Role"] option');
  assert.deepEqual(await roles.evaluateAll((options) => options.map((option) => option.value)), ["Admin", "Write", "Read", "Audit"]);
  assert.deepEqual(await roles.allInnerTexts(), ["Admin", "Schreiben", "Lesen", "Prüfen"]);
  await unframed("German account form");
  await page.locator("dialog[open] [data-account-cancel]").click();

  assert.deepEqual(errors, []);
  console.log("PASS German by default, language switch in place, stored choice and untouched descriptions");
} finally {
  await browser.close();
}
