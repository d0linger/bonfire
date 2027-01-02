import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { strFromU8, unzipSync } from "fflate";
import { recordBooking } from "./booking-list.mjs";
import { chromium } from "./english-browser.mjs";
import { jsPDF } from "jspdf";
import { admin, onlineClient, createUser } from "./local-api.mjs";
import { openPage, openSidebar } from "./navigation.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

const origin = disposableURL(), day = "2851-05-02", call = await onlineClient();
const years = await call("years");
const year = years.find(y => y.Starts === day) || await call("years", {Name: "Evidence practice", Starts: day, Ends: day});
const ledger = (await call("events?year=" + year.ID)).find(e => e.General);
const source = Buffer.from("Synthetic journal " + randomUUID());
const hash = createHash("sha256").update(source).digest("hex");
const id = "import:" + hash + ":0-C7", caption = "Exercise " + randomUUID();
const op = (Kind, Target, Data) => ({ ID: randomUUID(), Kind, Target, Base: 0, Data: { Date: day, Label: "Test fixture", ...Data } });
const contributor = op("contact", randomUUID(), {Label: "Contributor " + randomUUID(), Fields: {birth: "1985-06-09"}});
const imported = op("income", id, {Label: caption, Contact: contributor.Target, Amount: 1500, Reference: "source:" + hash, Note: "Checked the source", Fields: {sheet: "Practice", cell: "C7", original: "15.00"}});
const other = op("income", randomUUID(), {Amount: 1500});
// An expense without a document: the list offers a quick filter for it.
const bare = op("expense", randomUUID(), {Amount: 700});
const document = new jsPDF();
document.text("Synthetic booking evidence", 10, 15);
const pdf = Buffer.from(document.output("arraybuffer"));
const receipt = (label, parent) => op("attachment", randomUUID(), {
  Label: label, Filename: label + ".pdf", Reference: parent, File: pdf.toString("base64"),
});
const one = receipt("First receipt", id), two = receipt("Second receipt", id), unrelated = receipt("Unrelated receipt", other.Target);
const path = "online?event=" + ledger.ID;
await call(path, {Ops: [
  op("import-source", "source:" + hash, {Reference: hash, Filename: "synthetic.xlsx", Status: "D1", File: source.toString("base64")}),
  contributor, imported, other, bare, one, two, unrelated,
]}, 200, {"X-Bonfire-Donor":"true"});
const reader = "reader-" + randomUUID(), password = randomUUID();
await createUser(admin, {Name: reader, Password: password, Role:"Read", Event:ledger.ID});
const browser = await chromium.launch({executablePath: process.env.BONFIRE_BROWSER});
const corrected = caption + " revised";
const btn = (host, name) => host.getByRole("button", {name, exact:true});
try {
  for (const [width, user, secret] of [[1440, "leitung", testPassword()], [390, reader, password]]) {
    const page = await browser.newPage({viewport:{width,height:844},hasTouch:width===390});
    page.setDefaultTimeout(20000);
    if (width === 390) await page.addInitScript(() => Object.defineProperty(navigator, "pdfViewerEnabled", { get: () => false }));
    await page.goto(origin);
    await page.locator("#login [name=user]").fill(user);
    await page.locator("#login [name=pass]").fill(secret);
    await page.locator("#login button:not([type=button])").click();
    await page.locator("#fiscal-switch").waitFor({state:"attached"});
    await openSidebar(page);
    await page.locator("#fiscal-switch summary").click();
    await Promise.all([
      page.waitForResponse(r => r.url().includes("/api/online?event=" + ledger.ID)),
      page.locator('[data-fiscal="' + year.ID + '"]').click(),
    ]);
    await page.waitForFunction(() => !window.document.querySelector('article[aria-busy=true]'));
    await page.getByRole("heading", {name:"Financial overview", exact:true}).waitFor();
    const go = async name => {
      await openPage(page, name);
      await page.waitForFunction(() => !window.document.querySelector('article[aria-busy=true]'));
    };
    await go("Cashbook");
    await page.locator("#filter [name=filter]").fill(caption);
    await page.locator(".chips .chip").waitFor();
    const row = page.locator('[data-booking-detail="' + id + '"]');
    // A booking with a receipt carries a paperclip, named for screen readers.
    assert.equal(await page.locator(".journal tbody tr").filter({ has: row }).locator(".doc-mark").innerText(), "With a document");
    // The quick filter for the expense without a document stays offered under the search.
    assert.deepEqual(await page.locator(".presets .preset").allInnerTexts(), ["Expenses without a document"]);
    // On a phone the booking's row, the filter, the menu, a chip and a preset are 44 pixels tall.
    if (width === 390)
      for (const target of [page.locator(".journal tbody tr").filter({ has: row }), page.locator(".filter-toggle"), page.locator(".list-actions .menu summary"), page.locator(".chips .chip").first(), page.locator(".presets .preset").first()])
        assert.ok((await target.boundingBox()).height >= 44, await target.innerText());
    await row.click();
    const dialog = page.getByRole("dialog", {name:"Booking details"});
    await dialog.getByText("Practice · C7").waitFor();
    await dialog.getByText(contributor.Data.Label, {exact:true}).waitFor();
    assert.equal(await dialog.getByText("1985-06-09").count(),0);
    assert.equal(await dialog.getByText("Checked the source").count(),1);
    assert.equal(await dialog.getByRole("link", {name:"Open receipt"}).count(),2);
    assert.equal(await dialog.getByText("Unrelated receipt.pdf").count(),0);
    const open = dialog.getByRole("link", {name:"Open receipt"}).first();
    assert.equal(await open.getAttribute("target"), "_blank");
    const url = new URL(await open.getAttribute("href"), origin);
    const opening = page.context().waitForEvent("response", res => res.url() === url.href);
    await open.click();
    assert.equal((await opening).status(),200);
    // A phone's browser that shows no PDF itself has it above the details.
    if (width === 390) await page.getByRole("dialog",{name:"First receipt.pdf"}).getByRole("button",{name:"Close"}).click();
    for (const tab of page.context().pages()) if (tab !== page) await tab.close();
    await page.bringToFront();
    const response = await page.request.get(url.href);
    assert.equal(response.status(),200);
    assert.equal(response.headers()["content-type"],"application/pdf");
    assert.deepEqual(await response.body(), pdf);
    const downloadURL = new URL("/api/attachment", origin);
    for (const key of ["event", "file", "revision"]) downloadURL.searchParams.set(key, url.searchParams.get(key));
    const attachment = await page.request.get(downloadURL.href);
    assert.equal(attachment.status(), 200);
    assert.deepEqual(await attachment.body(), pdf);
    assert.equal(attachment.headers()["content-disposition"].split(";")[0], "attachment");
    downloadURL.searchParams.set("revision", "2");
    assert.equal((await page.request.get(downloadURL.href)).status(), 404);
    downloadURL.searchParams.delete("revision");
    assert.equal((await page.request.get(downloadURL.href)).status(), 400);
    assert.equal((await page.request.get(url.href + "&download=1")).headers()["content-disposition"].split(";")[0],"attachment");
    url.searchParams.set("file", unrelated.Target);
    assert.equal((await page.request.get(url.href)).status(),404);
    // Whoever keeps the books attaches a receipt from the details; a reader cannot.
    assert.equal(await dialog.getByRole("button",{name:"Attach receipt"}).count(), user === reader ? 0 : 1);
    if (user === reader) {
      assert.equal(await dialog.getByText("synthetic.xlsx").count(),0);
      const blocked = await page.request.post(origin + "/api/" + path, {data:{Ops:[{...imported,ID:randomUUID(),Base:2}]}});
      assert.equal(blocked.status(),403);
      url.searchParams.set("event",randomUUID());
      assert.equal((await page.request.get(url.href)).status(),403);
      downloadURL.searchParams.set("revision", "1");
      downloadURL.searchParams.set("event", url.searchParams.get("event"));
      assert.equal((await page.request.get(downloadURL.href)).status(),403);
    }
    await btn(dialog,"Back to entries").click();
    assert.equal(await row.evaluate(el => el === el.ownerDocument.activeElement),true);
    await go("Documents");
    await go("Cashbook");
    assert.equal(await page.locator("#filter [name=filter]").inputValue(),caption);
    assert.equal(await row.evaluate(el => el === el.ownerDocument.activeElement),true);
    const edit = row.locator("xpath=ancestor::tr").getByRole("button",{name:"Edit",exact:true});
    if (user === reader) {
      assert.equal(await edit.count(),0);
      await row.click();
      await dialog.getByText("Description confirmed").waitFor();
      assert.equal(await dialog.getByText("History", { exact: true }).count(), 0);
    } else {
      await edit.click();
      const form = page.locator("#record");
      await form.getByText("Practice · C7").waitFor();
      // The imported booking has no payment method, and its correction shows none.
      assert.equal(await form.locator("[name=Method] option:checked").innerText(), "Not specified");
      await form.locator('[name=Label]').fill(corrected);
      await form.locator('[name=Note]').fill("Description confirmed");
      await btn(form,"Save correction").click();
      await btn(page,corrected).waitFor();
      // Who keeps the books reads what the booking was, and why it was corrected, the latest first. The import's own
      // note stands with the evidence of the import.
      await btn(page,corrected).click();
      const steps = dialog.locator(".booking-history > li");
      await steps.first().waitFor();
      assert.deepEqual(await steps.evaluateAll((list) => list.map((step) => step.innerText.replace(/\s+/g, " ").replace(/^(\S+) · \d+ \w+ \d{4}, \d\d:\d\d /, "$1: "))), [
        "leitung: Description before " + caption + " → now " + corrected + " Description confirmed",
        "leitung: Entered with € 15,00",
      ]);
      assert.equal(await dialog.getByText("Description confirmed").count(), 1);
      await btn(dialog,"Back to entries").click();
      const saved = (await call(path, {})).entries.filter(r => r.ID === id);
      assert.equal(saved.length,1);
      assert.equal(saved[0].Revision,2);
      assert.equal(saved[0].Data.Amount,1500);
      assert.deepEqual(saved[0].Data.Fields,imported.Data.Fields);
      assert.equal(saved[0].Data.Reference,imported.Data.Reference);
      assert.equal(saved[0].Data.ImportNote,"Checked the source");
      assert.equal(saved[0].Data.Method ?? "","");
      // A new booking can leave the payment method open as well.
      const unspecified = "Unspecified method " + randomUUID();
      await recordBooking(page);
      const entry = page.getByRole("dialog",{name:"Record transaction"});
      // Required fields carry a mark the form explains to screen readers; the name read out stays the label.
      await entry.getByText("Fields marked * are required.").waitFor({ state: "attached" });
      // The star is drawn, and its empty alternative text keeps it out of the field's name.
      assert.match(await entry.locator("label:has([name=amount]) .required-label").evaluate((el) => getComputedStyle(el, "::after").content), /^"\*"/);
      await entry.getByLabel("Amount in EUR", {exact:true}).waitFor();
      await entry.locator("[name=Label]").fill(unspecified);
      await entry.getByLabel("Date",{exact:true}).fill(day);
      await entry.locator("[name=amount]").fill("4,20");
      await entry.locator("[name=Method]").selectOption({label:"Not specified"});
      await btn(entry,"Save").click();
      await entry.waitFor({state:"hidden"});
      const recorded = (await call(path, {})).entries.find(r => r.Data.Label === unspecified);
      assert.equal(recorded.Kind,"income");
      assert.equal(recorded.Data.Amount,420);
      assert.equal(recorded.Data.Method ?? "","");
      await page.locator("#filter [name=filter]").fill(unspecified);
      await btn(page,unspecified).click();
      await btn(dialog,"Attach receipt").click();
      const attach = page.getByRole("dialog",{name:"Attach receipt"});
      await attach.locator("[name=file]").setInputFiles({name:"attached-receipt.pdf",mimeType:"application/pdf",buffer:pdf});
      assert.equal(await attach.locator("[name=Reference]:checked").inputValue(), recorded.ID);
      await btn(attach,"Save").click();
      await attach.waitFor({state:"hidden"});
      const attached = (await call(path, {})).entries.find(r => r.Kind === "attachment" && r.Data.Reference === recorded.ID);
      assert.equal(attached?.Data.Filename,"attached-receipt.pdf");
      await btn(page,unspecified).click();
      await dialog.getByText("attached-receipt.pdf").waitFor();
      await btn(dialog,"Back to entries").click();
      const organization = page.locator("#admin-navigation").getByRole("link", { name: "Organization", exact: true });
      if (!await organization.isVisible()) await page.locator("#admin-navigation summary").click();
      await organization.click();
      await page.getByRole("link", { name: "Data exchange", exact: true }).click();
      const exportPackage = btn(page, "Download review package");
      await exportPackage.waitFor();
      // The open workspace still predates a second cashier's confirmed booking.
      const later = op("income",randomUUID(),{Label:"Later receipt " + randomUUID(),Amount:723});
      await call(path,{Ops:[later]});
      const [download] = await Promise.all([page.waitForEvent("download",{timeout:60000}), exportPackage.click()]);
      const files = unzipSync(await readFile(await download.path()));
      assert.ok(strFromU8(files["technisch/Journal.csv"]).includes(later.Data.Label));
      const manifest = JSON.parse(strFromU8(files["manifest.json"]));
      assert.equal(manifest.workspace.id,ledger.ID);
      assert.ok(!Number.isNaN(Date.parse(manifest.stand)));
    }
    await page.close();
  }
  console.log("PASS imported booking correction, filtered desktop and mobile details, exact evidence bytes, role and scope checks");
} finally {
  await browser.close();
}
