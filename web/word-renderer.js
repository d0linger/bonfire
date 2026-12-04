import { renderAsync } from "docx-preview";
import html2canvas from "html2canvas";
import { jsPDF } from "jspdf";

// Keep the Word layout as drawn, with a selectable text layer in document order.
// ActualText carries the original Unicode even for glyphs outside the PDF base font.
function addPageText(pdf, page, bounds) {
  const walker = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const element = node.parentElement;
    if (element.closest("style, script") || !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const fontSize = parseFloat(getComputedStyle(element).fontSize);
    for (const match of node.data.matchAll(/\S+\s*/gu)) {
      const word = match[0].trimEnd();
      range.setStart(node, match.index);
      range.setEnd(node, match.index + word.length);
      const rect = range.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      const actual = match[0];
      let hex = "FEFF";
      for (let i = 0; i < actual.length; i++) hex += actual.charCodeAt(i).toString(16).padStart(4, "0");
      const x = (rect.left - bounds.left) * 210 / bounds.width;
      const y = (rect.top - bounds.top) * 297 / bounds.height;
      pdf.setFontSize(fontSize * 72 / 96);
      const printable = word.replace(/[^\u0020-\u00ff\u20ac\u2010-\u2027]/gu, "?");
      pdf.internal.write("/Span << /ActualText <" + hex + "> >> BDC");
      pdf.text(printable, x, y, {
        baseline: "top", renderingMode: "invisible",
        horizontalScale: (rect.width * 210 / bounds.width) / pdf.getTextWidth(printable),
      });
      pdf.internal.write("EMC");
    }
  }
}
addEventListener(
  "message",
  async (e) => {
    if (
      e.source !== parent ||
      e.origin !== location.origin ||
      typeof e.data?.id !== "string" ||
      !(e.data.docx instanceof Uint8Array)
    )
      return;
    try {
      const root = document.querySelector("#pages");
      await renderAsync(e.data.docx, root, root, {
        renderAltChunks: false,
        renderChanges: false,
        useBase64URL: true,
        renderHeaders: true,
        renderFooters: true,
        ignoreFonts: true,
        breakPages: true,
      });
      await document.fonts.ready;
      await Promise.all(
        [...root.querySelectorAll("img")].map((img) => img.decode()),
      );
      // docx-preview can measure legacy VML shapes while detached if an image is slow.
      for (const svg of root.querySelectorAll("section.docx svg")) {
        const shape = svg.firstElementChild;
        if (!(shape instanceof SVGGraphicsElement)) continue;
        svg.removeAttribute("width");
        svg.removeAttribute("height");
        const box = shape.getBBox();
        svg.setAttribute("width", String(Math.ceil(box.x + box.width)));
        svg.setAttribute("height", String(Math.ceil(box.y + box.height)));
      }
      const pages = [...root.querySelectorAll("section.docx")];
      if (!pages.length || pages.length > 50)
        throw Error("The Word layout must contain between 1 and 50 pages.");
      if (e.data.mode === "preview") {
        const sheetWidth = Math.max(
          ...pages.map((page) => page.getBoundingClientRect().width),
        );
        const fit = () => {
          root.style.zoom = String(
            Math.min(
              1,
              (document.documentElement.clientWidth - 16) / sheetWidth,
            ),
          );
        };
        document.body.style.margin = "0";
        root.style.overflow = "hidden";
        const wrap = root.querySelector(".docx-wrapper");
        if (wrap) wrap.style.padding = "8px 0";
        // The page that shows the preview sizes its frame from this: how tall
        // the sheets are for each unit of their width.
        const ratio = root.getBoundingClientRect().height / sheetWidth;
        fit();
        addEventListener("resize", fit);
        parent.postMessage(
          { id: e.data.id, pages: pages.length, ratio },
          e.origin,
        );
        return;
      }
      const pdf = new jsPDF({ unit: "mm", format: "a4", compress: true });
      for (const [i, page] of pages.entries()) {
        const rect = page.getBoundingClientRect();
        if (
          Math.abs((rect.width * 25.4) / 96 - 210) > 3 ||
          Math.abs((rect.height * 25.4) / 96 - 297) > 4
        )
          throw Error(
            "Use A4 portrait for the thank-you letter. Insert a page break if the content overflows.",
          );
        const image = await html2canvas(page, {
          scale: 1.6,
          backgroundColor: "#ffffff",
          logging: false,
        });
        const context = image.getContext("2d");
        for (const picture of page.querySelectorAll("img")) {
          const b = picture.getBoundingClientRect();
          if (!picture.naturalWidth || b.width <= 0 || b.height <= 0)
            throw Error("The embedded image could not be rendered.");
          const sx = image.width / rect.width,
            sy = image.height / rect.height;
          context.drawImage(
            picture,
            (b.left - rect.left) * sx,
            (b.top - rect.top) * sy,
            b.width * sx,
            b.height * sy,
          );
        }
        if (i) pdf.addPage();
        pdf.addImage(image.toDataURL("image/png"), "PNG", 0, 0, 210, 297);
        addPageText(pdf, page, rect);
      }
      const bytes = pdf.output("arraybuffer");
      parent.postMessage({ id: e.data.id, pdf: bytes }, e.origin, [bytes]);
    } catch (error) {
      parent.postMessage(
        {
          id: e.data.id,
          error: error.message || "The Word layout could not be rendered.",
        },
        e.origin,
      );
    }
  },
  false,
);
