import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { chromium } from "./english-browser.mjs";
import { PDFArray, PDFDocument, PDFName, decodePDFRawStream } from "pdf-lib";
import { unzipSync, strFromU8 } from "fflate";
import { admin } from "./local-api.mjs";

// Assert text inside each generated format, including rows that used to expose
// persisted German status and category values from otherwise English profiles.
// The invoices are German letters in the fire brigade's layout.
const requiredText = [
  ["Rechnung", "Anzahl", "Gesamt", "Überweisung"], ["Rechnung", "Gesamt", "bar erhalten.", "Geldtasche: Börse Blau", "Offener Betrag: EUR 60,00"],
  ["Anonymous", "Collection"], ["Juice"], ["Bread"],
  ["DRINK", "FOOD", "Juice", "Bread"], ["Yours sincerely"], ["Denomination", "Opening"],
  ["Receipts", "Not assigned to a bar"], ["Difference", "Pending"], ["Payment method", "Cash"],
];

const streamText = (stream) => Buffer.from(decodePDFRawStream(stream).decode()).toString("latin1");
// Text in an embedded font is stored as glyph numbers; the font's ToUnicode
// map turns them back into letters.
function unicodeMaps(document, page) {
  const maps = new Map();
  const fonts = page.node.Resources()?.lookup(PDFName.of("Font"));
  for (const [name, ref] of fonts?.entries() || []) {
    const cmap = document.context.lookup(document.context.lookup(ref).get(PDFName.of("ToUnicode")));
    if (!cmap) continue;
    const text = streamText(cmap), map = new Map();
    const letters = (hex) => String.fromCharCode(...hex.match(/.{4}/g).map((part) => parseInt(part, 16)));
    for (const [, block] of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g))
      for (const [, code, unicode] of block.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g))
        map.set(code.toLowerCase(), letters(unicode));
    for (const [, block] of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g))
      for (const [, from, to, start] of block.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g))
        for (let code = parseInt(from, 16); code <= parseInt(to, 16); code++)
          map.set(code.toString(16).padStart(from.length, "0"), String.fromCharCode(parseInt(start, 16) + code - parseInt(from, 16)));
    maps.set(name.asString(), map);
  }
  return maps;
}
function pdfContent(document) {
  return document.getPages().flatMap(page => {
    const contents = page.node.Contents();
    const streams = contents instanceof PDFArray
      ? contents.asArray().map(ref => document.context.lookup(ref))
      : [contents];
    const maps = unicodeMaps(document, page);
    return streams.map(stream => {
      const text = streamText(stream);
      let font;
      const decoded = [];
      for (const [, name, hex] of text.matchAll(/(\/[^\s/]+)\s+[\d.]+\s+Tf|<([0-9a-fA-F]+)>\s*Tj/g)) {
        if (name) font = maps.get(name);
        else if (font) decoded.push(hex.toLowerCase().match(/.{4}/g).map((code) => font.get(code) || "").join(""));
      }
      return text + "\n" + decoded.join("\n");
    });
  }).join("\n");
}

const url = new URL(process.env.BONFIRE_URL);
assert.equal(url.hostname, "127.0.0.1");
assert.ok(url.port && url.port !== "8137");
const browser = await chromium.launch({executablePath: process.env.BONFIRE_BROWSER});
try {
  const context = await browser.newContext();
  const signIn = await context.newPage();
  const scripts = new Set();
  signIn.on("request", r => scripts.add(new URL(r.url()).pathname));
  await signIn.goto(url.origin);
  await signIn.locator("#login").waitFor();
  assert.ok(scripts.has("/app.js"), "Fresh sign-in must load the application");
  assert.ok(!scripts.has("/export.js"), "Fresh sign-in fetched document export tools");
  await signIn.close();
  const post = async (path, data, headers = {}) => {
    const result = await context.request.post(url.origin + "/api/" + path, {data, headers});
    assert.equal(result.status(), 200, path + ": " + (await result.text()).slice(0, 120));
    return result.json();
  };
  await post("login", undefined, {Authorization: admin});
  const day = "2411-05-04";
  const year = await post("years", {Name:"Exportprüfung", Starts:day, Ends:day});
  const event = await post("events", {Year:year.ID, Name:"Fiktives Frühlingsfest", Starts:day, Ends:day});
  const path = "online?event=" + event.ID;
  const entry = (Kind, Label, fields = {}) => ({
    Kind, Target:randomUUID(), ID:randomUUID(), Data:{Label, Date:day, ...fields},
  });
  const wallet = entry("wallet","Börse Blau");
  const claim = entry("sponsorship","Übungsbanner",{Amount:10000});
  const payment = entry("payment","Teilzahlung",{Amount:4000, Method:"Bar", Reference:claim.Target, Wallet:wallet.Target});
  const donation = entry("donation","Übungsspende",{Amount:550, Method:"Bar", Wallet:wallet.Target, Status:"Anonym"});
  // A thank-you letter needs a donor to address, the receipt above stays anonymous.
  const donor = entry("contact","Erika Beispiel " + randomUUID().slice(0,8),{Address:"Probeweg 7\n1111 Probeort"});
  const gift = entry("donation","Festspende",{Amount:2000, Method:"Bar", Wallet:wallet.Target, Contact:donor.Target});
  const prices = ["Getränk","Essen"].map(Category => entry("price",Category === "Essen" ? "Bread" : "Juice",{
    Category,Unit:"Portion",Status:"Freigegeben",Amount:250,
  }));
  const before = await post(path,{Ops:[wallet,claim,payment,donation,donor,gift,...prices]});
  const output = "test-results/online-exports";
  await mkdir(output,{recursive:true});
  for (let i=0; i<11; i++) {
    const profileContext = await browser.newContext({storageState:{cookies:await context.cookies(),origins:[]}});
    const page = await profileContext.newPage();
    const imports = new Set();
    page.on("request", r => imports.add(new URL(r.url()).pathname));
    await page.goto(url.origin);
    await page.locator("#fiscal-switch summary").click();
    await page.locator('[data-fiscal="' + year.ID + '"]').click();
    await page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
    await page.locator('nav [data-page="Veranstaltungen"]').click();
    await page.locator('[data-space="' + event.ID + '"]').click();
    await page.locator('.tabs [data-page="Dokumente"]').click();
    // The document on the page and the choices that lead to each of the eleven templates.
    const [doc, choices = {}] = [
      ["invoice",{sponsorship:claim.Target, method:"transfer"}], ["invoice",{sponsorship:claim.Target, method:"cash"}],
      ["receipt",{donation:donation.Target, receiptForm:"lfk"}], ["drinks"], ["food"], ["guests"], ["letter",{recipients:gift.Target}],
      ["count"], ["statement"], ["reconciliation"], ["journal"],
    ][i];
    const form = page.locator("#documents");
    await form.locator(".doc-tile",{has:page.locator('[name="doc"][value="' + doc + '"]')}).click();
    for (const [name,value] of Object.entries(choices)) {
      if (name === "recipients") await form.locator('#doc-fields [name="recipients"][value="' + value + '"]').check();
      else await form.locator('#doc-fields [name="' + name + '"]').selectOption(value);
    }
    await page.locator("#proof-sheet iframe").waitFor();
    for (const format of ["PDF","DOCX"]) {
      const download = page.waitForEvent("download",{timeout:15000});
      await form.locator('[data-act="docDownload"][data-format="' + format + '"]').click();
      const file = await download.catch(async err => {throw new Error("T"+(i+1)+" "+format+": "+await page.locator("#notice").innerText(),{cause:err});});
      assert.ok(imports.has("/export.js"), "Generating a document must load the export tools");
      const bytes = await readFile(await file.path());
      await page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
      if (format === "PDF") {
        const pdf = await PDFDocument.load(bytes);
        // The guest price list is A4 like the others unless Letter is chosen.
        const [width,height] = {2:[148,105],10:[297,210]}[i] || [210,297];
        for (const sheet of pdf.getPages()) {
          assert.equal(Math.round(sheet.getWidth()*25.4/72),width);
          assert.equal(Math.round(sheet.getHeight()*25.4/72),height);
        }
        assert.ok(pdf.getPageCount() > 0);
        const contents = pdfContent(pdf);
        for (const label of requiredText[i]) assert.ok(contents.includes(label), "Missing PDF label: " + label);
      } else {
        const xml = strFromU8(unzipSync(bytes)["word/document.xml"]);
        assert.match(xml, /<w:body>/);
        for (const label of requiredText[i]) assert.ok(xml.includes(label), "Missing Word label: " + label);
        if (i === 0) assert.match(xml,/Übungsbanner/);
        if (i === 1) assert.match(xml,/40,00/);
      }
      await writeFile(output + "/T" + (i+1) + "." + format.toLowerCase(),bytes);
    }
    await profileContext.close();
  }
  const after = await post(path,{});
  assert.equal(after.last,before.last);
  assert.equal(after.nextNumber,before.nextNumber);
  console.log("PASS Text in all 11 PDF and DOCX profiles, page formats, partial payment amounts, and journal integrity.");
} finally {
  await browser.close();
}
