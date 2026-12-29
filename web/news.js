// What changed in BONFIRE, for the people who work with it: the overview lists
// it until an account confirms it (server/news.go). Whoever changes something
// people will notice adds it here under the next edition, in plain words, the
// newest first.
import { esc, foldable, icon } from "./workplace.js";

// place: where the button leads, as the data of the action behind it.
export const news = [
  {
    edition: 3,
    title: "The yearly report as an Excel file",
    text: "The page Closing saves the year's bookings in the columns of the annual report. Its sums calculate, and the auditors have their lines.",
  },
  {
    edition: 3,
    title: "Bookings for your own spreadsheet",
    text: "Above the list of bookings, “Copy rows” and “Save as Excel” take along what the list shows, with every filter applied.",
  },
  {
    edition: 3,
    title: "Check the cash at any time",
    text: "On the overview, enter what the accounts hold today. BONFIRE compares the sum with the book balance and remembers the day. A booking that was missing settles the difference once it is entered.",
  },
  {
    edition: 3,
    title: "A shorter overview on the phone",
    text: "Four figures and the last bookings come first, and a tap opens a booking. The chart and the plan open with a tap on their title.",
  },
  {
    edition: 3,
    title: "PDF receipts on the phone",
    text: "In the app on the phone, a PDF receipt opens above its booking, page by page, and can be enlarged. One that cannot be shown is saved on the device.",
  },
  {
    edition: 3,
    title: "Delete a booking and bring it back",
    text: "A booking can now be deleted together with its receipt. For 20 seconds this can be undone, and later the booking can be entered again from “Deleted bookings” at the end of the list. A receipt moves to another booking without choosing its file again.",
  },
  {
    edition: 3,
    title: "Backups right after the bookings",
    text: "On the page Backup, an administrator can have BONFIRE save 15 minutes after the last booking. Older backups are thinned out in steps, and one of each year stays for 8 years. The present schedule stays until someone changes it.",
  },
  {
    edition: 2,
    title: "Receipts in the installed app",
    text: "“Open receipt” now also works in the app on the phone, where a photo appears in BONFIRE.",
  },
  {
    edition: 2,
    title: "Overview and cashbook",
    text: "The overview's figures lead to the entries they count, and below them stands what open events have not handed over yet. The cashbook lists the opening balance with its number.",
  },
  {
    edition: 2,
    title: "Filter by business partner and amount",
    text: "The filter shows what was paid to one supplier or received from one sponsor. It stays after a reload and can be saved under a name.",
  },
  {
    edition: 2,
    title: "Find the booking of a receipt",
    text: "When a receipt is filed under a booking, those without a document come first, with their date and amount, and can be searched.",
  },
  {
    edition: 2,
    title: "Pay with the banking app",
    text: "An expense that pays an invoice shows a code to scan. BONFIRE says when the IBAN is not the one of the last payment.",
  },
  {
    edition: 2,
    title: "Sent or not sent yet",
    text: "The documents page says how and when each issued document went out. Those issued earlier can be recorded several at once.",
  },
  {
    edition: 1,
    title: "Receipt together with the booking",
    text: "Take the photo or choose the file right in the form. Booking and receipt are saved in one step.",
    place: { act: "docRecord", quickKind: "expense", label: "Open the form" },
  },
  {
    edition: 1,
    title: "New contact inside the form",
    text: "A supplier or sponsor who is not in the list yet is entered there and saved with the booking.",
  },
  {
    edition: 1,
    title: "Expense with one tap",
    text: "The plus button on the phone offers “Expense with receipt”, which opens the camera at once, and “Income received”.",
    place: { act: "quickRecord", label: "Show the choice" },
  },
  {
    edition: 1,
    title: "Closed by mistake",
    text: "After Cancel or ×, an entry can be brought back for 20 seconds.",
  },
  {
    edition: 1,
    title: "Connection lost while saving",
    text: "BONFIRE checks by itself whether the booking arrived, and says so.",
  },
];
export const newsEdition = Math.max(...news.map((item) => item.edition));

/**
 * The news an account has not confirmed yet: those of the last edition, and
 * the older ones folded under them. book: the page its entries go to. folds:
 * as for the overview it stands on. older: whether the older ones are open.
 */
export function newsCard(seen, book, folds = null, older = false) {
  const fresh = news.filter((item) => item.edition > seen);
  if (!fresh.length) return "";
  const way = ({ act, quickKind, label }, title) =>
    '<button type="button" class="secondary" data-act="' + act + '" aria-haspopup="dialog" aria-label="' + esc(label + ": " + title) + '"' +
    (quickKind ? ' data-quick-kind="' + quickKind + '" data-quick-page="' + esc(book) + '"' : "") + ">" + esc(label) + "</button>";
  const list = (items) =>
    "<ul>" +
    items.map((item) =>
      "<li>" + icon("Check") + "<div><strong>" + esc(item.title) + "</strong><p>" + esc(item.text) + "</p></div>" +
      (item.place && book ? way(item.place, item.title) : "") + "</li>").join("") +
    "</ul>";
  const before = fresh.filter((item) => item.edition < newsEdition);
  return foldable("whats-new", "New in BONFIRE",
    list(fresh.filter((item) => item.edition === newsEdition)) +
    (before.length ? '<details id="older-news"' + (older ? " open" : "") + "><summary>" + esc("Older changes (" + before.length + ")") + "</summary>" + list(before) + "</details>" : "") +
    '<div class="actions"><button type="button" data-act="newsSeen">Got it</button></div>',
    folds, { cl: "news", hint: fresh.length === 1 ? "1 change" : fresh.length + " changes" });
}
