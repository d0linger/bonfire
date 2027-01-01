// A document photographed page by page. The form's file field holds the photos
// in their order, each cut out along the edges of its paper where the person
// wants that; they are joined into one PDF as it is saved.
import { attachmentLimit, fitPhoto } from "./photo.js";
import { cropReceipt } from "./receipt-crop.js";
import { sameReceipt } from "./receipt-fields.js";
import { esc } from "./workplace.js";

const types = ".pdf,.jpg,.jpeg,.png,application/pdf,image/*";

const pages =
  '<div class="photo-pages" hidden><ol></ol><label class="file-button">Add a page<input type="file" data-add-pages accept="' + types + '" multiple></label></div>';

// Shown only where there is a camera in hand.
const camera =
  '<label class="file-button take-photo">Take a photo<input type="file" data-add-pages data-take-photo accept="image/*" capture="environment"></label>';
// stored: the name of the file a corrected document keeps unless another one is chosen.
export const documentField = (stored) =>
  (stored == null ? camera : "") + '<label>PDF, JPEG or PNG<input type="file" name="file" accept="' + types + '" multiple' + (stored == null ? " required>" : ">" +
  '<small><span>The stored file stays unless another one is chosen:</span> <strong translate="no">' + esc(stored) + "</strong></small>") + "</label>" + pages;

// What an incoming invoice has filled in is said below it (invoice-fields.js).
export const invoiceNote = '<div class="from-invoice" role="status" hidden></div>';
/** The receipt of a booking being entered: photographed, chosen or pasted. @param {string} [note] what is said below it */
export const receiptField = (note = "") =>
  '<fieldset class="receipt-field"><legend>Receipt (optional)</legend><div class="receipt-ways">' +
  camera +
  '<label class="file-button">Choose a file<input type="file" name="file" accept="' + types + '" multiple></label>' +
  '<span class="muted paste-hint">or paste a picture</span></div>' + pages +
  '<div class="photo-size" hidden><p role="status"></p><label><input type="checkbox" name="fullPhoto"> Keep full resolution, for a receipt that is hard to read</label></div>' + note + "</fieldset>";

// Whether a change of the file field comes from here, not from someone who picks a file in it.
let putting = false;
/** Files chosen for an input, as if picked by hand. */
export function putFiles(input, files) {
  const chosen = new DataTransfer();
  for (const file of files) chosen.items.add(file);
  input.files = chosen.files;
  putting = true;
  try {
    input.dispatchEvent(new Event("change", { bubbles: true }));
  } finally {
    putting = false;
  }
}

// The same after the page list was used: what picks by hand is a change to
// the entry too, which keeps its draft.
function changePages(input, files) {
  putFiles(input, files);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * Offers to cut the receipts out of photos just added to a form's file field, one after the other.
 * @param {HTMLInputElement} input @param {File[]} photos
 * @param {(cut: File) => unknown} [replaces] told before a cut one takes its photo's place
 */
export async function offerCuts(input, photos, replaces = () => {}) {
  for (const photo of photos) {
    // None once it was taken out again, or the entry is closed or being saved.
    const place = () => (input.isConnected && !input.form.inert ? [...input.files].indexOf(photo) : -1);
    const cut = await cropReceipt(photo, input.closest("dialog"), { act: "Crop", wanted: () => place() >= 0 });
    if (!cut || place() < 0) continue;
    sameReceipt(photo, cut);
    await replaces(cut);
    if (place() >= 0) changePages(input, [...input.files].map((file) => (file === photo ? cut : file)));
  }
}

const same = (a, b) => a.length === b.length && a.every((file, i) => file === b[i]);
// The last documents joined, usual and in full resolution: the form says how
// large one is before it is saved. They go with the form.
let joined = [];
document.addEventListener("close", () => (joined = []), true);
/**
 * The chosen files as the one that is stored, with what became of it: a single
 * file as fitPhoto gives it, several photos "joined" into a PDF.
 */
export function fitDocument(files, full = false) {
  if (files.length < 2) return fitPhoto(files[0], full);
  let known = joined.find((x) => x.full === full && same(x.files, files));
  if (!known) {
    known = { files, full, result: join(files, full) };
    const entry = known;
    joined = [entry, ...joined.filter((x) => same(x.files, files))];
    // One that failed, as without a connection, is tried again the next time.
    entry.result.catch(() => (joined = joined.filter((x) => x !== entry)));
  }
  return known.result;
}
async function join(files, full) {
  const { joinedPDF } = await import("./export.js").catch(() => {
    throw Error("The server cannot be reached. Check the connection and try again.");
  });
  // In their usual size; where that is too much together, each in its share of
  // the limit, less what the PDF itself takes.
  for (const limit of [attachmentLimit, Math.floor(attachmentLimit / files.length) - 2000]) {
    const pages = [];
    for (const [i, file] of files.entries()) {
      const fitted = await fitPhoto(file, full, { limit, page: true });
      const bytes = new Uint8Array(await fitted.file.arrayBuffer());
      const pdf = bytes[0] === 0x25 && bytes[1] === 0x50;
      if (pdf) throw Error("Only photos are joined into one document. Attach a PDF on its own.");
      if (fitted.change === "unreadable" || (bytes[0] !== 0xff && bytes[0] !== 0x89))
        throw Error("Page " + (i + 1) + " cannot be read as a photo. Remove it or take it again.");
      pages.push(bytes);
    }
    const pdf = await joinedPDF(pages);
    if (pdf.length <= attachmentLimit)
      return { file: new File([pdf], files[0].name.replace(/\.[^./\\]*$/, "") + ".pdf", { type: "application/pdf" }), change: "joined" };
  }
  throw Error("These pages do not fit into one document of 4 MiB. Attach them as two documents.");
}

const photo = (file) => file.type.startsWith("image/") || /\.(jpe?g|png)$/i.test(file.name);
// A page's small picture is kept while the pages change places.
const thumbs = new WeakMap();
function thumb(file) {
  let img = thumbs.get(file);
  if (!img) {
    img = document.createElement("img");
    img.alt = "";
    img.onload = img.onerror = () => URL.revokeObjectURL(img.src);
    img.src = URL.createObjectURL(file);
    thumbs.set(file, img);
  }
  return img;
}

/** Shows the pages chosen, and the way to add one once the first is a photo. */
export function showPages(form) {
  const box = form.querySelector(".photo-pages"), files = [...form.elements.file.files];
  box.hidden = !files.length || (files.length === 1 && !photo(files[0]));
  const button = (what, i, name, text) =>
    '<button type="button" class="secondary" data-page-' + what + '="' + i + '" aria-label="' + esc(name) + '">' + text + "</button>";
  const list = box.querySelector("ol");
  // Where the receipt is optional, a single file shows too, and can be taken out again.
  const optional = !form.elements.file.required;
  if (optional) box.hidden = !files.length;
  // A receipt taken along to a type that keeps the field folded away stays in view.
  if (optional && files.length) box.closest("details")?.setAttribute("open", "");
  // Nothing is joined to a PDF, by the camera either.
  for (const add of form.querySelectorAll("[data-add-pages]")) add.closest("label").hidden = files.length === 1 && !photo(files[0]);
  if (files.length === 1 && optional)
    list.innerHTML = '<li><span class="page-no" translate="no">' + esc(files[0].name) + "</span>" + button("remove", 0, "Remove the receipt", "Remove") + "</li>";
  else list.innerHTML = files.length < 2 ? "" : files.map((_, i) =>
    '<li><span class="page-no">' + esc("Page " + (i + 1)) + "</span>" +
    (i ? button("up", i, "Move page " + (i + 1) + " forward", "Forward") : "") +
    button("remove", i, "Remove page " + (i + 1), "Remove") + "</li>").join("");
  [...list.children].forEach((li, i) => photo(files[i]) && li.prepend(thumb(files[i])));
}

// Adds what was photographed, chosen or pasted to the pages there are.
function addPages(input, files) {
  changePages(input, [...input.files, ...files]);
  void offerCuts(input, files);
}
document.addEventListener("change", (event) => {
  const add = event.target;
  if (!putting && add.name === "file" && add.form?.querySelector(".photo-pages")) void offerCuts(add, [...add.files]);
  if (!add.matches?.("[data-add-pages]") || !add.files.length) return;
  const files = [...add.files];
  // Emptied, so the same photo can be chosen again.
  add.value = "";
  addPages(add.form.elements.file, files);
});
// A picture on the clipboard, as from an e-mail or a screenshot, is added too.
// Cells copied from a spreadsheet bring one along with their text: that is typed.
document.addEventListener("paste", (event) => {
  const form = event.target.closest?.("dialog")?.querySelector("form:has(.photo-pages)"), files = [...(event.clipboardData?.files || [])];
  if (!form || form.inert || !files.length || event.clipboardData.types.includes("text/plain")) return;
  // Nothing is joined to a PDF.
  if (form.querySelector(".photo-pages [data-add-pages]").closest("label").hidden) return;
  event.preventDefault();
  addPages(form.elements.file, files);
});
document.addEventListener("click", (event) => {
  const b = event.target.closest?.("[data-page-up],[data-page-remove]");
  if (!b) return;
  const form = b.form, files = [...form.elements.file.files];
  if (b.dataset.pageUp) {
    const at = Number(b.dataset.pageUp);
    files.splice(at - 1, 0, ...files.splice(at, 1));
    changePages(form.elements.file, files);
    // The page moved keeps the focus, to go on moving it.
    (form.querySelector('[data-page-up="' + (at - 1) + '"]') || form.querySelector('[data-page-remove="' + (at - 1) + '"]'))?.focus();
  } else {
    files.splice(Number(b.dataset.pageRemove), 1);
    changePages(form.elements.file, files);
    // Only a PDF left: no page is added to it.
    const add = form.querySelector(".photo-pages [data-add-pages]");
    (add.closest("[hidden]") ? form.elements.file : add).focus();
  }
});
