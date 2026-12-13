// A receipt photo larger than the server takes is reduced in the browser to a
// JPEG of at most 2400 pixels on its long side, which keeps a receipt
// readable. The reduced picture is the one stored, fingerprinted and archived;
// the original stays on the device. A PDF, or a JPEG or PNG within the limit,
// is sent exactly as it is. Another picture the browser can open, such as a
// WebP screenshot, becomes a JPEG as well.
export const attachmentLimit = 4 << 20;

const pdf = [37, 80, 68, 70, 45];
const jpeg = [255, 216, 255];
const png = [137, 80, 78, 71, 13, 10, 26, 10];
const starts = (bytes, mark) => mark.every((n, i) => bytes[i] === n);
// Smaller steps only when a picture does not fit at the first one.
const steps = [
  [2400, 0.85],
  [2000, 0.8],
  [1600, 0.75],
];

// What became of the file: "reduced" when it was over the limit, "converted"
// when a picture within it was stored as a JPEG, "" when it is kept as chosen.
export async function fitPhoto(file) {
  const kept = { file, change: "" };
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (starts(head, pdf)) return kept;
  const known = starts(head, jpeg) || starts(head, png);
  if (known ? file.size <= attachmentLimit : !file.type.startsWith("image/")) return kept;
  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    // Not a picture this browser can open: the usual check refuses it.
    return kept;
  }
  try {
    for (const [edge, quality] of steps) {
      const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext("2d");
      // A transparent PNG keeps a white background, as on paper.
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", quality));
      if (blob && blob.size <= attachmentLimit) {
        const name = file.name.replace(/\.[^./\\]*$/, "") + ".jpg";
        return { file: new File([blob], name, { type: "image/jpeg" }), change: file.size > attachmentLimit ? "reduced" : "converted" };
      }
    }
  } finally {
    bitmap.close();
  }
  return kept;
}
