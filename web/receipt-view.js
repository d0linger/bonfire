// A receipt above its booking's details: a photo as large as it fits, a PDF
// page by page. Closed by its button, by Escape or by Back, and with the
// details below it.
import { esc } from "./workplace.js";
import { download } from "./files.js";

function sheet(name, look, inner, below, closed) {
  const d = document.createElement("dialog"), withdraw = () => d.close();
  d.className = "entry-modal " + look;
  d.setAttribute("aria-labelledby", "receipt-view-title");
  d.innerHTML = '<div class="panel-head"><h2 id="receipt-view-title" translate="no">' + esc(name) + '</h2><button type="button" class="entry-close" aria-label="Close" title="Close">×</button></div>' + inner;
  d.querySelector(".entry-close").addEventListener("click", withdraw);
  below.addEventListener("close", withdraw, { once: true });
  d.addEventListener("close", () => {
    below.removeEventListener("close", withdraw);
    d.remove();
    closed();
  }, { once: true });
  document.body.append(d);
  d.showModal();
  return d;
}

function showPhoto(file, name, below) {
  const url = URL.createObjectURL(file);
  sheet(name, "receipt-photo", '<img alt="Photo of the receipt" src="' + url + '">', below, () => URL.revokeObjectURL(url));
}

const zooms = [1, 1.5, 2, 3];
// Safari keeps the memory of a canvas that is only taken out.
const letGo = (canvas) => {
  if (canvas) canvas.width = 0;
};
const key = (what, by, sign, title) => '<button type="button" class="secondary" data-' + what + '="' + by + '" aria-label="' + title + '" title="' + title + '">' + sign + "</button>";
async function showPdf(file, name, below, wanted) {
  const { openPdf } = await import("./pdf-preview.js"), pdf = await openPdf(file);
  if (!wanted()) return pdf.close();
  // The latest page asked for is the one shown.
  let page = 1, zoom = 0, asked = 0, width = 0;
  const d = sheet(name, "receipt-pdf",
    '<div class="pdf-page" tabindex="0" role="group"><p>Loading…</p></div><div class="pdf-keys">' +
    (pdf.pages > 1 ? key("turn", -1, "‹", "Previous page") + '<span role="status"></span>' + key("turn", 1, "›", "Next page") : "") +
    key("zoom", -1, "−", "Zoom out") + key("zoom", 1, "+", "Zoom in") +
    '<button type="button" class="secondary" data-save>Download</button></div><p class="hint" role="status"></p>',
    below, () => {
      asked++;
      letGo(area.querySelector("canvas"));
      pdf.close();
    });
  const area = d.querySelector(".pdf-page"), room = () => area.clientWidth - 2 * parseFloat(getComputedStyle(area).paddingLeft);
  const draw = async () => {
    const mine = ++asked, here = "Page " + page + " of " + pdf.pages;
    area.setAttribute("aria-label", here);
    area.setAttribute("aria-busy", "true");
    const count = d.querySelector(".pdf-keys [role=status]");
    if (count) count.textContent = here;
    const focused = document.activeElement;
    for (const b of d.querySelectorAll("[data-turn]")) b.disabled = !(page + Number(b.dataset.turn) >= 1 && page + Number(b.dataset.turn) <= pdf.pages);
    for (const b of d.querySelectorAll("[data-zoom]")) b.disabled = !zooms[zoom + Number(b.dataset.zoom)];
    // The key just pressed may be at its end; the page is next to it.
    if (focused?.disabled) area.focus({ preventScroll: true });
    width = room();
    try {
      const [picture, words] = await pdf.draw(page, width * zooms[zoom]);
      if (mine !== asked) return letGo(picture);
      picture.setAttribute("role", "img");
      picture.setAttribute("aria-label", here);
      picture.style.width = zooms[zoom] * 100 + "%";
      const before = area.querySelector("canvas");
      area.replaceChildren(picture, words);
      letGo(before);
    } catch (e) {
      if (mine === asked) throw e;
    } finally {
      if (mine === asked) area.removeAttribute("aria-busy");
    }
  };
  const redraw = () => draw().catch(() => {
    letGo(area.querySelector("canvas"));
    area.innerHTML = "<p>This page cannot be shown here. The downloaded file has it.</p>";
  });
  d.addEventListener("click", ({ target }) => {
    const b = target.closest("[data-turn], [data-zoom], [data-save]");
    if (!b) return;
    if (b.hasAttribute("data-save")) {
      download(file, name);
      d.querySelector(".hint").textContent = "Saved on this device, in its downloads.";
      return;
    }
    if (b.dataset.turn) {
      page += Number(b.dataset.turn);
      area.scrollTo(0, 0);
    } else {
      // The middle of what is seen stays there, first enlarged, then drawn sharp.
      const before = zooms[zoom], canvas = area.querySelector("canvas");
      const middle = [area.scrollLeft + area.clientWidth / 2, area.scrollTop + area.clientHeight / 2];
      zoom += Number(b.dataset.zoom);
      if (canvas) canvas.style.width = zooms[zoom] * 100 + "%";
      const [x, y] = middle.map((n) => (n * zooms[zoom]) / before);
      area.scrollTo(x - area.clientWidth / 2, y - area.clientHeight / 2);
    }
    redraw();
  });
  // Turned sideways, the page is wider and drawn anew.
  new ResizeObserver(() => width && room() > 0 && room() !== width && redraw()).observe(area);
  try {
    await draw();
  } catch (e) {
    d.close();
    throw e;
  }
}

// Shows a stored receipt above the dialog it was opened from, unless it is no
// longer wanted there; answers false for one that cannot be shown.
export async function showReceipt(file, name, below, wanted) {
  try {
    if (file.type.startsWith("image/")) showPhoto(file, name, below);
    else if (file.type === "application/pdf") await showPdf(file, name, below, wanted);
    else return false;
    return true;
  } catch {
    return false;
  }
}
