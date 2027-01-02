// @ts-check
// The review packages of a whole fiscal year in one file: a folder for the cashbook and one for each event, and on top a
// page of contents. The dialog says what is in it, and which expenses have no receipt, before anything is downloaded.
// Loaded when it is opened (app.js).
import { button, dat, described, describedText, esc, eur, fileAvailable, icon, interfaceLanguage, journalNumbers, named, namedText, onDemand, packed, plainName, reportable, spokenSpan, translatedIn, undocumented, verbatim } from "./shared.js";

/**
 * @typedef {import("./domain.js").Row} Row
 * @typedef {{ ID: string, Name: string, General: boolean, Starts: string }} Space
 * @typedef {{ event: Space, rows: Row[], documented: boolean }} Book documented: the event's result comes from its settlement sheet
 * @typedef {{ ID: string, Name: string, Starts: string, Ends: string, Closed: boolean }} Year
 * @typedef {{ folder: string, rows: Row[] }} Folder
 * @typedef {{ action: (run: () => unknown) => Promise<void>, dialog: HTMLDialogElement, show: (title: string, content: string) => void, close: () => void,
 *   mayGiveUp: (until: AbortSignal) => void, done: (text: string) => void, save: () => (file: Blob, name: string) => void, open: (booking: { Event: string, Booking: string }) => Promise<void>,
 *   files: (event: string, told: (there: number, all: number) => void) => Promise<{ files: Record<string, Uint8Array>, rows: Row[] }> }} Page what the page lends
 */

/** What there is of a workspace: its bookings, its wallets, its receipts, and the expenses without one, each with its number. @param {Row[]} rows */
export function heldBy(rows) {
  const many = (/** @type {(row: Row) => unknown} */ of) => rows.filter(of).length, bare = new Set(undocumented(rows));
  return {
    bookings: many((r) => reportable(r) || (r.Kind === "outlay" && !r.Data.Retired)),
    wallets: many((r) => r.Kind === "wallet" && !r.Data.Retired),
    receipts: many((r) => (["attachment", "original"].includes(r.Kind) && fileAvailable(r.Data)) || r.Own?.Proof === "own"),
    missing: journalNumbers(rows).filter(({ row }) => bare.has(row)),
  };
}
/** The workspaces as they stand in the file: the cashbooks, then the events by their day, each with its folder. @template {{ event: Space }} T @param {T[]} books @param {string} language */
export function inFolders(books, language) {
  return [...books].sort(({ event: a }, { event: b }) => Number(b.General) - Number(a.General) || a.Starts.localeCompare(b.Starts) || a.Name.localeCompare(b.Name)).map((book, i) => ({
    ...book, folder: String(i + 1).padStart(2, "0") + " " + plainName(Array.from(translatedIn(language, namedText(book.event))).slice(0, 40).join(""), String(i + 1)),
  }));
}

/** What the page of contents says. @param {{ year: Year, profile?: Row["Data"], folders: Folder[], left: string[] }} held left: the names of those that are not in the file @param {string} language */
export function contentsOf({ year, profile, folders, left }, language) {
  const t = (/** @type {string} */ text) => translatedIn(language, text);
  const held = folders.map(({ folder, rows }) => ({ folder, ...heldBy(rows) })), numbers = (/** @type {number[]} */ ...all) => all.map(String);
  const all = (/** @type {(one: typeof held[number]) => number} */ of) => held.reduce((n, one) => n + of(one), 0);
  return {
    title: t("Review package " + verbatim(year.Name)), subtitle: spokenSpan(year.Starts, year.Ends, language), organization: profile?.Label || "", logo: profile?.File || "",
    folders: {
      title: t("What is in this file"), head: [t("Folder"), t("Bookings"), t("Attached documents"), t("Without a document")],
      rows: [...held, ...(held.length > 1 ? [{ folder: t("Total"), bookings: all((one) => one.bookings), receipts: all((one) => one.receipts), missing: held.flatMap(({ missing }) => missing) }] : [])]
        .map(({ folder, bookings, receipts, missing }) => [folder, ...numbers(bookings, receipts, missing.length)]),
    },
    files: { title: t("What each folder holds"), lines: [
      ["Kassenbuch.csv, Journal.xlsx", t("All bookings with their numbers, for a spreadsheet")],
      ["Prüfbericht", t("The sums, and how they compare with what was there")],
      ["Belegverzeichnis", t("Every document, and the booking it belongs to")],
      ["dateien", t("The documents. Each name begins with the number of its booking.")],
      ["manifest.json, technisch", t("For programs, with the checksum of each file")],
    ] },
    missing: held.filter(({ missing }) => missing.length).map(({ folder, missing }) => ({
      title: t("Expenses without a document") + " · " + folder, head: [t("Booking"), t("Amount")],
      rows: missing.map(({ row, number }) => [[number, t(dat(row.Data.Date)), t(describedText(row))].filter(Boolean).join(" · "), eur(row.Data.Amount)]),
    })),
    notes: [
      ...(year.Closed ? [] : [t("Provisional: this fiscal year is not closed yet.")]),
      ...(left.length ? [t("Not in this file: " + verbatim(left.join(", ")))] : []),
    ],
  };
}

/** @param {{ year: Year, books: Book[] }} held @param {Page} page */
export function openYearPackage({ year, books }, page) {
  const language = interfaceLanguage(), all = inFolders(books, language).map((book) => ({ ...book, ...heldBy(book.rows) }));
  // Where nothing was booked, there is nothing to audit either, unless one wants it.
  const empty = (/** @type {typeof all[number]} */ one) => !one.event.General && !one.bookings && !one.wallets && !one.receipts && !one.documented;
  const missing = all.flatMap(({ event, missing: bare }) => bare.map(({ row }) => ({ event, row }))), several = all.length > 1;
  const line = (/** @type {typeof all[number]} */ one) => {
    const inside = "<span>" + named(one.event) + "</span><span>" + (one.receipts === 1 ? "1 receipt" : one.receipts + " receipts") + "</span><small>" +
      (empty(one) ? "Nothing booked" : [one.bookings === 1 ? "1 booking" : one.bookings + " bookings", one.wallets && (one.wallets === 1 ? "1 wallet" : one.wallets + " wallets")].filter(Boolean).join(" · ")) + "</small>";
    return several ? '<label class="assign-row"><input type="checkbox" value="' + esc(one.event.ID) + '"' + (empty(one) ? "" : " checked") + ">" + inside + "</label>" : '<div class="assign-row">' + icon("BookOpen") + inside + "</div>";
  };
  page.show("Review package " + verbatim(year.Name),
    '<div class="year-package"><p>One file for the cash auditors, with a page of contents.</p>' +
      '<div class="assign-list" role="group" aria-label="What is in this file">' + all.map(line).join("") + "</div>" +
      (missing.length
        ? '<details><summary><span>' + (missing.length === 1 ? "1 expense has no receipt." : missing.length + " expenses have no receipt.") + "</span> <span>View</span></summary><ul>" +
          missing.map(({ event, row }, i) => '<li><button type="button" class="text-button" data-missing="' + i + '">' + described(row) + "</button> <span>" + [dat(row.Data.Date), several && named(event)].filter(Boolean).join(" · ") + "</span> <b>" + eur(row.Data.Amount) + "</b></li>").join("") + "</ul></details>"
        : "") +
      (year.Closed ? "" : '<p class="muted">Provisional: this fiscal year is not closed yet.</p>') +
      '<p role="status"></p><progress max="1" value="0" aria-label="Progress" hidden></progress>' +
      '<div class="actions"><button type="button" data-package="download">Download everything</button>' + button("cancel", "Cancel", true) + "</div></div>");
  const root = /** @type {HTMLElement} */ (page.dialog.querySelector(".year-package")), start = /** @type {HTMLButtonElement} */ (root.querySelector("[data-package]"));
  const ticks = /** @type {HTMLInputElement[]} */ ([...root.querySelectorAll("input[type=checkbox]")]), chosen = () => (several ? all.filter((_, i) => ticks[i].checked) : all);
  const says = /** @type {HTMLElement} */ (root.querySelector("[role=status]")), bar = /** @type {HTMLProgressElement} */ (root.querySelector("progress"));
  root.addEventListener("change", () => {
    const now = chosen();
    start.disabled = !now.length;
    start.textContent = all.every((one) => now.includes(one) || empty(one)) ? "Download everything" : "Download selection";
  });
  root.addEventListener("click", (event) => {
    const target = /** @type {HTMLElement} */ (event.target), bare = target.closest("[data-missing]")?.getAttribute("data-missing");
    if (bare) page.action(() => page.open({ Event: missing[Number(bare)].event.ID, Booking: missing[Number(bare)].row.ID }));
    if (target.closest("[data-package]")) page.action(download);
  });
  async function download() {
    const save = page.save(), now = chosen(), held = /** @type {Folder[]} */ ([]), files = /** @type {Record<string, Uint8Array>} */ ({});
    // Closing the dialog ends it at once, without a file: what was asked for by then comes in vain.
    const stopped = Error(), collecting = new AbortController(), { signal } = collecting;
    const closed = /** @type {Promise<never>} */ (new Promise((_, reject) => page.dialog.addEventListener("close", () => reject(stopped), { signal })));
    closed.catch(() => {});
    page.mayGiveUp(signal);
    const going = (/** @type {number} */ far) => {
      if (!root.isConnected) throw stopped;
      bar.value = far;
    };
    const waiting = (/** @type {boolean} */ on) => {
      for (const one of [...ticks, start]) one.disabled = on;
      bar.hidden = !on;
      if (!on) says.textContent = "";
    };
    waiting(true);
    try {
      for (const [i, { event, folder }] of now.entries()) {
        says.textContent = "Being collected: " + namedText(event);
        const { files: inside, rows } = await Promise.race([closed, page.files(event.ID, (there, receipts) => going((i + (receipts ? there / receipts : 0)) / now.length))]);
        going((i + 1) / now.length);
        for (const [path, bytes] of Object.entries(inside)) files[folder + "/" + path] = bytes;
        held.push({ folder, rows });
      }
      says.textContent = "The file is being put together…";
      const left = all.filter((one) => !now.includes(one)).map(({ event }) => translatedIn(language, namedText(event)));
      const profile = all.flatMap(({ rows }) => rows).find((r) => r.Kind === "organization")?.Data;
      const contents = (await onDemand("export")).packageContents(contentsOf({ year, profile, folders: held, left }, language), { language });
      const first = { [translatedIn(language, "Contents") + ".pdf"]: new Uint8Array(await contents.arrayBuffer()) };
      going(1);
      const file = packed({ ...first, ...files });
      save(file, plainName(translatedIn(language, "Review package " + verbatim(year.Name)) + ".zip"));
      page.close();
      // Whoever sends it by mail wants to know how large it is.
      page.done(file.size < 1e6 ? "The review package is saved." : "The review package is saved, " + Math.round(file.size / 1e6) + " MB.");
    } catch (error) {
      if (error !== stopped) throw error;
    } finally {
      collecting.abort();
      waiting(false);
    }
  }
}
