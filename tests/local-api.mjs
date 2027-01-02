import { randomInt, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { disposableURL, testPassword } from "./test-password.mjs";
import assert from "node:assert/strict";
const pass =
  testPassword();
const base = disposableURL(),
  basic = (u, p) => "Basic " + Buffer.from(u + ":" + p).toString("base64"),
  admin = basic("leitung", pass),
  auth = (d) => "Bearer " + d.device + "." + d.token;
async function api(path, token, body, status = 200) {
  const res = await fetch(base + "/api/" + path, {
    method: "POST",
    headers: { Authorization: token, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  assert.equal(res.status, status, text.slice(0, 160));
  return status === 200 ? JSON.parse(text) : null;
}

export { api, admin, auth, basic };

// The Compose project of the disposable stack BONFIRE_URL points at, for a
// test that also writes into its database: the project's app must publish
// that very port, so no other stack's database is written.
export function disposableProject() {
  const project = process.env.COMPOSE_PROJECT_NAME;
  assert.match(project || "", /^bonfire-/, "Set COMPOSE_PROJECT_NAME to the disposable stack's Compose project.");
  const published = execFileSync("docker", ["ps", "--filter", "label=com.docker.compose.project=" + project,
    "--filter", "label=com.docker.compose.service=app", "--format", "{{.Ports}}"], { encoding: "utf8" });
  // A host port is published by one container only, whichever loopback
  // name BONFIRE_URL uses for it.
  const port = new URL(base).port;
  assert.ok(published.split(/[\s,]+/).some((p) => /:(\d+)->/.exec(p)?.[1] === port),
    "COMPOSE_PROJECT_NAME (" + project + ") does not serve BONFIRE_URL (" + base + ").");
  return project;
}

// Runs SQL in that stack's database, as its owner, for what no request can bring about.
export function databaseOf(project) {
  const db = execFileSync("docker", ["ps", "-q", "--filter", "label=com.docker.compose.project=" + project, "--filter", "label=com.docker.compose.service=db"], { encoding: "utf8" }).trim();
  return (input) => execFileSync("docker", ["exec", "-i", db, "psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-U", "bonfire", "-d", "bonfire"], { input, encoding: "utf8" }).trim();
}

export async function onlineClient(authorization = admin) {
  const login = await fetch(base + "/api/login", { method: "POST", headers: { Authorization: authorization } });
  assert.equal(login.status, 200);
  const cookie = login.headers.getSetCookie()[0].split(";")[0];
  return async function call(route, body, status = 200, headers = {}) {
    const response = await fetch(base + "/api/" + route, {
      method: body === undefined ? "GET" : "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const value = await response.text();
    assert.equal(response.status, status, value.slice(0, 160));
    // An expected refusal gives its text, so a test can tell refusals apart.
    return status === 200 ? JSON.parse(value) : value;
  };
}

// A check of the books asked for by hand. It is refused while BONFIRE makes its
// own, as after an entry, which takes a moment.
export async function checkBooks(call) {
  for (let tries = 0; ; tries++)
    try {
      return await call("book-checks", {});
    } catch (error) {
      if (error.actual !== 409 || tries === 20) throw error;
      await new Promise((done) => setTimeout(done, 250));
    }
}

// Consecutive calendar years no fiscal year on the stack touches, in
// [low, high), so that a suite passes again on the same stack. The year before
// them is free as well: a new year takes over the accounts of the one it
// follows, which would be those of another run. The search starts at a random
// year and tries each start once.
export async function unusedYears(call, low, high, count = 1) {
  const taken = new Set();
  for (const y of await call("years"))
    for (let year = Number(y.Starts.slice(0, 4)); year <= Number(y.Ends.slice(0, 4)); year++) taken.add(year);
  const starts = high - low - count + 1, offset = randomInt(starts);
  for (let i = 0; i < starts; i++) {
    const first = low + ((offset + i) % starts);
    const run = Array.from({ length: count }, (_, k) => first + k);
    if (!taken.has(first - 1) && run.every((y) => !taken.has(y))) return run;
  }
  throw Error("No " + count + " unused fiscal years between " + low + " and " + high + ".");
}

// Waits for something the page under test does. If it never does, the run
// fails and tidies up, instead of standing still.
export async function within(promise, what, time = 15000) {
  let late;
  const given = new Promise((_, refuse) => (late = setTimeout(refuse, time, Error(what))));
  try {
    return await Promise.race([promise, given]);
  } finally {
    clearTimeout(late);
  }
}

export async function practiceEvent(call, name, day) {
  const year = await call("years", { Name: name, Starts: day, Ends: day });
  return call("events", { Name: name, Year: year.ID, Starts: day, Ends: day });
}

export async function auditFixture(day) {
  const call = await onlineClient();
  const name = "Audit fixture " + day;
  const years = await call("years");
  const year = years.find(y => y.Name === name) || await call("years", { Name: name, Starts: day, Ends: day });
  assert.equal(year.Starts, day);
  assert.equal(year.Ends, day);
  return call("events", { Name: "Audit event " + randomUUID(), Year: year.ID, Starts: day, Ends: day });
}

// Creates an account as the administration page does, signed in as the
// administrator that authorization names, with access to one workspace.
export async function createUser(authorization, { Name, Password, Role, Event, CurrentPassword }) {
  const proof = CurrentPassword ?? Buffer.from(authorization.replace(/^Basic /, ""), "base64").toString().replace(/^[^:]*:/, "");
  const call = await onlineClient(authorization);
  return call("admin/users", {
    Action: "create",
    Login: Name,
    Label: "",
    Role,
    Password,
    Reason: "Test account",
    CurrentPassword: proof,
    Events: Event ? [Event] : [],
  });
}
