import assert from "node:assert/strict";
import { chromium, firefox, webkit } from "./english-browser.mjs";
import AxeBuilder from "@axe-core/playwright";
import { createServer } from "node:https";
import { request } from "node:http";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import sharp from "sharp";
import { admin, auditFixture } from "./local-api.mjs";

const url = new URL(process.env.BONFIRE_URL);
assert.equal(url.hostname, "127.0.0.1");
assert.ok(url.port && url.port !== "8137", "Use a disposable test stack");
const engines = { chromium, firefox, webkit };
const engine = process.env.BONFIRE_ENGINE || "chromium";
assert.ok(Object.hasOwn(engines, engine), "Unsupported browser engine");
await auditFixture({ chromium: "2746-05-02", firefox: "2746-05-03", webkit: "2746-05-04" }[engine]);
// All engines exercise Secure session cookies over a real TLS connection.
const proxy = createServer({
  key: await readFile(join(process.env.RUNNER_TEMP, "browser.key")),
  cert: await readFile(join(process.env.RUNNER_TEMP, "browser.crt")),
}, (incoming, outgoing) => {
  const upstream = request({
    hostname: "127.0.0.1", port: url.port, path: incoming.url,
    method: incoming.method, headers: incoming.headers,
  }, response => {
    outgoing.writeHead(response.statusCode, response.headers);
    response.pipe(outgoing);
  });
  upstream.on("error", () => outgoing.destroy());
  incoming.pipe(upstream);
});
await new Promise(resolve => proxy.listen(0, "127.0.0.1", resolve));
const origin = "https://127.0.0.1:" + proxy.address().port;
let browser;
try {
  browser = await engines[engine].launch({ executablePath: process.env.BONFIRE_BROWSER });
  for (const colorScheme of ["light","dark"]) {
    const context = await browser.newContext({
      ignoreHTTPSErrors: true, colorScheme, viewport: colorScheme === "dark" ? {width:390,height:844} : {width:1440,height:900},
    });
    const page = await context.newPage();
    for (const path of ["/", "/beleg", "/word-renderer.html"]) {
      const response = await page.request.get(origin + path);
      assert.equal(response.status(),200);
      const policy = new Map(response.headers()["content-security-policy"].split(";").map(directive => {
        const [name,...sources] = directive.trim().split(/\s+/);
        return [name,sources];
      }));
      assert.deepEqual(policy.get("script-src"),["'self'"]);
      assert.deepEqual(policy.get("object-src"),["'none'"]);
      assert.deepEqual(policy.get("base-uri"),["'none'"]);
      assert.deepEqual(policy.get("frame-ancestors"),[path === "/word-renderer.html" ? "'self'" : "'none'"]);
      assert.equal(response.headers()["x-content-type-options"],"nosniff");
    }
    await page.goto(origin);
    await page.locator("#login").waitFor();
    async function audit(view) {
      const report = await new AxeBuilder({page}).withTags(["wcag2a","wcag2aa","wcag21a","wcag21aa"]).analyze();
      assert.deepEqual(report.violations.map(v => ({id:v.id,targets:v.nodes.map(n=>n.target)})),[],engine+" "+colorScheme+" "+view);
    }
    await audit("login");
    await page.locator('#login [name=user]').fill("leitung");
    await page.locator('#login [name=pass]').fill(Buffer.from(admin.slice(6),"base64").toString().slice("leitung:".length));
    await page.locator('#login button').click();
    await page.locator('#fiscal-switch').waitFor({state:"attached"});
    await audit("workspace");
    async function openNavigation() {
      if (!(await page.locator("nav").isVisible())) await page.locator("#menu-toggle").click();
    }
    await openNavigation();
    await page.locator('nav [data-act="accountSecurity"]').click();
    await page.locator('[data-personal="password"]').click();
    await page.getByRole("dialog").getByLabel("Current password").waitFor();
    await audit("password change dialog");
    await page.keyboard.press("Escape");
    await openNavigation();
    const administration = page.locator("#admin-navigation");
    if ((await administration.getAttribute("open")) === null) await administration.locator("summary").click();
    await administration.locator('[data-page="Audit-Log"]').click();
    await page.locator("button[data-entry]").first().waitFor();
    await page.locator("button[data-entry]").first().click();
    await page.locator(".ops-detail:not([hidden])").waitFor();
    await audit("expanded audit event");
    await openNavigation();
    if ((await administration.getAttribute("open")) === null) await administration.locator("summary").click();
    await administration.locator('[data-page="Backup"]').click();
    await page.locator('[data-backup="new"]').first().click();
    const backupDialog = page.getByRole("dialog", { name: "Create backup" });
    await backupDialog.waitFor();
    await audit("backup creation dialog");
    await page.keyboard.press("Escape");
    await backupDialog.waitFor({ state: "hidden" });
    await page.reload();
    await page.locator('#fiscal-switch').waitFor({state:"attached"});
    assert.equal(await page.locator("#login").count(),0);
    await context.close();
  }
  // Each engine opens a receipt photo the way the program asks it to: one
  // taken with the phone turned is reduced upright, a small one stays as it
  // is, and a damaged one is refused.
  const context = await browser.newContext({ignoreHTTPSErrors:true, serviceWorkers:"block"});
  const page = await context.newPage();
  const program = await readFile(new URL("../web/photo.js", import.meta.url), "utf8");
  await page.route("**/photo-check.js", route => route.fulfill({contentType:"text/javascript", body:program}));
  await page.goto(origin);
  const photo = (width, height) => sharp(randomBytes(width*height*3), {raw:{width,height,channels:3}}).withMetadata({orientation:6}).jpeg({quality:95}).toBuffer();
  const large = await photo(1600,1200), small = await photo(400,300);
  assert.ok(large.length > 700_000 && small.length < 700_000, large.length+" "+small.length);
  const damaged = Buffer.concat([small.subarray(0,small.indexOf(Buffer.from([0xff,0xdb]))),Buffer.alloc(2000)]);
  const became = await page.evaluate(async photos => {
    const {fitPhoto} = await import("/photo-check.js"), out = [];
    for (const text of photos) {
      const {file,change} = await fitPhoto(new File([Uint8Array.from(atob(text), c => c.charCodeAt(0))], "photo.jpg", {type:"image/jpeg"}));
      const shown = change === "unreadable" ? null : await createImageBitmap(file, {imageOrientation:"from-image"});
      out.push([change, shown && shown.width+" x "+shown.height]);
      shown?.close();
    }
    return out;
  }, [large,small,damaged].map(bytes => bytes.toString("base64")));
  assert.deepEqual(became, [["reduced","1200 x 1600"],["","300 x 400"],["unreadable",null]], engine+" and receipt photos");
  await context.close();
  console.log("PASS accessibility, response policies, session persistence and receipt photos in "+engine);
} finally {
  try { await browser?.close(); } finally { proxy.close(); }
}
