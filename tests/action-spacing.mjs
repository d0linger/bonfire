import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { bookingLine, listAction, recordBooking } from "./booking-list.mjs";
import { chromium } from "./english-browser.mjs";
import { admin } from "./local-api.mjs";

const url = new URL(process.env.BONFIRE_URL);
assert.ok(url.hostname === "127.0.0.1" && url.port && url.port !== "8137");
const login = await fetch(new URL("/api/login", url), {
  method: "POST",
  headers: { Authorization: admin },
});
assert.equal(login.status, 200);
const cookie = login.headers.getSetCookie()[0].split(";")[0];
async function api(path, body) {
  const response = await fetch(new URL("/api/" + path, url), {
    method: body ? "POST" : "GET",
    headers: { Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok)
    assert.fail(
      path +
        " " +
        response.status +
        " " +
        (await response.text()).slice(0, 220),
    );
  return response.json();
}
const day = "2478-05-14";
const year =
  (await api("years")).find((y) => y.Starts === day) ??
  (await api("years", { Name: "Layoutprüfung", Starts: day, Ends: day }));
const event = await api("events", {
  Name: "Übungsfest " + randomUUID(),
  Year: year.ID,
  Starts: day,
  Ends: day,
});
const pooledEvent = await api("events", {
  Name: "Fiktives Fest mit Gesamtzählung",
  Year: year.ID,
  Starts: day,
  Ends: day,
});
const browser = await chromium.launch({
  executablePath: process.env.BONFIRE_BROWSER || undefined,
});
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    colorScheme: "dark",
  });
  const page = await context.newPage();
  // New events require a year. Include an example of the older response shape
  // so installations with no legacy records still exercise both fiscal-year actions.
  await page.route(new URL("/api/events", url).href, async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    const events = await response.json();
    if (!events.some((item) => !item.Year)) {
      events.push({ ...event, ID: randomUUID(), Year: "", Name: "Unassigned layout fixture" });
    }
    await route.fulfill({ response, json: events });
  });
  page.setDefaultTimeout(10000);
  const failures = [];
  let views = 0;
  async function check(name, root = page.locator("article")) {
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const touching = await root.evaluate((el) => {
        const controls = [
          ...el.querySelectorAll("button, a[href], summary"),
        ].filter(
          (b) =>
            b.checkVisibility() &&
            b.offsetWidth &&
            b.offsetHeight &&
            !b.closest("dialog:not([open])"),
        );
        // A scrolled list can extend behind a dialog footer, the lines of a count
        // behind its total, and a form behind its keys that stay in reach.
        // Measure the visible part.
        const boxes = controls
          .map((control) => {
            let { top, bottom, left, right } = control.getBoundingClientRect();
            for (
              let p = control.parentElement;
              p && p !== document.body;
              p = p.parentElement
            ) {
              const style = getComputedStyle(p),
                bounds = p.getBoundingClientRect();
              if (style.overflowY !== "visible") {
                top = Math.max(top, bounds.top);
                bottom = Math.min(bottom, bounds.bottom);
              }
              if (style.overflowX !== "visible") {
                left = Math.max(left, bounds.left);
                right = Math.min(right, bounds.right);
              }
            }
            const keys = [...(control.closest("form")?.children || [])].findLast((part) => part.matches(".actions") && getComputedStyle(part).position === "sticky");
            for (const bar of [control.closest(".count-pieces")?.querySelector(".count-bar"), keys])
              if (bar && !bar.contains(control)) bottom = Math.min(bottom, bar.getBoundingClientRect().top);
            return { control, top, bottom, left, right };
          })
          .filter((box) => box.bottom > box.top && box.right > box.left);
        const issues = [];
        for (const [i, x] of boxes.entries()) {
          const a = x.control;
          for (const y of boxes.slice(i + 1)) {
            const b = y.control;
            if (a.contains(b) || b.contains(a)) continue;
            const dx = Math.max(x.left - y.right, y.left - x.right);
            const dy = Math.max(x.top - y.bottom, y.top - x.bottom);
            // The rows of a list are as wide as it and divided by a line: they meet, but do not overlap.
            const list = a.closest(".booking-lines");
            if (list && list === b.closest(".booking-lines") && Math.max(dx, dy) > -0.5) continue;
            if ((dx < 0 && dy < 0) || (dx < 3.5 && dy < -2) || (dy < 3.5 && dx < -2))
              issues.push([a.textContent.trim(), b.textContent.trim()]);
          }
        }
        return issues;
      });
      for (const pair of touching) failures.push({ name, width, pair });
      if (
        process.env.BONFIRE_LAYOUT_SCREENSHOTS &&
        [
          "Erfassung",
          "Kontakte",
          "Veranstaltungsliste",
          "Geldtaschen",
        ].includes(name)
      ) {
        const area = name === "Kontakte" ? page.locator(".contact-page") : page;
        await area.screenshot({
          path: "test-results/layout-" + name + "-" + width + ".png",
        });
      }
    }
    views++;
  }
  await page.goto(url.href);
  await page.locator("#login").waitFor();
  await check("Anmeldung");
  await context.addCookies([
    {
      name: "bonfire_session",
      value: cookie.split("=")[1],
      url: url.origin + "/api/",
    },
  ]);
  await page.reload();
  await page.getByRole("heading", { name: "Financial overview" }).waitFor();
  async function nav(key) {
    const btn = page.locator('nav [data-page="' + key + '"]');
    if (!(await btn.isVisible()))
      await page.locator("#admin-navigation summary").click();
    await btn.click();
  }
  await check("Overview");
  await page.locator("#fiscal-switch summary").click();
  await page.locator('#fiscal-switch [data-fiscal="' + year.ID + '"]').click();

  await page.waitForFunction(
    () => !document.querySelector('article[aria-busy="true"]'),
  );
  await nav("Kontakte");
  const label = "Prüfkontakt " + randomUUID().slice(0, 8);
  // The contacts have a search of their own. Only booking lists have further filters.
  assert.equal(await page.locator(".filter-box").count(), 0);
  await page.locator("[name=contactSearch]").fill(label);
  await page.getByText("No contacts found.", { exact: true }).waitFor();
  await check("Empty contacts");
  async function createAndEdit(section, name) {
    const dialog = page.getByRole("dialog");
    await page
      .getByRole("button", {
        name: section === "Spenden" ? "Record donation" : "Add contact",
        exact: true,
      })
      .click();
    assert.ok(await dialog.evaluate((el) => el.matches(":modal")));
    // A donation's description is optional and waits under More details; a
    // company is named as one, a person by first and last name.
    if (section === "Spenden") await dialog.locator("details.record-extra > summary").click();
    if (section === "Kontakte") await dialog.getByText("Company / club", { exact: true }).click();
    await dialog
      .getByLabel(section === "Kontakte" ? "Name of the company or club" : section === "Spenden" ? "Description (optional)" : "Description")
      .fill(name);
    if (section === "Kontakte") {
      await dialog.getByLabel("Street and house number").fill("Übungsplatz 3");
      await dialog.getByLabel("Postal code").fill("1111");
      await dialog.getByLabel("Town or city", { exact: true }).fill("Probeort");
    }
    if (section === "Spenden") {
      await dialog.getByLabel("Date", { exact: true }).fill(day);
      await dialog.getByLabel("Amount in EUR").fill("5,50");
      // A donation names its donor by first and last name and date of birth.
      await dialog.getByLabel("First name").fill("Erika");
      await dialog.getByLabel("Last name").fill("Übung " + name.slice(-8));
      await dialog.getByLabel("Date of birth").fill("1970-01-01");
    }
    await dialog
      .getByRole("button", { name: "Save", exact: true })
      .click();
    await dialog.waitFor({ state: "hidden" });
    // A contact just added is the one shown beside the list.
    await (section === "Kontakte" ? page.locator("#contact-who") : page.getByRole("row").filter({ hasText: name }))
      .getByRole("button", { name: "Edit" })
      .click();
    assert.equal(
      await dialog
        .getByLabel(section === "Kontakte" ? "Name as shown" : "Description")
        .inputValue(),
      name,
    );
    await dialog
      .getByLabel(section === "Kontakte" ? "Name as shown" : "Description")
      .fill(name + " bestätigt");
    await dialog.getByLabel("Reason for correction").fill("Fiktive Berichtigung");
    await dialog
      .getByRole("button", { name: "Save correction" })
      .click();
    await dialog.waitFor({ state: "hidden" });
    await page
      .getByRole(section === "Kontakte" ? "heading" : "cell", { name: name + " bestätigt", exact: true })
      .waitFor();
  }
  await createAndEdit("Kontakte", label);
  await check("Kontakte");
  const contactHead = page.locator("#contact-who"), more = contactHead.locator(".menu > summary"), archive = contactHead.getByRole("button", { name: "Archive" });
  await more.click();
  await archive.click();
  const reason = page.getByRole("dialog");
  await reason.getByLabel("Reason").waitFor();
  assert.ok(await reason.evaluate((d) => d.matches(":modal")));
  await check("Kontakt archivieren", reason);
  await page.keyboard.press("Escape");
  assert.ok(await more.evaluate((b) => b === document.activeElement));
  const contactID = await contactHead.locator("[data-lifecycle]").getAttribute("data-lifecycle");
  for (const [action, lifecycle] of [["Archive", "Archiviert"], ["Restore", "Wiederhergestellt"]]) {
    const explanation = action + " the synthetic contact";
    if (action === "Archive") await more.click();
    await contactHead.getByRole("button", { name: action, exact: true }).click();
    await reason.getByLabel("Reason").fill(explanation);
    await reason.getByRole("button", { name: action + " entry", exact: true }).click();
    await reason.waitFor({ state: "hidden" });
    const [response] = await Promise.all([
      page.waitForResponse((reply) => new URL(reply.url()).pathname === "/api/online"),
      page.getByRole("button", { name: "Refresh entries", exact: true }).click(),
    ]);
    assert.equal(response.status(), 200);
    const saved = (await response.json()).entries.find((entry) => entry.ID === contactID);
    assert.equal(saved.Data.Label, label + " bestätigt");
    assert.equal(Boolean(saved.Data.Retired), action === "Archive");
    assert.equal(saved.Data.Fields.lifecycle, lifecycle);
    assert.equal(saved.Data.Fields.lifecycleReason, explanation);
    // Archived, it can be restored and no more; in use, the menu is back.
    await (action === "Archive" ? contactHead.getByRole("button", { name: "Restore", exact: true }) : more).waitFor();
  }
  await nav("Spenden");
  await createAndEdit("Spenden", "Übungsspende " + randomUUID().slice(0, 8));
  await nav("Journal");
  await recordBooking(page);
  await check("Erfassung", page.getByRole("dialog"));
  await page.locator("#entry-dialog [name=type]").selectOption("donation");
  // A donation shows the contacts once its donor is to be chosen from them.
  assert.ok(!(await page.locator("#record [name=Contact]").isVisible()));
  await page.locator("#record").getByText("From contacts", { exact: true }).click();
  assert.ok(await page.locator("#record [name=Contact]").isVisible());
  await page.locator("#entry-dialog [name=type]").selectOption("income");
  await page.locator(".record-extra summary").click();
  await check("Erfassung mit Zusatzfeldern", page.getByRole("dialog"));
  await page.locator("#record [data-act=cancel]").click();
  await nav("Veranstaltungen");
  await page.locator(".event-row").first().waitFor();
  await check("Veranstaltungsliste");
  await page.locator('[data-space="' + event.ID + '"]').click();
  await check("Veranstaltung");
  await page
    .getByRole("button", { name: "Copy event", exact: true })
    .click();
  const copying = page.getByRole("dialog");
  assert.ok((await copying.innerText()).includes(event.Name));
  assert.equal(
    await copying.getByLabel("Destination fiscal year").inputValue(),
    year.ID,
  );
  await page.keyboard.press("Escape");
  assert.equal(
    await page
      .locator("article .tabs")
      .locator(
        '[data-page="Kontakte"], [data-page="Spenden"], [data-page="Sponsoring"]',
      )
      .count(),
    0,
  );
  for (const key of ["Geldtaschen", "Zahlungen", "Preise"]) {
    await page
      .locator(
        'article .tabs [data-page="' +
          key +
          '"], nav [data-page="' +
          key +
          '"]',
      )
      .first()
      .click();
    await check(key);
    if (key === "Preise") {
      // A price names its workspace, dates its validity and keeps the unit clarification aside.
      await page.getByRole("button", { name: "Add price", exact: true }).first().click();
      const dialog = page.getByRole("dialog");
      assert.match(await dialog.locator(".booking-target").innerText(), /^Workspace\s/);
      await dialog.getByLabel("Valid from", { exact: true }).waitFor();
      const clarification = dialog.getByLabel("Conflicting source information");
      assert.equal(await clarification.isVisible(), false);
      await dialog.locator(".record-extra summary").click();
      await clarification.waitFor();
      await page.locator("#record [data-act=cancel]").click();
      await dialog.waitFor({ state: "hidden" });
    }
    if (key === "Zahlungen") {
      const dialog = page.getByRole("dialog");
      for (const [type, title] of [
        ["donation", "Festspende"],
        ["sponsorship", "Bannerrechnung"],
        ["payment", "Zahlung Bannerrechnung"],
      ]) {
        await page
          .getByRole("button", { name: "Record event transaction" })
          .click();
        await dialog.locator("[name=type]").selectOption(type);
        // Their description is optional and waits under More details.
        await dialog.locator("details.record-extra > summary").click();
        await dialog.locator("[name=Label]").fill(title);
        await dialog.getByLabel("Date", { exact: true }).fill(day);
        await dialog.locator("[name=amount]").fill("25,00");
        if (type === "sponsorship") {
          await dialog
            .locator("[name=Contact]")
            .selectOption({
              index: await dialog
                .locator("select[name=Contact] option")
                .evaluateAll(
                  (opts, name) =>
                    opts.findIndex((opt) => opt.textContent.startsWith(name)),
                  label + " bestätigt",
                ),
            });
        } else {
          // A donation may name its donor for the thank-you letter; a payment has none.
          assert.equal(await dialog.locator("[name=Contact]").count(), type === "donation" ? 1 : 0);
          if (type === "donation") {
            await dialog.getByLabel("First name").fill("Erika");
            await dialog.getByLabel("Last name").fill("Festspenderin " + randomUUID().slice(0, 8));
            await dialog.getByLabel("Date of birth").fill("1970-01-01");
          }
          if (type === "payment") {
            await dialog
              .locator("[name=Reference]")
              .selectOption({ index: await dialog.locator("[name=Reference] option").evaluateAll((opts) => opts.findIndex((opt) => opt.textContent.startsWith("Bannerrechnung · "))) });
            const method = dialog.getByLabel("Payment method", { exact: true });
            await method.selectOption({ label: "Bank transfer" });
            assert.equal(await method.inputValue(), "Überweisung");
          }
        }
        await dialog
          .getByRole("button", { name: "Save", exact: true })
          .click();
        await dialog.waitFor({ state: "hidden" });
        await bookingLine(page, title).waitFor();
      }
      const { entries } = await api("online?event=" + event.ID, {});
      const claim = entries.find(
        (r) => r.Kind === "sponsorship" && r.Data.Label === "Bannerrechnung",
      );
      const sponsor = entries.find((r) => r.ID === claim.Data.Contact);
      assert.equal(sponsor.Data.Label, label + " bestätigt");
      assert.equal(sponsor.Data.Address, "Übungsplatz 3\n1111 Probeort");
      assert.equal(
        entries.find((r) => r.Kind === "payment").Data.Reference,
        claim.ID,
      );
      assert.equal(
        entries.find((r) => r.Data.Label === "Festspende").Data.Status,
        "Offen",
      );
      const endpoint = "online?event=" + event.ID,
        mk = (Kind, Label, values = {}) => ({
          ID: randomUUID(),
          Target: randomUUID(),
          Kind,
          Data: { Date: day, Label, ...values },
        });
      const contact = mk("contact", "Fiktive Werkstatt", {
        Address: "Übungsweg 7\n1111 Probemarkt",
      });
      await api(
        "online?event=" +
          (await api("events?year=" + year.ID)).find((e) => e.General).ID,
        { Ops: [contact] },
      );
      const org = mk("organization", "Übungswehr", {
        Address: "Testplatz 1",
        Fields: {
          holder: "Übungswehr",
          IBAN: "Übungskonto",
          legal: "Übungstext",
        },
      });
      org.Target = "organization";
      const invoice = mk("sponsorship", "Übungsrechnung", {
        Amount: 10000,
        Contact: contact.Target,
        Fields: { claimType: "invoice", service: "Übungstag", due: day },
      });
      const receipt = mk("payment", "Teilzahlung Werkstatt", {
        Amount: 2500,
        Reference: invoice.Target,
        Method: "Überweisung",
      });
      const donation = mk("donation", "Übungsspende Werkstatt", {
        Amount: 1500,
        Contact: contact.Target,
        Method: "Überweisung",
      });
      await api(endpoint, { Ops: [org, invoice, receipt, donation] });
      await listAction(page, "sync");
      for (const [record, profile, received] of [
        [invoice, "invoice_transfer_a4", null],
        [receipt, "payment_confirmation_a4", 2500],
        [donation, "donation_confirmation_a4", 1500],
      ]) {
        const trigger = page.locator(
          '[data-record-document="' + record.Target + '"]',
        );
        await trigger.click();
        const editor = page.locator("#entry-dialog");
        if (record === donation)
          assert.ok((await editor.locator("[data-receipt-preview]").innerText()).includes(contact.Data.Label));
        const file = page.waitForEvent("download");
        await editor
          .getByRole("button", { name: "Issue original" })
          .click();
        const issued = await file.catch(async (err) => {
          throw Error(
            profile +
              " · " +
              (await editor.locator(".entry-error").innerText()) +
              " · " +
              err.message,
          );
        });
        assert.ok(issued.suggestedFilename().endsWith(".pdf"));
        const response = await fetch(new URL("/api/" + endpoint, url), {
          method: "POST",
          headers: {
            Cookie: cookie,
            "X-Bonfire-Donor": "true",
            "Content-Type": "application/json",
          },
          body: "{}",
        });
        const data = await response.json(),
          saved = data.entries.find(
            (r) => r.Kind === "original" && r.Data.Reference === record.Target,
          );
        const snap = JSON.parse(saved.Data.Note);
        assert.equal(snap.profile, profile);
        if (received != null) assert.equal(snap.receivedCents, received);
        assert.ok(
          saved.Data.PDF.startsWith("JVBER") &&
            saved.Data.DOCX.startsWith("UEs"),
        );
        await trigger.click();
        const again = page.waitForEvent("download");
        await editor.getByRole("button", { name: "Save PDF" }).click();
        const download = await again,
          stream = await download.createReadStream(),
          chunks = [];
        for await (const chunk of stream) chunks.push(chunk);
        assert.equal(Buffer.concat(chunks).toString("base64"), saved.Data.PDF);
        await page.keyboard.press("Escape");
      }
      await page.locator('[data-claim-invoice="' + claim.ID + '"]').click();
      assert.equal(
        await page.locator("#documents [name=doc]:checked").inputValue(),
        "invoice",
      );
      assert.equal(
        await page.locator("#documents [name=sponsorship]").inputValue(),
        claim.ID,
      );
      assert.equal(
        await page.locator("#documents [name=method]").inputValue(),
        "transfer",
      );
    }
    if (key === "Geldtaschen") {
      const actions = page.getByRole("region", {
        name: "Manage wallets",
      });
      assert.deepEqual(await actions.getByRole("button").allTextContents(), [
        "Add wallet",
        "Add from wallet list",
        "Count opening balance",
        "Add change",
        "Count closing balance",
        "Bulk wallet entry",
      ]);
      await actions.getByText("More actions", { exact: true }).click();
      await check("More wallet actions", actions);
      assert.deepEqual(await actions.getByRole("heading").allTextContents(), [
        "Before the event",
        "During the event",
        "At event close",
      ]);
      const dialog = page.getByRole("dialog");
      const wallet = "Tasche Süd";
      for (const name of [
        "Record available change",
        "Plan change per wallet",
      ]) {
        await actions.getByRole("button", { name }).click();
        await dialog.getByRole("heading", { name: "Denominations" }).waitFor();
        assert.equal(
          await dialog.locator("[name=Wallet]").count(),
          name === "Plan change per wallet" ? 1 : 0,
        );
        await page.keyboard.press("Escape");
      }
      await actions.getByRole("button", { name: "Add wallet" }).click();
      await dialog.getByLabel("Description").fill(wallet);
      await dialog
        .getByRole("button", { name: "Save", exact: true })
        .click();
      await dialog.waitFor({ state: "hidden" });
      await actions
        .getByRole("button", { name: "Add change" })
        .click();
      await dialog.locator("[name=Wallet]").selectOption({ label: wallet });
      await dialog.locator("[name=Account]").fill("Handkassa");
      await dialog.getByLabel("Date", { exact: true }).fill(day);
      const mode = dialog.getByLabel("Enter amount");
      const quick = (cent, step) =>
        dialog.locator(
          '[data-denomination="' + cent + '"][data-step="' + step + '"]',
        );
      await dialog.getByLabel("Amount in EUR").fill("99,00");
      await mode.selectOption("pieces");
      await quick(1000, 1).click({ clickCount: 2 });
      await quick(100, 5).click();
      assert.match(await dialog.locator("#count-total").innerText(), /25,00/);
      await check("Change top-up denominations", dialog);
      assert.equal(await dialog.locator("[name=To]").count(), 0);
      await dialog
        .getByRole("button", { name: "Save", exact: true })
        .click();
      await dialog.waitFor({ state: "hidden" });
      const endpoint = "online?event=" + event.ID;
      const supply = (await api(endpoint, {})).entries.find(
        (r) => r.Kind === "supply",
      );
      assert.equal(supply.Data.To, supply.Data.Wallet);
      assert.equal(supply.Data.Amount, 2500);
      assert.equal(supply.Data.Pieces[1000], 2);
      assert.equal(supply.Data.Pieces[100], 5);
      await page.locator('[data-edit="' + supply.ID + '"]').click();
      assert.equal(await mode.inputValue(), "pieces");
      assert.equal(await dialog.locator("[name=coin1000]").inputValue(), "2");
      await mode.selectOption("amount");
      await dialog.getByLabel("Amount in EUR").fill("25,00");
      await dialog
        .getByLabel("Reason for correction")
        .fill("Als Gesamtbetrag geprüft");
      await dialog
        .getByRole("button", { name: "Save correction" })
        .click();
      await dialog.waitFor({ state: "hidden" });
      for (const [name, phase] of [
        ["Count opening balance", "Anfang"],
        ["Record interim count", "Zwischenstand"],
        ["Count closing balance", "Ende"],
      ]) {
        await actions.getByRole("button", { name, exact: true }).click();
        // A closing count goes on to name its wallet and how far the count is.
        await dialog.getByRole("heading", { name: new RegExp("^" + name + "($| · )") }).waitFor();
        assert.equal(await dialog.locator("[name=Phase]").inputValue(), phase);
        assert.equal(
          await dialog.getByLabel("Transaction", { exact: true }).count(),
          0,
        );
        await dialog.getByLabel("Description").fill(name);
        await dialog.locator("[name=Wallet]").selectOption({ label: wallet });
        if (phase === "Zwischenstand") {
          await dialog.getByLabel("Date", { exact: true }).fill(day);
          await dialog.getByLabel("Counted amount in EUR").fill("30,00");
        } else {
          await dialog.getByLabel("Enter amount").selectOption("pieces");
          if (phase === "Anfang") {
            await quick(200, 1).click();
            await quick(200, 1).click();
          } else {
            for (const step of [5, 5, 5, 1, 1]) await quick(200, step).click();
          }
        }
        await dialog
          .getByRole("button", { name: "Save", exact: true })
          .click();
        await dialog.waitFor({ state: "hidden" });
      }
      const { entries } = await api("online?event=" + event.ID, {});
      const topUp = entries.find((r) => r.Kind === "supply").Data;
      assert.equal(topUp.Pieces, null);
      assert.deepEqual(
        [topUp.Account, topUp.To, topUp.Amount],
        ["Handkassa", topUp.Wallet, 2500],
      );
      assert.equal(topUp.Wallet, entries.find((r) => r.Kind === "wallet").ID);
      const counts = entries.filter((r) => r.Kind === "count");
      assert.deepEqual(
        Object.fromEntries(counts.map((r) => [r.Data.Phase, r.Data.Amount])),
        {
          Anfang: 400,
          Zwischenstand: 3000,
          Ende: 3400,
        },
      );
      // The 25 EUR delivery preceded the opening count: 34 EUR closing less 4 EUR opening.
      await page
        .getByText(/Counted takings\s+(?:€\s*)?30,00/)
        .waitFor();
    }
  }
  await nav("Veranstaltungen");
  await page.locator('[data-space="' + pooledEvent.ID + '"]').click();
  await page.locator('article .tabs [data-page="Geldtaschen"]').click();
  {
    const dialog = page.getByRole("dialog");
    for (const [name, value] of [
      ["Count opening balance", "20,50"],
      ["Count closing balance", "82,75"],
    ]) {
      await page.getByRole("button", { name, exact: true }).click();
      assert.equal(await dialog.getByLabel("Count scope").inputValue(), "all");
      assert.equal(
        await dialog.getByLabel("Wallet", { exact: true }).isVisible(),
        false,
      );
      await dialog.getByLabel("Counted amount in EUR").fill(value);
      await dialog
        .getByRole("button", { name: "Save", exact: true })
        .click();
      await dialog.waitFor({ state: "hidden" });
    }
    await page.getByRole("button", { name: "Post remaining income" }).click();
    await dialog.getByRole("button", { name: /Book new income of/ }).click();
    await dialog.waitFor({ state: "hidden" });
    const state = await api("online?event=" + pooledEvent.ID, {});
    assert.equal(
      state.entries.find((r) => r.ID === "settlement-total").Data.Amount,
      6225,
    );
  }
  for (const key of [
    "Spenden",
    "Dokumente",
    "Perioden",
    "Verwaltung",
    "Feuerwehrkonten",
    "Backup",
    "Benutzer",
    "Audit-Log",
    "Systemstatus",
  ]) {
    await nav(key);
    if (key === "Feuerwehrkonten") {
      await page
        .getByRole("button", { name: "Create account", exact: true })
        .click();
      const editor = page.getByRole("dialog", { name: "Create bank account or cash box" });
      await editor
        .getByLabel("Account name")
        .fill("Übungskonto " + event.ID.slice(0, 8));
      // Kept out of any fiscal year here, so the year's balances stay as the other views expect.
      await editor.getByLabel("Fiscal year").selectOption("");
      await editor.getByLabel("Opening balance in EUR (optional)").waitFor();
      await editor.locator("button:not([type=button])").click();
      await editor.waitFor({ state: "hidden" });
      await page
        .getByRole("heading", { name: "Übungskonto " + event.ID.slice(0, 8) })
        .waitFor();
    }
    if (key === "Dokumente") {
      await page.locator("#proof-sheet iframe, #proof-note:not([hidden])").first().waitFor();
      await check("Documents");
      // The templates have their own page; the library fills the template being edited.
      await page.getByRole("button", { name: "Manage templates" }).click();
      await page.locator('[data-template="guest_poster_letter_or_a4"]').click();
      await page.getByRole("button", { name: "Take from library" }).click();
      const editor = page.getByRole("dialog");
      await editor.getByLabel("Template version").selectOption("standard-5");
      await check("Template library", editor);
      await editor.getByRole("button", { name: "Use template" }).click();
      await editor.waitFor({ state: "hidden" });
      await page.locator("#proof-sheet iframe").waitFor();
      await check("Templates");
      await page.getByRole("button", { name: "Back to documents" }).click();
      await page.locator("#proof-sheet iframe, #proof-note:not([hidden])").first().waitFor();
    }
    if (key === "Systemstatus")
      await page.getByRole("heading", { name: "PostgreSQL" }).waitFor();
    if (key === "Audit-Log") await page.locator(".ops-pages").waitFor();
    if (key === "Backup") await page.locator('[data-backup="new"]').waitFor();
    if (key === "Benutzer")
      await page.getByRole("heading", { name: "User accounts" }).waitFor();
    await check(key);
    if (key === "Benutzer") {
      await page.locator("[data-account-id]").first().click();
      await check("Account actions", page.getByRole("dialog"));
      await page.keyboard.press("Escape");
    }
    const dialogs =
      key === "Backup"
        ? ["Back up now", "Restore"]
        : key === "Benutzer"
          ? [
              "Create user",
              "Edit account",
              "Reset password",
              "Revoke sessions",
              "Disable account",
            ]
          : [];
    for (const name of dialogs) {
      if (key === "Benutzer" && name !== "Create user")
        await page.locator("[data-account-id]").first().click();
      await page.getByRole("button", { name, exact: true }).click();
      // The menu of an account is a dialog too: its form is what counts here.
      const dialog = page.getByRole("dialog");
      await dialog.locator("form").first().waitFor();
      await check(name, dialog);
      await page.keyboard.press("Escape");
    }
    if (key === "Backup" || key === "Benutzer") {
      const tabs = page.locator(
        key === "Backup" ? "[data-backup-tab]" : "[data-account-tab]",
      );
      for (let i = 1; i < (await tabs.count()); i++) {
        const tab = tabs.nth(i);
        const name = await tab.innerText();
        await tab.click();
        await check(name);
      }
    }
  }
  await page.locator("#fiscal-switch summary").click();
  await page.locator('#fiscal-switch [data-fiscal=""]').click();
  await page.getByRole("button", { name: "Open unassigned workspaces" }).waitFor();
  await page.getByRole("button", { name: "Assign fiscal year" }).waitFor();
  await check("Fiscal years");
  await page.getByRole("button", { name: "Create fiscal year" }).click();
  await check("Create fiscal year", page.getByRole("dialog"));
  assert.deepEqual(failures, []);
  console.log(
    "PASS action spacing across " +
      views +
      " views and dialogs at 390 and 1440 pixels.",
  );
} finally {
  await browser.close();
}
