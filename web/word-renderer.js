import { renderAsync } from "docx-preview";
import html2canvas from "html2canvas";
import { PDFDocument, PageSizes } from "pdf-lib";
import { addPageText } from "./word-pdf-text.js";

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
      const pdf = await PDFDocument.create();
      for (const page of pages) {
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
        const sheet = pdf.addPage(PageSizes.A4);
        const picture = await pdf.embedPng(image.toDataURL("image/png"));
        sheet.drawImage(picture, { x: 0, y: 0, width: sheet.getWidth(), height: sheet.getHeight() });
        addPageText(sheet, page, rect);
      }
      const bytes = (await pdf.save()).buffer;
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
