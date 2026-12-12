import assert from "node:assert/strict";
import sharp from "sharp";
import { chromium } from "./english-browser.mjs";
import { admin, onlineClient } from "./local-api.mjs";

// The picture behind the sign-in card: the built-in line drawing by default,
// an administrator's own picture, or none, for each theme.
const call = await onlineClient();
const url = new URL(process.env.BONFIRE_URL);
assert.ok(["localhost", "127.0.0.1"].includes(url.hostname) && url.port !== "8137");
const password = Buffer.from(admin.slice(6), "base64").toString().slice("leitung:".length);
assert.deepEqual(await call("appearance"), {
  light: { choice: "linie", url: "/backdrops/linie-light.webp" },
  dark: { choice: "linie", url: "/backdrops/linie-dark.webp" },
});
for (const name of ["linie-light", "linie-dark", "flaechig-light", "flaechig-dark"]) {
  const response = await fetch(new URL("/backdrops/" + name + ".webp", url));
  assert.equal(response.status, 200, name);
  assert.equal(response.headers.get("content-type"), "image/webp", name);
}
// Synthetic pictures only: a gradient that fills a screen and one too small.
const gradient = (width, height) =>
  sharp(Buffer.from(Array.from({ length: width * height * 3 }, (_, i) => (i % 3 === 2 ? 180 : Math.floor((i / 3) % width / width * 160)))), {
    raw: { width, height, channels: 3 },
  })
    .png()
    .toBuffer();
const picture = await gradient(1600, 900);
const small = await gradient(640, 360);

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
try {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, colorScheme: "light" });
  const page = await context.newPage();
  const problems = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    if (/Content Security Policy|Refused to/i.test(message.text())) problems.push(message.text());
  });
  const backdrop = () => page.evaluate(() => {
    const style = getComputedStyle(document.body, "::before");
    return { image: style.backgroundImage, display: style.display };
  });
  const theme = async (value) => {
    // The switch steps through light, dark and the system's setting.
    const toggle = page.locator("#theme-mode");
    for (let step = 0; step < 3 && (await page.evaluate(() => document.documentElement.dataset.theme)) !== value; step++)
      await toggle.click();
    await page.waitForFunction((v) => document.documentElement.dataset.theme === v, value);
  };

  // The picture the page shows before its own script runs: the stylesheet in
  // the head names the chosen one before the first paint, so a reload never
  // shows the built-in drawing first. The script is held until it is read.
  const backdropBeforeScript = async (load) => {
    let release;
    const held = new Promise((resolve) => (release = resolve));
    await page.route("**/app.js", async (route) => {
      await held;
      await route.continue();
    });
    const loading = load();
    try {
      await page.waitForFunction(
        () =>
          document.readyState === "interactive" &&
          [...document.styleSheets].some((sheet) => sheet.href?.endsWith("/api/appearance/style")),
      );
      return await page.evaluate(() => ({
        image: getComputedStyle(document.body, "::before").backgroundImage,
        started: document.documentElement.style.getPropertyValue("--backdrop-light") !== "",
      }));
    } finally {
      release();
      await loading;
      await page.unroute("**/app.js");
    }
  };

  const first = await backdropBeforeScript(() => page.goto(url.href));
  assert.equal(first.started, false, "The application script ran before the picture was read.");
  assert.match(first.image, /\/backdrops\/linie-light\.webp"\)$/);
  await page.locator("#login").waitFor();
  assert.match((await backdrop()).image, /\/backdrops\/linie-light\.webp"\)$/);
  await theme("dark");
  assert.match((await backdrop()).image, /\/backdrops\/linie-dark\.webp"\)$/);
  await theme("light");

  await page.locator("#login [name=user]").fill("leitung");
  await page.locator("#login [name=pass]").fill(password);
  await page.locator("#login button").click();
  const group = page.locator("#admin-navigation");
  await group.locator("summary").click();
  await group.getByRole("button", { name: "Appearance", exact: true }).click();
  const view = page.locator("article .admin-console").first();
  await view.getByRole("heading", { name: "Appearance", exact: true, level: 1 }).waitFor();
  await view.getByText("Everyone who opens the sign-in page sees this picture", { exact: false }).waitFor();
  const panel = (name) => view.locator(".ap-theme").filter({ has: page.getByRole("heading", { name, exact: true }) });
  const light = panel("Light mode");
  const dark = panel("Dark mode");
  assert.equal(await light.getByRole("radio", { name: "Line drawing" }).isChecked(), true);

  // A picture too small for a screen is refused before it is sent.
  await light.locator("input[type=file]").setInputFiles({ name: "small.png", mimeType: "image/png", buffer: small });
  assert.equal(await light.getByRole("radio", { name: "Picture of your own" }).isChecked(), true);
  await light.getByRole("button", { name: "Save", exact: true }).click();
  await view.getByText("Use a picture of at least 960 × 540 pixels once reduced to 2560 pixels wide.", { exact: true }).waitFor();
  assert.equal((await call("appearance")).light.choice, "linie");
  // The refused form keeps its choice for another attempt.
  assert.equal(await light.getByRole("radio", { name: "Picture of your own" }).isChecked(), true);
  // So is one taller than the server takes once it is reduced.
  await light.locator("input[type=file]").setInputFiles({ name: "tall.png", mimeType: "image/png", buffer: await gradient(960, 4200) });
  await light.getByRole("button", { name: "Save", exact: true }).click();
  await view.getByText("Use a picture of at most 4096 pixels high once reduced to 2560 pixels wide.", { exact: true }).waitFor();
  assert.equal((await call("appearance")).light.choice, "linie");

  // The other panel stays open while one saves, and its choice survives that
  // save, also when it is saved in between and the first answer comes last.
  let sent, release;
  const reached = new Promise((done) => (sent = done));
  const held = new Promise((done) => (release = done));
  await page.route("**/api/admin/appearance", async (route) => {
    const response = await route.fetch();
    sent();
    await held;
    await route.fulfill({ response });
  }, { times: 1 });
  await dark.getByRole("radio", { name: "No picture" }).check();
  await light.locator("input[type=file]").setInputFiles({ name: "synthetic.png", mimeType: "image/png", buffer: picture });
  await light.getByRole("button", { name: "Save", exact: true }).click();
  // The saved panel stays as it was sent until its answer arrives.
  await light.locator("input[type=file]:disabled").waitFor();
  assert.equal(await light.getByRole("radio", { name: "No picture" }).isDisabled(), true);
  await reached;
  await dark.getByRole("button", { name: "Save", exact: true }).click();
  await dark.locator(".ap-preview").getByText("No picture", { exact: true }).waitFor();
  release();
  // The light panel showed a built-in picture before: its preview names the
  // uploaded file once the held answer has arrived.
  await light.locator('.ap-preview img[src^="/api/appearance/file/"]').waitFor();
  await view.getByText("Saved. The sign-in page shows the new picture.", { exact: true }).waitFor();
  // The keyboard stays in the panel saved last: the late answer leaves it there.
  await page.waitForFunction(() => document.activeElement?.matches('[data-ap-form="dark"] button.primary'));
  assert.equal(await dark.getByRole("radio", { name: "No picture" }).isChecked(), true);
  assert.equal(await dark.locator(".ap-preview img").count(), 0);
  // The late answer for the light theme left the dark one as saved after it.
  assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue("--backdrop-dark")), "none");

  const saved = await call("appearance");
  const shown = await page.evaluate(() => ["light", "dark"].map((theme) => document.documentElement.style.getPropertyValue("--backdrop-" + theme)));
  assert.deepEqual(shown, ['url("' + saved.light.url + '")', "none"]);
  assert.equal(saved.light.choice, "upload");
  assert.match(saved.light.url, /^\/api\/appearance\/file\/[0-9a-f]{64}$/);
  assert.deepEqual(saved.dark, { choice: "none" });
  assert.equal(await light.locator(".ap-preview img").getAttribute("src"), saved.light.url);
  // The browser stored the picture again as WebP, within the size limit.
  const file = await fetch(new URL(saved.light.url, url));
  const body = Buffer.from(await file.arrayBuffer());
  assert.equal(file.status, 200);
  assert.equal(file.headers.get("content-type"), "image/webp");
  assert.equal(file.headers.get("cache-control"), "public, max-age=31536000, immutable");
  assert.equal(file.headers.get("x-content-type-options"), "nosniff");
  const meta = await sharp(body).metadata();
  assert.deepEqual([meta.format, meta.width, meta.height], ["webp", 1600, 900]);
  assert.ok(body.length <= 1536 * 1024);
  const audit = await call("admin/audit?q=" + encodeURIComponent("Sign-in picture changed"));
  assert.ok(JSON.stringify(audit).includes("light · upload · "));

  // Only the width is limited: a tall picture keeps the width it has.
  await dark.locator("input[type=file]").setInputFiles({ name: "tall.png", mimeType: "image/png", buffer: await gradient(1000, 3000) });
  await dark.getByRole("button", { name: "Save", exact: true }).click();
  await dark.locator(".ap-preview img").waitFor();
  // The keyboard goes on at the saved panel's button.
  await page.waitForFunction(() => document.activeElement?.matches('[data-ap-form="dark"] button.primary'));
  const tall = await fetch(new URL((await call("appearance")).dark.url, url));
  const tallMeta = await sharp(Buffer.from(await tall.arrayBuffer())).metadata();
  assert.deepEqual([tallMeta.width, tallMeta.height], [1000, 3000]);
  await dark.getByRole("radio", { name: "No picture" }).check();
  await dark.getByRole("button", { name: "Save", exact: true }).click();
  await dark.locator(".ap-preview").getByText("No picture", { exact: true }).waitFor();

  // Appearance left and opened again while a save has not reached the server
  // yet waits for that save, and then shows what it saved.
  let holdSave = true, saveReached, releaseSave;
  const saveSent = new Promise((done) => (saveReached = done));
  const saveHeld = new Promise((done) => (releaseSave = done));
  await page.route("**/api/admin/appearance", async (route) => {
    if (!holdSave) return route.fallback();
    holdSave = false;
    saveReached();
    await saveHeld;
    await route.continue();
  });
  await dark.getByRole("radio", { name: "Flat drawing" }).check();
  await dark.getByRole("button", { name: "Save", exact: true }).click();
  await saveSent;
  const heading = view.getByRole("heading", { name: "Appearance", exact: true, level: 1 });
  if (!(await group.evaluate((details) => details.open))) await group.locator("summary").click();
  await group.getByRole("button", { name: "Audit log", exact: true }).click();
  await heading.waitFor({ state: "detached" });
  if (!(await group.evaluate((details) => details.open))) await group.locator("summary").click();
  await group.getByRole("button", { name: "Appearance", exact: true }).click();
  await view.getByText("Saving the picture…", { exact: true }).waitFor();
  assert.equal(await heading.count(), 0);
  releaseSave();
  await heading.waitFor();
  assert.equal(await dark.getByRole("radio", { name: "Flat drawing" }).isChecked(), true);
  assert.equal(await dark.locator(".ap-preview img").getAttribute("src"), "/backdrops/flaechig-dark.webp");
  const reopened = await page.evaluate(() => ["light", "dark"].map((theme) => document.documentElement.style.getPropertyValue("--backdrop-" + theme)));
  assert.deepEqual(reopened, ['url("' + saved.light.url + '")', 'url("/backdrops/flaechig-dark.webp")']);
  await page.unroute("**/api/admin/appearance");
  await dark.getByRole("radio", { name: "No picture" }).check();
  await dark.getByRole("button", { name: "Save", exact: true }).click();
  await dark.locator(".ap-preview").getByText("No picture", { exact: true }).waitFor();

  // Signed out, the sign-in page shows the new choices; phones leave the picture out.
  await context.clearCookies();
  const reloaded = await backdropBeforeScript(() => page.reload());
  assert.ok(reloaded.image.includes(saved.light.url) && !reloaded.started, "The built-in drawing showed before the chosen picture.");
  await page.locator("#login").waitFor();
  await page.waitForFunction((address) => getComputedStyle(document.body, "::before").backgroundImage.includes(address), saved.light.url);
  await theme("dark");
  assert.equal((await backdrop()).image, "none");
  await theme("light");
  // A narrow window on a computer keeps the picture; a phone leaves it out.
  await page.setViewportSize({ width: 740, height: 900 });
  assert.notEqual((await backdrop()).display, "none");
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal((await backdrop()).display, "none");
  assert.deepEqual(problems, []);
} finally {
  await browser.close();
  // Each theme is reset on its own, and a failed reset must not hide the test's own error;
  // the check below still fails the run when a reset did not take.
  for (const theme of ["light", "dark"])
    await call("admin/appearance", { theme, choice: "linie" }).catch((err) => console.error(`Reset of ${theme} failed: ${err.message}`));
}
const reset = await call("appearance");
assert.equal(reset.light.choice, "linie");
assert.equal(reset.dark.choice, "linie");
console.log("PASS sign-in pictures: built-in default, own picture re-encoded and served, no picture, public view");
