// @ts-check
// A booking's receipts as pictures to print below its slip: every page of a
// PDF and every photo, without the white around it, as large as the place on
// the sheet allows and at most as large as it is. A till receipt much higher
// than wide would only be a thin line there: it is laid in columns side by
// side. While the PDF is made another tab may be in front, so nothing here
// waits for this window to be painted.

const inch = 25.4;
// Dots to an inch: as a page of a PDF is drawn, as its picture is printed, and
// as a photo counts, whose own size nobody knows.
const drawn = 250, fine = 300, photo = 96;
// A photo is worked on with this many dots at most.
const mostDots = 8e6;
// In millimetres: what stays white around a page, between two columns, and
// above and below them.
const edge = 3, gap = 4, rim = 2;

/** @typedef {{ width: number, height: number }} Room a place on the sheet, in millimetres */
/** @typedef {{ left: number, top: number, right: number, bottom: number }} Box part of a picture, in dots */

/** @param {number} width @param {number} height @returns {[HTMLCanvasElement, CanvasRenderingContext2D]} white, as paper is */
function sheet(width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const context = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = "high";
  return [canvas, context];
}

/**
 * The part of a picture inside its white margins, with a little of them left;
 * all of it where nothing stands on it.
 * @param {ImageData} picture @param {number} margin @returns {Box}
 */
function inside({ data, width, height }, margin) {
  /** @param {number} from @param {number} step @param {number} count */
  const blank = (from, step, count) => {
    for (let at = from * 4, left = count; left; at += step * 4, left--) if (data[at] < 245 || data[at + 1] < 245 || data[at + 2] < 245) return false;
    return true;
  };
  let top = 0, bottom = height, left = 0, right = width;
  while (top < bottom && blank(top * width, 1, width)) top++;
  if (top === bottom) return { left, top: 0, right, bottom };
  while (blank((bottom - 1) * width, 1, width)) bottom--;
  while (blank(top * width + left, width, bottom - top)) left++;
  while (blank(top * width + right - 1, width, bottom - top)) right--;
  return { left: Math.max(0, left - margin), top: Math.max(0, top - margin), right: Math.min(width, right + margin), bottom: Math.min(height, bottom + margin) };
}

/**
 * Into how many columns a page of this size goes: one, unless it is much higher
 * than wide, and no more than it takes to be as large as possible.
 * @param {number} width @param {number} height in millimetres @param {Room} room
 */
export function columnsOf(width, height, room) {
  if (height < 2.6 * width) return 1;
  /** @param {number} n */
  const scale = (n) => Math.min(1, (room.width - (n - 1) * gap) / (n * width), ((room.height - 2 * rim) * n) / height);
  let count = 2;
  while (scale(count + 1) > scale(count)) count++;
  return count;
}

/**
 * Where a page is cut into columns: at the calmest line near each share of its
 * height, which on a till receipt lies between two lines of text.
 * @param {ImageData} picture @param {Box} box @param {number} count
 */
function cuts({ data, width }, { left, top, right, bottom }, count) {
  const share = (bottom - top) / count, reach = Math.floor(share / 10), rows = [top];
  /** @param {number} row */
  const unrest = (row) => {
    let sum = 0;
    for (let at = (row * width + left) * 4, end = (row * width + right - 1) * 4; at < end; at += 4) sum += Math.abs(data[at + 1] - data[at + 5]);
    return sum;
  };
  for (let i = 1; i < count; i++) {
    const middle = Math.round(top + i * share);
    let row = middle, least = unrest(middle);
    for (let away = 1; away <= reach && least; away++)
      for (const near of [middle - away, middle + away]) {
        const sum = unrest(near);
        if (sum < least) [row, least] = [near, sum];
      }
    rows.push(row);
  }
  return [...rows, bottom];
}

/**
 * A page as it is printed.
 * @param {HTMLCanvasElement} page @param {number} dots how many of its dots make an inch @param {Room} room
 */
function printed(page, dots, room) {
  const context = /** @type {CanvasRenderingContext2D} */ (page.getContext("2d")), mm = dots / inch;
  const picture = context.getImageData(0, 0, page.width, page.height), box = inside(picture, Math.round(edge * mm));
  const wide = box.right - box.left, count = columnsOf(wide / mm, (box.bottom - box.top) / mm, room), rows = cuts(picture, box, count);
  const tall = Math.max(...rows.slice(1).map((row, i) => row - rows[i])), gaps = (count - 1) * gap, above = count > 1 ? rim : 0;
  // How much of its own size it is printed in.
  const scale = Math.min(1, (room.width - gaps) / ((count * wide) / mm), (room.height - 2 * above) / (tall / mm));
  const width = ((count * wide) / mm) * scale + gaps, height = (tall / mm) * scale + 2 * above;
  // No finer than the page was drawn.
  const target = Math.min(fine / inch, mm / scale), [canvas, on] = sheet(width * target, height * target);
  for (let i = 0; i < count; i++) {
    const at = i * ((wide / mm) * scale + gap) * target;
    on.drawImage(page, box.left, rows[i], wide, rows[i + 1] - rows[i], at, above * target, (wide / mm) * scale * target, ((rows[i + 1] - rows[i]) / mm) * scale * target);
    if (!i) continue;
    on.fillStyle = "#999";
    on.fillRect(at - (gap / 2) * target, 0, Math.max(1, target / 5), canvas.height);
  }
  // At once: a browser may keep a page behind another tab waiting for a file of it.
  const jpeg = canvas.toDataURL("image/jpeg", 0.85);
  canvas.width = 0;
  return { jpeg, width, height };
}

/** @param {Blob} file @param {Room} room */
async function photographed(file, room) {
  // Upright, as it is shown elsewhere; an older browser does not know the choice.
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => createImageBitmap(file));
  const share = Math.min(1, Math.sqrt(mostDots / (bitmap.width * bitmap.height))), [page, context] = sheet(bitmap.width * share, bitmap.height * share);
  context.drawImage(bitmap, 0, 0, page.width, page.height);
  bitmap.close();
  const one = printed(page, photo * share, room);
  // Safari keeps the memory of a canvas that is only let go.
  page.width = 0;
  return one;
}

/**
 * The pages of a receipt, null for what cannot be drawn: the rest of a file
 * that is damaged or asks for a password.
 * @param {Blob} file @param {Room} room @param {() => boolean} wanted asked before each page; the rest is left out once it says no
 * @returns {Promise<({ jpeg: string, width: number, height: number } | null)[]>} sizes in millimetres
 */
export async function receiptPages(file, room, wanted) {
  const pages = [], isPdf = file.type === "application/pdf", opener = isPdf && (await import("./pdf-preview.js"));
  try {
    if (!opener) return [await photographed(file, room)];
    const pdf = await opener.openPdf(file);
    try {
      for (let number = 1; number <= pdf.pages && wanted(); number++) {
        const { canvas, dots } = await pdf.print(number, drawn);
        pages.push(printed(canvas, dots, room));
        canvas.width = 0;
      }
    } finally {
      await pdf.close();
    }
  } catch (e) {
    // Nothing is wrong with a receipt when what reads it could not be loaded.
    if (e.unloaded) throw e;
    pages.push(null);
  }
  return pages;
}
