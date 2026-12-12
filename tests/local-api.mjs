import { randomUUID } from "node:crypto";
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
    return status === 200 ? JSON.parse(value) : null;
  };
}

// Consecutive fiscal years no fiscal year on the stack starts in, from a
// random start in [low, high), so that a suite passes again on the same stack.
export async function unusedYears(call, low, high, count = 1) {
  const taken = new Set((await call("years")).map((y) => Number(y.Starts.slice(0, 4))));
  for (let attempt = 0; attempt < 1000; attempt++) {
    const first = low + Math.floor(Math.random() * (high - low - count + 1));
    const run = Array.from({ length: count }, (_, i) => first + i);
    if (run.every((y) => !taken.has(y))) return run;
  }
  throw Error("No " + count + " unused fiscal years between " + low + " and " + high + ".");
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
