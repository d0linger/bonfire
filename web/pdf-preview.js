// Draws the first page of a generated PDF as a picture, for a document whose
// PDF differs from its Word file: the A6 receipt is printed on the uploaded
// LFK form, which the Word file and its preview cannot carry.
//
// pdf.js parses in this page rather than in a worker of its own, and draws on
// a canvas here too: the page's policy loads scripts from its own files only,
// and one A6 page needs no worker. The picture is a blob: image, which the
// policy already allows.
import { getDocument } from "pdfjs-dist/build/pdf.mjs";
import * as parser from "pdfjs-dist/build/pdf.worker.mjs";

globalThis.pdfjsWorker = parser;

export async function displayPdf(host, blob) {
  // Only the latest preview asked for a place is shown there.
  const turn = (host.pdfTurn = (host.pdfTurn || 0) + 1);
  const task = getDocument({
    data: new Uint8Array(await blob.arrayBuffer()),
    disableWorkerRendering: true,
    // Glyphs are drawn as paths; no font is installed in the page.
    disableFontFace: true,
    useSystemFonts: false,
    enableXfa: false,
    stopAtErrors: true,
  });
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
    // The picture's words, read from the PDF, follow it for screen readers.
    const words = (await page.getTextContent()).items
      .map((item) => item.str?.trim())
      .filter(Boolean);
    const img = document.createElement("img");
    img.className = "pdf-proof";
    img.alt = "Draft print preview";
    const url = URL.createObjectURL(picture);
    img.onload = img.onerror = () => URL.revokeObjectURL(url);
    img.src = url;
    const text = document.createElement("div");
    text.className = "visually-hidden";
    text.setAttribute("translate", "no");
    text.replaceChildren(...words.map((word) => Object.assign(document.createElement("p"), { textContent: word })));
    if (host.pdfTurn === turn) host.replaceChildren(img, text);
    else URL.revokeObjectURL(url);
  } finally {
    await task.destroy();
  }
}
