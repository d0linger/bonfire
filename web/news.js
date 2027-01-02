// What changed in BONFIRE, for the people who work with it: the overview lists
// it until an account confirms it (server/news.go). Whoever changes something
// people will notice adds it here under the next edition (news-edition.js), in
// plain words, the newest first.
import { esc, foldable, icon, newsEdition } from "./shared.js";

// place: where the button leads, as the data of the action behind it.
export const news = [
  {
    edition: 9,
    title: "The search finds pages too",
    text: "Type what you want to do into the search, such as “invoice” or “backup”. Besides bookings and contacts it lists the pages and functions that fit, and opens them.",
  },
  {
    edition: 9,
    title: "The overview on one screen",
    text: "On a computer the figures, what is still to do, the last bookings, the months and the accounts stand together. In the cashbook each booking takes one line, and a click on a heading sorts by it.",
  },
  {
    edition: 9,
    title: "What of your money is free",
    text: "The overview takes invoices still to be paid and money kept for a purpose off the balance. What is left you can spend. No balance changes.",
  },
  {
    edition: 9,
    title: "Your own tasks and deadlines",
    text: "Add your own tasks under “To do”, each with a day, also for every year. “Into the calendar” hands them to the calendar of your phone, which reminds you; BONFIRE itself sends nothing.",
  },
  {
    edition: 9,
    title: "Donations booked as income count too",
    text: "An income whose description says “Spende” now counts for the donation report and stands on the page “Donations”. Name the donor there: amount, date and text of the booking stay as they are. If you have already reported a year with such incomes, start a correction run for it.",
  },
  {
    edition: 9,
    title: "When a receipt is lost",
    text: "The details of an expense without a receipt offer two ways: “Make a substitute receipt”, to be printed and signed, or “No receipt needed”, as for bank charges. The auditors see which of the two it is.",
  },
  {
    edition: 9,
    title: "Auditors get an account of their own",
    text: "Under “Users” an administrator gives it the role “Audit”, the fiscal years to be audited and the day it ends. The auditors read everything there and change nothing. Their questions appear under “To do”, your answers beside the booking.",
  },
  {
    edition: 9,
    title: "One file for the whole year",
    text: "Under “Reports” you get the review package for the whole year: the cashbook, every event, all receipts and a page of contents. Before that it says what is missing.",
  },
  {
    edition: 9,
    title: "The plan for the year fills itself",
    text: "“Plan the year” uses the groups of the report for the general assembly and suggests last year's amounts. You only change what will be different, and the report shows the plan beside the result.",
  },
  {
    edition: 9,
    title: "Who changed a booking, and what",
    text: "The details of a booking list every change: who made it, when, and what stood there before.",
  },
  {
    edition: 9,
    title: "Sign in with finger or face",
    text: "After you sign in on your phone, BONFIRE asks once whether to use its fingerprint or face recognition. From then on one tap is enough, and the password keeps working.",
  },
  {
    edition: 8,
    title: "The report for the general assembly",
    text: "The new page “Reports” has everything you hand over or present. For the general assembly BONFIRE sums up where the money came from and what it was spent on, beside the year before. It suggests a group for each booking; you can change any of them.",
  },
  {
    edition: 8,
    title: "The bank statement ticks off your bookings",
    text: "Open your bank's file in the cashbook under “Compare bank statement”. You see which transfers you have booked already, which are missing, and which booking the bank does not know. What is missing is booked with one tap.",
  },
  {
    edition: 8,
    title: "Others send you their receipts",
    text: "If you do not have the receipt of an expense yourself, send a link to whoever did the shopping. They take a photo without an account, and the receipt waits at its booking until you accept it. An administrator has to allow this once, under “Users”.",
  },
  {
    edition: 8,
    title: "An event fits on your phone",
    text: "On a phone an event shows four figures, what is still to do, and one line for each wallet with its next step. Language and colours have moved to “More”, and the search is at the top.",
  },
  {
    edition: 8,
    title: "See who signed in as you",
    text: "Under “Account and security” you find your last sign-ins with the kind of device. If somebody tried a wrong password, the overview tells you the next time you sign in.",
  },
  {
    edition: 7,
    title: "What needs doing stands at the top",
    text: "Receipts waiting for their booking, expenses without a receipt, invoices to pay: what is open stands right below the figures of the overview, each with the way to it. If nothing is open, nothing is shown.",
  },
  {
    edition: 7,
    title: "An invoice fills in its own form",
    text: "Record an incoming invoice with its PDF, or with a photo that shows its payment code: amount, number, account and contact are filled in, from a PDF the day and the due date too. Compare them, then save. The invoice is read on your device and goes to no other service.",
  },
  {
    edition: 7,
    title: "A receipt finds its booking",
    text: "If you have entered a payment before its receipt, BONFIRE names the booking the receipt fits: the same amount, about the same day, and no receipt yet. One tap attaches it. This needs the square code of a till receipt in the photo.",
  },
  {
    edition: 7,
    title: "A stolen password is no longer enough",
    text: "An administrator can ask for a second step at sign-in: fingerprint, face or a code from an app. It can be for administrators, for everyone who books, or for single users. Whoever needs one is led to where it is set up and has 14 days. Until an administrator chooses that, everything stays as it is.",
  },
  {
    edition: 7,
    title: "Last year's donations, reported in time",
    text: "From January until the report is done, the overview says how many days are left for the tax office. BONFIRE reads first name, last name and date of birth from the descriptions: compare them and take them over in one go. Who is not to be reported, such as a company, is noted beside the donation.",
  },
  {
    edition: 7,
    title: "BONFIRE checks its own books",
    text: "After every update and once a night, BONFIRE compares its totals with those from before and adds up every year again. If a figure differs, the overview says so in red, and the books can only be read until an administrator has decided.",
  },
  {
    edition: 7,
    title: "What a restore takes away",
    text: "Before an administrator restores a backup, BONFIRE lists every booking, cash count and waiting receipt that will be missing afterwards, and what was changed or deleted since then. The list can be saved as an Excel file, so that everything can be entered again.",
  },
  {
    edition: 6,
    title: "No receipt is lost without a network",
    text: "A receipt photographed without a network stays on the phone, even after you close BONFIRE. It is sent by itself when you next open BONFIRE with a network. The overview says how many are still waiting for that.",
  },
  {
    edition: 6,
    title: "Day and amount from the till receipt",
    text: "With the square code of a till receipt in the photo, BONFIRE fills in day and amount by itself. Compare them with the receipt before you save.",
  },
  {
    edition: 6,
    title: "Receipt photos like scans",
    text: "Where the edge of the receipt is clear in the photo, BONFIRE offers to crop it: straight, evenly lit and easy to read. Or you leave the photo as it is.",
    place: { act: "collectReceipts", label: "Add receipts" },
  },
  {
    edition: 6,
    title: "Where to look when the cash does not add up",
    text: "Below a difference, the overview names the entries that explain exactly this amount, such as an invoice you have paid already, a booking entered twice or two digits swapped.",
  },
  {
    edition: 6,
    title: "Ask last year's sponsors again",
    text: "On the page Documents, tick whom to ask. Each gets a letter that says thank you for last year, with a slip to send back. Whoever agrees is then taken over for this year.",
  },
  {
    edition: 6,
    title: "BONFIRE opens faster",
    text: "Issued invoices are loaded only when you open one. Even many of them no longer slow down the start.",
  },
  {
    edition: 6,
    title: "Forgotten your password?",
    text: "The sign-in page says what to do. Even the only administrator gets in again, with one command on the server. For 14 days, all accounts are told that a password was reset there.",
  },
  {
    edition: 5,
    title: "Photograph receipts now, book them later",
    text: "On the phone, take one photo after the other: each is saved at once. “Book receipts” shows them later beside the form of their booking, on the computer too. The overview says how many are waiting.",
    place: { act: "collectReceipts", label: "Add receipts" },
  },
  {
    edition: 5,
    title: "The cashbook starts with its bookings",
    text: "The balance stands beside the title, and the search finds while you type. The filters unfold below their button, and what is needed less often is in the menu “More”. On the phone, a tap anywhere on a booking opens it.",
  },
  {
    edition: 5,
    title: "The cash audit on record",
    text: "On the page Closing, record who audited the cash and with what result. From then on, the page names every booking changed since, with the difference, by whom and when. The protocol to sign comes as a PDF.",
  },
  {
    edition: 5,
    title: "A receipt slip together with its receipt",
    text: "“Print each receipt below its slip” puts both on one sheet. For a single booking the button is in its details.",
  },
  {
    edition: 5,
    title: "Everything about a contact on one page",
    text: "The page Contacts shows what someone pledged, paid, donated or billed, from all years and events, and what is still open. The next invoice and a thank-you letter are one click away.",
  },
  {
    edition: 5,
    title: "The invoices of several sponsors at once",
    text: "On the page Documents, tick the sponsors and answer one question. BONFIRE checks them all first, then issues one original after the other and saves one PDF to print.",
  },
  {
    edition: 4,
    title: "Check bookings beside their receipts",
    text: "“Check receipts” above the list of bookings shows each one beside its receipt. One key marks it as checked and shows the next. What is unclear goes on a list to copy. An account that may only read can do this too.",
  },
  {
    edition: 4,
    title: "Move a booking with its receipts",
    text: "A booking entered in the wrong place goes to its event in one step, and its receipts go with it. An event whose bookings have receipts can now be cleared and deleted as well.",
  },
  {
    edition: 4,
    title: "The last bookings on the overview",
    text: "On a computer they now stand right below the figures, and a click opens the booking.",
  },
  {
    edition: 4,
    title: "Every sheet for an event in one PDF",
    text: "“Event folder” on the page Documents holds a list to sign for the wallets, a count sheet for each of them, the prices, and lines to write on should the network fail.",
  },
  {
    edition: 4,
    title: "Count with one hand",
    text: "On the phone, each note and coin has keys for 1, 5 and 10 pieces or a whole roll. “Undo” takes back the last tap, and the screen stays on while you count.",
  },
  {
    edition: 4,
    title: "The copy in S3 is tested too",
    text: "The scheduled restore test now takes the local backup and the one in S3 storage in turn. The page Backup says for each when a test last passed.",
  },
  {
    edition: 4,
    title: "The audit log is checked every week",
    text: "BONFIRE logs every change to your books. Every Sunday it checks that no line of that log was altered or removed, keeps the result, and warns the administrators if something is wrong.",
  },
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
  const before = fresh.filter((item) => item.edition < newsEdition), latest = fresh.length - before.length;
  return foldable("whats-new", "New in BONFIRE",
    list(fresh.filter((item) => item.edition === newsEdition)) +
    (before.length ? '<details id="older-news"' + (older ? " open" : "") + "><summary>" + esc("Older changes (" + before.length + ")") + "</summary>" + list(before) + "</details>" : "") +
    '<div class="actions"><button type="button" data-act="newsSeen">Got it</button></div>',
    folds, { cl: "news", hint: latest === 1 ? "1 change with the last update" : latest + " changes with the last update", way: "Show" });
}
