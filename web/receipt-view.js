// Receipts as BONFIRE shows them itself: above their booking's details, where
// a photo is as large as it fits and a PDF is read page by page, closed by its
// button, by Escape or by Back, and with the details below it; or in a place
// of the page, such as beside the booking that is being checked.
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

// What a file has to show: its pages, each drawn at the width that widthOf
// gives for its size, with the words on it for screen readers.
async function openPages(file) {
  if (file.type === "application/pdf") return (await import("./pdf-preview.js")).openPdf(file);
  if (!file.type.startsWith("image/")) return null;
  const url = URL.createObjectURL(file), photo = Object.assign(new Image(), { src: url, alt: "Photo of the receipt" });
  try {
    await photo.decode();
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
  return {
    pages: 1,
    close: () => URL.revokeObjectURL(url),
    draw: async (_, widthOf) => {
      widthOf({ width: photo.naturalWidth, height: photo.naturalHeight });
      return [photo];
    },
  };
}

const zooms = [1, 1.5, 2, 3];
// Safari keeps the memory of a canvas that is only taken out.
const letGo = (picture) => {
  if (picture?.matches("canvas")) picture.width = 0;
};
const key = (what, by, sign, title) => '<button type="button" class="secondary" data-' + what + '="' + by + '" aria-label="' + title + '" title="' + title + '">' + sign + "</button>";
// Shows pages in a host, one at a time, with keys to turn and enlarge them and
// one to save the file. first: the first page drawn, or why it cannot be.
// close() ends it and gives the memory of its pictures back.
// whole: a page is shown completely instead of as wide as the host.
// zoom: how far it is enlarged at first; zoomed is told when that changes.
function pager(host, shown, { file, name, whole = false, zoom = 0, zoomed = () => {} }) {
  // The latest page asked for is the one shown.
  let page = 1, asked = 0, width = 0, height = 0;
  const over = new AbortController();
  host.innerHTML = '<div class="pdf-page" tabindex="0" role="group"><p>Loading…</p></div><div class="pdf-keys">' +
    (shown.pages > 1 ? key("turn", -1, "‹", "Previous page") + '<span role="status"></span>' + key("turn", 1, "›", "Next page") : "") +
    key("zoom", -1, "−", "Zoom out") + key("zoom", 1, "+", "Zoom in") +
    '<button type="button" class="secondary" data-save>Download</button></div><p class="hint" role="status"></p>';
  const area = host.querySelector(".pdf-page"), picture = () => area.querySelector("canvas, img");
  const measure = () => {
    const edge = 2 * parseFloat(getComputedStyle(area).paddingLeft);
    return [area.clientWidth - edge, area.clientHeight - edge];
  };
  const draw = async () => {
    const mine = ++asked, here = "Page " + page + " of " + shown.pages;
    area.setAttribute("aria-label", here);
    area.setAttribute("aria-busy", "true");
    const count = host.querySelector(".pdf-keys [role=status]");
    if (count) count.textContent = here;
    const focused = document.activeElement;
    for (const b of host.querySelectorAll("[data-turn]")) b.disabled = !(page + Number(b.dataset.turn) >= 1 && page + Number(b.dataset.turn) <= shown.pages);
    for (const b of host.querySelectorAll("[data-zoom]")) b.disabled = !zooms[zoom + Number(b.dataset.zoom)];
    // The key just pressed may be at its end; the page is next to it.
    if (focused?.disabled && host.contains(focused)) area.focus({ preventScroll: true });
    [width, height] = measure();
    // How much of the width the page takes before it is enlarged.
    let share = 1;
    try {
      const [drawn, words = ""] = await shown.draw(page, (size) => {
        if (whole) share = Math.min(1, (height * size.width) / size.height / width);
        return width * share * zooms[zoom];
      });
      if (mine !== asked) return letGo(drawn);
      if (drawn.matches("canvas")) {
        drawn.setAttribute("role", "img");
        drawn.setAttribute("aria-label", here);
      }
      drawn.dataset.share = String(share);
      drawn.style.width = share * zooms[zoom] * 100 + "%";
      const before = picture();
      area.replaceChildren(drawn, words);
      letGo(before);
    } catch (e) {
      if (mine === asked) throw e;
    } finally {
      if (mine === asked) area.removeAttribute("aria-busy");
    }
  };
  const redraw = () => draw().catch(() => {
    letGo(picture());
    area.innerHTML = "<p>This page cannot be shown here. The downloaded file has it.</p>";
  });
  host.addEventListener("click", ({ target }) => {
    const b = target.closest("[data-turn], [data-zoom], [data-save]");
    if (!b) return;
    if (b.hasAttribute("data-save")) {
      download(file, name);
      host.querySelector(".hint").textContent = "Saved on this device, in its downloads.";
      return;
    }
    if (b.dataset.turn) {
      page += Number(b.dataset.turn);
      area.scrollTo(0, 0);
    } else {
      zoom += Number(b.dataset.zoom);
      zoomed(zoom);
      // The middle of what is seen stays there, first enlarged, then drawn sharp.
      const seen = picture(), half = [area.clientWidth / 2, area.clientHeight / 2];
      if (seen) {
        const at = [(area.scrollLeft + half[0] - seen.offsetLeft) / seen.offsetWidth, (area.scrollTop + half[1] - seen.offsetTop) / seen.offsetHeight];
        seen.style.width = Number(seen.dataset.share) * zooms[zoom] * 100 + "%";
        area.scrollTo(seen.offsetLeft + at[0] * seen.offsetWidth - half[0], seen.offsetTop + at[1] * seen.offsetHeight - half[1]);
      }
    }
    redraw();
  }, { signal: over.signal });
  // Turned sideways, the page has another size and is drawn anew.
  const resized = new ResizeObserver(() => {
    const [w, h] = measure();
    if (width && w > 0 && (w !== width || (whole && h > 0 && h !== height))) redraw();
  });
  const first = draw();
  resized.observe(area);
  return {
    first,
    close() {
      asked++;
      over.abort();
      resized.disconnect();
      letGo(picture());
      shown.close();
    },
  };
}

async function showPdf(file, name, below, wanted) {
  const shown = await openPages(file);
  if (!wanted()) return shown.close();
  let view = null;
  const d = sheet(name, "receipt-pdf", '<div class="receipt-pages"></div>', below, () => view.close());
  view = pager(d.querySelector(".receipt-pages"), shown, { file, name });
  try {
    await view.first;
  } catch (e) {
    d.close();
    throw e;
  }
}

// A place of the page that shows one receipt after the other, each page of it
// completely, and stays as far enlarged as it was left. Only the receipt asked
// for last is shown; clear() puts something else there.
export function receiptPlace(host) {
  let turn = 0, view = null, zoom = 0;
  const clear = (markup = "") => {
    turn++;
    view?.close();
    view = null;
    host.innerHTML = markup;
  };
  const said = (text) => '<div class="pdf-page"><p>' + esc(text) + "</p></div>";
  return {
    clear,
    // loading: a promise of the file and its name. Nothing is saved on the
    // device unasked.
    async show(loading) {
      clear(said("Loading…"));
      const mine = turn;
      let got = null;
      try {
        got = await loading;
        const shown = mine === turn && (await openPages(got.file));
        if (mine !== turn) return void (shown && shown.close());
        if (!shown) throw Error();
        view = pager(host, shown, { ...got, whole: true, zoom, zoomed: (now) => (zoom = now) });
        await view.first;
      } catch (e) {
        if (mine !== turn) return;
        clear(said(got ? "This file cannot be shown here." : e.message) + (got ? '<div class="pdf-keys"><button type="button" class="secondary" data-save>Download</button></div>' : ""));
        host.querySelector("[data-save]")?.addEventListener("click", () => download(got.file, got.name));
      }
    },
  };
}

// Holds the files asked for, so the next receipt is there at once.
// load: gives a file and its name. idOf: what tells one from another.
export function shelf(load, idOf) {
  const held = new Map();
  return {
    take(one) {
      const id = idOf(one);
      if (!held.has(id)) {
        const got = load(one);
        held.set(id, got);
        got.catch(() => held.delete(id));
      }
      return held.get(id);
    },
    keepOnly(...wanted) {
      for (const id of held.keys()) if (!wanted.some((one) => one && idOf(one) === id)) held.delete(id);
    },
  };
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
