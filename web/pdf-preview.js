// Draws PDFs as pictures: the first page of one BONFIRE made, for a document
// whose PDF differs from its Word file (the A6 receipt is printed on the
// uploaded LFK form, which the Word file and its preview cannot carry), and
// every page of a receipt where nothing else shows a PDF, as in the app
// installed on a phone.
//
// pdf.js reads the file in a worker, so a large scan does not hold the page
// up, and draws here. The page's policy loads own files only and runs no
// WebAssembly: the worker, the decoders of scans as plain scripts, and the
// letters a PDF names without carrying them are files of BONFIRE, fetched
// when one is needed (build.mjs). The build for older browsers serves phones
// that are no longer updated.
import { GlobalWorkerOptions, OPS, getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

GlobalWorkerOptions.workerSrc = "/pdf-worker.js";
const read = async (blob) =>
  getDocument({
    data: new Uint8Array(await blob.arrayBuffer()),
    disableWorkerRendering: true,
    // Glyphs are drawn as paths; no font is installed in the page.
    disableFontFace: true,
    useSystemFonts: false,
    standardFontDataUrl: "/pdf/",
    useWasm: false,
    wasmUrl: "/pdf/",
    enableXfa: false,
    // Nobody should read half a page: what cannot be drawn fails it.
    stopAtErrors: true,
  });
// The words of a page, which follow its picture for screen readers.
async function wordsOf(page) {
  const text = document.createElement("div");
  text.className = "visually-hidden";
  text.setAttribute("translate", "no");
  text.replaceChildren(
    ...(await page.getTextContent()).items
      .map((item) => item.str?.trim())
      .filter(Boolean)
      .map((word) => Object.assign(document.createElement("p"), { textContent: word })),
  );
  return text;
}

export async function displayPdf(host, blob) {
  // Only the latest preview asked for a place is shown there.
  const turn = (host.pdfTurn = (host.pdfTurn || 0) + 1);
  const task = await read(blob);
  try {
    const pdf = await task.promise;
    const page = await pdf.getPage(1);
    // Sharp on a high-density screen, with a ceiling for very large pages.
    const scale = Math.min(4, Math.max(2, globalThis.devicePixelRatio || 1) * 1.5);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({ canvas, viewport }).promise;
    const picture = await new Promise((resolve, reject) =>
      canvas.toBlob((made) => (made ? resolve(made) : reject(Error("Could not load the print preview."))), "image/png"),
    );
    const text = await wordsOf(page);
    const img = document.createElement("img");
    img.className = "pdf-proof";
    img.alt = "Draft print preview";
    const url = URL.createObjectURL(picture);
    img.onload = img.onerror = () => URL.revokeObjectURL(url);
    img.src = url;
    if (host.pdfTurn === turn) host.replaceChildren(img, text);
    else URL.revokeObjectURL(url);
  } finally {
    await task.destroy();
  }
}

// Phones give a canvas about 16 million pixels at most.
const mostPixels = 12e6;
// Opens a PDF for the receipt viewer; one that is damaged or asks for a
// password fails here.
export async function openPdf(blob) {
  const task = await read(blob);
  let drawing, shown, asked = 0;
  try {
    const pdf = await task.promise;
    return {
      pages: pdf.numPages,
      close: () => task.destroy(),
      // A page as a canvas of its own, as many CSS pixels wide as widthOf gives
      // for its size, with its words. The next page asked for ends the drawing
      // of this one.
      async draw(number, widthOf) {
        const mine = ++asked;
        drawing?.cancel();
        const page = await pdf.getPage(number), size = page.getViewport({ scale: 1 });
        if (mine !== asked) throw new DOMException("", "AbortError");
        // The page left gives its decoded pictures back, many megabytes for a scan.
        if (shown !== page) shown?.cleanup();
        shown = page;
        const sharp = (widthOf(size) * (globalThis.devicePixelRatio || 1)) / size.width;
        const viewport = page.getViewport({ scale: Math.min(sharp, Math.sqrt(mostPixels / (size.width * size.height))) });
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        // A picture the parser could not decode is left out without an error.
        // The page waits for each one it needs, however it is painted, and what
        // arrives for such a picture is empty.
        let missing = false;
        const lost = (id) => {
          const arrived = id.startsWith("g_") ? page.commonObjs : page.objs;
          return arrived.has(id) && !arrived.get(id);
        };
        const complete = (i, { fnArray, argsArray }) => {
          missing ||= fnArray[i] === OPS.dependency && argsArray[i].some(lost);
          return true;
        };
        drawing = page.render({ canvas, viewport, operationsFilter: complete });
        try {
          await drawing.promise;
          if (missing) throw Error("A picture on this page cannot be read.");
          return [canvas, await wordsOf(page)];
        } catch (e) {
          // Safari keeps the memory of a canvas nobody takes.
          canvas.width = 0;
          throw e;
        }
      },
    };
  } catch (e) {
    await task.destroy();
    throw e;
  }
}
