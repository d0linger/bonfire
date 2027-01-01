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
import { OPS, PDFWorker, getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

// Each file gets a worker started here. pdf.js would do without any once one
// could not be loaded, as without a network for a moment, and then show no PDF
// until the app starts anew. unloaded tells this error from a damaged file's.
async function startWorker() {
  const port = new Worker("/pdf-worker.js", { type: "module" });
  try {
    // Its first message says that it is there.
    await new Promise((resolve, reject) => {
      port.onmessage = resolve;
      port.onerror = () => reject(Object.assign(Error("Could not load the print preview."), { unloaded: true }));
    });
    return { port, worker: new PDFWorker({ port }) };
  } catch (e) {
    port.terminate();
    throw e;
  }
}
async function read(blob) {
  const data = new Uint8Array(await blob.arrayBuffer()), { port, worker } = await startWorker();
  const task = getDocument({
    data,
    worker,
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
  return {
    promise: task.promise,
    async destroy() {
      try {
        await task.destroy();
      } finally {
        worker.destroy();
        port.terminate();
      }
    },
  };
}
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

// Every page of a PDF BONFIRE made: the first as wide as the host and, below
// it, all of them small; a press shows one of those large instead. say gives a
// text in the reader's language, and turned is told which page is shown.
export async function displayPages(host, blob, say, turned) {
  const large = document.createElement("div"), strip = document.createElement("div");
  // Each look at the file ends with it, as nothing tells when the place is gone.
  const look = async (work) => {
    const file = await openPdf(blob);
    try {
      return await work(file);
    } finally {
      await file.close();
    }
  };
  // What stands in the large place: the page, or why it is not there.
  const put = (number, ...what) => {
    // Phones limit the memory of all pictures: the one not shown gives its back.
    const gone = large.querySelector("canvas");
    if (gone) gone.width = 0;
    large.replaceChildren(...what);
    for (const [i, b] of [...strip.children].entries()) b.setAttribute("aria-current", i + 1 === number ? "page" : "false");
    turned(number, strip.children.length);
  };
  // One large page is drawn at a time: the next one asked for takes the file
  // over, which ends the drawing of this one, and closes it.
  let asked = 0, opened = null;
  const show = async (number) => {
    const mine = ++asked;
    let file;
    try {
      file = await (opened ||= openPdf(blob));
      const [canvas, words] = await file.draw(number, () => large.clientWidth || 600);
      if (mine !== asked) return void (canvas.width = 0);
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", say("Page " + number));
      put(number, canvas, words);
    } catch (e) {
      if (mine === asked) throw e;
    } finally {
      if (mine === asked) {
        opened = null;
        await file?.close();
      }
    }
  };
  large.className = "pdf-large";
  strip.className = "pdf-strip";
  strip.addEventListener("click", ({ target }) => {
    const b = target.closest("button");
    if (!b) return;
    // A press that failed says nothing any more once the next one came.
    const number = [...strip.children].indexOf(b) + 1, drawn = show(number), mine = asked;
    drawn
      .catch(() => mine === asked && put(number, Object.assign(document.createElement("p"), { textContent: say("This page cannot be shown here. The downloaded file has it.") })))
      .then(() => mine === asked && large.scrollIntoView({ block: "nearest" }));
  });
  host.classList.add("pdf-pages");
  host.replaceChildren(large, strip);
  await look(async (file) => {
    for (let n = 1; n <= file.pages; n++)
      strip.append(Object.assign(document.createElement("button"), { type: "button", textContent: say("Page " + n) }));
  });
  await show(1);
  // The small ones follow one after the other, as long as they are wanted.
  await look(async (file) => {
    for (const [i, b] of [...strip.children].entries()) {
      if (!host.isConnected) return;
      const [canvas] = await file.draw(i + 1, () => b.clientWidth || 120);
      b.prepend(canvas);
    }
  });
}

// Phones give a canvas about 16 million pixels at most.
const mostPixels = 12e6;
// Opens a PDF for the receipt viewer and for paper; one that is damaged or asks
// for a password fails here.
export async function openPdf(blob) {
  const task = await read(blob);
  let drawing, shown, asked = 0;
  try {
    const pdf = await task.promise;
    // Draws a page on a canvas of its own, as finely as scaleOf gives for its
    // size, and gives what taken makes of it. The next page asked for ends the
    // drawing of this one.
    const paint = async (number, intent, scaleOf, taken) => {
      const mine = ++asked;
      drawing?.cancel();
      const page = await pdf.getPage(number), size = page.getViewport({ scale: 1 });
      if (mine !== asked) throw new DOMException("", "AbortError");
      // The page left gives its decoded pictures back, many megabytes for a scan.
      if (shown !== page) shown?.cleanup();
      shown = page;
      const scale = Math.min(scaleOf(size), Math.sqrt(mostPixels / (size.width * size.height))), viewport = page.getViewport({ scale });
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
      drawing = page.render({ canvas, viewport, intent, operationsFilter: complete });
      try {
        await drawing.promise;
        if (missing) throw Error("A picture on this page cannot be read.");
        return await taken(canvas, page, scale);
      } catch (e) {
        // Safari keeps the memory of a canvas nobody takes.
        canvas.width = 0;
        throw e;
      }
    };
    return {
      pages: pdf.numPages,
      close: () => task.destroy(),
      // A page as many CSS pixels wide as widthOf gives for its size, with its words.
      draw: (number, widthOf) =>
        paint(number, "display", (size) => (widthOf(size) * (globalThis.devicePixelRatio || 1)) / size.width, async (canvas, page) => [canvas, await wordsOf(page)]),
      // A page as it is printed, with so many dots to an inch, and how many it
      // got. It does not wait for this window to be painted, which a browser
      // stops doing while another tab is in front.
      print: (number, dots) => paint(number, "print", () => dots / 72, (canvas, _, scale) => ({ canvas, dots: scale * 72 })),
      // The pieces of text on a page, and how their places turn into those on the upright page.
      async text(number) {
        const page = await pdf.getPage(number);
        return { items: (await page.getTextContent()).items, view: page.getViewport({ scale: 1 }).transform };
      },
    };
  } catch (e) {
    await task.destroy();
    throw e;
  }
}
