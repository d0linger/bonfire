// Receipt evidence naming and type detection, kept identical to the server
// (booking_evidence.go evidenceFilename, attachment.go). Both sides are
// checked against tests/evidence-name-vectors.json.

const extensions = {
  "application/pdf": [".pdf"],
  "image/jpeg": [".jpg", ".jpeg"],
  "image/png": [".png"],
};
// Go's strings.TrimSpace set without the control characters, which are
// removed before trimming.
const space = "[ \u0085   -     　]+";
const edges = new RegExp("^" + space + "|" + space + "$", "g");
const utf8 = new TextEncoder();

// Whether the file of a receipt, or both files of an issued document, can be
// opened. The records say so and leave the files where they are; only the
// evidence package and an offline device hold them.
export function fileAvailable(data) {
  return Boolean(data.FileAvailable || data.File || (data.PDF && data.DOCX));
}

// The stored name is kept for recognition, but the extension always matches
// the detected type, so a chosen name cannot pick another handler. Like the
// server, the name is cut to 120 UTF-8 bytes at a character boundary.
export function evidenceName(name, mime) {
  const ext = extensions[mime] || [""];
  const cleaned = String(name || "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f/\\]/g, "")
    .replace(edges, "");
  let base = "";
  let bytes = 0;
  for (const char of cleaned) {
    bytes += utf8.encode(char).length;
    if (bytes > 120) break;
    base += char;
  }
  base ||= "Receipt";
  return ext.some((e) => e && base.toLowerCase().endsWith(e))
    ? base
    : base + ext[0];
}

// A supporting document's file name may have 255 characters, like on the
// server (attachment.go attachmentNameFits); checked before the upload is
// queued, so a refused name never blocks the offline outbox.
export function attachmentNameFits(name) {
  return [...String(name)].length <= 255;
}

// The server accepts base64 with line breaks (Go's decoder skips CR and LF),
// so detect the type from the decoded leading bytes, as the server does.
export function evidenceMime(file) {
  let head = "";
  try {
    head = atob(
      String(file)
        .replace(/[\r\n]/g, "")
        .slice(0, 12),
    );
  } catch {
    // Not valid base64: fall through to the default type.
  }
  if (head.startsWith("%PDF-")) return "application/pdf";
  if (head.startsWith("\xff\xd8\xff")) return "image/jpeg";
  return "image/png";
}
