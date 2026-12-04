import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { jsPDF } from "jspdf";
import { onlineClient, practiceEvent } from "./local-api.mjs";
import { countID } from "../web/domain.js";
const day = "2701-05-02";
const uploader = await onlineClient();
const peer = await onlineClient();
const event = await practiceEvent(uploader, "Receipt file exercise", day);
const send = (client, data, status) => client("online?event=" + event.ID, data, status);
const doc = new jsPDF();
doc.text("Reine Testrechnung", 10, 15);
const bytes = Buffer.from(doc.output("arraybuffer")),
  digest = createHash("sha256").update(bytes).digest("hex");
const rec = (Seq, Kind, Data, Target = randomUUID()) => ({
  ID: randomUUID(),
  Seq,
  Kind,
  Target,
  Base: 0,
  Data: { Date: day, Label: "Übungsbeleg", ...Data },
});
const payment = rec(1, "expense", { Amount: 900 });
const meta = rec(2, "attachment", {
  Reference: payment.Target,
  Filename: "uebung.pdf",
  Fields: { sha256: digest, size: String(bytes.length) },
});
const body = rec(
  3,
  "attachment-file",
  {
    Reference: meta.Target,
    File: bytes.toString("base64"),
    Fields: { ...meta.Data.Fields, revision: "1" },
  },
  await countID("file", meta.Target, "1"),
);
await send(uploader, { Ops: [payment, meta] });
let out = await send(peer, {});
assert.equal(out.entries.find((r) => r.ID === meta.Target).Data.File, "");
await send(uploader, { Action: "Abschluss" }, 422);
const altered = Buffer.from(bytes);
altered[altered.length - 1] ^= 1;
await send(uploader, { Ops: [{ ...body, Data: { ...body.Data, File: altered.toString("base64") } }] }, 422);
await send(
  uploader,
  {
    Ops: [
      {
        ...body,
        Data: {
          ...body.Data,
          File: Buffer.concat([bytes, Buffer.from("x")]).toString("base64"),
        },
      },
    ],
  },
  422,
);
await send(
  uploader,
  {
    Ops: [
      {
        ...body,
        Data: {
          ...body.Data,
          Fields: { ...body.Data.Fields, sha256: "1".repeat(64) },
        },
      },
    ],
  },
  422,
);
for (const result of await Promise.all([
  send(uploader, { Ops: [body] }),
  send(uploader, { Ops: [body] }),
]))
  assert.equal(result.last, 3);
out = await send(peer, {});
assert.equal(out.entries.filter((r) => r.Kind === "expense").length, 1);
assert.equal(out.entries.filter((r) => r.Kind === "attachment").length, 1);
assert.equal(
  out.entries.find((r) => r.ID === meta.Target).Data.File,
  body.Data.File,
);
assert.equal(createHash("sha256").update(Buffer.from(
  out.entries.find((r) => r.ID === meta.Target).Data.File, "base64")).digest("hex"), digest);
const metadata = {"X-Bonfire-Attachments": "metadata"};
const brief = await peer("online?event=" + event.ID, {}, 200, metadata);
const listed = brief.entries.find(r => r.ID === meta.Target);
assert.equal(listed.Data.File, "");
assert.equal(listed.Data.FileAvailable, true);
assert.equal(listed.Data.Fields.sha256, digest);
assert.ok(!JSON.stringify(brief).includes(body.Data.File));
const full = await peer("online?event=" + event.ID, {EvidenceSnapshot: true}, 200, metadata);
assert.equal(full.entries.find(r => r.ID === meta.Target).Data.File, body.Data.File);
const expected = new Map();
for (let index = 0; index < 2; index++) {
  const large = new jsPDF();
  large.setProperties({subject: String(index).repeat(512 * 1024)});
  large.text("Synthetic receipt " + index, 10, 15);
  const source = Buffer.from(large.output("arraybuffer"));
  const sha256 = createHash("sha256").update(source).digest("hex");
  const entry = rec(4 + index, "attachment", {
    Reference: payment.Target, Filename: "large-" + index + ".pdf", File: source.toString("base64"),
    Fields: {sha256, size: String(source.length)},
  });
  await send(uploader, {Ops: [entry], ReceiptOnly: true});
  expected.set(entry.Target, sha256);
}
const listing = await peer("online?event=" + event.ID, {}, 200, metadata);
assert.ok(Buffer.byteLength(JSON.stringify(listing)) - Buffer.byteLength(JSON.stringify(brief)) < 10000,
  "Two 512 KiB attachments should add only metadata to the ledger response");
const evidence = await peer("online?event=" + event.ID, {EvidenceSnapshot: true}, 200, metadata);
for (const [id, sha256] of expected) {
  const summary = listing.entries.find(r => r.ID === id).Data;
  assert.ok(summary.FileAvailable && !summary.File);
  assert.equal(summary.Fields.sha256, sha256);
  const file = Buffer.from(evidence.entries.find(r => r.ID === id).Data.File, "base64");
  assert.equal(createHash("sha256").update(file).digest("hex"), sha256);
}
console.log("PASS online attachment integrity, interrupted upload, retry and single financial posting");
