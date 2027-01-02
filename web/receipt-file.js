// @ts-check
// A receipt's file as it goes to the server: fitted, checked, and with a small
// picture for the lists. The sheet that collects receipts sends it
// (receipt-outbox.js), and the page behind a link that asks for one
// (receipt-link.js).
import { attachmentNameFits } from "./evidence.js";
import { b64 } from "./files.js";
import { attachmentLimit, fitPhoto, isReceiptFile } from "./photo.js";

// A small picture of a photo for the lists: its upper part, where a long till
// receipt names the shop. None for what the browser cannot draw.
/** @param {File} file */
async function smallPicture(file) {
  const bitmap = file.type.startsWith("image/") && (await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => null));
  if (!bitmap) return "";
  const canvas = Object.assign(document.createElement("canvas"), { width: 96, height: 128 }), pen = canvas.getContext("2d");
  pen.fillStyle = "#fff";
  pen.fillRect(0, 0, 96, 128);
  const scale = Math.max(96 / bitmap.width, 128 / bitmap.height);
  pen.imageSmoothingQuality = "high";
  pen.drawImage(bitmap, (96 - bitmap.width * scale) / 2, 0, bitmap.width * scale, bitmap.height * scale);
  bitmap.close();
  const blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.7));
  return blob ? b64(blob) : "";
}
// What no further try changes: the file itself is not one to keep.
const refusal = (/** @type {string} */ text) => Object.assign(Error(text), { final: true });
/** @param {File} file @returns {Promise<{ Name: string, File: string, Preview: string }>} */
export async function prepared(file) {
  const { file: fitted, change } = await fitPhoto(file);
  if (change === "unreadable") throw refusal("This photo cannot be read. Take it again or choose another file.");
  if (!fitted.size || fitted.size > attachmentLimit) throw refusal("Maximum file size is 4 MiB.");
  if (!(await isReceiptFile(fitted))) throw refusal("Attach a PDF, JPEG or PNG file of up to 4 MiB.");
  if (!attachmentNameFits(fitted.name)) throw refusal("The file name is too long (255 characters at most).");
  return { Name: fitted.name, File: await b64(fitted), Preview: await smallPicture(fitted) };
}
