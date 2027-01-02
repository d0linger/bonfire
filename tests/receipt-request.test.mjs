// What goes out to ask for a receipt: the message in both languages, and the address in its link.
import assert from "node:assert/strict";
import test from "node:test";
import { cameTask, linkAddress, requestMessage } from "../web/receipt-request.js";

const made = { Secret: "ab".repeat(16), Address: "https://books.example.org", From: "Example fire brigade", Title: "Fuel · pump", Partner: "Brunner", Day: "2041-06-14", Until: "2041-07-05" };

test("the message names the receipt as the books do, its link and its end, and nothing else", () => {
  assert.equal(requestMessage(made, "https://books.example.org", "en"),
    "We still need the receipt for “Fuel · pump” (Brunner, 14/06/2041). Please open this link, take a photo of it and send it: no account is needed. The link works until 5 July 2041.\n\n" +
    "https://books.example.org/beleg#" + made.Secret + "\n\nExample fire brigade");
  const german = requestMessage(made, "https://books.example.org", "de");
  assert.match(german, /^Uns fehlt noch der Beleg für „Fuel · pump“ \(Brunner, 14\.06\.2041\)\. .* Der Link gilt bis 5\. Juli 2041\.\n\n/);
});
test("without a name for the shop or the organization their place closes", () => {
  const message = requestMessage({ ...made, Partner: "", From: "" }, "https://books.example.org", "en");
  assert.match(message, /“Fuel · pump” \(14\/06\/2041\)\./);
  assert.ok(message.endsWith("#" + made.Secret));
});
test("the link has the address of the page, unless the one BONFIRE was set up for reaches further", () => {
  const set = "https://books.example.org";
  for (const [here, other, address, outside] of [
    ["https://books.example.org", set, "https://books.example.org", true],
    // Another public address than the one set up opens it just as well.
    ["https://second.example.com", set, "https://second.example.com", true],
    ["http://127.0.0.1:8137", set, set, true],
    ["http://192.168.0.20:8137", set, set, true],
    ["http://server:8137", set, set, true],
    ["http://bonfire.local", "http://localhost:8137", "http://bonfire.local", false],
    ["http://localhost:8137", "http://10.0.0.4:8137", "http://10.0.0.4:8137", false],
    ["http://[fd00::1]:8137", "", "http://[fd00::1]:8137", false],
    ["http://172.20.0.3", "http://172.20.0.4", "http://172.20.0.3", false],
    ["http://172.32.0.3", "", "http://172.32.0.3", true],
    ["http://127.0.0.1:8137", "http://localhost:8137", "http://127.0.0.1:8137", false],
    ["http://[fd12:3456::7]:8137", "http://[fe80::7]:8137", "http://[fd12:3456::7]:8137", false],
    ["http://192.168.1.5:8137", "https://[2001:db8::7]", "https://[2001:db8::7]", true],
    ["http://192.168.1.5:8137", "http://[::ffff:127.0.0.1]:8137", "http://192.168.1.5:8137", false],
  ]) assert.deepEqual(linkAddress(here, other), { address, outside }, here + " beside " + (other || "none"));
});
test("the overview counts what has arrived", () => {
  assert.equal(cameTask(0), null);
  assert.deepEqual([cameTask(1)[0], cameTask(3)[0]], ["1 requested receipt has arrived", "3 requested receipts have arrived"]);
});
