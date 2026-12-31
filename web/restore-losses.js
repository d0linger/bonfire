// @ts-check
// What a restore takes away, for whoever is about to confirm one. The server
// reads it from the audit log (server/backup_losses.go): each entry as it is
// now, and what the restore makes of it.
import {
  dat, described, describedText, documentMark, download, esc, financialLabel, interfaceLanguage, namedText, onDemand, outgoing, own, signedEur, today, translatedIn, types,
} from "./shared.js";

/** @typedef {{ State: "missing" | "changed" | "back", ID: string, Kind: string, Workspace: string, General: boolean, Data: Record<string, any>, Names: Record<string, string>, Receipts: number }} Entry */
/** @typedef {{ ID: string, Name: string, Note: string, At: string, Printed: string, Amount: number }} Receipt */
/** @typedef {{ Known: boolean, Entered: boolean, Entries: Entry[], Receipts: Receipt[] }} Losses */

// Above the entries of each state, and beside each of them in the file.
const headings = { missing: "Missing afterwards", changed: "Changed since, afterwards as in the backup again", back: "Deleted since, afterwards there again" };
const states = { missing: "Missing", changed: "As in the backup", back: "There again" };
// So many of each state show at once, the others on demand.
const shown = 10;

/** @param {Entry[]} entries @param {number} receipts */
function counted(entries, receipts) {
  const counts = entries.filter((e) => e.Kind === "count").length, bookings = entries.length - counts;
  return [
    !bookings ? "" : bookings === 1 ? "1 booking" : bookings + " bookings",
    !counts ? "" : counts === 1 ? "1 cash count" : counts + " cash counts",
    !receipts ? "" : receipts === 1 ? "1 waiting receipt" : receipts + " waiting receipts",
  ].filter(Boolean).join(" · ");
}
// A count says whose it is; what is not in the cashbook says where it is.
/** @param {Entry} e */
const line = (e) =>
  "<li><span>" + esc(dat(e.Data.Date)) + "</span><span>" + described(e) + (e.Kind === "count" && e.Names.Wallet ? " · " + own(e.Names.Wallet) : "") + (e.Receipts ? documentMark : "") +
  (e.General ? "" : "<small>" + own(e.Workspace) + "</small>") + "</span><span>" + esc(signedEur(e)) + "</span></li>";
/** @param {Entry[]} entries */
const list = (entries) => (entries.length ? "<ul>" + entries.map(line).join("") + "</ul>" : "");

/** @param {Losses} losses */
export function lossesView({ Known, Entered, Entries, Receipts }) {
  if (!Known)
    return "<h3>BONFIRE cannot list what is missing afterwards.</h3><p>That is so after an earlier restore, with very old backups, or if the restore test ran before an update: then test the backup again.</p>";
  if (!Entered) return "<h3>Nothing was entered after this backup.</h3>";
  const groups = /** @type {Entry["State"][]} */ (Object.keys(headings)).map((state) => {
    const entries = Entries.filter((e) => e.State === state), receipts = state === "missing" ? Receipts.length : 0, more = entries.slice(shown);
    return !entries.length && !receipts ? "" : "<h3>" + esc(headings[state] + ": " + counted(entries, receipts)) + "</h3>" + list(entries.slice(0, shown)) +
      (more.length ? "<details><summary>Show " + more.length + " more</summary>" + list(more) + "</details>" : "");
  }).join("");
  return (groups || "<h3>No booking is missing afterwards.</h3>") +
    "<p>Everything else is as in the backup again too, such as contacts, events and issued documents.</p>" +
    (groups ? '<button type="button" class="secondary" data-losses="file">Save list as Excel</button>' : "");
}

/** The same as the lines of the file. @param {Losses} losses @param {string} language */
export function lossLines({ Entries, Receipts }, language) {
  /** @param {string} text */
  const worded = (text) => translatedIn(language, text);
  return [
    ...Entries.map((e) => ({
      state: worded(states[e.State]), workspace: worded(namedText({ Name: e.Workspace, General: e.General })), date: e.Data.Date, type: worded(types[e.Kind] || e.Kind),
      text: worded(describedText(e)), amount: e.Data.Amount == null ? null : (outgoing(e) ? -1 : 1) * e.Data.Amount, method: worded(financialLabel(e.Data.Method || "")),
      account: e.Names.Account, to: e.Names.To, wallet: e.Names.Wallet, bar: e.Names.Bar, category: e.Data.Category,
      contact: e.Names.Contact || e.Data.Fields?.issuer || e.Data.Fields?.payer, note: e.Data.Note, documents: e.Receipts,
    })),
    ...Receipts.map((r) => ({
      state: worded(states.missing), date: r.Printed ? r.Printed.slice(0, 10) : today(new Date(r.At)), type: worded("Waiting receipt"),
      text: r.Note || r.Name, amount: r.Amount || null, documents: 1,
    })),
  ];
}

/**
 * Looks it up and shows it in this place, where it can be saved. Whatever comes of that, the restore itself waits for nothing.
 * @param {HTMLElement} place @param {(path: string) => Promise<any>} api @param {{ Name: string, Manifest: { Created: string } }} receipt
 */
export function showLosses(place, api, receipt) {
  /** @type {Losses} */
  let losses;
  const look = async () => {
    place.innerHTML = '<p role="status">Looking up what was entered after this backup…</p>';
    try {
      losses = await api("admin/backup/lost?hash=" + encodeURIComponent(receipt.Hash));
      place.innerHTML = lossesView(losses);
    } catch (error) {
      place.innerHTML = '<p role="status"><b>What is missing afterwards could not be listed.</b> <span>' + esc(error.message) + '</span></p><button type="button" class="secondary" data-losses="again">Retry</button>';
    }
  };
  const save = async () => {
    const language = interfaceLanguage(), { lossSheet } = await onDemand("export");
    const title = translatedIn(language, "After the backup of") + " " + today(new Date(receipt.Manifest.Created));
    download(lossSheet({ title, lines: lossLines(losses, language) }, { language }), title + ".xlsx");
  };
  place.addEventListener("click", ({ target }) => {
    const act = /** @type {Element} */ (target).closest("[data-losses]")?.getAttribute("data-losses");
    if (act === "again") look();
    if (act === "file") save().catch((error) => place.insertAdjacentHTML("beforeend", '<p role="alert">' + esc(error.message) + "</p>"));
  });
  return look();
}
