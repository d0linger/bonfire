// @ts-check
// A receipt's photo is stored no larger than reading it needs, and without
// what a phone writes into it beside the picture, such as the place it was
// taken. A JPEG or PNG above 700 kB becomes a JPEG of at most 2400 pixels on
// its long side, unless that is no smaller or full resolution is asked for;
// another picture the browser can open, such as a WebP screenshot, becomes a
// JPEG as well. The stored picture is the one fingerprinted and archived. A
// PDF is sent as it is.
export const attachmentLimit = 4 << 20;
const ample = 700_000;

const pdf = [37, 80, 68, 70, 45];
const jpeg = [255, 216, 255];
const png = [137, 80, 78, 71, 13, 10, 26, 10];
/** @param {Uint8Array} bytes @param {number[]} mark */
const starts = (bytes, mark) => mark.every((n, i) => bytes[i] === n);
/** @param {Uint8Array} bytes @param {number} from @param {number} to */
const ascii = (bytes, from, to) => String.fromCharCode(...bytes.subarray(from, to));

/**
 * Whether a file is what the server takes as a receipt: a PDF, a JPEG or a PNG.
 * @param {Blob} file
 */
export async function isReceiptFile(file) {
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  return [pdf, jpeg, png].some((mark) => starts(head, mark));
}

// How far a phone's sensor stands from upright, as its Exif data say it: a
// number from 1 to 8 in their first directory.
/** @param {Uint8Array} exif the data alone, without marker and name */
function orientationIn(exif) {
  const tiff = new DataView(exif.buffer, exif.byteOffset, exif.byteLength);
  if (tiff.byteLength < 8) return 1;
  const little = tiff.getUint16(0) === 0x4949, directory = tiff.getUint32(4, little);
  if (directory + 2 > tiff.byteLength) return 1;
  for (let i = 0, count = tiff.getUint16(directory, little); i < count; i++) {
    const entry = directory + 2 + i * 12;
    if (entry + 12 > tiff.byteLength) return 1;
    if (tiff.getUint16(entry, little) === 0x0112) return tiff.getUint16(entry + 8, little);
  }
  return 1;
}
// Exif data that say how the picture stands, and nothing else: none for one
// that stands upright. In a JPEG they are a segment, in a PNG a chunk with
// its checksum.
/** @param {number} orientation */
const standing = (orientation) =>
  orientation > 1 && orientation < 9
    ? [0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0]
    : null;
/** @param {Uint8Array} exif @returns {Uint8Array[]} */
function orientationSegment(exif) {
  const data = standing(orientationIn(exif));
  return data ? [new Uint8Array([0xff, 0xe1, 0, 34, 69, 120, 105, 102, 0, 0, ...data])] : [];
}
/** @param {Uint8Array} exif @returns {Uint8Array[]} */
function orientationChunk(exif) {
  const data = standing(orientationIn(exif));
  if (!data) return [];
  const chunk = new Uint8Array([0, 0, 0, data.length, 101, 88, 73, 102, ...data, 0, 0, 0, 0]);
  let crc = -1;
  for (const byte of chunk.subarray(4, -4)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  new DataView(chunk.buffer).setUint32(chunk.length - 4, ~crc);
  return [chunk];
}

/** @param {Uint8Array} b */
function bareJPEG(b) {
  const parts = [b.subarray(0, 2)];
  let at = 2;
  while (at + 4 <= b.length) {
    const marker = b[at + 1];
    if (b[at] !== 0xff) return null;
    if (marker === 0xff) {
      at++;
      continue;
    }
    // What follows the end of the picture, such as a second one or a video, is left out.
    if (marker === 0xd9) break;
    const end = at + 2 + b[at + 2] * 256 + b[at + 3];
    if (marker < 0xc0 || (marker >= 0xd0 && marker <= 0xd8) || end < at + 4 || end > b.length) return null;
    const segment = b.subarray(at, end);
    if (marker === 0xe1 && ascii(segment, 4, 10) === "Exif\0\0") parts.push(...orientationSegment(segment.subarray(10)));
    // How dense its points are, without the small second picture that may follow.
    else if (marker === 0xe0 && segment.length >= 18 && ascii(segment, 4, 9) === "JFIF\0")
      parts.push(new Uint8Array([0xff, 0xe0, 0, 16, ...segment.subarray(4, 16), 0, 0]));
    else if (
      // Tables and the picture itself; of the additions its colours only.
      (marker < 0xe0 || marker > 0xef) && marker !== 0xfe ||
      marker === 0xe2 && ascii(segment, 4, 16) === "ICC_PROFILE\0" ||
      marker === 0xee && ascii(segment, 4, 9) === "Adobe"
    )
      parts.push(segment);
    at = end;
    if (marker === 0xda) {
      // The picture's data runs to the next marker that is neither escaped
      // nor a restart; any may follow fill bytes.
      let to = at;
      do to = b.indexOf(0xff, to) + 1;
      while (to && to < b.length && (b[to] === 0 || b[to] === 0xff || (b[to] >= 0xd0 && b[to] <= 0xd7)));
      const stop = to && to < b.length ? to - 1 : b.length;
      parts.push(b.subarray(at, stop));
      at = stop;
    }
  }
  if (parts.length < 3) return null;
  parts.push(new Uint8Array([0xff, 0xd9]));
  return parts;
}

// The chunks that make up the picture and its colours; texts and times are left out.
const pictureChunks = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "cHRM", "sRGB", "iCCP", "sBIT", "cICP", "bKGD", "pHYs", "acTL", "fcTL", "fdAT"]);
/** @param {Uint8Array} b */
function barePNG(b) {
  const parts = [b.subarray(0, 8)], view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let at = 8; at + 12 <= b.length; ) {
    const type = ascii(b, at + 4, at + 8), end = at + 12 + view.getUint32(at);
    if (end > b.length) return null;
    if (pictureChunks.has(type)) parts.push(b.subarray(at, end));
    else if (type === "eXIf") parts.push(...orientationChunk(b.subarray(at + 8, end - 4)));
    if (type === "IEND") return parts;
    at = end;
  }
  return null;
}

/**
 * The parts of a JPEG or PNG without what is written into it beside the picture.
 * @param {Uint8Array} bytes @returns {Uint8Array[] | null} null for a file that is neither, or not whole
 */
export const barePicture = (bytes) => (starts(bytes, jpeg) ? bareJPEG(bytes) : starts(bytes, png) ? barePNG(bytes) : null);

/**
 * How a picture without other notes says it is to be turned: 1, upright, to 8.
 * @param {Uint8Array} bytes @returns {number}
 */
export function orientationOf(bytes) {
  for (const part of barePicture(bytes) || []) {
    if (part[0] === 0xff && part[1] === 0xe1) return part[29];
    if (part.length === 38 && ascii(part, 4, 8) === "eXIf") return part[27];
  }
  return 1;
}

/** @param {Blob} blob @param {string} name @returns {Promise<File | null>} */
async function bareFile(blob, name) {
  const parts = barePicture(new Uint8Array(await blob.arrayBuffer()));
  if (!parts) return null;
  // In one piece: Firefox tells a picture's kind by the first piece of a file
  // alone, and opens none whose first piece is only a JPEG's two leading bytes.
  const whole = await new Blob(/** @type {BlobPart[]} */ (parts)).arrayBuffer();
  return new File([whole], name, { type: starts(parts[0], [255]) ? "image/jpeg" : "image/png" });
}

// Smaller steps only when a picture does not fit at the first one.
const steps = [
  [2400, 0.85],
  [2000, 0.8],
  [1600, 0.75],
];

/** @type {WeakMap<File, Map<string, { limit: number, result: ReturnType<typeof fit> }>>} */
const fitted = new WeakMap();
/**
 * The file as it is stored, worked out once per file and choice: change says
 * "reduced" for a JPEG or PNG made smaller, "converted" for another picture
 * stored as a JPEG, "" for a file kept in its size, and "unreadable" for a
 * JPEG or PNG this browser cannot open: nobody could look at it later, so it
 * is not to be stored.
 * @param {File} file @param {boolean} [full] in full resolution, as far as the server takes it
 * @param {{ limit?: number, page?: boolean }} [room] the most bytes it may take, and whether it becomes a page
 *   of a PDF, for which a PNG is made a JPEG: there it would grow
 */
export function fitPhoto(file, full = false, { limit = attachmentLimit, page = false } = {}) {
  // The share of a page shrinks with every page added: only the last is kept,
  // beside the one in its usual size.
  const known = fitted.get(file) || new Map(), key = [full, page, limit < attachmentLimit].join();
  fitted.set(file, known);
  let last = known.get(key);
  if (last?.limit !== limit) known.set(key, (last = { limit, result: fit(file, full, limit, page) }));
  return last.result;
}
/** @param {File} file @param {boolean} full @param {number} limit @param {boolean} page @returns {Promise<{ file: File, change: "" | "reduced" | "converted" | "unreadable" }>} */
async function fit(file, full, limit, page) {
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const known = starts(head, jpeg) || starts(head, png);
  if (starts(head, pdf) || (!known && !file.type.startsWith("image/"))) return { file, change: "" };
  const bare = known ? await bareFile(file, file.name) : null, picture = bare || file;
  let bitmap;
  try {
    // Opened as it would be stored, also when it is small enough: its frame
    // can be whole around a picture that is not.
    bitmap = await createImageBitmap(picture, { imageOrientation: "from-image" });
  } catch {
    // An older browser does not know that choice, and without it could lay a
    // smaller picture on its side. What it opens so stays in its size. The
    // usual check refuses a file that is no picture at all.
    const opened = await createImageBitmap(picture).catch(() => null);
    opened?.close();
    return { file: picture, change: known && !(bare && opened) ? "unreadable" : "" };
  }
  try {
    const keep = page && bare?.type === "image/png" ? null : bare;
    if (keep && keep.size <= Math.min(limit, full ? attachmentLimit : ample)) return { file: keep, change: "" };
    for (const [edge, quality] of full ? [[Infinity, 0.85], ...steps] : steps) {
      const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext("2d");
      // A transparent PNG keeps a white background, as on paper.
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      /** @type {Blob | null} */
      const blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", quality));
      if (!blob || blob.size > limit) continue;
      if (keep && keep.size <= blob.size) break;
      // Some browsers write an Exif block of their own.
      const small = await bareFile(blob, file.name.replace(/\.[^./\\]*$/, "") + ".jpg");
      if (small) return { file: small, change: known ? "reduced" : "converted" };
    }
  } finally {
    bitmap.close();
  }
  // In its size, as no smaller picture came of it, but never with what is written beside it.
  return { file: picture, change: known && !bare ? "unreadable" : "" };
}
