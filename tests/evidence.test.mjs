import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  attachmentNameFits,
  evidenceMime,
  evidenceName,
  fileAvailable,
} from "../web/evidence.js";

// Same vectors as the server's TestEvidenceFilenameMatchesDetectedType.
test("receipt names match the server", async () => {
  const vectors = JSON.parse(
    await readFile(new URL("./evidence-name-vectors.json", import.meta.url)),
  );
  assert.ok(vectors.length >= 10);
  for (const { name, kind, want } of vectors)
    assert.equal(evidenceName(name, kind), want, JSON.stringify(name));
});

test("receipt type ignores line breaks the server accepts", () => {
  const pdf = btoa("%PDF-1.7\n%%EOF");
  const jpeg = btoa("\xff\xd8\xff\xe0rest");
  const png = btoa("\x89PNG\r\n\x1a\nrest");
  for (const [file, mime] of [
    [pdf, "application/pdf"],
    ["\r\n" + pdf, "application/pdf"],
    [pdf.slice(0, 3) + "\n" + pdf.slice(3), "application/pdf"],
    [jpeg, "image/jpeg"],
    ["\n" + jpeg, "image/jpeg"],
    [png, "image/png"],
    ["not base64!", "image/png"],
  ])
    assert.equal(evidenceMime(file), mime, JSON.stringify(file));
});

test("an issued document has a file to open once both of its files are there", () => {
  for (const [data, there] of [
    [{ FileAvailable: true }, true],
    [{ File: "x" }, true],
    [{ PDF: "x", DOCX: "y" }, true],
    [{ PDF: "x" }, false],
    [{ DOCX: "y" }, false],
    [{ FileAvailable: false }, false],
    [{}, false],
  ])
    assert.equal(fileAvailable(data), there, JSON.stringify(data));
});

// Same vectors as the server's TestAttachmentNameLimitMatchesBrowser.
test("attachment names are limited like on the server", async () => {
  const vectors = JSON.parse(
    await readFile(new URL("./attachment-name-vectors.json", import.meta.url)),
  );
  assert.ok(vectors.length >= 5);
  for (const { name, fits } of vectors)
    assert.equal(
      attachmentNameFits(name),
      fits,
      `${[...name].length} characters`,
    );
});
