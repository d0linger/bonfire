import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const script = resolve("ops/init.ps1");
// Only a machine without PowerShell skips these tests. One that has it and
// cannot start it fails the first of them.
const probe = spawnSync("pwsh", ["-NoProfile", "-Command", "exit 0"], { timeout: 60000, encoding: "utf8" });
const powershell = probe.error?.code !== "ENOENT";

// A folder of its own for ops/init.ps1, with the given lines as its .env.
async function folder(t, lines) {
  const dir = await mkdtemp(join(tmpdir(), "bonfire-init-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, ".env");
  if (lines) await writeFile(path, lines.join("\n") + "\n");
  return {
    run: () => spawnSync("pwsh", ["-NoProfile", "-File", script], { cwd: dir, timeout: 60000, encoding: "utf8" }),
    lines: async () => (await readFile(path, "utf8")).split(/\r?\n/).filter(Boolean),
  };
}

// Runs ops/init.ps1 and returns the lines of its .env.
async function init(t, lines) {
  const env = await folder(t, lines);
  const run = async () => {
    const result = env.run();
    assert.equal(result.status, 0, result.stderr);
    return env.lines();
  };
  const first = await run();
  // A second run finds nothing left to do.
  assert.deepEqual(await run(), first);
  return first;
}

test("PowerShell starts", { skip: !powershell && "needs PowerShell" }, () => {
  assert.equal(probe.error, undefined);
  assert.equal(probe.status, 0, probe.stderr);
});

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
  // As Compose reads them: a comment starts at a space and "#", a tab does not count; after a quoted value it needs neither.
  for (const [value, ssl] of [
    ["TRUE", "true"],
    ["true#x", "true"],
    ["true\t#x", "true"],
    ["true\t #x", "false"],
    ["", "true"],
    ['"true"#x', "false"],
  ]) {
    const lines = await init(t, ["BONFIRE_DB_OWNER_PASSWORD=owner", "BONFIRE_DB_PASSWORD=runtime", "BONFIRE_S3_USE_HTTP=" + value]);
    assert.deepEqual(lines, ["BONFIRE_DB_OWNER_PASSWORD=owner", "BONFIRE_DB_PASSWORD=runtime", "BONFIRE_S3_USE_SSL=" + ssl], value);
  }
});

test("init.ps1 stops at a file that computes a value from a setting it changes", { skip: !powershell && "needs PowerShell" }, async (t) => {
  for (const lines of [
    ["BONFIRE_RUNTIME_PASSWORD=runtime", "BONFIRE_DB_PASSWORD=${BONFIRE_RUNTIME_PASSWORD}-owner"],
    ["BONFIRE_DB_OWNER_PASSWORD=owner", "BONFIRE_DB_PASSWORD=runtime", "BONFIRE_S3_USE_HTTP=${USE_HTTP:-true}"],
    // The name a setting gets, or a password that is added, would change what such a value reads.
    ["BONFIRE_DB_PASSWORD=owner", "BONFIRE_RUNTIME_PASSWORD=${BONFIRE_DB_OWNER_PASSWORD:-runtime}"],
    ["BONFIRE_RUNTIME_PASSWORD=${BONFIRE_DB_OWNER_PASSWORD:-runtime}"],
    ["BONFIRE_DB_OWNER_PASSWORD=owner", "BONFIRE_DB_PASSWORD=runtime", "BONFIRE_PORT=8200", "MIRROR=${BONFIRE_HTTP_PORT:-9}"],
    ["BONFIRE_DB_OWNER_PASSWORD=owner", "MIRROR=${BONFIRE_DB_PASSWORD:-none}"],
  ]) {
    const env = await folder(t, lines);
    const result = env.run();
    assert.equal(result.status, 1, result.stdout);
    // PowerShell wraps the message at the width of its console, so one word of it is compared.
    assert.match(result.stderr, /README\.md/);
    assert.deepEqual(await env.lines(), lines);
  }
});

test("init.ps1 carries a file over that already names the owner's password", { skip: !powershell && "needs PowerShell" }, async (t) => {
  // The runtime password keeps its value.
  assert.deepEqual(await init(t, ["BONFIRE_DB_OWNER_PASSWORD=owner", "BONFIRE_RUNTIME_PASSWORD=runtime"]), [
    "BONFIRE_DB_OWNER_PASSWORD=owner",
    "BONFIRE_DB_PASSWORD=runtime",
  ]);
  // A reference to BONFIRE_DB_PASSWORD, which keeps its meaning here, is no obstacle to another rename.
  assert.deepEqual(
    await init(t, ["BONFIRE_DB_OWNER_PASSWORD=owner", "BONFIRE_DB_PASSWORD=runtime", "MIRROR=${BONFIRE_DB_PASSWORD}", "BONFIRE_PORT=8200"]),
    ["BONFIRE_DB_OWNER_PASSWORD=owner", "BONFIRE_DB_PASSWORD=runtime", "MIRROR=${BONFIRE_DB_PASSWORD}", "BONFIRE_HTTP_PORT=8200"],
  );
  // Nor is a reference to an old name that stays in place beside its new one.
  const beside = ["BONFIRE_DB_OWNER_PASSWORD=owner", "BONFIRE_DB_PASSWORD=runtime", "BONFIRE_PORT=8200", "BONFIRE_HTTP_PORT=8300", "MIRROR=${BONFIRE_PORT}"];
  assert.deepEqual(await init(t, [...beside, "BONFIRE_TZ=Europe/Berlin"]), [...beside, "BONFIRE_TIMEZONE=Europe/Berlin"]);
});

test("init.ps1 adds a runtime password to a file that only has the owner's", { skip: !powershell && "needs PowerShell" }, async (t) => {
  const lines = await init(t, ["BONFIRE_ADMIN_PASSWORD=first", "BONFIRE_DB_PASSWORD=owner"]);
  assert.deepEqual(lines.slice(0, 2), ["BONFIRE_ADMIN_PASSWORD=first", "BONFIRE_DB_OWNER_PASSWORD=owner"]);
  assert.match(lines[2], /^BONFIRE_DB_PASSWORD=[0-9A-F]{48}$/);
  assert.equal(lines.length, 3);
});

test("init.ps1 leaves a file with the current names as it is", { skip: !powershell && "needs PowerShell" }, async (t) => {
  const current = [
    "BONFIRE_ADMIN_PASSWORD=first",
    "BONFIRE_DB_OWNER_PASSWORD=owner",
    "BONFIRE_DB_PASSWORD=runtime",
    "BONFIRE_HTTP_PORT=8200",
    "MIRROR=${BONFIRE_DB_PASSWORD}",
    // An old name beside its new one is not read any more and does not take its place.
    "BONFIRE_PORT=8137",
    "BONFIRE_S3_USE_SSL=true",
    "BONFIRE_S3_USE_HTTP=true",
  ];
  assert.deepEqual(await init(t, current), current);
});
