import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const script = resolve("ops/init.ps1");
const powershell = spawnSync("pwsh", ["-NoProfile", "-Command", "exit 0"], { timeout: 60000 }).status === 0;

// Runs ops/init.ps1 in a folder of its own and returns the lines of its .env.
async function init(t, lines) {
  const dir = await mkdtemp(join(tmpdir(), "bonfire-init-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, ".env");
  if (lines) await writeFile(path, lines.join("\n") + "\n");
  const run = async () => {
    const result = spawnSync("pwsh", ["-NoProfile", "-File", script], { cwd: dir, timeout: 60000, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    return (await readFile(path, "utf8")).split(/\r?\n/).filter(Boolean);
  };
  const first = await run();
  // A second run finds nothing left to do.
  assert.deepEqual(await run(), first);
  return first;
}

test("init.ps1 creates the three credentials under their names", { skip: !powershell && "needs PowerShell" }, async (t) => {
  const lines = await init(t);
  assert.deepEqual(
    lines.map((line) => line.replace(/=[0-9A-F]{48}$/, "=secret")),
    ["BONFIRE_ADMIN_PASSWORD=secret", "BONFIRE_DB_OWNER_PASSWORD=secret", "BONFIRE_DB_PASSWORD=secret"],
  );
  assert.equal(new Set(lines).size, 3);
});

test("init.ps1 carries a file with the old names over and keeps its values", { skip: !powershell && "needs PowerShell" }, async (t) => {
  assert.deepEqual(
    await init(t, [
      "BONFIRE_ADMIN_PASSWORD=first",
      "BONFIRE_DB_PASSWORD=owner",
      "BONFIRE_RUNTIME_PASSWORD=runtime",
      "BONFIRE_PORT=8200",
      "BONFIRE_PASSKEY_ORIGIN=https://kassa.example.invalid",
      "BONFIRE_TZ=Europe/Berlin",
      "BONFIRE_S3_USE_HTTP=true",
      "# BONFIRE_DB_PASSWORD=a comment stays",
      "bonfire_port=another name",
      "BONFIRE_PORTAL=another name",
    ]),
    [
      "BONFIRE_ADMIN_PASSWORD=first",
      "BONFIRE_DB_OWNER_PASSWORD=owner",
      "BONFIRE_DB_PASSWORD=runtime",
      "BONFIRE_HTTP_PORT=8200",
      "BONFIRE_WEBAUTHN_ORIGIN=https://kassa.example.invalid",
      "BONFIRE_TIMEZONE=Europe/Berlin",
      "BONFIRE_S3_USE_SSL=false",
      "# BONFIRE_DB_PASSWORD=a comment stays",
      "bonfire_port=another name",
      "BONFIRE_PORTAL=another name",
    ],
  );
});

test("init.ps1 reads the forms Compose reads", { skip: !powershell && "needs PowerShell" }, async (t) => {
  assert.deepEqual(
    await init(t, [
      "export BONFIRE_DB_PASSWORD = owner",
      "  BONFIRE_RUNTIME_PASSWORD: runtime",
      "BONFIRE_S3_USE_HTTP = 'true' # local endpoint",
    ]),
    ["export BONFIRE_DB_OWNER_PASSWORD = owner", "  BONFIRE_DB_PASSWORD: runtime", "BONFIRE_S3_USE_SSL=false"],
  );
});

test("init.ps1 keeps TLS for every value but the exact true", { skip: !powershell && "needs PowerShell" }, async (t) => {
  for (const value of ["TRUE", "true#x", ""]) {
    const lines = await init(t, ["BONFIRE_DB_OWNER_PASSWORD=owner", "BONFIRE_DB_PASSWORD=runtime", "BONFIRE_S3_USE_HTTP=" + value]);
    assert.deepEqual(lines, ["BONFIRE_DB_OWNER_PASSWORD=owner", "BONFIRE_DB_PASSWORD=runtime", "BONFIRE_S3_USE_SSL=true"], value);
  }
});

test("init.ps1 adds a runtime password to a file that only has the owner's", { skip: !powershell && "needs PowerShell" }, async (t) => {
  const lines = await init(t, ["BONFIRE_ADMIN_PASSWORD=first", "BONFIRE_DB_PASSWORD=owner"]);
  assert.deepEqual(lines.slice(0, 2), ["BONFIRE_ADMIN_PASSWORD=first", "BONFIRE_DB_OWNER_PASSWORD=owner"]);
  assert.match(lines[2], /^BONFIRE_DB_PASSWORD=[0-9A-F]{48}$/);
  assert.equal(lines.length, 3);
});

test("init.ps1 leaves a file with the current names as it is", { skip: !powershell && "needs PowerShell" }, async (t) => {
  const current = ["BONFIRE_ADMIN_PASSWORD=first", "BONFIRE_DB_OWNER_PASSWORD=owner", "BONFIRE_DB_PASSWORD=runtime", "BONFIRE_HTTP_PORT=8200"];
  assert.deepEqual(await init(t, current), current);
});
