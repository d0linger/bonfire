// @ts-check
// Right after a receipt was photographed: where the edges of its paper show, a
// dialog offers to cut it out along them, like a scan. A corner that does not
// fit is dragged there or moved with the arrow keys. Every other way out of
// the dialog keeps the photo as it is, and so does a photo without a sure edge,
// which is not asked about.
import { paperIn } from "./paper-edges.js";
import { evened, sizeWithin, straightened } from "./receipt-scan.js";

/** @typedef {import("./paper-edges.js").Corners} Corners */
/** @typedef {HTMLCanvasElement | ImageBitmap} Drawable */

/** @param {Drawable} picture @param {number} width @param {number} height @param {number[]} [part] left, top, width and height of the part of it that is drawn */
function drawn(picture, width, height, part = [0, 0, picture.width, picture.height]) {
  const canvas = Object.assign(document.createElement("canvas"), { width, height }), pen = canvas.getContext("2d");
  // What is transparent in it is white, as on paper.
  pen.fillStyle = "#fff";
  pen.fillRect(0, 0, width, height);
  pen.imageSmoothingQuality = "high";
  pen.drawImage(picture, part[0], part[1], part[2], part[3], 0, 0, width, height);
  return canvas;
}
/** At most so many points on its long side. @param {Drawable} picture @param {number} edge */
function smaller(picture, edge) {
  const scale = Math.min(1, edge / Math.max(picture.width, picture.height));
  return drawn(picture, Math.max(1, Math.round(picture.width * scale)), Math.max(1, Math.round(picture.height * scale)));
}
/** @param {HTMLCanvasElement} canvas */
const points = (canvas) => canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
/** The corners of the paper, looked for in a small copy. Made in steps, as some browsers skip points on the way down. @param {HTMLCanvasElement} view */
const paperOn = (view) => paperIn(points(smaller(smaller(view, 640), 320)))?.corners;

/**
 * The receipt within the corners as a file: straight, evenly lit, and as large as a photo is stored at most (photo.js).
 * @param {ImageBitmap} photo @param {Corners} corners @param {File} file
 */
async function cutOut(photo, corners, file) {
  const size = sizeWithin(corners, photo.width, photo.height), scale = Math.min(1, 2400 / Math.max(size.width, size.height));
  // Only the part of the photo around the paper: a phone's canvas has its limits.
  const [left, right, top, bottom] = [[0, photo.width], [1, photo.height]].flatMap(([axis, length]) => {
    const at = corners.map((corner) => corner[axis] * length);
    return [Math.max(0, Math.floor(Math.min(...at)) - 2), Math.min(length, Math.ceil(Math.max(...at)) + 2)];
  });
  const wide = right - left, high = bottom - top;
  const part = drawn(photo, Math.max(1, Math.round(wide * scale)), Math.max(1, Math.round(high * scale)), [left, top, wide, high]);
  const within = /** @type {Corners} */ (corners.map(([x, y]) => [(x * photo.width - left) / wide, (y * photo.height - top) / high]));
  const scan = straightened(points(part), within);
  evened(scan);
  part.width = 0;
  const canvas = Object.assign(document.createElement("canvas"), { width: scan.width, height: scan.height });
  canvas.getContext("2d").putImageData(new ImageData(scan.data, scan.width, scan.height), 0, 0);
  /** @type {Blob | null} */
  const blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.85));
  if (!blob) throw Error("no picture");
  return new File([blob], file.name.replace(/\.[^./\\]*$/, "") + ".jpg", { type: "image/jpeg", lastModified: file.lastModified });
}

const names = ["Top left corner", "Top right corner", "Bottom right corner", "Bottom left corner"];
/** Whether the four corners still go around something: each turns the same way, and none lies next to the line between its neighbours. @param {number[][]} corners */
const goAround = (corners) => corners.every(([x, y], i) => {
  const [u, v] = corners[(i + 1) % 4], [s, t] = corners[(i + 2) % 4];
  return (u - x) * (t - v) - (v - y) * (s - u) > 0.01;
});
/** The photo with its corners, each to be dragged. @param {HTMLElement} view @param {HTMLCanvasElement} photo @param {Corners} found @returns {() => Corners} where they are now */
function cornersOver(view, photo, found) {
  let corners = found;
  // Paper can go on a little beyond the photo: then there is room around it.
  const beyond = Math.max(0, ...found.flat().map((at) => Math.max(-at, at - 1))), whole = 1 + 2 * beyond;
  view.style.setProperty("--beyond", String(beyond));
  view.style.setProperty("--ratio", String(photo.width / photo.height));
  view.innerHTML = '<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path class="crop-off"/><path class="crop-edge"/></svg>' +
    names.map((name) => '<button type="button" class="crop-corner" aria-label="' + name + '" aria-describedby="crop-keys"></button>').join("");
  view.prepend(photo);
  const [off, edge] = view.querySelectorAll("path"), handles = view.querySelectorAll("button");
  const paint = () => {
    const at = corners.map((corner) => corner.map((share) => ((share + beyond) / whole) * 100)), line = "M" + at.map((p) => p.join()).join("L") + "Z";
    off.setAttribute("d", "M0,0H100V100H0Z" + line);
    edge.setAttribute("d", line);
    at.forEach(([x, y], i) => Object.assign(handles[i].style, { left: x + "%", top: y + "%" }));
  };
  /** @param {number} i @param {number} x @param {number} y */
  const move = (i, x, y) => {
    const next = /** @type {Corners} */ (corners.map((p, k) => (k === i ? [x, y].map((at) => Math.max(-beyond, Math.min(1 + beyond, at))) : p)));
    if (!goAround(next)) return;
    corners = next;
    paint();
  };
  for (const [i, handle] of handles.entries()) {
    /** @type {((e: PointerEvent) => void) | null} */
    let drag = null;
    handle.addEventListener("pointerdown", (e) => {
      // As far as the finger moves, wherever on the corner it lies.
      const { width, height } = view.getBoundingClientRect(), [x, y] = corners[i];
      drag = (to) => move(i, x + ((to.clientX - e.clientX) / width) * whole, y + ((to.clientY - e.clientY) / height) * whole);
      handle.setPointerCapture(e.pointerId);
    });
    handle.addEventListener("pointermove", (e) => drag?.(e));
    handle.addEventListener("lostpointercapture", () => (drag = null));
    handle.addEventListener("keydown", (e) => {
      const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key], step = e.shiftKey ? 0.05 : 0.005;
      if (!by) return;
      e.preventDefault();
      move(i, corners[i][0] + by[0] * step, corners[i][1] + by[1] * step);
    });
  }
  paint();
  return () => corners;
}

/**
 * @param {HTMLCanvasElement} photo as it is shown @param {Corners} found @param {HTMLDialogElement} below @param {string} act
 * @param {(corners: Corners) => Promise<File>} cut @returns {Promise<File | null>}
 */
function ask(photo, found, below, act, cut) {
  return new Promise((done) => {
    const d = document.createElement("dialog"), withdraw = () => d.close();
    /** @type {File | null} */
    let result = null;
    d.className = "entry-modal receipt-crop";
    d.setAttribute("aria-labelledby", "receipt-crop-title");
    d.innerHTML = '<div class="panel-head"><h2 id="receipt-crop-title">Crop the receipt</h2><button type="button" class="entry-close" aria-label="Close" title="Close">×</button></div>' +
      '<p class="muted">The edge has already been found. If it does not fit, drag a corner.</p><p id="crop-keys" hidden>The arrow keys move this corner.</p>' +
      '<div class="crop-view"></div><p class="crop-failed" role="alert"></p>' +
      '<div class="crop-ways"><button type="button">' + act + '</button><button type="button" class="secondary">Leave the photo as it is</button></div>';
    const corners = cornersOver(d.querySelector(".crop-view"), photo, found), [yes, no] = /** @type {NodeListOf<HTMLButtonElement>} */ (d.querySelectorAll(".crop-ways button"));
    for (const out of [no, d.querySelector(".entry-close")]) out.addEventListener("click", withdraw);
    yes.addEventListener("click", async () => {
      yes.disabled = true;
      yes.textContent = "Cropping…";
      // Said before the work takes the page for a moment.
      await new Promise((next) => setTimeout(next, 30));
      try {
        result = await cut(corners());
        d.close();
      } catch {
        yes.hidden = true;
        d.querySelector(".crop-failed").textContent = "This photo cannot be cropped here. It stays as it is.";
        no.focus();
      }
    });
    // It goes with the dialog it came from, as when the session ends.
    below.addEventListener("close", withdraw, { once: true });
    d.addEventListener("close", () => {
      below.removeEventListener("close", withdraw);
      d.remove();
      done(result);
    }, { once: true });
    document.body.append(d);
    d.showModal();
    yes.focus();
  });
}

// One question at a time, however the photos came in.
/** @type {Promise<unknown>} */
let before = Promise.resolve();
/**
 * Offers to cut a receipt out of its photo.
 * @param {File} photo @param {HTMLDialogElement} below the dialog it was added in
 * @param {{ act: string, wanted: () => boolean }} way act: what the button that cuts it out says. wanted: whether the photo is still there to be asked about
 * @returns {Promise<File | null>} null where the photo stays as it is
 */
export function cropReceipt(photo, below, { act, wanted }) {
  const answer = before.then(async () => {
    if (!wanted()) return null;
    // No picture, such as a PDF, is nothing to ask about either.
    const picture = await createImageBitmap(photo, { imageOrientation: "from-image" });
    try {
      const view = smaller(picture, 1280), corners = paperOn(view);
      return corners && below.open && wanted() ? await ask(view, corners, below, act, (chosen) => cutOut(picture, chosen, photo)) : null;
    } finally {
      picture.close();
    }
  }).catch(() => null);
  before = answer;
  return answer;
}
