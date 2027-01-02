import { cashSettlement, settlementLabel, allocationFields, bindReceiptChoices, handoverTargets, handoverFields } from "./wallet-receipts.js";
import { bulkWalletFields, bindWalletBatch, clearWalletBatches, submitWalletBatch } from "./wallet-batch.js";
import { countSummary, countTitle, nextWallet, savedCount } from "./closing-counts.js";
import { eventOverview, refreshIcon, walletCard } from "./event-phone.js";
import { cashbookOverview, heldLine } from "./cashbook-overview.js";
import { freePanel } from "./free-money.js";
import { ownTasks, tellTasks, watchTasks } from "./own-tasks.js";
import { fiscalPicker } from "./fiscal-picker.js";
import { afterObserved, closingChecklist, closingIssues, closingVerdict, unpaidBillsNote } from "./closing.js";
import { closure } from "./context.js";
import { bookingPicker, narrowPicker, showPicked } from "./booking-picker.js";
import {
  addressQuery, bookingPartners, boundToSpace, documentChoices, filterTitles, flowChoices, keepFilters, keptAtMost, keptFilters, keptFull, keptName, keptNameProblem,
  knownFilters, listQuery, partnerNames, partnerOf, queriedList, sameList,
} from "./booking-filters.js";
import { correctionDifferences, hold, recordValues, restoreValues, travelling } from "./record-recovery.js";
import { fireDirectory, balanceTable, balanceLines, allBalancesForm, priorBalancesForm } from "./fire-accounts.js";
import { countingIn, denominationFields, showPieces, tapPiece } from "./pieces.js";
import { floatFields, openingFloatHint, suggestedFloat, updateFloatInput, walletDirectory, walletPicker } from "./wallet-catalog.js";
import { stepCard, stepNotice, stepWays } from "./second-step.js";
import { attemptsNotice } from "./sign-in-attempts.js";
import { codeList, supportsPasskeys, usePasskey } from "./personal-passkeys.js";
import { byTouch, fingerCard, fingerForm, keepFinger, keptFinger } from "./finger.js";
import { openingState } from "./balances.js";
import { canOpenConsole, keepsBooks, seesReports } from "./workplace.js";
import { logLine } from "./workspace-log.js";
import { mountPasswordChange } from "./password-change.js";
import { decisionControl, toggleDecision } from "./decision.js";
import { amountField, button, field, form, label, option, panel, popupForm, select, wording } from "./forms.js";
import { onDemand as fetchPart } from "./on-demand.js";
import { booksAlarm } from "./book-check-text.js";
import { pageRelease } from "./release.js";
import contracts from "./contracts.json" with { type: "json" };
import { displayProof } from "./document-preview.js";
import {
  icon,
  esc,
  bookState,
  flowAmount,
  panelHeading,
  titleOf,
  pageIcon,
  sectionOf,
  modules,
  consolePages,
  route,
  navigation,
  quickNavigation,
  quickPages,
  moreLabel,
  tabs,
  eventTabs,
  onlineEventTabs,
  adminTabs,
  recordKinds,
  overview,
  balanceLine,
  walletTable,
  uncountedWallets,
  walletsByBar,
  dat,
  balanceFigures,
  balanceHead,
  balanceStrip,
  moreMenu,
  own,
  described,
  named,
  describedText,
  documentMarks,
  namedText,
  appNamed,
  outgoing,
  trendEvents,
  heldByEvents,
  foldable,
  budgetSlot,
  countToDo,
  joinToDo,
  openEventsMoney,
  periodText,
} from "./workplace.js";
import { remindAgain, remindableClaims, sponsorshipStatus } from "./sponsorship.js";
import { attachmentLimit } from "./photo.js";
import { newsEdition } from "./news-edition.js";
import { documentField, fitDocument, invoiceNote, offerCuts, putFiles, receiptField, showPages } from "./photo-pages.js";
import { festivalPanel } from "./festabrechnung.js";
import { assignedPanel, assignmentFields, bindAssignmentChoices, journalNumber, sheetPanel, sheetUnavailable } from "./event-bookings.js";
import { amountInput, byName, clipText, clockTime, denominationNeeds, financialLabel, isGift, laterDay, mailRecipient, mergedContact, openAdvances, openBills, typedCents } from "./domain.js";
import { bindSlips, slipFields } from "./slip-choice.js";
import { receiptPages } from "./slip-receipts.js";
import { renewalFields, renewalList, renewalPanel, renewedReceivable, renewedReceivables, showRenewalTotal } from "./sponsor-renewals.js";
import { markWrong, refusedAmount, watchAmounts } from "./amount-field.js";
import { groupedIBAN, plainIBAN, possibleIBAN } from "./iban.js";
import { payBox, payCheck } from "./pay-code.js";
import { bindTicks, noteOf, sendingEntry, sendingFields, sendingNotes, sendingState, stillToNote, unsent } from "./sending.js";
import { zipSync } from "fflate";
import { attachButton, bookingDetail, isImportedBooking, receiptAddress, sourceDetails } from "./booking-detail.js";
import { bookingSearch, searchExample } from "./booking-search.js";
import { positions, lineCents } from "./positions.js";
import { bindLineEditor } from "./line-editor.js";
import { mergeWord } from "./word-profile.js";
import { importTemplate } from "./templates.js";
import { preview, csv, workbook, evidence, evidenceFiles, journalNumbers, plainName } from "./exchange.js";
import { copiedRows, reportable, reportLines, sumOf } from "./booking-rows.js";
import { bookOn, canCheck, checkedBalances, waitingNote } from "./balance-check.js";
import { bankBar, bankWay } from "./bank-bar.js";
import { toldWith } from "./bank-entry.js";
import { fileAvailable, attachmentNameFits, evidenceMime, evidenceName } from "./evidence.js";
import { auditResults } from "./cash-audit.js";
import { contactBook, contactBookings, contactHead, contactLines, contactsFound } from "./contact-page.js";
import { runActions, runCount, runFields, showRun } from "./invoice-run.js";
import { inOrder, isNewestFirst, newestFirst, pressed, turned } from "./journal-order.js";
import { askActions, askCount, askFields } from "./sponsor-letters.js";
import { checkFrame, checkReceipts, evidenceOf, keptMarks, lookedAt } from "./receipt-check.js";
import { receiptPlace, shelf, showReceipt } from "./receipt-view.js";
import { countWaiting, receiptOutbox } from "./receipt-outbox.js";
import { fillFromCode, fillFromPhotos, knowCode, showFromCode, takesDay } from "./receipt-fields.js";
import { fillFromInvoice, showFromInvoice } from "./invoice-fields.js";
import { matches, matchText } from "./receipt-match.js";
import { cameTask, showRequest } from "./receipt-request.js";
import { answerShown, askedLine, unreadAnswers } from "./asked-bookings.js";
import { collectFrame, collectReceipts, sentText, sheetToReopen, sheetWaits, signOutLeaves, signOutQuestion, stuckText, takenLine, waitingReceiptsNote, waitingTask } from "./waiting-receipts.js";
import { deletion, goingAlong, moving, removedList } from "./removed-bookings.js";
import { donationYear, reportsPage } from "./reports-page.js";
import {
  createVault,
  readVault,
  unlock,
  save,
  slots,
  recoverReadOnly,
} from "./store.js";
import { download, laterDownload, pdfTab, closePDFs, b64, checkSize, from64 } from "./files.js";
import { offlineScreens, readinessNotes } from "./offline.js";
import {
  types,
  denom,
  monetary,
  totalPieces,
  visible,
  poolCount,
  availableNumbers,
  journalMatches,
  documentedBookings,
  documentsOnBookings,
  offeredPresets,
  presetSet,
  likelyDuplicates,
  countID,
  bookingDate,
  today,
  eur,
  summary,
  eventResultRows,
  closingCountTotal,
  latePostings,
  priceIssue,
  untracedObservation,
  staysInPeriod,
  standingBalances,
  auditLogNotice,
  auditLogState,
  backupNotices,
  backupState,
  failedTests,
} from "./domain.js";
import { logoProfiles, profiles, profileID } from "./export-profiles.js";
import { letterTitles, replacementNote } from "./letter-texts.js";
import { letterErrors } from "./letter-errors.js";
import { answerOf, isPage, listening, mayChange, noAnswer, patience, reach, refusal, severally, silence } from "./reach.js";
import {
  receiptForm,
  cashPayments,
  invoicesDue,
  severalInvoices,
  currentOriginal,
  seriesForProfile,
  documentGroups,
  documentKind,
  documentKinds,
  folderSheets,
  documentRequest,
  issuedOriginals,
  replyDay,
  sponsorsToAsk,
  thanksFor,
  templateGroups,
  templateState,
  unaskedToday,
} from "./documents.js";
import { sampleAsked, sampleRows, samplePrices, sampleSubject } from "./template-samples.js";
import { sourceText, startLanguage, verbatim } from "./i18n.js";
import { documentDate, interfaceLanguage, translatedIn } from "./document-text.js";
// What the scripts loaded on demand take from this one.
export * from "./shared.js";
// Texts are written in English below and shown in the chosen language.
startLanguage();
const article = document.querySelector("article"),
  nav = document.querySelector("nav"),
  notice = document.querySelector("#notice"),
  confirmation = document.querySelector("#confirmation"),
  state = document.querySelector("#state");
// An error interrupts a screen reader (#notice is an alert); a confirmation
// waits until it has finished speaking and looks like a success.
function confirmDone(text) {
  notice.textContent = "";
  confirmation.textContent = text;
}
// What the page confirms once it is drawn anew.
let confirmNext = "";
// A step that cannot be undone asks once more, in a small dialog above the
// editor it came from, or above the page (from: null). Cancel takes the focus,
// so Enter or Escape alone removes nothing.
function confirmStep(title, body, act, from = entryDialog) {
  // An editor closed meanwhile, as when the session ended during a request, asks nothing.
  if (from && !from.open) return Promise.resolve(false);
  return new Promise((resolve) => {
    const d = document.createElement("dialog");
    d.className = "entry-modal confirm-step";
    d.setAttribute("aria-labelledby", "confirm-step-title");
    d.setAttribute("aria-describedby", "confirm-step-body");
    d.innerHTML = '<h2 id="confirm-step-title">' + esc(title) + '</h2><div id="confirm-step-body">' + body + "</div>" +
      '<div class="actions"><button type="button" data-confirm="yes">' + esc(act) + '</button><button type="button" class="secondary" data-confirm="no">Cancel</button></div>';
    d.addEventListener("click", (e) => {
      const b = e.target.closest("[data-confirm]");
      if (b) d.close(b.dataset.confirm);
    });
    // It goes with the dialog it came from, as when the session ends, and then removes nothing.
    const withdraw = () => d.open && d.close("no");
    from?.addEventListener("close", withdraw, { once: true });
    d.addEventListener("close", () => {
      from?.removeEventListener("close", withdraw);
      d.remove();
      resolve(d.returnValue === "yes" && (!from || from.open));
    }, { once: true });
    document.body.append(d);
    d.showModal();
    d.querySelector('[data-confirm="no"]').focus();
  });
}
// What became of the photo of the entry being saved: "" when kept in its size,
// "reduced", or "converted" to a JPEG.
let photoReduced = "";
// An account number is typed or pasted as it stands on the invoice and shown
// in groups of four once its field is left.
const ibanField = (n, t) =>
  label(t, '<input name="' + n + '" type="text" maxlength="60" autocomplete="off" autocapitalize="characters" spellcheck="false" data-iban>');
document.addEventListener("change", (e) => {
  if (e.target.matches?.("[data-iban]")) e.target.value = groupedIBAN(e.target.value);
});
// It is saved without spaces, and not at all where it cannot be right.
function checkedIBAN(name, value) {
  const iban = plainIBAN(value);
  if (iban && !possibleIBAN(iban)) throw Object.assign(Error("This IBAN is not valid. Check its characters."), { field: name });
  return iban;
}
watchAmounts();
const entryDialog = document.querySelector("#entry-dialog");
let entryTrigger, recordBaseline, recordAttempt, suspendedRecord;
// While waiting receipts are booked: all of them, the place of the one beside
// the open form, their files and where it is shown. In the details of a booking
// only where the one is shown that was asked for.
let receiptRun = null, cameShown = null;
const receiptInHand = (run = receiptRun) => run?.list[run.at];
function endReceiptRun() {
  receiptRun?.place.clear();
  cameShown?.clear();
  receiptRun = cameShown = null;
}
// Counts the sign-ins that ended during work. An answer that arrives after
// the end of its sign-in is not applied.
let endedSignIns = 0;
function openEditor(trigger, title, content, selector = "") {
  entryTrigger = trigger;
  lineEntry = null;
  endReceiptRun();
  entryDialog.classList.remove("detail-drawer", "wide-dialog", "search-dialog", "print-report", "receipt-check", "receipt-booking");
  entryDialog.innerHTML =
    '<div class="panel-head"><h2 id="entry-title">' +
    esc(title) +
    '</h2><button type="button" class="entry-close" data-act="cancel" aria-label="Close" title="Close">×</button></div>' +
    selector +
    content +
    '<div class="entry-status" role="status"></div><div class="entry-error" id="entry-error" role="alert"></div>';
  if (!entryDialog.open) entryDialog.showModal();
  // What follows in the same dialog begins at its top.
  else entryDialog.scrollTop = 0;
  entryDialog
    .querySelector("form input:not([type=hidden]), form select, form textarea")
    ?.focus();
}
function openReasonEditor(trigger, title, subject, saveReason) {
  openEditor(
    trigger,
    title,
    "<p>" +
      esc(subject) +
      "</p>" +
      form(
        "entry-reason",
        field("reason", "Reason", "text", true),
        title,
        button("cancel", "Cancel", true),
      ),
  );
  entryDialog.querySelector("form").addEventListener("submit", (event) => {
    event.preventDefault();
    event.stopPropagation();
    action(async () => {
      const reason = new FormData(event.target).get("reason").trim();
      if (!reason) throw Error("Enter a reason.");
      await saveReason(reason);
      show();
      closeEditor();
    });
  });
}
// duplicateConfirmed: the booking whose duplicate warning was answered by
// saving again, kept while its entry is suspended by an ended sign-in, so
// the resumed entry does not ask twice.
let duplicateConfirmed = "";
// Of the same button in several places the one that shows.
const shownFirst = (buttons) => [...buttons].find((b) => b.getClientRects().length) || buttons[0];
// What takes the focus for a button that does not show: that of the folded menu
// it is in, or on a phone the quick navigation's in place of the page's own.
const standIn = (target) =>
  target.getClientRects().length ? target
    : target.closest("details.menu")?.querySelector("summary") ||
      (target.dataset.act === "focusEntry" && shownFirst(document.querySelectorAll('#tabbar [data-act="quickRecord"]'))) || article;
// Until the signal ends it, closing the dialog is possible although something runs: that is given up with it.
function mayGiveUp(signal) {
  entryDialog.addEventListener("click", (e) => e.target.closest('[data-act="cancel"]') && closeEditor(), { signal });
  entryDialog.addEventListener("cancel", (e) => e.target === entryDialog && closeEditor(), { signal });
}
function closeEditor() {
  if (!suspendedRecord) {
    dropDraft();
    duplicateConfirmed = "";
  }
  if (!entryDialog.open) return;
  entryDialog.close();
  releaseSharedReceipt();
  endReceiptRun();
  entryDialog.classList.remove("detail-drawer", "print-report", "receipt-check", "receipt-booking");
  delete entryDialog.dataset.recordWorkspace;
  entryDialog.replaceChildren();
  recordBaseline = recordAttempt = lineEntry = null;
  awaitsServer = 0;
  // A reduced photo belongs to the entry in the dialog; closing it discards both.
  photoReduced = "";
  edit = null;
  const key = [
    "data-link-wallet",
    "data-handover",
    "data-assign-bookings",
    "data-unassign-booking",
    "data-sheet-result",
    "data-sheet-remove",
    "data-wallet-action",
    "data-catalog-edit",
    "data-year-edit",
    "data-event-edit",
    "data-event-cleanup",
    "data-booking-detail",
    "data-edit",
    "data-lifecycle",
    "data-settle",
    "data-open-form",
    "data-original",
    "data-sending",
    "data-cash-audit",
    "data-own-task",
    "data-act",
  ].find((k) => entryTrigger?.hasAttribute(k));
  const target = entryTrigger?.isConnected
    ? entryTrigger
    : key &&
      (shownFirst(article.querySelectorAll(
        "[" + key + '="' + CSS.escape(entryTrigger.getAttribute(key)) + '"]',
      )) ||
        // An original that was corrected has no Correct button any more: its first
        // file button takes over, or the search field where the search hides its row.
        (key === "data-original" &&
          (article.querySelector(
            '.originals tr:not([hidden]) [data-file="' + CSS.escape(entryTrigger.dataset.original) + '"]',
          ) ||
            article.querySelector("#original-search"))));
  // A sponsor just renewed has no button any more, and nothing is ticked: the list keeps the focus.
  const place = target && !target.disabled ? standIn(target) : (entryTrigger?.matches("#renewals *") && article.querySelector("#renewals h2")) || article;
  place.focus({ preventScroll: true });
  entryTrigger = null;
}
function dismissEditor() {
  if (entryDialog.querySelector('[data-act="resumeRecord"]')) suspendedRecord = null;
  const form = entryDialog.querySelector("#record");
  const files = form ? entryFiles(form) : [];
  const lost = !offlineEnabled && form && onlineUser && s && !suspendedRecord && (files.length || recordChanged())
    ? { draft: recordDraft(form, unconfirmedWrites.has(s.event.ID)), files, what: own([form.elements.Label?.value.trim(), form.elements.amount?.value.trim() && "€ " + form.elements.amount.value.trim()].filter(Boolean).join(" · ")) }
    : null;
  closeEditor();
  if (lost) offerBringBack(lost);
}
// An entry closed with something in it, by mistake perhaps, can be brought back
// for a moment, its chosen files included, and so can a booking just deleted:
// removal names its deletion. The offer is held by this page alone.
const discardedNote = document.querySelector("#discarded");
const bringBackSeconds = 20;
let discarded = null;
function dropDiscarded() {
  clearInterval(discarded?.timer);
  discarded = null;
  discardedNote.replaceChildren();
}
function offerBringBack(entry) {
  dropDiscarded();
  discarded = entry;
  let left = bringBackSeconds;
  // The seconds are for the eye: read out, they would never stop.
  discardedNote.innerHTML =
    "<p><span>" + (entry.removal ? "Deleted" : "Entry discarded") + "</span>" + (entry.what ? ": <strong>" + entry.what + "</strong>" : "") + "</p>" +
    '<button type="button" data-act="bringBack"><span>' + (entry.removal ? "Undo" : "Bring back") + '</span> <span aria-hidden="true" translate="no">(' + left + " s)</span></button>";
  const seconds = discardedNote.querySelector("[aria-hidden]");
  entry.timer = setInterval(() => {
    // Not taken away under the finger or the keyboard's focus.
    if (discardedNote.matches(":focus-within") || (matchMedia("(hover: hover)").matches && discardedNote.matches(":hover"))) return;
    if (--left > 0) seconds.textContent = "(" + left + " s)";
    else dropDiscarded();
  }, 1000);
}
async function bringBack() {
  if (!discarded || entryDialog.open) return;
  if (discarded.removal) return undoDeletion(discarded);
  const entry = discarded, { draft, files } = entry, turn = endedSignIns;
  dropDiscarded();
  // The files come back from this page, a shared receipt too: its copy on the
  // device went as the entry was closed.
  suspendedRecord = { ...draft, sharedReceipt: "" };
  try {
    await resumeRecord(files);
    keepDraft();
  } catch (error) {
    // Once its form is open, the entry is there, whatever its check says.
    if (entryDialog.querySelector("#record")) throw error;
    // A sign-in that ended meanwhile keeps the entry itself, for its account.
    if (error.signedOut || turn !== endedSignIns) throw error;
    suspendedRecord = null;
    dropDraft();
    // The offer stands again, as without a connection.
    offerBringBack(entry);
    throw error;
  }
}
// Escape is easily pressed by mistake: an entry with typed changes asks
// before it is discarded, and a second Escape discards it.
function recordChanged() {
  const form = entryDialog.querySelector("#record");
  // Pages photographed one after the other are work as well; a single file is chosen again at once.
  return !!form && !!recordBaseline &&
    (entryFiles(form).length > 1 || !!form.dataset.filesGone || JSON.stringify([...recordValues(form)]) !== JSON.stringify([...recordBaseline]));
}
// A booking typed in this tab outlives a reload or a crashed tab: its values
// stay in the tab's session storage, which ends with the tab, until it is
// saved or discarded, and the next start in this tab offers to resume it.
const draftKey = "bonfire-record-draft";
function storeDraft(draft) {
  try {
    sessionStorage.setItem(draftKey, JSON.stringify({ ...draft, baseline: draft.baseline ? [...draft.baseline] : null, values: [...draft.values] }));
  } catch {
    // A large file can fill the storage: the attempt is then kept without
    // it, which still lets the server say whether the save arrived.
    // Only a supporting document's file, which the resend checks by its
    // digest, is left out; a save that holds another file is not kept.
    if (draft.attempt && draft.attempt.Ops.every((o) => !o.Data?.File || o.Data.Fields?.sha256)) {
      const attempt = { ...draft.attempt, Trimmed: true, Ops: draft.attempt.Ops.map((o) => (o.Data?.File ? { ...o, Data: { ...o.Data, File: "" } } : o)) };
      try {
        sessionStorage.setItem(draftKey, JSON.stringify({ ...draft, attempt, baseline: draft.baseline ? [...draft.baseline] : null, values: [...draft.values] }));
        return;
      } catch {
        // Not even that fits: handled below.
      }
    }
    // A full or blocked storage keeps the draft in this page only, and an
    // older stored one is not offered later in its place.
    dropDraft();
  }
}
function dropDraft() {
  try {
    sessionStorage.removeItem(draftKey);
  } catch {
    /* Nothing was stored. */
  }
}
function storedDraft() {
  try {
    const d = JSON.parse(sessionStorage.getItem(draftKey) || "null");
    return d && Array.isArray(d.values) ? { ...d, baseline: d.baseline ? new Map(d.baseline) : null, values: new Map(d.values) } : null;
  } catch {
    return null;
  }
}
// The files chosen for an entry, also while its type shows no field for them.
const entryFiles = (form) => [...(form.elements.file?.files || form.heldFiles || [])];
// The entry open in the dialog, as a session end or a reload keeps it. An
// attempt whose save is unconfirmed goes along, so resuming checks the server
// before anything is saved again.
function recordDraft(form, withAttempt) {
  const files = entryFiles(form);
  return {
    user: onlineUser.user, role: onlineUser.role, year: selectedYear, workspace: s.event.ID,
    page, kind, edited: edit?.ID, revision: edit?.Revision, baseline: recordBaseline,
    values: recordValues(form), held: form.heldValues, copiedContact: carriedContact(form), attempt: withAttempt ? recordAttempt : null,
    // The chosen invoice's supplier, which a form without a contact field
    // carries unseen, and the values it filled in, which another invoice replaces.
    billContact: form.dataset.billContact || "", billFilled: form.dataset.billFilled || "",
    claimFilled: form.dataset.claimFilled || "",
    // The shared receipt the document holds, which comes back with it, unless
    // it was taken out of the form. The other files chosen do not.
    sharedReceipt: entryDialog.dataset.sharedReceipt || "",
    sharedChosen: files.some(isSharedFile), files: files.length,
    // What an earlier resumption could not bring back is still missing.
    filesGone: form.dataset.filesGone || "",
    waitingReceipt: receiptInHand()?.ID || "",
    walletAction: entryTrigger?.dataset.walletAction,
    file: !!files.length, donorAccess,
    // A reduced or converted photo belongs to the attempt that carried it.
    photoReduced,
    // The line of a bank statement it is entered for.
    line: lineEntry,
  };
}
// Kept on every change, and after a save that did not close the dialog.
function keepDraft() {
  const form = entryDialog.querySelector("#record");
  if (offlineEnabled || !form || !onlineUser || !s || suspendedRecord) return;
  const uncertain = unconfirmedWrites.has(s.event.ID);
  if (!uncertain && !recordChanged()) return dropDraft();
  storeDraft(recordDraft(form, uncertain));
}
// A payment's contact or amount changed by hand, or a repayment's amount,
// cleared included, is the user's: no receivable or advance chosen afterwards
// replaces it. Registered first, so the draft keeps that too.
entryDialog.addEventListener("input", (e) => {
  const form = e.target.form, name = e.target.name;
  if (form?.id !== "record" || !["payment", "reimbursement"].includes(kind) || edit || !["Contact", "amount"].includes(name)) return;
  form.dataset.claimFilled = JSON.stringify({ ...JSON.parse(form.dataset.claimFilled || "{}"), [name]: null });
});
// The search among the entries a document can belong to. Its choice is made
// before the draft is kept.
entryDialog.addEventListener("input", (e) => {
  if (!e.target.matches("[data-pick-search]")) return;
  const byID = new Map(rows().map((r) => [r.ID, r])), found = listSearch(e.target.value, journalNumberOf());
  narrowPicker(e.target.closest("fieldset"), (id) => byID.has(id) && !!found(byID.get(id)), !!e.target.value.trim());
});
// An entry clicked is chosen by hand, also one the search had chosen already.
entryDialog.addEventListener("click", (e) => {
  if (e.target.matches(".pick-row input")) delete e.target.closest("fieldset").dataset.proposed;
});
// Enter looks no further there; it must not save.
entryDialog.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target.matches("[data-pick-search]")) e.preventDefault();
});
// Files chosen by hand settle what a resumed entry was missing.
entryDialog.addEventListener("input", (e) => {
  if (e.target.type === "file" && e.target.name && e.target.form) delete e.target.form.dataset.filesGone;
});
// What is typed into a payment shows in its code at once. A method chosen by
// hand stays, whichever invoice is chosen afterwards, and an account typed or
// taken out by hand stays until another invoice or payee is chosen.
entryDialog.addEventListener("input", (e) => {
  const form = e.target.form, name = e.target.name;
  if (form?.id !== "record" || name === "field_bill") return;
  if (name === "Method") form.dataset.methodChosen = "true";
  if (name === "field_iban") form.dataset.ibanTyped = "true";
  if (name === "Date") form.dataset.dayTyped = "true";
  // What the program fills in here says so in the same way, by the amount alone.
  if (name === "amount" && e.isTrusted) form.dataset.amountTyped = "true";
  // Typed, pasted or chosen, another field is no longer the invoice's, also where its value stays the same.
  delete form.fromInvoice?.held[name];
  if (["Contact", "newContactIban"].includes(name)) fillTransfer(form);
  const box = form.querySelector(".pay-code[hidden]");
  showTransfer(form);
  // The method stands at the end of the form, what a transfer needs above it.
  if (box && !box.hidden) box.scrollIntoView({ block: "nearest" });
});
entryDialog.addEventListener("input", keepDraft);
// Changed by hand or by another field, a day or an amount no longer comes from
// the receipt's code, nor anything else from the invoice. Looked at after every
// listener.
for (const type of ["input", "change"])
  entryDialog.addEventListener(type, ({ target: { form } }) => {
    if (form?.fromCode) setTimeout(() => form.isConnected && (showFromCode(form), showFromInvoice(form)));
  });
// A shared receipt leaves the device once its document is saved or discarded;
// until then a reload brings it back. Done as the entry closes: the dialog says
// so only with the next frame, when the entry resumed in it may hold the receipt.
let released = Promise.resolve();
function releaseSharedReceipt() {
  const shared = entryDialog.dataset.sharedReceipt;
  delete entryDialog.dataset.sharedReceipt;
  // A draft set aside as the session ended keeps it for its resumption.
  if (!shared || suspendedRecord?.sharedReceipt === shared) return;
  releaseTabReceipt(shared);
  if ("caches" in window) released = caches.open("share-pending").then((cache) => cache.delete(shared)).then(() => {}, () => {});
}
// A shared receipt or a shortcut waits while another entry is open, such as a
// resumed draft, and is taken once that closes.
entryDialog.addEventListener("close", () => {
  // Removed before the next one is looked for, so it is not opened again.
  if (!offlineEnabled && s && onlineUser) void released.then(lookForArrival);
});
// A field that refuses the save is shown, also where its part was folded away.
entryDialog.addEventListener("invalid", (event) => event.target.closest("details:not([open])")?.setAttribute("open", ""), true);
entryDialog.addEventListener("cancel", (event) => {
  // Leaving the camera or the choice of a file sends the same event from its
  // field, which closes nothing here.
  if (event.target !== entryDialog) return;
  event.preventDefault();
  if (busy) return;
  if (recordChanged() && !entryDialog.querySelector(".discard-check")) {
    // A form locked until its save is confirmed answers nothing: it asks below.
    const form = entryDialog.querySelector("#record");
    (form.inert ? form : form.querySelector(".actions"))?.insertAdjacentHTML(
      form.inert ? "afterend" : "beforebegin",
      '<div class="discard-check" role="alert"><p>Discard the entry you typed?</p><div class="actions">' +
        button("keepRecord", "Keep editing") + button("cancel", "Discard entry", true) + "</div></div>",
    );
    entryDialog.querySelector('[data-act="keepRecord"]')?.focus();
    return;
  }
  dismissEditor();
});
const heading = (t) => "<h1>" + esc(t) + "</h1>";
let profilesLocal = [];
let importFile = null,
  importRole = "",
  globalRows = [],
  imported = [],
  chosenPeriod = "",
  syncDetail = "";
let auditRows = [],
  logged = false;
let s,
  page = "Übersicht",
  kind = "income",
  edit = null,
  auth = "",
  events = [],
  saved = false,
  filter = "",
  journalFilters = {},
  busy = false;
// Preserve legacy device data until a separate migration is agreed.
const offlineEnabled = false;
const sw = undefined;
if (!offlineEnabled && navigator.serviceWorker)
  navigator.serviceWorker
    .getRegistration()
    .then((registration) => registration?.update())
    .catch(() => {});
// Receipts shared from a phone's share sheet arrive through a worker scoped
// to /share/ alone, which caches no file of the app.
if (!offlineEnabled && navigator.serviceWorker)
  navigator.serviceWorker.register("/share-sw.js", { scope: "/share/" }).catch(() => {});
// The release this page's script was built from, and the one the server runs.
// They differ when an old copy of the page was served, as by a caching proxy
// after an update: the page then offers a reload. Local builds name none.
let serverRelease = pageRelease;
// Stops every request of a start of the session that is under way.
let startStop = null;
// How long a request waits while nothing is heard. The server gives its longest
// answers up after a minute; an entry without a file is answered in moments,
// and one given up too early is looked up (settleSave).
const answerWait = 65000, entryWait = 20000;
// Tabs share one sign-in: the server refuses this page once another account
// signed in elsewhere, so nothing is saved or read here in its name.
const ofThisPage = () => (onlineUser ? { "X-Bonfire-Account": encodeURIComponent(onlineUser.user) } : {});
async function api(path, body, token = auth, signal = startStop?.signal, wait = answerWait) {
  // A refusal then names the field it concerns, beside its message.
  const headers = { "Content-Type": "application/json", Accept: "application/json" };
  if (path.startsWith("online?")) headers["X-Bonfire-Attachments"] = headers["X-Bonfire-Originals"] = "metadata";
  if (token) headers.Authorization = token;
  if (!offlineEnabled && s && ["manage", "donation-reports"].includes(path))
    headers["X-Bonfire-Event"] = s.event.ID;
  if (
    !offlineEnabled &&
    donorAccess &&
    (path.startsWith("online?") || ["donation-reports", "contacts/history"].includes(path))
  )
    headers["X-Bonfire-Donor"] = "true";
  const saving = mayChange(body), turn = endedSignIns;
  const own = signal ? null : new AbortController();
  // Signing out ends whichever sign-in it is.
  if (path !== "logout") Object.assign(headers, ofThisPage());
  const sent = body ? JSON.stringify(body) : undefined;
  const sending = reach("/api/" + path, {
    method: body ? "POST" : "GET",
    headers,
    cache: "no-store",
    body: sent,
    signal: signal || own.signal,
  }, saving);
  // A server that takes a request of the start and falls silent is not there.
  // Any other request ends as one without an answer instead of holding the page.
  const response = await (startStop ? listening(sending, startStop, signInWait) : own ? listening(sending, own, patience(wait, sent?.length), () => silence(saving)) : sending);
  // Every answer names the release the server runs. It is taken as each answer
  // arrives, so the last answer is the current one and none applies late.
  const release = response.headers.get("X-Bonfire-Release");
  if (release !== null) {
    try {
      serverRelease = decodeURIComponent(release);
    } catch {
      serverRelease = release;
    }
    paintRelease();
  }
  if (!response.ok) {
    // One refused late belongs to a sign-in already over; the next one goes on.
    const late = () => response.status === 401 && turn !== endedSignIns;
    const raw = late() ? "" : await refusal(response, saving);
    if (late()) throw signInEnded();
    let answer = null, unread = isPage(response);
    if ((response.headers.get("Content-Type") || "").startsWith("application/json"))
      try {
        answer = JSON.parse(raw);
      } catch {
        // Cut off on the way: what was refused, and whether it was, is unknown.
        unread = true;
      }
    let message = String(answer?.message ?? raw).slice(0, 240);
    // A server error names the request, so the log line can be found.
    const reference = response.status >= 500 ? (response.headers.get("X-Request-ID") || "").slice(0, 8) : "";
    if (reference) message += " · Reference " + reference;
    if (!offlineEnabled && response.status === 401 && logged) {
      const form = entryDialog.querySelector("#record");
      if (form && onlineUser && s && !suspendedRecord) {
        suspendedRecord = recordDraft(form, unconfirmedWrites.has(s.event.ID) || !body?.Ops?.length);
        storeDraft(suspendedRecord);
      }
      endedSignIns++;
      dropDiscarded();
      // Last year's figures were checked for this sign-in only.
      previousStatement = null;
      previousAsked++;
      unconfirmedWrites.clear();
      mergeAttempts.clear();
      mergeTargets.clear();
      clearWalletBatches();
      bankCompare?.forget();
      closeEditor();
      closePDFs();
      setDraftsAside();
      s = null;
      onlineUser = null;
      logged = false;
      donorAccess = false;
      announceSignedOut(!!suspendedRecord);
      throw Object.assign(new Error(message), { status: 401, signedOut: true });
    }
    // A check found a figure that differs since this page last asked.
    if (response.status === 423) void readBooks();
    throw Object.assign(new Error(message), {
      status: response.status,
      reference,
      field: typeof answer?.field === "string" ? answer.field : "",
      code: unread ? "unread" : typeof answer?.code === "string" ? answer.code : "",
      walletBatchCommitted: path === "events/wallet-batch" && response.headers.get("X-Bonfire-Wallet-Batch") === "committed",
    });
  }
  if (path === "logout") {
    clearWalletBatches();
    bankCompare?.forget();
  }
  // An answer whose body could not be read still arrived with its headers.
  const result = await answerOf(response, saving);
  if (body?.ReceiptOnly && result?.saved !== true) throw Error("Missing save confirmation.");
  return result;
}
// The end of this sign-in as the server last told it. Two minutes before it a
// warning offers to stay signed in; activity alone does not extend it. At the
// end the page asks the server once more, which signs out and keeps an open
// entry for after the next sign-in.
let sessionEnds = 0,
  sessionRenewable = true,
  sessionTimer = null,
  sessionShown = "",
  sessionRechecked = false;
const sessionWarningAt = 120000;
async function watchSession(renew = false) {
  clearTimeout(sessionTimer);
  if (offlineEnabled || !onlineUser) return removeSessionWarning();
  let out;
  try {
    out = await api("session", renew ? {} : undefined);
  } catch (error) {
    // An unreachable server is asked again; an ended sign-in has signed out.
    if (error.status !== 401 && onlineUser && !offlineEnabled) sessionTimer = setTimeout(tickSession, 30000);
    throw error;
  }
  sessionEnds = Date.now() + out.seconds * 1000;
  sessionRenewable = out.renewable;
  tickSession();
}
function tickSession() {
  clearTimeout(sessionTimer);
  if (offlineEnabled || !onlineUser) return removeSessionWarning();
  const left = sessionEnds - Date.now();
  if (left <= 0) {
    // The server answers that the sign-in has ended, which signs out here.
    watchSession().catch(() => {});
    return;
  }
  if (left > sessionWarningAt) {
    sessionRechecked = false;
    removeSessionWarning();
  } else if (!sessionShown && !sessionRechecked) {
    // Another tab may have renewed the sign-in: the server is asked first.
    sessionRechecked = true;
    // Only a server out of reach falls back to the local count; an ended
    // sign-in has signed out.
    watchSession().catch((error) => {
      if (error.status !== 401 && logged) showSessionWarning(left);
    });
    return;
  } else showSessionWarning(left);
  sessionTimer = setTimeout(tickSession, left > sessionWarningAt ? Math.min(left - sessionWarningAt, 60000) : 1000);
}
function showSessionWarning(left) {
  let box = document.querySelector("#session-warning");
  if (!box) {
    box = document.createElement("div");
    box.id = "session-warning";
    box.className = "session-warning";
    box.setAttribute("role", "alert");
    sessionShown = "";
  }
  // Inside an open dialog the warning stands in the dialog, where it can be used.
  const host = entryDialog.open ? entryDialog : document.body;
  if (box.parentElement !== host) host.prepend(box);
  const text =
    left <= 60000
      ? "Your sign-in ends in less than a minute."
      : "Your sign-in ends in " + Math.ceil(left / 60000) + " minutes.";
  const state = text + sessionRenewable;
  if (sessionShown === state) return;
  sessionShown = state;
  box.innerHTML =
    "<p>" +
    esc(text) +
    "</p>" +
    (sessionRenewable ? "" : "<p>Save your entry, then sign in again.</p>") +
    (sessionRenewable ? button("staySignedIn", "Stay signed in") : "");
}
function removeSessionWarning() {
  sessionShown = "";
  document.querySelector("#session-warning")?.remove();
}
// A sign-in that ended during work says so above the sign-in form, which
// stays free to use. The form takes no focus, so typing still under way
// does not land in it.
let signedOutNote = null;
function announceSignedOut(kept) {
  clearTimeout(sessionTimer);
  removeSessionWarning();
  signedOutNote = { kept };
  show();
  // The notice takes the focus, and keys still under way from the entry are
  // held for a moment, so they reach neither the sign-in fields nor the
  // language switch. Whoever is signed in again by then means each key.
  const note = document.querySelector(".signed-out-note");
  if (note) {
    note.tabIndex = -1;
    note.focus();
  }
  const until = Date.now() + 1500;
  const hold = (e) => {
    if (onlineUser || Date.now() > until) return document.removeEventListener("keydown", hold, true);
    if (!e.ctrlKey && !e.metaKey && !e.altKey) e.preventDefault();
  };
  document.addEventListener("keydown", hold, true);
}
// A sign-out whose request did not reach the server is finished later: until
// the server has ended the session, this browser does not resume it, and the
// next start and the next reconnect try again. The mark is shared by all tabs.
// A new sign-in replaces the session cookie and with it the pending sign-out.
// Where the browser keeps no local data, a cookie of the page carries the mark
// instead, which every tab reads within its turn; it outlasts the longest
// session the sign-in policy allows, 12 hours. Its __Host- name keeps it to
// this host: no neighbouring domain sets or hides it.
const signOutKey = "bonfire-sign-out";
const signOutCookieName = "__Host-" + signOutKey;
const signOutCookie = signOutCookieName + "=1";
// The cookie raises no storage event: the other tabs hear of the sign-out on
// this channel instead, and start again, which finds the mark or no session.
// Every browser with Web Locks, which signing in needs, has the channel too.
const signOutNews = typeof BroadcastChannel === "function" ? new BroadcastChannel(signOutKey) : null;
signOutNews?.addEventListener("message", (e) => {
  if (e.data === "signed-out") signedOutElsewhere();
});
// A sign-out in another tab leaves no booking of the account in this one
// either: its draft goes before the reload, which may find the sign-out
// already finished. A tab whose own sign-in failed keeps its entry.
function signedOutElsewhere() {
  closePDFs();
  if (!entryKeptOnSignOut()) {
    suspendedRecord = null;
    dropDraft();
  }
  location.reload();
}
function signOutCookieKept() {
  try {
    return document.cookie.split("; ").includes(signOutCookie);
  } catch {
    return false;
  }
}
function signOutPending() {
  try {
    if (localStorage.getItem(signOutKey) !== null) return true;
  } catch { /* The cookie may carry the mark. */ }
  return signOutCookieKept();
}
// keepSignOut marks the sign-out as pending; false when the browser keeps
// neither local data nor the page's cookie.
function keepSignOut() {
  try {
    localStorage.setItem(signOutKey, "1");
    return true;
  } catch {
    try {
      document.cookie = signOutCookie + "; Path=/; Max-Age=43200; SameSite=Strict; Secure";
    } catch { /* Then nothing carries the mark. */ }
    signOutNews?.postMessage("signed-out");
    return signOutCookieKept();
  }
}
function forgetSignOut() {
  keepEntryOnSignOut(false);
  try {
    localStorage.removeItem(signOutKey);
  } catch { /* Nothing was kept there. */ }
  if (signOutCookieKept()) {
    try {
      document.cookie = signOutCookieName + "=; Path=/; Max-Age=0; SameSite=Strict; Secure";
    } catch { /* The mark stays: the next start ends the session rather than keep it. */ }
  }
}
// A sign-out that gets no answer within this time is stopped and counts as
// not received.
const signOutWait = 8000;
// Sign-outs and the answers that sign in take turns across all tabs of this
// browser through a Web Lock: they share the session cookie, and a sign-out's
// answer clears it, so a late one would clear a new sign-in. The session
// cookie is only kept over a secure connection, where every browser BONFIRE
// supports offers Web Locks; a page without them holds no session.
function sessionTurn(work) {
  if (!navigator.locks)
    return Promise.reject(new Error("Signing in needs a secure connection (HTTPS) and a current browser."));
  return navigator.locks.request("bonfire-session", work);
}
// signInTurn sends a request whose answer may sign in. A completed sign-in has
// replaced the session cookie, and with it a pending sign-out, which it
// forgets within its turn: no tab sends that sign-out with the new cookie. A
// request without an answer in time is stopped, which ends the turn. A sign-in
// that failed once its answer may have arrived, stopped in time or with an
// answer that could not be read, may still have set the session cookie with
// the answer's headers: it is signed out within the same turn, before another
// tab can sign in, and kept pending until the server confirms, so the page
// that reported the failure does not resume it later. An answer that refused
// the sign-in sets no cookie and signs nothing out.
const signInWait = 20000;
function signInTurn(send, signedIn) {
  return sessionTurn(async () => {
    const stop = new AbortController();
    const late = setTimeout(() => stop.abort(new Error("The server did not answer the sign-in in time. Try again.")), signInWait);
    let unsure = false;
    try {
      const answer = await send(stop.signal);
      unsure = answer?.ok !== false;
      const confirmed = await signedIn(answer);
      unsure = false;
      if (confirmed) forgetSignOut();
      return answer;
    } catch (error) {
      clearTimeout(late);
      // api() marks an answer it could not read; a refusal carries its status.
      if (unsure || error?.answered || (stop.signal.aborted && error?.status === undefined)) {
        keepSignOut();
        // A sign-in that failed on the way keeps the entry for this account.
        keepEntryOnSignOut(true);
        await endSession(true);
      }
      throw error;
    } finally {
      clearTimeout(late);
    }
  });
}
// A sign-in that failed on the way keeps this tab's entry until its sign-out
// is confirmed, also when that sign-out is retried later.
const keptEntryKey = "bonfire-sign-out-keeps-entry";
function keepEntryOnSignOut(keep) {
  try {
    if (keep) sessionStorage.setItem(keptEntryKey, "1");
    else sessionStorage.removeItem(keptEntryKey);
  } catch { /* Then a retried sign-out drops the entry. */ }
}
function entryKeptOnSignOut() {
  try {
    return sessionStorage.getItem(keptEntryKey) !== null;
  } catch {
    return false;
  }
}
function finishSignOut(requested = false) {
  if (!requested && !signOutPending()) return Promise.resolve(true);
  return sessionTurn(async () => {
    // A sign-in or a sign-out in another tab may have had the turn before.
    if (!requested && !signOutPending()) return true;
    if (requested) keepEntryOnSignOut(false);
    return endSession(entryKeptOnSignOut());
  }).catch(() => false);
}
// endSession asks the server to end the session, within a turn the caller
// holds; true once the server has confirmed it.
async function endSession(keepEntry = false) {
  closePDFs();
  // A sign-out leaves no booking of this account in the tab for the next person.
  dropDiscarded();
  if (!keepEntry) {
    suspendedRecord = null;
    dropDraft();
    duplicateConfirmed = "";
    dropSharedReceipt();
  }
  const stop = new AbortController();
  const late = setTimeout(() => stop.abort(), signOutWait);
  try {
    const response = await fetch("/api/logout", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(auth && { Authorization: auth }) },
      cache: "no-store",
      body: "{}",
      signal: stop.signal,
    });
    // Only the server's own answer counts, not a page of a proxy or portal.
    if (!response.ok || (await response.json()) !== true) return false;
    clearWalletBatches();
    forgetSignOut();
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(late);
  }
}
// A sign-out in another tab ends the session for every tab, also while this
// one is still loading it: the start sees the mark and shows the sign-in.
window.addEventListener("storage", (e) => {
  if (e.key === signOutKey && e.newValue !== null) signedOutElsewhere();
});
window.addEventListener("online", () => void finishSignOut());
import { donationReport } from "./donors.js";
const bearer = () =>
  offlineEnabled ? "Bearer " + s.device + "." + s.token : "";
let donorAccess = false;
const unconfirmedWrites = new Set();
// A merge's save per workspace whose answer was lost, checked before the merge runs again.
const mergeAttempts = new Map();
// A merge under way keeps its destination until the server has ended it: the
// bookings moved already name that contact. Duplicate's ID to the one kept.
const mergeTargets = new Map();
// Template drafts belong to an account's work in one workspace. While another
// workspace is open they wait here; they are gone when the page is closed.
const keptDrafts = new Map();
// What this page last sent for approval, by workspace and template. An approval
// whose answer was lost is recognised by it.
const sentVersions = new Map();
const draftsKey = (workspace) => onlineUser?.user + "\n" + workspace;
function setDraftsAside() {
  if (!s?.event || !onlineUser) return;
  if (Object.keys(s.drafts || {}).length) keptDrafts.set(draftsKey(s.event.ID), s.drafts);
  else keptDrafts.delete(draftsKey(s.event.ID));
}
function onlineSnapshot(out, previous = {}) {
  return {
    ...previous,
    ...out,
    // Each with what stands in for its receipt (own-receipt.js).
    entries: (out.entries || []).map((r) => (Object.hasOwn(out.ownReceipts || {}, r.ID) ? { ...r, Own: out.ownReceipts[r.ID] } : r)),
    conflicts: out.conflicts || [],
    // Cashbook bookings assigned to this event, or the event of each booking
    // of the cashbook. Every response brings them whole.
    assigned: out.assigned || [],
    assignments: out.assignments || {},
    assignmentLedger: out.assignmentLedger || "",
    // The result of the event's settlement sheet, if it has one.
    documented: out.documented || null,
    // While a recorded handover is not read back: the number the next reading
    // sent after it gets. Only such a reading clears the mark.
    handoverUnread: previous.handoverUnread && !(readOrder.get(out) >= previous.handoverUnread) ? previous.handoverUnread : 0,
    documentedRevision: out.documentedRevision || 0,
    // The note of the workspace's last closing, while it is closed.
    closingNote: out.closingNote || "",
    sheetAllowed: !!out.sheetAllowed,
    sheetBlocker: out.sheetBlocker || "",
    // How many deleted bookings could be entered again.
    removed: out.removed || 0,
    // What a check of the cash compares, with the latest one.
    cash: out.cash || null,
    // How many receipts wait for their booking, in whichever workspace, and of how many the code gave day and amount.
    waitingReceipts: out.waitingReceipts || 0,
    readReceipts: out.readReceipts || 0,
    // Whether receipts can be asked for with a link, and those that were, in whichever open workspace: what came first, then what did not come yet.
    receiptLinks: !!out.receiptLinks,
    receiptRequests: out.receiptRequests || [],
    // What auditors ask about the bookings of this workspace, by booking, and where in any workspace a message waits for this account.
    questions: out.questions || {},
    asked: out.asked || [],
    // Money given for a purpose, and what is noted to be done by a day, where this is the cashbook of the year that runs.
    earmarked: out.earmarked || null,
    // Only a reading of the workspace shown tells which list of them is the newest: others may be from before this sign-in.
    tasks: readOrder.has(out) ? latestTasks(out.tasks) : null,
    // The cash audits of the general cashbook, the latest first, and the state
    // of the books another one is about.
    cashAudits: out.cashAudits || [],
    // The bank statements it was compared with.
    bankStatements: out.bankStatements || [],
    booksState: out.booksState || "",
    ops: [],
    prints: [],
    seq: out.last,
    // The sign-in it was read in. What is prepared from it carries this along.
    signIn: endedSignIns,
    pinnedTemplates: out.entries.filter((r) => r.Kind === "template"),
  };
}
// Each reading of the workspace shown is numbered as it is sent, so an answer can be
// told from one to a request sent before a later change. One for a sign-in that has ended is not.
let readsSent = 0;
const readOrder = new WeakMap();
// The newest list of the to-dos since this sign-in: a reading sent before a change may come after its answer. The server says
// of each list after how many changes it was read.
let newestTasks = null;
function latestTasks(read) {
  if (!read) return null;
  if (newestTasks?.signIn !== endedSignIns || read.Changes >= newestTasks.Changes) newestTasks = { ...read, signIn: endedSignIns };
  return newestTasks.Tasks;
}
// An entry whose answer was lost: the page asks the server itself whether it
// arrived. One that did not goes out once more, unchanged and under the same
// reference, so that a late first request and this one are the same save. True
// once it is saved; a refusal of the entry is thrown; false where the server
// stays silent, which leaves the check to the person as before.
const settlePauses = [1000, 2000, 4000];
// Whether the answer to an entry was lost and it turned out saved all the same.
let savedAfterAll = false;
// Since when an entry waits for a server that answers, to be looked up then.
let awaitsServer = 0;
// So long an entry that did not arrive is also sent again without asking;
// later the person may have entered it elsewhere, and decides.
// So does one the server failed on: it is only looked up from then on.
const resendWithin = 600000, checkOnly = 1;
async function settleSave(path, body, turn) {
  const says = entryDialog.querySelector(".entry-status");
  if (says) says.textContent = "The connection was interrupted. BONFIRE is checking whether the entry was saved…";
  try {
    return await lookUp(path, body, turn);
  } finally {
    says?.replaceChildren();
  }
}
// turn: the sign-in the entry was sent in, the only one it is sent again in.
async function lookUp(path, body, turn) {
  awaitsServer = 0;
  for (const pause of settlePauses) {
    await new Promise((resolve) => setTimeout(resolve, pause));
    // Whoever signs in next does not send the entry of this sign-in.
    if (turn !== endedSignIns) throw signInEnded();
    let resent = false;
    try {
      const { applied } = await api(path, { CheckOperation: body.Ops[0].ID }, auth, undefined, entryWait);
      if (applied !== true) {
        if (applied !== false) return false;
        if (turn !== endedSignIns) throw signInEnded();
        resent = true;
        await api(path, body);
      }
      savedAfterAll = true;
      return true;
    } catch (error) {
      if (error.signedOut) throw error;
      if (undecided(error)) continue;
      if (resent && refusedEntry(error)) throw error;
      if (refusedEntry(error)) return false;
      if (resent) awaitsServer = checkOnly;
      break;
    }
  }
  awaitsServer ||= Date.now();
  return false;
}
// Whether a request came to nothing without saying anything about the entry: no
// answer, one that could not be read, or it only met another one on the server.
const undecided = (error) => noAnswer(error) || ["interrupted", "unread"].includes(error.code);
// Whether an entry sent again is refused for good. As long as that is open the
// first attempt may still arrive.
const refusedEntry = (error) => [400, 403, 409, 422, 423].includes(error.status) && !undecided(error);
const entryOpen = (id) => entryDialog.open && entryDialog.dataset.recordWorkspace === id;
async function workspaceRequest(id, body) {
  if (!navigator.onLine)
    throw Error(
      "The server is unreachable. Reconnect before saving.",
    );
  const changes =
    body.Ops?.length || body.Prints?.length || body.Action || body.Resolve;
  if (changes && unconfirmedWrites.has(id))
    throw Error(
      "Refresh the server records and check the last entry before saving again.",
    );
  if (body.Ops?.length && entryDialog.dataset.recordWorkspace === id) {
    recordAttempt = body;
    // Kept before it goes out, so a reload while it is on its way checks
    // the server on resume instead of saving it a second time.
    const form = entryDialog.querySelector("#record");
    if (form && !offlineEnabled && onlineUser && s && !suspendedRecord) storeDraft(recordDraft(form, true));
  }
  const path = "online?event=" + encodeURIComponent(id);
  // The entry of the open form is looked up here when its answer is lost, so
  // it is given up sooner; a photo takes its time to go out, though, and
  // nothing is heard meanwhile.
  const settles = !!recordAttempt && recordAttempt === body && body.ReceiptOnly && entryOpen(id);
  const turn = endedSignIns;
  const soon = settles && !body.Ops.some((o) => o.Data?.File);
  try {
    const sent = ++readsSent;
    const result = await api(path, body, auth, undefined, soon ? entryWait : answerWait);
    unconfirmedWrites.delete(id);
    if (result && typeof result === "object" && turn === endedSignIns) readOrder.set(result, sent);
    return result;
  } catch (failure) {
    let err = failure;
    // Without an answer, or after a server error, the save may have gone
    // through, unless the server is certain that nothing of it remains.
    if (changes && err.code !== "unchanged" && (!err.status || err.status >= 500)) {
      unconfirmedWrites.add(id);
      let settled = false, refused = null;
      if (settles)
        try {
          settled = await settleSave(path, body, turn);
        } catch (error) {
          if (error.signedOut) throw error;
          refused = error;
        }
      if (settled) {
        unconfirmedWrites.delete(id);
        return { saved: true };
      }
      // A server error keeps its reference, so the log line can be found.
      if (!refused) throw Error(
        "The server did not confirm this operation. Check the server records after reconnecting." +
          (failure.reference ? " · Reference " + failure.reference : ""),
        { cause: failure },
      );
      // Not saved, and the server says why: the entry is open to be corrected.
      unconfirmedWrites.delete(id);
      err = refused;
    }
    if (recordAttempt === body) {
      recordAttempt = null;
      // Refused for good: a reload resumes the entry, not the refused save.
      keepDraft();
    }
    throw err;
  }
}
// A document's file is named as a treasurer files it: what it is, for whom,
// its date and its number, or that it is a draft, so two drafts no longer
// overwrite each other.
function documentFile(title, subjectID, date, number, ext) {
  const subject = rows().find((r) => r.ID === subjectID);
  const claim = subject?.Kind === "payment" ? rows().find((r) => r.ID === subject.Data.Reference) : subject;
  const contact = rows().find((r) => r.Kind === "contact" && r.ID === (subject?.Data.Contact || claim?.Data.Contact));
  return fileName([title, contact?.Data.Label, date, number ? translatedIn(interfaceLanguage(), "No.") + " " + number : translatedIn(interfaceLanguage(), "Draft")], ext);
}
const fileName = (parts, ext) =>
  parts
    .filter(Boolean)
    .map((part) =>
      Array.from(String(part), (c) => (c < " " || '\\/:*?"<>|'.includes(c) ? "" : c))
        .join("")
        .trim()
        .replace(/\s+/g, "-"),
    )
    .filter(Boolean)
    .join("_")
    .slice(0, 150) +
  "." +
  ext;
// Notes that issued originals are handed out once more.
async function notePrints(originals) {
  if (s.recovery) return;
  const At = new Date().toISOString();
  await commit({ ...s, prints: [...(s.prints || []), ...originals.map((r) => ({ ID: crypto.randomUUID(), Subject: r.ID.slice("original:".length), At }))] });
}
// The PDF or the Word file (DOCX) of an issued original, as it was archived.
// The records only say that it is there (fileAvailable); opened, it is asked for.
async function issuedFile(row, format) {
  if (row.Data[format])
    return from64(row.Data[format], format === "PDF" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  return storedFile("/api/original?" + new URLSearchParams({ event: s.event.ID, id: row.ID, format: format.toLowerCase() }), donorAccess ? { "X-Bonfire-Donor": "true" } : {});
}
// With mail, an issued original from the list, the mail program opens after.
async function reprint(row, format, mail) {
  if (!fileAvailable(row.Data))
    throw Error("This original requires a receipt profile.");
  const file = await issuedFile(row, format);
  await notePrints([row]);
  download(file, documentFile(row.Data.Label, row.Data.Reference, row.Data.Date, row.Data.Number, format.toLowerCase()));
  return mail ? mailOriginal(mail) : "";
}
// The workspace after a save. The line that lost the entry's answer may be
// gone for a moment longer, which is no reason to stop the person.
async function readAgain(id) {
  for (const pause of savedAfterAll ? settlePauses : [])
    try {
      return await workspaceRequest(id, {});
    } catch (error) {
      if (!noAnswer(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, pause));
    }
  return workspaceRequest(id, {});
}
// An answer for a sign-in that has ended in the meantime.
const signInEnded = () => Object.assign(Error("Sign in again."), { status: 401, signedOut: true });
// A script of its own, fetched when it is first used. One that arrives after the sign-in has ended opens nothing any more.
async function onDemand(name) {
  const turn = endedSignIns, part = await fetchPart(name);
  if (turn !== endedSignIns) throw signInEnded();
  return part;
}
async function commit(next) {
  const turn = endedSignIns;
  if (offlineEnabled) {
    await save(next);
    s = next;
    return;
  }
  if (next.ops.length || next.prints?.length) {
    // The sign-in may have ended while the entry was being prepared.
    if (next.signIn !== turn) throw signInEnded();
    const body = {
      Ops: next.ops,
      Prints: next.prints || [],
      ReceiptOnly: next.ops.length > 0,
      ...(lineEntry && { Bank: (lineEntry.sent = toldWith(lineEntry, next.ops.map(({ Target: ID, Kind, Data }) => ({ ID, Kind, Data })))) }),
    };
    const result = await workspaceRequest(next.event.ID, body);
    let out = result;
    if (result.saved) {
      try {
        out = await readAgain(next.event.ID);
      } catch (error) {
        if (error.status === 401) throw error;
        unconfirmedWrites.add(next.event.ID);
        throw Error("The server saved the entry. Refresh the workspace before recording another entry.", {cause: error});
      }
    }
    if (turn !== endedSignIns) throw signInEnded();
    s = onlineSnapshot(out, next);
  } else s = next;
}
function writableWorkspace() {
  return (
    keepsBooks(s.role) &&
    !s.closed &&
    !s.sealed &&
    !s.ending &&
    !s.recovery &&
    s.incidentState !== "returning" &&
    !(offlineEnabled && Date.parse(s.expires) <= Date.now())
  );
}
function onOverview() {
  return page === "Übersicht" || page === "Veranstaltungen";
}
// On a phone the general cashbook's overview is short (workplace.js), and so are
// an event's pages (event-phone.js). What was unfolded there stays so while the
// page is drawn anew.
const phoneScreen = matchMedia("(max-width: 760px), (max-height: 500px) and (pointer: coarse)"), unfolded = new Set();
const shortPages = () => !offlineEnabled && phoneScreen.matches;
const shortOverview = () => shortPages() && page === "Übersicht" && s.event.General;
article.addEventListener("toggle", ({ target }) => {
  if (!(target instanceof HTMLDetailsElement) || !target.matches(".fold, .wallet-line, #older-news")) return;
  // The news stand at the end of the page: opened there, they would be out of sight.
  if (target.open && target.id === "whats-new" && !unfolded.has(target.id)) target.scrollIntoView({ block: "start" });
  unfolded[target.open ? "add" : "delete"](target.id);
}, true);
// A form of the page that was filled in keeps what stands there: the page is
// drawn anew with the next step. The words of a search are kept elsewhere.
const filledIn = () => [...article.querySelectorAll("form :is(input, select, textarea):not([name=filter])")].some((field) =>
  field instanceof HTMLSelectElement
    ? field.selectedIndex !== Math.max(0, [...field.options].findIndex((option) => option.defaultSelected))
    : field.value !== field.defaultValue || field.checked !== field.defaultChecked);
const drawAgain = (...pages) => {
  if (s && !offlineEnabled && pages.includes(page) && !entryDialog.open && !filledIn()) show();
};
phoneScreen.addEventListener("change", () => drawAgain("Übersicht", "Veranstaltungen", "Geldtaschen", "Perioden"));
// These name days as they are spoken, in the language of the moment.
new MutationObserver(() => drawAgain("Veranstaltungen", "Journal")).observe(document.documentElement, { attributeFilter: ["lang"] });
function editableKinds() {
  if (!writableWorkspace()) return [];
  // Only an administrator changes the installation's organization profile.
  return (!offlineEnabled && onOverview() ? ["opening"] : recordKinds(page, !offlineEnabled))
    .filter((kind) => kind !== "organization" || s.role === "Admin");
}
// What the page lists: the cashbook also shows its opening balance, the entry
// its numbers start with. It is no booking to choose for a new entry there.
const listedKinds = () => {
  const kinds = recordKinds(page, !offlineEnabled);
  return page === "Journal" && !offlineEnabled ? [...kinds, "opening"] : kinds;
};
// Whose rows can be corrected from the page's list.
function correctableKinds() {
  const kinds = editableKinds();
  return kinds.length && listedKinds().includes("opening") && !kinds.includes("opening") ? [...kinds, "opening"] : kinds;
}
function canWrite() {
  if (!writableWorkspace())
    throw Error(
      offlineEnabled
        ? "Local write access has expired."
        : "This workspace is read-only.",
    );
}
// Further new entries, such as the payment of a claim received in cash or the
// receipt of an expense, go in the same request after it; what it names, such
// as a new contact, before it. The server takes all of them or none.
async function queue(k, d, target = crypto.randomUUID(), base = 0, further = [], before = []) {
  canWrite();
  const next = structuredClone(s);
  const append = (Kind, Target, Base, Data) =>
    next.ops.push({
      LocalTime: new Date().toISOString(),
      ID: crypto.randomUUID(),
      Seq: ++next.seq,
      Kind,
      Target,
      Base,
      Data,
      // Without a file of its own a new document is a waiting receipt: the server has the file, by this ID.
      ...(Kind === "attachment" && !Base && !Data.Fields?.sha256 ? { Waiting: true } : {}),
    });
  // A document goes as two parts: what it is, and its file. One that keeps
  // its file goes without the second.
  const add = async (Kind, Target, Base, Data) => {
    if (Kind !== "attachment" || !Data.File) return append(Kind, Target, Base, Data);
    const { File, ...metadata } = Data;
    append(Kind, Target, Base, metadata);
    const revision = String(Base + 1);
    append("attachment-file", await countID("file", Target, revision), 0, {
      Label: metadata.Label,
      Date: metadata.Date,
      Reference: Target,
      File,
      Fields: { sha256: Data.Fields.sha256, size: Data.Fields.size, revision },
    });
  };
  for (const [Kind, Data, Target] of before) append(Kind, Target, 0, Data);
  await add(k, target, base, d);
  for (const [Kind, Data, Target = crypto.randomUUID()] of further) await add(Kind, Target, 0, Data);
  await commit(next);
  // The contacts page goes on with the contact just added.
  if (k === "contact" && page === "Kontakte") chosenContact = target;
}
// Entries go to the server together, in as few requests as its limit allows;
// one that follows on from an earlier version names it.
// What one request takes: the server saves it whole or not at all.
const batchSize = 255;
async function queueBatch(list) {
  canWrite();
  for (let start = 0; start < list.length; start += batchSize) {
    const next = structuredClone(s);
    for (const [Kind, Data, Target, Base = 0] of list.slice(start, start + batchSize))
      next.ops.push({ LocalTime: new Date().toISOString(), ID: crypto.randomUUID(), Seq: ++next.seq, Kind, Target, Base, Data });
    await commit(next);
  }
}
// Reviewed import rows go to the server together, in as few requests as its
// limit allows; the archived file comes first. A row another workspace
// already holds refuses the request it is in, so that request's rows are sent
// again one by one: the others are saved and the refused one is reported.
// The reviewed file, archived once in the workspace with the rows taken from it.
async function importSource(hash) {
  const source = "source:" + hash;
  if (rows().some((x) => x.ID === source)) return [];
  return [["import-source", {
    Label: "Verified import source",
    Date: today(),
    Reference: hash,
    Filename: importFile.name,
    File: await b64(importFile),
    Status: importRole,
  }, source]];
}
async function importRows(list, account, reason) {
  canWrite();
  const source = "source:" + list[0].r.source,
    pending = await importSource(list[0].r.source);
  for (const { r, kind, date } of list)
    pending.push([kind, {
      Label: r.label,
      Date: date,
      Amount: r.amount,
      Account: account,
      Reference: source,
      Note: reason,
      Fields: {
        cell: r.cell || String(r.row),
        sheet: r.sheet || "Journal",
        original: r.raw ?? String(r.amount),
        sourceColumn: r.column || "",
        dateOrigin: r.yearOrigin || "Source date",
      },
    }, importTarget(r)]);
  const refused = (err) => {
    if (err.status !== 409) throw err;
  };
  for (let start = 0; start < pending.length; start += batchSize) {
    const chunk = pending.slice(start, start + batchSize);
    try {
      await queueBatch(chunk);
    } catch (err) {
      refused(err);
      for (const item of chunk) await queueBatch([item]).catch(refused);
    }
  }
  const have = new Set(rows().map((x) => x.ID)),
    left = list.filter(({ r }) => !have.has(importTarget(r))).map(({ r }) => importPlace(r));
  importReport = list.length - left.length + " of " + list.length + " rows imported." +
    (left.length ? " Refused, for example because another workspace already holds them: " + verbatim(left.join(", ")) + ". Review them one by one." : "");
}
async function sync(extra = {}) {
  if (!offlineEnabled) {
    const turn = endedSignIns,
      out = await workspaceRequest(s.event.ID, extra);
    if (turn !== endedSignIns) throw signInEnded();
    s = onlineSnapshot(out, s);
    return;
  }
  if (s.recovery)
    throw Error("The restored archive is read-only.");
  const probe = await api("sync", { Ops: [] }, bearer());
  if (probe.last > s.seq)
    throw Error(
      "The server has additional transactions for this device ID. Lock the profile and check for copies.",
    );
  if (probe.last < s.last) {
    const missing = (s.history || [])
      .filter((o) => o.Seq > probe.last && o.Seq <= s.last)
      .sort((a, b) => a.Seq - b.Seq);
    if (missing.length !== s.last - probe.last)
      throw Error(
        "The restored server records are older than the local archive. Local data was retained.",
      );
    for (const o of missing) await api("sync", { Ops: [o] }, bearer());
  }
  // Each acknowledged operation is durable before removing it from the local outbox.
  do {
    const batch = s.ops.slice(0, 1),
      last = s.ops.length <= 1;
    const out = await api(
      "sync",
      { Ops: batch, ...(last ? { ...extra, Prints: s.prints || [] } : {}) },
      bearer(),
    );
    const revisions = new Map(out.entries.map((r) => [r.ID, r.Revision]));
    if (
      s.entries.some(
        (r) =>
          r.Kind !== "contact" &&
          (!revisions.has(r.ID) || revisions.get(r.ID) < r.Revision),
      )
    )
      throw Error(
        "The server returned an older version. Local data was retained for recovery.",
      );
    const next = {
      ...s,
      ...out,
      prints: last
        ? (s.prints || []).filter(
            (l) => !(out.acknowledgedPrints || []).includes(l.ID),
          )
        : s.prints,
      history: [...(s.history || []), ...batch],
      ops: s.ops.slice(batch.length),
      seq: Math.max(s.seq, out.last),
      synced: new Date().toISOString(),
    };
    if (!next.pinnedTemplates)
      next.pinnedTemplates = (s.synced ? s.entries : out.entries).filter(
        (r) => r.Kind === "template",
      );
    next.event = { ...s.event, Accounts: out.accounts };
    if (out.sealed) next.ending = false;
    await commit(next);
  } while (s.ops.length);
}
function rows() {
  return visible(s);
}
// Wallets are listed as people count them, in the places wallets take among
// the other entries; those stay as recorded.
// Wallets and contacts are chosen by name, so they are listed by name; other
// records keep their order.
function walletsInOrder(list) {
  const named = (kind) => list.filter((r) => r.Kind === kind).sort((a, b) => byName(a.Data.Label, b.Data.Label));
  const sorted = { wallet: named("wallet"), contact: named("contact"), sponsorship: named("sponsorship") };
  const next = { wallet: 0, contact: 0, sponsorship: 0 };
  return list.map((r) => (sorted[r.Kind] ? sorted[r.Kind][next[r.Kind]++] : r));
}
function choices(kinds, name) {
  return [
    ["", "—"],
    ...walletsInOrder(rows()
      .filter(
        (r) =>
          kinds.includes(r.Kind) &&
          (!["Account", "To", "Wallet"].includes(name) ||
            !r.Data.Fields?.masterInactive ||
            ["opening", "actual"].includes(kind) ||
            edit?.Data?.[name] === r.ID) &&
          (!r.Data.Retired || edit?.Data?.Contact === r.ID) &&
          // A payment is recorded against a claim that is still open; a
          // document belongs to a paid one just as well.
          (name !== "Reference" || kind !== "payment" || r.Kind !== "sponsorship" || edit?.Data?.Reference === r.ID ||
            r.Data.Amount - paidOn(rows(), r.ID) > 0),
      ))
      .map((r) => [
        r.ID,
        r.Kind === "contact"
          ? [r.Data.Label, r.Data.Address, r.Data.Fields?.distinct]
              .filter(Boolean)
              .join(" · ")
          : // Keeps a name inside a description the application wrote, such as "Bar settlement Nord".
            describedText(r) +
            // Receivables of one sponsor are told apart by their day and what is still open.
            (name === "Reference" && kind === "payment" && !offlineEnabled ? " · " + dat(r.Data.Date) + " · open " + eur(r.Data.Amount - paidOn(rows(), r.ID)) : ""),
        r.Kind === "contact",
      ]),
  ];
}
function refs(name, title, kinds, alwaysSearch = false, required = false) {
  const options = choices(kinds, name);
  const dropdown = select(name, title, options, undefined, required);
  // The search sits in the field it narrows: one field, the list labelled by
  // its caption and the search box by its own name. It follows the list in
  // the markup, so the caption stays the list's, and is shown above it.
  const searching = (caption, filter) =>
    dropdown.replace(/<\/label>$/, '<input type="search" class="picker-search" aria-label="' + esc(caption) +
      '" placeholder="' + esc(caption) + '" data-contact-filter' + filter + ' autocomplete="off"></label>').replace("<label>", '<label class="picker">');
  // A long list of claims gets the same search as the contacts.
  if (name === "Reference" && kinds.includes("sponsorship") && options.length > 8)
    return searching("Search receivables", '="Reference"');
  if (
    name !== "Contact" ||
    (!alwaysSearch && !rows().some((r) => r.Kind === "contact"))
  )
    return dropdown;
  return searching("Search contacts", "");
}
// The search term travels with the filter form; only the journal's own filters count here.
const noEntries = () =>
  filter || (isBookingList() && Object.keys(filterTitles).some((key) => journalFilters[key]))
    ? '<div class="empty-state"><p class="muted">No entries.</p><p class="muted">Nothing in this workspace matches the search and filters.</p><button type="button" class="secondary" data-clear-filter="*">Clear all filters</button></div>'
    : '<p class="muted">No entries.</p>';
const entryType = (r) =>
  esc(r.Data.Fields?.claimType === "invoice" ? "Outgoing invoice" : types[r.Kind]);
function entryDescription(r) {
  return (
    (!offlineEnabled && isBookingList() && monetary.has(r.Kind)
      ? '<button type="button" class="booking-description" data-booking-detail="' + esc(r.ID) + '" aria-haspopup="dialog">' + described(r) + "</button>"
      : described(r)) +
    eventMark(r) +
    (r.Kind === "expense" && r.Data.Fields?.issuer
      ? " · " + own(r.Data.Fields.issuer)
      : "") +
    (r.Kind === "income" && r.Data.Fields?.payer
      ? " · " + own(r.Data.Fields.payer)
      : "") +
    (r.Data.Retired ? " · Archived" : "") +
    (r.Kind === "attachment"
      ? r.Data.uploadPending
        ? " · File on this device, upload pending"
        : fileAvailable(r.Data)
          ? " · File available"
          : " · Metadata saved, file pending"
      : "")
  );
}
function table(list, editable = []) {
  if (!list.length) return noEntries();
  return (
    '<div class="list entry-list"><table><thead><tr><th scope="col">Date</th><th scope="col">Transaction</th><th scope="col">Description</th><th scope="col" class="num">Amount</th><th aria-label="Actions"></th></tr></thead><tbody>' +
    list
      .map(
        (r) =>
          "<tr><td>" +
          dat(r.Data.Date) +
          "</td><td>" +
          entryType(r) +
          "</td><td>" +
          entryDescription(r) +
          '</td><td class="num">' +
          esc(flowAmount(r)) +
          '</td><td><div class="entry-actions">' +
          entryActions(r, editable) +
          "</div></td></tr>",
      )
      .join("") +
    "</tbody></table></div>"
  );
}
// A menu folds again with a choice from it, a click elsewhere or Escape.
document.addEventListener("click", (e) => {
  for (const menu of document.querySelectorAll("details.menu[open]")) {
    if (e.target.closest?.("summary")?.parentElement === menu) continue;
    menu.open = false;
    if (e.target.closest?.(".menu-items button") && menu.contains(e.target)) menu.querySelector("summary").focus({ preventScroll: true });
  }
});
document.addEventListener("keydown", (e) => {
  const menu = e.key === "Escape" && e.target.closest?.("details.menu[open]");
  if (!menu) return;
  e.preventDefault();
  menu.open = false;
  menu.querySelector("summary").focus();
});
// Prices show what tells two sizes of a drink apart: range, unit and variant,
// with the version each is in. Drafts ready for approval go in one step.
const draftPrices = () => rows().filter((r) => r.Kind === "price" && r.Data.Status !== "Freigegeben" && !r.Data.Retired);
function pricesTable(list, editable = []) {
  if (!list.length) return noEntries();
  list = [...list].sort(
    (a, b) => (a.Data.Category || "").localeCompare(b.Data.Category || "") || byName(a.Data.Label, b.Data.Label) || (a.Data.Unit || "").localeCompare(b.Data.Unit || ""),
  );
  const range = (c) => (c === "Getränk" || c === "Essen" ? esc(financialLabel(c)) : c ? own(c) : "—");
  const drafts = draftPrices();
  return (
    (drafts.length && keepsBooks(s.role) && writableWorkspace() && editable.includes("price")
      ? '<div class="actions"><button type="button" class="secondary" data-act="approvePrices">' +
        esc(drafts.length === 1 ? "Approve 1 draft price" : "Approve " + drafts.length + " draft prices") +
        "</button></div>"
      : "") +
    '<div class="list price-list"><table><thead><tr><th scope="col">Item</th><th scope="col">Product range</th><th scope="col">Unit</th><th scope="col">Variant</th><th scope="col">Valid from</th><th scope="col">Status</th><th scope="col" class="num">Price</th><th aria-label="Actions"></th></tr></thead><tbody>' +
    list
      .map(
        (r) =>
          "<tr><td>" + own(r.Data.Label) + "</td><td>" + range(r.Data.Category) + "</td><td>" +
          (r.Data.Unit ? own(r.Data.Unit) : "—") + "</td><td>" + (r.Data.Variant ? own(r.Data.Variant) : "—") + "</td><td>" +
          dat(r.Data.Date) + "</td><td>" + esc(financialLabel(r.Data.Status || "Entwurf")) + '</td><td class="num">' +
          esc(eur(r.Data.Amount)) + '</td><td><div class="entry-actions">' + entryActions(r, editable) + "</div></td></tr>",
      )
      .join("") +
    "</tbody></table></div>"
  );
}
// The contacts page. The bookings of all contacts come from every year and
// event: they are asked for each time the page is drawn, since they may have
// changed elsewhere, and only what differs is drawn again, so the focus and a
// dialog's button stay.
let chosenContact = "", contactsHeld = null, contactsAsked = 0, contactsLeft = null;
const contactsDrawn = new WeakMap();
const contactRows = () => rows().filter((r) => r.Kind === "contact");
// The bookings as last given, for this account and its donor access alone.
const contactSpaces = () => (contactsHeld?.who === onlineUser && contactsHeld.donor === donorAccess ? contactsHeld.spaces : null);
const contactsPage = () =>
  '<div class="contact-page"><section class="contact-directory"><h2 class="visually-hidden">Contacts</h2>' +
  '<div class="contact-search" role="search"><label class="search"><span class="visually-hidden">Find a contact</span>' + icon("Search") +
  '<input name="contactSearch" type="search" autocomplete="off" enterkeyhint="search" value="' + esc(filter) + '" placeholder="Find a contact"></label>' +
  refreshIcon + "</div>" +
  '<p id="contact-count" class="muted" role="status"></p><div id="contact-list"></div></section>' +
  '<section id="contact-detail" tabindex="-1"><button type="button" class="secondary contact-back" data-contact-back>' + icon("ArrowLeft") + "<span>All contacts</span></button>" +
  '<div id="contact-who"></div><div id="contact-bookings"></div></section></div>';
function contactActions(contact) {
  if (!editableKinds().includes("contact")) return "";
  const more = lifecycleActions(contact);
  return (contact.Data.Retired ? "" : '<button type="button" class="secondary" data-edit="' + esc(contact.ID) + '">Edit</button>') +
    (!more ? "" : contact.Data.Retired ? more : moreMenu(more));
}
function drawContacts(failed = "") {
  const page = article.querySelector(".contact-page");
  if (!page) return;
  const contacts = contactRows(), spaces = contactSpaces(), book = spaces && contactBook(spaces, contacts);
  const contact = contacts.find((r) => r.ID === chosenContact), list = page.querySelector("#contact-list"), first = !contactsDrawn.has(list);
  const kept = contact?.Data.Fields?.mergedInto && contacts.find((r) => r.ID === mergedContact(new Map(contacts.map((x) => [x.ID, x.Data])), contact.ID) && r !== contact);
  const draw = (host, html) => {
    if (contactsDrawn.get(host) === html) return;
    host.innerHTML = html;
    contactsDrawn.set(host, html);
  };
  const focused = list.contains(document.activeElement) && document.activeElement.dataset.contact, unfolded = list.querySelector("details")?.open;
  draw(list, contacts.length ? contactLines(contacts, book, contact?.ID) : '<p class="muted">No entries.</p>');
  if (unfolded) list.querySelector("details")?.setAttribute("open", "");
  if (focused) list.querySelector('[data-contact="' + CSS.escape(focused) + '"]')?.focus({ preventScroll: true });
  findContacts(contacts);
  // The list scrolls by itself: the contact shown starts in its middle.
  const line = first && list.querySelector("[aria-current]");
  if (line) list.scrollTop += line.getBoundingClientRect().top - list.getBoundingClientRect().top - list.clientHeight / 2;
  page.toggleAttribute("data-chosen", !!contact);
  draw(page.querySelector("#contact-who"), contact ? contactHead(contact, contactActions(contact), kept) : "");
  draw(page.querySelector("#contact-bookings"),
    (failed ? '<p class="note">' + icon("TriangleAlert") + "<span>" + esc("The bookings could not be loaded: " + failed) + '</span></p><div class="actions"><button type="button" class="secondary" data-contact-again>Try again</button></div>' : "") +
    (!contact ? '<p class="muted contact-hint">Choose a contact to see its sponsorships, donations and invoices from all years.</p>'
      : kept ? '<p class="muted">Its bookings are listed with that contact.</p>'
        : book ? contactBookings(book.get(contact.ID), keepsBooks(s.role)) : failed ? "" : '<p class="muted">Loading…</p>'));
}
// Hides the lines the search does not find; one found among the archived
// contacts unfolds them.
function findContacts(contacts = contactRows()) {
  const list = article.querySelector("#contact-list"), found = filter.trim() ? contactsFound(contacts, filter) : null;
  for (const line of list.querySelectorAll("[data-contact-line]")) line.hidden = !!found && !found.has(line.dataset.contactLine);
  const archive = list.querySelector("details"), inside = archive?.querySelector("li:not([hidden])");
  if (archive) archive.hidden = !!found && !inside;
  if (found && inside) archive.open = true;
  article.querySelector("#contact-count").textContent = !found ? "" : !found.size ? "No contacts found." : found.size === 1 ? "1 contact found" : found.size + " contacts found";
}
async function fillContacts() {
  if (page !== "Kontakte" || !s) return;
  drawContacts();
  // Back in the list a phone shows alone, the contact left is at hand.
  if (contactsLeft && !chosenContact) leaveContact();
  const asked = ++contactsAsked, who = onlineUser, donor = donorAccess;
  let failed = "";
  try {
    const { spaces } = await api("contacts/history");
    if (asked === contactsAsked) contactsHeld = { who, donor, spaces };
  } catch (err) {
    failed = err.message;
  }
  if (asked === contactsAsked && page === "Kontakte") drawContacts(failed);
}
// Beside the list a contact is shown in its place there. Where the page is too
// narrow for both, it takes the list's place, and Back leads to the list.
function chooseContact(id) {
  const from = chosenContact, beside = [".contact-directory", "#contact-detail"].every((part) => article.querySelector(part).getClientRects().length);
  if (!beside && !from) contactsLeft = { id, scroll: window.scrollY };
  chosenContact = id;
  // Before the list goes: with its entry the browser notes how far it was scrolled.
  const place = placeOf();
  if (beside) rememberPlace();
  else if (from) history.replaceState({ ...place, fromList: history.state?.fromList }, "", hashOf(place));
  else history.pushState({ ...place, fromList: true }, "", hashOf(place));
  drawContacts();
  if (beside) return;
  window.scrollTo(0, 0);
  article.querySelector("#contact-detail").focus({ preventScroll: true });
}
function forgetContact() {
  chosenContact = "";
  contactsLeft = null;
}
function leaveContact() {
  const left = contactsLeft;
  contactsLeft = null;
  if (chosenContact) {
    chosenContact = "";
    drawContacts();
    rememberPlace();
  }
  if (left) window.scrollTo(0, left.scroll);
  (article.querySelector('[data-contact="' + CSS.escape(left?.id || "") + '"]') || article).focus({ preventScroll: true });
}
// An invoice or a letter is made on the documents page of the workspace that
// holds the booking.
function openContactDocument(b) {
  action(async () => {
    const { ID, Year } = contactSpaces().find((space) => space.ID === b.dataset.space), id = b.dataset.booking;
    await enterWorkspace(ID, Year, id);
    if (!rows().some((r) => r.ID === id)) throw Error("This entry is no longer available.");
    page = "Dokumente";
    edit = null;
    filter = "";
    journalFilters = {};
    Object.assign(chosenDocument(), b.dataset.contactAct === "letter"
      ? { doc: "letter", confirming: false, values: { recipients: [id] } }
      : { doc: "invoice", confirming: false, values: { sponsorship: id, method: "transfer", methodFor: id } });
    show();
    window.scrollTo(0, 0);
    article.querySelector('#documents [name="doc"]:checked').focus({ preventScroll: true });
  });
}
function openContactBooking(b) {
  const space = contactSpaces().find((x) => x.ID === b.dataset.space), booking = space.Entries.find((r) => r.ID === b.dataset.contactBooking);
  openSearchHit({ Kind: "booking", Event: space.ID, Year: space.Year, ID: booking.ID, Label: booking.Data.Label });
}
article.addEventListener("click", (e) => {
  const b = e.target.closest?.("button");
  if (!b) return;
  if (b.dataset.contact) chooseContact(b.dataset.contact);
  else if (b.dataset.contactBooking) openContactBooking(b);
  else if (b.dataset.contactAct) openContactDocument(b);
  else if (b.hasAttribute("data-contact-again")) void fillContacts();
  else if (b.hasAttribute("data-contact-all")) {
    const later = [...b.previousElementSibling.querySelectorAll("tr[hidden]")];
    for (const row of later) row.hidden = false;
    b.remove();
    later[0].querySelector("button").focus({ preventScroll: true });
  }
  else if (b.hasAttribute("data-contact-back")) {
    if (history.state?.fromList) history.back();
    else leaveContact();
  }
});
article.addEventListener("input", (e) => {
  if (e.target.name !== "contactSearch") return;
  filter = e.target.value;
  findContacts();
});
// The navigation opens the list of contacts, also over the one shown.
document.addEventListener("click", (e) => {
  if (e.target.closest?.('nav [data-page="Kontakte"]')) forgetContact();
}, true);
// Enter opens the first contact found.
article.addEventListener("keydown", (e) => {
  if (e.target.name !== "contactSearch" || e.key !== "Enter" || e.isComposing) return;
  e.preventDefault();
  const first = article.querySelector("#contact-list li:not([hidden]) [data-contact]");
  if (first && filter.trim()) chooseContact(first.dataset.contact);
});
let journalSort = newestFirst;
// The journal table draws a window of its sorted entries, so a large workspace
// stays quick to show; the counts and totals cover all of them. Another
// workspace, page, search, filter or order starts again with the first window.
const journalWindow = 200;
let journalShown = { key: "", count: journalWindow };
// A booking opened from the search, which the next journal drawn includes.
let journalReveal = "";
// The filters a button names for the booking list, as its data-filters or
// data-preset attribute writes them; "{}" asks for the whole list.
function namedFilters(written) {
  if (!written) return null;
  try {
    return knownFilters(JSON.parse(written));
  } catch {
    return null;
  }
}
// Filters one click sets, above the booking list: each a set of the journal's
// own filters. One is offered while the list holds an entry for it, whatever
// else is filtered, and while it is set, so that it can be taken back.
function filterPresets() {
  const day = today(), month = day.slice(0, 7), last = new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 0)).getUTCDate();
  return offeredPresets(
    [
      ["This month", { from: month + "-01", until: month + "-" + String(last).padStart(2, "0") }],
      ["Expenses without a document", { kind: "expense", document: "missing" }],
      ["Incoming invoices", { kind: "bill" }],
      ["Donations", { kind: "donation" }],
      ["Sponsorships", { kind: "sponsorship" }],
    ],
    rows(),
    listedKinds(),
    journalFilters,
  );
}
const presetOn = (preset) => presetSet(preset, journalFilters);
// The search and filters in force, and those this account keeps by name for
// the open workspace. One of them is set only while it is exactly in force.
const listInForce = () => ({ search: filter.trim(), filters: isBookingList() ? journalFilters : {} });
const allKept = () => (offlineEnabled || !onlineUser ? [] : keptFilters(onlineUser.user));
const keptHere = () => allKept().filter((kept) => !kept.space || kept.space === s.event.ID);
const keptOn = (kept) => sameList(kept, listInForce());
function presetBar() {
  const presets = filterPresets(), kept = keptHere(), changeable = allKept().length;
  if (!presets.length && !changeable) return "";
  return (
    '<div class="presets" role="group" aria-label="Quick filters">' +
    presets
      .map(
        ([title, preset]) =>
          '<button type="button" class="preset" aria-pressed="' + presetOn(preset) + '" data-preset="' + esc(JSON.stringify(preset)) + '">' + title + "</button>",
      )
      .join("") +
    kept.map((one) => '<button type="button" class="preset" aria-pressed="' + keptOn(one) + '" data-kept="' + esc(one.name) + '"><span aria-hidden="true">★ </span>' + own(one.name) + "</button>").join("") +
    (changeable ? '<button type="button" class="text-button" data-act="keptFilters" aria-haspopup="dialog">Rename or delete …</button>' : "") +
    "</div>"
  );
}
// Keeps the search and filters in force under a name. With no room for another
// one, those there are can be deleted.
function openKeepFilter(trigger) {
  if (allKept().length >= keptAtMost) return openKeptFilters(trigger);
  const now = listInForce(), bound = boundToSpace(now.filters);
  openEditor(trigger, "Save this filter",
    "<p>" + esc(activeFilters().map(([, text]) => text).join(" · ")) + "</p>" +
      form("keep-filter", label("Name", '<input name="name" required maxlength="' + keptName + '">'), "Save", button("cancel", "Cancel", true)) +
      '<p class="muted">' + (bound ? "Offered in this workspace, as its days, accounts and events belong here. " : "Offered in every workspace. ") + "</p>" +
      '<p class="muted">Saved filters stay in this browser, for your account only.</p>');
  entryDialog.querySelector("#keep-filter").addEventListener("submit", (event) => {
    event.preventDefault();
    event.stopPropagation();
    action(async () => {
      const name = String(new FormData(event.target).get("name") || "").trim(), list = allKept();
      const problem = keptNameProblem(name, list.map((one) => one.name));
      if (problem) throw Object.assign(Error(problem), { field: "name" });
      keepFilters(onlineUser.user, [...list, { ...now, name, space: bound ? s.event.ID : "" }]);
      show();
      closeEditor();
      focusKept(name);
    });
  });
}
const focusKept = (name) =>
  ([...article.querySelectorAll("[data-kept]")].find((b) => b.dataset.kept === name) || article.querySelector("#filter [name=filter]"))?.focus();
// Renames and deletes kept filters, those of other workspaces included. One
// that another tab saved or renamed meanwhile stays as it is.
function openKeptFilters(trigger) {
  const listed = allKept();
  openEditor(trigger, "Saved filters",
    (listed.length >= keptAtMost ? "<p>" + keptFull + "</p>" : "") +
    '<form id="kept-filters">' +
      listed.map((one, i) =>
        '<div class="kept-filter">' + label("Name", '<input name="name' + i + '" maxlength="' + keptName + '" value="' + esc(one.name) + '">') +
        '<label><input type="checkbox" name="drop' + i + '"> Delete</label>' +
        (one.space && one.space !== s.event.ID ? "<small>Belongs to another workspace</small>" : "") + "</div>").join("") +
      '<div class="actions"><button>Save</button>' + button("cancel", "Cancel", true) + "</div></form>");
  entryDialog.querySelector("#kept-filters").addEventListener("submit", (event) => {
    event.preventDefault();
    event.stopPropagation();
    action(async () => {
      const typed = new FormData(event.target), list = [];
      for (const one of allKept()) {
        const i = listed.findIndex((was) => was.name === one.name && was.space === one.space && sameList(was, one));
        if (typed.get("drop" + i)) continue;
        const name = String(typed.get("name" + i) ?? one.name).trim(), problem = keptNameProblem(name, list.map((other) => other.name));
        if (problem) throw Object.assign(Error(problem), { field: "name" + i });
        list.push({ ...one, name });
      }
      keepFilters(onlineUser.user, list);
      show();
      closeEditor();
      article.querySelector("#filter [name=filter]")?.focus();
    });
  });
}
// What a booking list opens with: the filters the button names, from the top
// of the list, else the search, filters and place it was left with.
function bookingListStart(b, again) {
  if (!isBookingList()) return null;
  const named = namedFilters(b.dataset.filters);
  if (named) return { journalFilters: named, scroll: 0 };
  return !again && bookingReturn?.scope === bookingScope() ? bookingReturn : null;
}
// A chip removes its filter or all of them; a preset sets its filters, or
// removes them when they are set. A kept filter takes the place of all.
function changeFilters(b) {
  const key = b.dataset.clearFilter, preset = namedFilters(b.dataset.preset), kept = keptHere().find((one) => one.name === b.dataset.kept);
  if (kept) ({ search: filter, filters: journalFilters } = keptOn(kept) ? queriedList("") : kept);
  else if (key === "*") {
    filter = "";
    journalFilters = {};
  } else if (key === "filter") filter = "";
  else if (key) journalFilters = { ...journalFilters, [key]: "" };
  else if (preset) {
    const next = { ...journalFilters };
    if (presetOn(preset)) for (const name of Object.keys(preset)) delete next[name];
    else {
      // A preset replaces the one it shares a filter with, and all of that one.
      for (const [, other] of filterPresets())
        if (presetOn(other) && Object.keys(other).some((name) => Object.hasOwn(preset, name))) for (const name of Object.keys(other)) delete next[name];
      Object.assign(next, preset);
    }
    journalFilters = next;
  } else return;
  lastBookingRow = "";
  show();
  if (key) article.querySelector("#filter [name=filter]")?.focus();
  else if (kept) focusKept(kept.name);
  // A preset taken back is gone when the list has no entry for it; the search takes the focus then.
  else ([...article.querySelectorAll(".presets [data-preset]")].find((button) => button.dataset.preset === b.dataset.preset) || article.querySelector("#filter [name=filter]"))?.focus();
}
// The bookings a duplicate is looked for in before saving.
const duplicateKinds = new Set(["income", "expense", "bill", "donation", "payment", "refund", "reimbursement", "fee", "outlay"]);
// The event a booking of the general cashbook is assigned to, if any.
const assignmentOf = (r) => (!offlineEnabled && s?.event.General ? s.assignments?.[r.ID] : undefined);
function eventMark(r) {
  const a = assignmentOf(r);
  if (!a) return "";
  return ' <span class="event-mark">' + (a.Name ? "Event: " + own(a.Name) : "Assigned to an event") + "</span>";
}
// The events a cashbook filter offers: none, or one of the fiscal year.
function eventChoices() {
  if (offlineEnabled || !s?.event.General) return [];
  return [
    ["none", "No event", false],
    ...events.filter((e) => !e.General).map((e) => [e.ID, e.Name, true]),
  ];
}
function activeFilters() {
  const active = filter ? [["filter", "Search: “" + verbatim(filter) + "”"]] : [];
  if (!isBookingList()) return active;
  const labels = new Map(rows().map((r) => [r.ID, r.Data.Label])), chosen = (choices) => (value) => choices.find(([v]) => v === value)?.[1] || value;
  const said = {
    kind: (value) => types[value], method: financialLabel, from: dat, until: dat, min: (value) => eur(Number(value)), max: (value) => eur(Number(value)),
    flow: chosen(flowChoices), document: chosen(documentChoices),
    event: (value) => value === "none" ? "No event" : verbatim(events.find((e) => e.ID === value)?.Name || "Unknown event"),
    partner: (value) => partnerName(value),
  };
  for (const [key, title] of Object.entries(filterTitles)) {
    const value = journalFilters[key];
    if (value) active.push([key, title + ": " + (said[key] ? said[key](value) : verbatim(labels.get(value) || value))]);
  }
  return active;
}
// A partner's name as the filter shows it: also one without an entry here.
const partnerName = (key, partners = bookingPartners(rows(), listedKinds())) => {
  const name = partners.find((one) => one.key === key)?.name || rows().find((r) => r.Kind === "contact" && r.ID === key)?.Data.Label;
  return name ? verbatim(name) : /^[0-9a-f-]{36}$/.test(key) ? "Linked contact" : verbatim(key);
};
function filterChips() {
  const active = activeFilters();
  if (!active.length) return "";
  return (
    '<ul class="chips" aria-label="Active filters">' +
    active
      .map(
        ([key, text]) =>
          '<li><button type="button" class="chip" data-clear-filter="' +
          key +
          '" aria-label="Remove filter – ' +
          esc(text) +
          '">' +
          esc(text) +
          icon("X") +
          "</button></li>",
      )
      .join("") +
    '<li><button type="button" class="text-button" data-clear-filter="*">Clear all filters</button></li>' +
    // What is in force can be kept, unless it is already.
    (!offlineEnabled && isBookingList() && !keptHere().some(keptOn)
      ? '<li><button type="button" class="text-button" data-act="keepFilter" aria-haspopup="dialog">Save this filter …</button></li>'
      : "") + "</ul>"
  );
}
// The journal totals reuse summary(), the calculation behind the overview figures.
// Receipt slips for the paper cashbook, for the bookings that moved money.
const slipKinds = new Set("income expense refund deposit deposit-return payment donation reimbursement fee presale card".split(" "));
const slippable = (r) => slipKinds.has(r.Kind) && r.Data.Amount != null;
const canPrintSlips = () => !offlineEnabled && keepsBooks(s.role);
// A printed slip whose number or booking has changed since is printed again.
function staleSlips(numberOf = journalNumberOf()) {
  return rows().filter((r) => {
    const printed = s.slips?.[r.ID];
    return printed && slippable(r) && (printed[0] !== numberOf.get(r.ID) || printed[1] !== r.Revision);
  });
}
let slipChoice = [];
const slipLimit = 1000;
function slipButtons(list, numberOf) {
  if (!canPrintSlips()) return { print: "", again: "" };
  slipChoice = list.filter(slippable).map((r) => r.ID);
  // Changed slips are printed again in batches the server takes at once.
  const stale = staleSlips(numberOf).slice(0, slipLimit);
  return {
    print: slipChoice.length ? '<button type="button" class="secondary" data-act="printSlips" aria-haspopup="dialog">Print receipt slips…</button>' : "",
    again: stale.length ? '<button type="button" class="strong" data-act="reprintSlips">' + esc("Reprint " + stale.length + (stale.length === 1 ? " changed receipt slip" : " changed receipt slips")) + "</button>" : "",
  };
}
// What the entries the list shows can become: a check beside their receipts,
// slips, rows to paste into a spreadsheet, and an Excel file. A phone has room
// for the menu alone. A list without room for its head is turned there too.
let listedEntries = [];
function listActions(list, numberOf) {
  listedEntries = list.map((r) => r.ID);
  const plain = (act, text) => '<button type="button" class="secondary" data-act="' + act + '">' + text + "</button>";
  const taken = list.some(reportable), { print, again } = slipButtons(list, numberOf);
  const waiting = !offlineEnabled && writableWorkspace() && s.waitingReceipts, dialog = (act, text) => plain(act, text).replace(" data-act", ' aria-haspopup="dialog" data-act');
  const first = (waiting ? dialog("bookReceipts", "Book receipts (" + waiting + ")") : "") + (!offlineEnabled && taken ? dialog("checkReceipts", "Check receipts") : "") + print;
  const more = '<div class="phone-choices">' + first + "</div>" + (list.length > 1 ? '<div class="order-choice">' + plain("journalOrder", isNewestFirst(journalSort) ? "Oldest first" : "Newest first") + "</div>" : "") +
    (!offlineEnabled && writableWorkspace() ? dialog("collectReceipts", collectTitle()) : "") + (page === "Journal" && comparesBank() ? bankWay("secondary") : "") +
    (taken ? plain("copyRows", "Copy rows") + plain("saveRows", "Save as Excel") : "") + (offlineEnabled ? "" : plain("sync", "Refresh entries"));
  return '<div class="actions list-actions">' + first + again + moreMenu(more) + "</div>";
}
// Takes the bookings on the list to a file or the clipboard, and says below
// the buttons how many went and which entries stayed.
async function takeRows(done, take) {
  const byID = new Map(rows().map((r) => [r.ID, r])), listed = listedEntries.map((id) => byID.get(id)).filter(Boolean);
  const lines = bookingLines(listed), left = new Map();
  for (const r of listed) if (!reportable(r)) left.set(entryType(r), (left.get(entryType(r)) || 0) + 1);
  // A list filtered anew meanwhile has a place of its own, which stays empty.
  const place = article.querySelector(".rows-done");
  if (!place) return;
  place.innerHTML = notice.textContent = "";
  await take(lines);
  place.innerHTML = icon("Check") + "<span>" + esc(done(lines.length)) + "</span>" +
    (left.size ? "<small>Not included, being neither income nor expense: " + [...left].map(([type, count]) => count + " × <span>" + type + "</span>").join(", ") + "</small>" : "");
}
async function copyRows(lines) {
  try {
    await navigator.clipboard.writeText(copiedRows(lines));
  } catch {
    throw Error("This browser did not let BONFIRE copy. Save the rows as Excel instead.");
  }
}
// The file of a receipt, or of a document BONFIRE issued, for a booking, and its name.
async function evidenceFile({ file: r, booking }) {
  if (r.Kind === "original") return { file: await issuedFile(r, "PDF"), name: documentFile(r.Data.Label, "", r.Data.Date, r.Data.Number, "pdf") };
  const file = await storedFile(receiptAddress(s.event, booking, r));
  return { file, name: evidenceName(r.Data.Filename, file.type) };
}
// How the check shows what an auditor asks about a booking, sends their questions and takes the answers of who keeps the books.
async function checkTalk() {
  if (!audits() && !Object.keys(s.questions).length) return null;
  const { messageList, showQuestions } = await onDemand("booking-questions"), { ID: Event } = s.event, ids = new Map();
  return {
    audits: audits(), of: messagesOf,
    async send(questions) {
      const sent = [];
      await action(async () => {
        entryDialog.querySelector(".entry-error").replaceChildren();
        try {
          for (const [row, Text] of questions) {
            // Sent again after an answer that got lost, it is the same message.
            const one = row.ID + " " + Text, ID = ids.get(one) || crypto.randomUUID();
            ids.set(one, ID);
            await api("events/questions", { Event, Booking: row.ID, ID, Text });
            ids.delete(one);
            sent.push(row);
          }
        } finally {
          if (sent.length) await sync();
        }
      }, true);
      return sent;
    },
    show(host, row, again) {
      if (audits()) {
        host.innerHTML = "<h3>Question about this booking</h3>" + messageList(messagesOf(row));
        return answerRead(row);
      }
      showQuestions(host, {
        booking: { Event, Booking: row.ID }, messages: messagesOf(row), audits: false, api, action,
        async again(said = "") {
          await sync();
          if (!host.isConnected) return;
          again();
          entryDialog.querySelector(".entry-error").replaceChildren();
          entryDialog.querySelector(".entry-status").textContent = said;
        },
      });
    },
  };
}
// The bookings the list shows, in its order, each beside its receipts.
async function openReceiptCheck(trigger) {
  const all = rows(), byID = new Map(all.map((r) => [r.ID, r])), partner = partnerNames(all);
  const listed = listedEntries.map((id) => byID.get(id)).filter(Boolean), list = listed.filter(reportable);
  if (!list.length) throw Error("This entry is no longer available.");
  const talk = await checkTalk();
  openEditor(trigger, "Check receipts", checkFrame);
  entryDialog.classList.add("receipt-check");
  checkReceipts(entryDialog, {
    list, left: listed.length - list.length, entries: all, event: s.event, user: onlineUser.user, numberOf: journalNumberOf(all),
    facts: (row) => ({ assigned: assignmentOf(row), partner: { name: partner(row) } }),
    load: evidenceFile, stated: async (row) => (await onDemand("own-receipt")).ownCard(row.Own, sheetOf(row, all)), talk, ask: confirmStep, wording: (text) => translatedIn(interfaceLanguage(), text),
  });
}
async function saveRows(lines) {
  const language = interfaceLanguage(), title = translatedIn(language, "Bookings") + " " + today();
  const { bookingSheet } = await import("./export.js");
  download(bookingSheet({ title, lines }, { language }), title + ".xlsx");
}
document.addEventListener("click", (e) => {
  const check = e.target.closest?.('[data-act="checkReceipts"]');
  if (check) return void action(() => openReceiptCheck(check));
  const act = e.target.closest?.('[data-act="copyRows"],[data-act="saveRows"]')?.dataset.act;
  if (act === "saveRows") action(() => takeRows((n) => (n === 1 ? "1 booking saved as Excel" : n + " bookings saved as Excel"), saveRows));
  // Not by way of action(), which may wait: a browser lets a page copy only right after the click.
  if (act === "copyRows")
    takeRows((n) => (n === 1 ? "1 booking copied" : n + " bookings copied"), copyRows).catch((error) => (notice.textContent = error.message));
});
function checkSlips(ids, below = false) {
  if (!ids.length) throw Error("Select the bookings to print.");
  if (ids.length > slipLimit) throw Error("Print at most " + slipLimit + " receipt slips at a time. Narrow the cashbook with a filter.");
  // Every receipt is fetched and drawn here.
  if (below && ids.length > 200) throw Error("Print at most 200 receipt slips with their receipts at a time. Narrow the cashbook with a filter.");
}
// Draws the receipts of bookings, those the receipt check shows, to print them
// below their slips: gives each booking's pages. told hears before each of them
// how far it is; once it answers false, nobody waits any more and none is given.
async function slipReceipts(chosen, room, told) {
  const files = chosen.map(evidenceOf(rows())), all = files.flat().length, pages = new Map();
  let at = 0;
  for (const [i, { ID }] of chosen.entries()) {
    const own = files[i].length || !standsIn(chosen[i]) ? [] : [{ own: sheetOf(chosen[i], rows()) }];
    for (const one of files[i]) {
      const receipt = "Receipt " + ++at + " of " + all, wanted = () => told(receipt);
      if (!wanted()) return null;
      // One whose file is still to come has nothing to show.
      own.push(...(fileAvailable(one.file.Data) ? await receiptPages((await evidenceFile(one)).file, room, wanted) : [null]));
    }
    pages.set(ID, own);
  }
  return told("") ? pages : null;
}
// The slips are made from the bookings as shown; the server records them
// only if every number and revision still holds, and the file is offered
// only once it has, so a slip that counts as printed was printed as it is.
// told: for the slips with their receipts, as slipReceipts tells it. False when
// it was given up meanwhile.
async function printSlips(ids, offer = laterDownload(), told = null) {
  checkSlips(ids, !!told);
  const all = rows(), byID = new Map(all.map((r) => [r.ID, r])), numberOf = journalNumberOf(all);
  // One deleted while it was being chosen has no slip any more.
  if (!ids.every((id) => byID.has(id))) throw Error("A booking has changed or is no slip's. Reload the cashbook.");
  const chosen = ids.map((id) => byID.get(id)).sort((a, b) => numberOf.get(a.ID) - numberOf.get(b.ID));
  const org = all.find((r) => r.Kind === "organization")?.Data || {};
  const { cashSlips, receiptRoom } = await import("./export.js");
  const pages = told ? await slipReceipts(chosen, receiptRoom, told) : new Map();
  if (!pages) return false;
  const language = interfaceLanguage();
  const blob = cashSlips(chosen.map((r) => {
    const d = r.Data, number = numberOf.get(r.ID);
    // An anonymous donation names nobody on paper either.
    const contact = d.Contact && d.Status !== "Anonym" ? byID.get(d.Contact)?.Data.Label : "";
    return {
      number,
      incoming: !outgoing(r),
      amount: eur(d.Amount),
      // A description the application wrote is printed in the document's language.
      text: translatedIn(language, describedText(r)),
      detail: [translatedIn(language, types[r.Kind]), d.Category, contact, d.Method && translatedIn(language, financialLabel(d.Method))].filter(Boolean).join(" · "),
      date: d.Date,
      pages: pages.get(r.ID),
    };
  }), { logo: org.File || "", organization: org.Label || "", language });
  await api("slips", { Event: s.event.ID, Entries: chosen.map((r) => ({ ID: r.ID, Number: numberOf.get(r.ID), Revision: r.Revision })) });
  offer(blob, translatedIn(language, "Receipt slips") + ".pdf");
  await sync();
  show();
  const undrawn = [...pages.values()].flat().filter((page) => !page).length;
  if (undrawn) notice.textContent = undrawn === 1 ? "1 receipt could not be printed. Its sheet has a note instead." : undrawn + " receipts could not be printed. Their sheets have a note instead.";
  return true;
}
// The entries the cashbook shows, to tick those to print, in its own order.
function chooseSlips(trigger) {
  const all = rows(), numberOf = journalNumberOf(all), changed = new Set(staleSlips(numberOf).map((r) => r.ID)), byID = new Map(all.map((r) => [r.ID, r]));
  const list = slipChoice.map((id) => byID.get(id)).filter(Boolean), evidence = evidenceOf(all);
  openEditor(trigger, "Print receipt slips",
    "<p>These are the entries the cashbook shows with its search and filters. One PDF holds all you tick, two to a page.</p>" +
      form("slip-choice", slipFields(list.map((r) => ({
        ID: r.ID, number: numberOf.get(r.ID), date: r.Data.Date, type: entryType(r), text: described(r), amount: flowAmount(r),
        state: changed.has(r.ID) ? "changed" : s.slips?.[r.ID] ? "printed" : "fresh", documented: evidence(r).length ? "file" : standsIn(r) ? "own" : "",
      }))), "Create PDF", button("cancel", "Cancel", true)));
  const f = entryDialog.querySelector("form");
  // The cashbook's own search, so both find the same.
  bindSlips(f, (query) => {
    const found = searchWithDocuments(query, listedWithBooking(listedKinds()));
    return (id) => found(byID.get(id));
  });
  // Not the search: on a phone its keyboard would cover the list.
  f.querySelector("[data-slip-tick]").focus();
  f.addEventListener("submit", (event) => {
    event.preventDefault();
    event.stopPropagation();
    action(async () => {
      const ids = new FormData(f).getAll("slip"), below = f.elements.below?.checked;
      // Before a tab opens for them.
      checkSlips(ids, below);
      const say = (text) => translatedIn(interfaceLanguage(), text), waiting = say("The PDF is being created…"), tab = pdfTab(waiting);
      // Drawing many receipts takes a while: until they are drawn, closing the
      // tab or this dialog gives it up.
      const drawing = new AbortController();
      const told = (receipt) => {
        if (!receipt) drawing.abort();
        else if (f.isConnected) f.querySelector(".slip-count").textContent = receipt;
        return f.isConnected && tab.say(waiting + " " + say(receipt));
      };
      if (below) mayGiveUp(drawing.signal);
      try {
        const done = await printSlips(ids, (blob, name) => {
          tab.show(blob, name);
          closeEditor();
        }, below ? told : null);
        if (!done && f.isConnected) throw Error("The tab of the PDF was closed. No receipt slip was printed.");
        // The cashbook was drawn again, and its button with it.
        const again = shownFirst(article.querySelectorAll('[data-act="printSlips"]'));
        if (document.activeElement === document.body && again) standIn(again).focus({ preventScroll: true });
      } finally {
        drawing.abort();
        tab.drop();
        if (f.isConnected) f.dispatchEvent(new Event("change"));
      }
    });
  });
}
document.addEventListener("click", (e) => {
  const b = e.target.closest?.('[data-act="printSlips"],[data-act="reprintSlips"],[data-print-slip]');
  if (!b) return;
  if (b.dataset.act === "printSlips") return void action(() => chooseSlips(b));
  action(() => printSlips(b.dataset.printSlip ? [b.dataset.printSlip] : staleSlips().slice(0, slipLimit).map((r) => r.ID), undefined, b.hasAttribute("data-below") ? () => true : null));
});
// Each booking's journal number: from 1 in date order over the workspace.
// A booking entered or removed later moves the numbers after it.
function journalNumberOf(list = rows()) {
  return new Map(journalNumbers(list).map(({ row, number }) => [row.ID, number]));
}
// Whether a list of these kinds holds an entry under the filters in force,
// the search aside. A document belongs to the event of its booking.
function listFilter(kinds) {
  if (!isBookingList()) return page === "Spenden" ? isGift : (r) => kinds.includes(r.Kind);
  const documented = journalFilters.document ? documentedBookings(rows()) : undefined, partner = journalFilters.partner ? partnerOf(rows()) : undefined;
  // The partner of a kept filter or an address may have been merged since, or
  // entered as a contact where it was only typed.
  const filters = partner ? { ...journalFilters, partner: partner({ Data: { Contact: journalFilters.partner } }) } : journalFilters;
  const event = (r) => assignmentOf(r.Kind === "attachment" && r.Data.Reference ? { ID: r.Data.Reference } : r)?.Event || "none";
  return (r) => kinds.includes(r.Kind) && journalMatches(r, filters, documented, partner) && (!filters.event || event(r) === filters.event);
}
// The documents this list shows with their booking. One whose booking the
// filters leave out keeps its line, and asked for by their type they all do.
const listedWithBooking = (kinds) =>
  isBookingList() && journalFilters.kind !== "attachment" ? documentsOnBookings(rows(), listFilter(kinds)) : new Map();
// How many entries the list shows, what they add up to, and what can be done
// with them, in one line above the bookings.
function journalBasis(list, all, chips, actions) {
  const totals = summary(list),
    // A search or filter shows part of the year: its figure is a difference,
    // not the year's result. That is judged once income is booked or the
    // workspace is closed, as on the overview.
    result = chips ? "Difference" : !totals.receipts && !s.closed ? "Result so far" : totals.ear < 0 ? "Shortfall" : "Net receipts",
    short = totals.ear < 0 && (chips || totals.receipts || s.closed);
  return (
    '<div class="journal-basis"><p><strong>' + (chips ? list.length + " of " + all + " entries" : list.length + (list.length === 1 ? " entry" : " entries")) + "</strong>" +
    '<span class="print-only"> · ' + esc(namedText(s.event)) + (chips ? "" : " · no filters active") + "</span></p>" +
    '<dl class="sums' + (chips ? "" : " whole") + '"><div><dt>Money in</dt><dd>' + eur(totals.receipts) + "</dd></div><div><dt>Money out</dt><dd>" + eur(totals.paid) +
    '</dd></div><div><dt class="visually-hidden">' + result + "</dt><dd" + (short ? ' class="negative"' : "") + ' title="' + result + '">' + eur(totals.ear) + "</dd></div></dl>" +
    actions + "</div>" + chips + '<p class="rows-done" role="status"></p>'
  );
}
// A booking's name with the mark of how it is documented, and beside it what its columns do
// not say: another kind than income and expense, its event and how it was
// paid. A narrow list has no column for whom it is with and writes that below
// the name; on a phone, where the mark of the kind has no room either, whom
// counted money is with says more than its kind.
function journalDescription(r, whom, counted, how, out) {
  const about = (whom && counted ? "" : '<em class="about-kind">' + entryType(r) + "</em>") + (whom ? '<span class="about-partner">' + own(whom) + "</span>" : "") + [
    assignmentOf(r) && eventMark(r).trim(),
    r.Data.Retired && "Archived",
    r.Kind === "attachment" && (r.Data.uploadPending ? "File on this device, upload pending" : fileAvailable(r.Data) ? "File available" : "Metadata saved, file pending"),
  ].filter(Boolean).map((text) => "<span>" + text + "</span>").join("") + (r.Data.Method ? '<span class="about-method">' + esc(financialLabel(r.Data.Method)) + "</span>" : "");
  // An opening balance is mostly named so. Green is money that came in and
  // counts, a plain frame what is listed without entering the totals.
  const told = ["income", "expense"].includes(r.Kind) || (r.Kind === "opening" && /^(?:opening balance|anfangsbestand)/i.test(r.Data.Label || ""));
  const kind = told ? "" : ' <span class="st journal-kind' + (!counted ? " plain" : out ? "" : " ok") + '">' + entryType(r) + "</span>";
  return (
    '<span class="journal-name">' +
    (!offlineEnabled && monetary.has(r.Kind)
      ? '<button type="button" class="booking-description" data-booking-detail="' + esc(r.ID) + '" aria-haspopup="dialog">' + described(r) + "</button>"
      : described(r)) + "</span>" +
    (documentMarks[how] || "") + kind +
    ' <small class="journal-about">' + about + "</small>"
  );
}
// The heading of a column, which sorts the list by it.
const journalHeading = (by, text, look = "") => {
  const on = journalSort.by === by;
  return '<th scope="col"' + (look ? ' class="' + look + '"' : "") + (on ? ' aria-sort="' + (journalSort.down ? "descending" : "ascending") + '"' : "") +
    '><button type="button" class="sort" data-act="journalSort" data-column="' + by + '">' + text + icon(!on ? "ArrowDownUp" : journalSort.down ? "ArrowDown" : "ArrowUp") + "</button></th>";
};
function journalTable(list, editable = []) {
  const key = JSON.stringify([s.event.ID, page, journalSort, filter, journalFilters]);
  if (journalShown.key !== key) journalShown = { key, count: journalWindow };
  const kinds = listedKinds(), everything = rows(),
    // What the list holds without a filter. Documents asked for by their type,
    // which it lists with their bookings otherwise, can be more than that.
    whole = (r) => kinds.includes(r.Kind),
    all = Math.max(list.length, everything.filter(whole).length - (isBookingList() ? documentsOnBookings(everything, whole).size : 0)),
    totals = summary(list);
  // The journal number by date, as the exports and the receipt slips state it.
  const numberOf = journalNumberOf(everything);
  // In the order of those numbers: within a day as they were entered.
  const order = new Map(list.map((r, i) => [r, i]));
  const oldest = [...list].sort(
    (a, b) =>
      (a.Data.Date || "").localeCompare(b.Data.Date || "") ||
      (Number(a.Data.PostingOrder) || 0) - (Number(b.Data.PostingOrder) || 0) ||
      order.get(a) - order.get(b),
  );
  const partner = partnerNames(everything), language = interfaceLanguage();
  const sorted = inOrder(oldest, journalSort, (r, by) =>
    by === "number" ? numberOf.get(r.ID)
    : by === "name" ? translatedIn(language, describedText(r))
    : by === "partner" ? partner(r)
    : outgoing(r) === (by === "out") ? r.Data.Amount : null);
  const basis = journalBasis(list, all, filterChips(), listActions(sorted, numberOf));
  if (!list.length) return basis + noEntries();
  // An entry counts when summary() adds it to receipts or payments.
  const inTotals = (r) => {
    const effect = summary([r]);
    return effect.receipts !== 0 || effect.paid !== 0;
  };
  const outside = list.some((r) => r.Data.Amount && !inTotals(r));
  const documented = documentedBookings(everything);
  // The window widens once, by whole steps, to the booking the search opens.
  if (journalReveal) {
    const at = sorted.findIndex((r) => r.ID === journalReveal);
    if (at >= journalShown.count) journalShown.count = Math.ceil((at + 1) / journalWindow) * journalWindow;
    journalReveal = "";
  }
  const hidden = Math.max(0, sorted.length - journalShown.count);
  return (
    basis +
    '<div class="list entry-list journal"><table><thead><tr>' +
    journalHeading("date", "Date") + journalHeading("number", "No.") + journalHeading("name", "Description") + journalHeading("partner", "Business partner", "journal-partner") +
    journalHeading("in", "In", "num") + journalHeading("out", "Out", "num") + '<th aria-label="Actions"></th></tr></thead><tbody>' +
    sorted
      .slice(0, journalShown.count)
      .map((r) => {
        const amount = r.Data.Amount == null ? "" : flowAmount(r),
          out = amount !== "" && outgoing(r),
          counted = inTotals(r),
          whom = partner(r);
        const cell = (shown, side) =>
          '<td class="num amount ' + side +
          (counted ? "" : " outside-totals") +
          '"' +
          (shown && amount && !counted ? ' title="Not part of the totals"' : "") +
          ">" +
          (shown ? esc(amount) : "") +
          // The note below the table explains the mark; colour alone would not say it.
          (shown && amount && !counted ? '<span class="outside-mark">*</span>' : "") +
          "</td>";
        return (
          '<tr><td class="journal-day">' +
          dat(r.Data.Date) +
          '</td><td class="journal-no">' +
          (numberOf.has(r.ID) ? "<span>No.</span> " + numberOf.get(r.ID) : "") +
          '</td><td class="journal-text">' +
          journalDescription(r, whom, counted, documented.get(r.ID), out) +
          '</td><td class="journal-partner">' +
          own(whom) +
          "</td>" +
          cell(!out, "in") +
          cell(out, "out") +
          '<td class="journal-acts"><div class="entry-actions">' +
          entryActions(r, editable, true) +
          "</div></td></tr>"
        );
      })
      .join("") +
    '</tbody><tfoot><tr><th scope="row" colspan="3">' +
    // A table that lists part of the entries says that the totals cover all of them.
    (hidden ? "Totals of all " + list.length + " entries" : "Totals of the " + list.length + (list.length === 1 ? " entry" : " entries") + " shown") +
    '</th><td class="journal-partner"></td><td class="num">' +
    eur(totals.receipts) +
    '</td><td class="num">' +
    eur(totals.paid) +
    "</td><td></td></tr></tfoot></table></div>" +
    (outside
      ? '<p class="journal-note muted"><span class="outside-mark">*</span> Muted amounts, such as the opening balance, receivables and transfers, are listed without entering the totals.</p>'
      : "") +
    (hidden
      ? '<div class="actions journal-more"><button type="button" class="secondary" data-act="moreEntries">Show ' +
        Math.min(hidden, journalWindow) +
        ' more</button><p class="muted">The table lists ' +
        (sorted.length - hidden) +
        " of " +
        sorted.length +
        " entries; the totals include all of them.</p></div>"
      : "")
  );
}
// The entries of the page under the search and filters in force. Documents
// that stand with their booking have no line of their own.
function listedRows() {
  const listed = listedKinds(), passes = listFilter(listed), held = listedWithBooking(listed);
  const searched = filter.trim() ? searchWithDocuments(filter, held) : null;
  return rows().filter((r) => passes(r) && !held.has(r.ID) && (!searched || searched(r)));
}
// Draws the bookings alone again: the search keeps the keyboard and the filter
// box what is typed into it.
function redrawList() {
  const place = article.querySelector("#booking-list");
  if (!place) return show();
  rememberPlace();
  const list = listedRows();
  place.innerHTML = journalTable(list, correctableKinds());
  article.querySelector(".preset-place").innerHTML = presetBar();
  // Said for whoever does not see the list change while they type.
  article.querySelector("#booking-count").textContent = list.length + (list.length === 1 ? " entry" : " entries");
}
let searchTimer = 0;
article.addEventListener("input", (e) => {
  const field = e.target;
  if (field.name !== "filter" || !article.querySelector("#booking-list")) return;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    // A page drawn meanwhile has its own field.
    if (!field.isConnected || filter === field.value) return;
    filter = field.value;
    lastBookingRow = "";
    redrawList();
  }, 200);
});
// The document BONFIRE writes for a booking of these kinds.
const writes = { donation: "Donation receipt", sponsorship: "Invoice", payment: "Confirm payment" };
// compact: beside a booking in its list, where a sign says what the button does.
function entryActions(r, editable, compact = false) {
  return (
    (writes[r.Kind] && (r.Kind !== "donation" || keepsBooks(s.role) || s.donorAccess)
      ? '<button type="button" class="secondary' + (compact ? ' icon-button" aria-label="' + writes[r.Kind] + '" title="' + writes[r.Kind] : "") + '" data-record-document="' + esc(r.ID) + '">' +
        (compact ? icon("FileText") : writes[r.Kind]) + "</button>"
      : "") +
    (r.Kind === "attachment" && fileAvailable(r.Data)
      ? '<button type="button" class="secondary" data-attachment="' +
        esc(r.ID) +
        '">Download file</button>'
      : "") +
    // An income among the donations is corrected in its own list.
    (page === "Spenden" && r.Kind === "income" ? '<button type="button" class="secondary" data-show-booking="' + esc(r.ID) + '" aria-haspopup="dialog">Open entry</button>' : "") +
    (editable.includes(r.Kind) && !r.Data.Retired && (!isImportedBooking(r) || keepsBooks(s.role))
      ? '<button type="button" class="secondary' + (compact ? ' icon-button" aria-label="Edit" title="Edit' : "") + '" data-edit="' + esc(r.ID) + '">' + (compact ? icon("Pencil") : "Edit") + "</button>"
      : "") +
    (editable.includes(r.Kind) ? lifecycleActions(r) : "")
  );
}
const lifecycleActions = (r) =>
  keepsBooks(s.role) && !s.closed && !s.sealed && (r.Kind === "contact" || (r.Kind === "price" && r.Data.Status !== "Freigegeben"))
    ? '<button type="button" class="secondary" data-lifecycle="' + esc(r.ID) + '">' + (r.Data.Retired ? "Restore" : "Archive") + "</button>" +
      (r.Kind === "contact" && !r.Data.Retired && !offlineEnabled
        ? '<button type="button" class="secondary" data-merge-contact="' + esc(r.ID) + '" aria-haspopup="dialog">Merge</button>'
        : "")
    : "";
// Archives or restores a contact or a price, with the reason given.
function changeLifecycle(b) {
  const row = rows().find((r) => r.ID === b.dataset.lifecycle);
  openReasonEditor(
    b,
    row.Data.Retired ? "Restore entry" : "Archive entry",
    describedText(row),
    async (reason) => {
      if (reason.length < 3) throw Error("Enter a reason.");
      await queue(
        row.Kind,
        {
          ...row.Data,
          Retired: !row.Data.Retired,
          Fields: {
            ...row.Data.Fields,
            lifecycle: row.Data.Retired
              ? "Wiederhergestellt"
              : "Archiviert",
            lifecycleReason: reason,
          },
        },
        row.ID,
        row.Revision,
      );
    },
  );
}
// Merges a duplicate contact into the one kept: every booking that names it
// and can still be changed is saved again with the kept contact, workspace by
// workspace, through the usual save, and the duplicate is archived with the
// reason. A booking of a closed period or fiscal year, or one an issued
// original stands on, keeps the archived duplicate, as its records say.
function openContactMerge(b) {
  const duplicate = rows().find((r) => r.ID === b.dataset.mergeContact && r.Kind === "contact");
  if (!duplicate) throw Error("This entry is no longer available.");
  const others = rows()
    .filter((r) => r.Kind === "contact" && !r.Data.Retired && r.ID !== duplicate.ID)
    .sort((x, y) => byName(x.Data.Label, y.Data.Label));
  if (!others.length) throw Error("There is no other contact to keep.");
  const begun = others.find((r) => r.ID === mergeTargets.get(duplicate.ID));
  openEditor(
    b,
    "Merge contact",
    "<p>" + esc("Bookings of " + verbatim(duplicate.Data.Label) + " move to the contact you keep; then it is archived.") + "</p>" +
      form(
        "contact-merge",
        // Nothing is chosen ahead, and same-name contacts show what tells them apart.
        select("keep", "Contact to keep", [["", "Select a contact"], ...others.map((r) => [r.ID, verbatim([r.Data.Label, r.Data.Address, r.Data.Fields?.distinct].filter(Boolean).join(" · "))])], begun?.ID || "", true) +
          field("reason", "Reason", "text", true),
        "Merge contact",
        button("cancel", "Cancel", true),
      ),
  );
  entryDialog.querySelector("form").addEventListener("submit", (event) => {
    event.preventDefault();
    event.stopPropagation();
    const merging = event.target;
    action(async () => {
      const values = new FormData(merging);
      const keep = others.find((r) => r.ID === values.get("keep")), reason = String(values.get("reason")).trim();
      if (!keep) throw Error("Select a contact.");
      if (reason.length < 3) throw Error("Enter a reason.");
      // The reason goes into each booking moved, which keeps it as its note.
      if ([...reason].length > 500) throw Error("Keep the reason to 500 characters.");
      // A save of an earlier attempt whose answer was lost is checked first,
      // so the bookings listed next are the ones still to move.
      for (const [event, operation] of mergeAttempts) {
        const receipt = await api("online?event=" + encodeURIComponent(event), { CheckOperation: operation });
        if (typeof receipt.applied !== "boolean") throw Error("The server could not verify this entry.");
        unconfirmedWrites.delete(event);
        mergeAttempts.delete(event);
      }
      const { bookings, keepLacksDonorDetails } = await api("contacts/usage?contact=" + encodeURIComponent(duplicate.ID) + "&keep=" + encodeURIComponent(keep.ID));
      // A donation reported for the duplicate needs the donor's details on the
      // contact kept; the server checks them, dates of birth included.
      if (bookings.some((u) => isGift(u) && !u.Closed) && keepLacksDonorDetails)
        throw Error("Enter the given name, family name and date of birth of the contact you keep first, so its donations can still be reported.");
      // The editor may have closed, or shown another form, while the usage was read.
      if (!merging.isConnected || !(await confirmStep("Merge these contacts?",
        "<p><strong>" + esc(verbatim(duplicate.Data.Label) + " is merged into " + verbatim(keep.Data.Label) + ".") + "</strong></p>" +
          "<p>Its bookings move to the contact you keep, and it is archived. This cannot be undone.</p>",
        "Merge contact"))) return;
      let moved = 0, kept = 0;
      const seen = bookings.map((u) => ({ Event: u.Event, ID: u.ID, Revision: u.Revision }));
      // The server records the merge first: it keeps its contact across a
      // reload, and refuses another one while some bookings name the first.
      if (bookings.some((u) => !u.Closed)) {
        await api("contacts/merge", { From: duplicate.ID, To: keep.ID, Reason: reason, Seen: seen, Begin: true });
        mergeTargets.set(duplicate.ID, keep.ID);
      }
      for (const use of bookings) {
        if (use.Closed) {
          kept++;
          continue;
        }
        const op = { LocalTime: new Date().toISOString(), ID: crypto.randomUUID(), Seq: 1, Kind: use.Kind, Target: use.ID, Base: use.Revision, Data: { ...use.Data, Contact: keep.ID, Note: reason } };
        try {
          await workspaceRequest(use.Event, { Ops: [op], Prints: [], ReceiptOnly: true });
          moved++;
        } catch (error) {
          if (unconfirmedWrites.has(use.Event)) mergeAttempts.set(use.Event, op.ID);
          // A booking the server keeps as it is stays with the archived
          // duplicate; one changed meanwhile stops the merge before archiving.
          if (error.status !== 409 && error.status !== 422) throw error;
          if (/conflicts with the current records|revision has changed/.test(error.message))
            throw Error("A booking of this contact changed meanwhile. Refresh and merge again.", { cause: error });
          kept++;
        }
      }
      // The server ends the merge: it refuses if a booking of the duplicate
      // was added or changed meanwhile, keeps the identifier the tax office
      // knows and archives the duplicate with a link to the contact kept.
      await api("contacts/merge", {
        From: duplicate.ID,
        To: keep.ID,
        Reason: reason,
        Seen: seen,
      });
      mergeTargets.delete(duplicate.ID);
      chosenContact = keep.ID;
      await sync();
      show();
      closeEditor();
      confirmDone(
        "Merged. " + moved + " bookings now name " + verbatim(keep.Data.Label) + "; " + kept + " that can no longer be changed keep the archived contact.",
      );
    });
  });
}
// A fiscal year as the report for the general assembly counts it: its cashbooks, events and account balances, and which
// groups were chosen for the bookings. The open cashbook is taken as it is shown, the others as the server holds them now.
async function yearBooks(year, open = null) {
  const id = encodeURIComponent;
  // overview=1 carries each event's result.
  const [spaces, balances] = await Promise.all([api("events?overview=1&year=" + id(year.ID)), api("year-balances?year=" + id(year.ID))]);
  // Every general cashbook of the year, an older one assigned to it too.
  const books = await Promise.all(spaces.filter((e) => e.General).map(async (event) => {
    const [out, chosen] = await Promise.all([event.ID === open?.event.ID ? null : api("online?event=" + id(event.ID), {}), api("report-groups?event=" + id(event.ID))]);
    const book = out ? onlineSnapshot(out, { ops: [] }) : open;
    return { event, rows: visible(book), assigned: book.assignments, chosen };
  }));
  return { year, books, balances, events: spaces.filter((e) => !e.General) };
}
// The years read while the open workspace is shown as it was read: once that is read again, or another one is opened, so are
// they, as somebody may have booked in them. The report and the form of the plan read theirs anew each time.
const bookedYears = new WeakMap();
function booked(year, anew = true) {
  if (!bookedYears.has(s)) bookedYears.set(s, new Map());
  const held = bookedYears.get(s);
  if (anew || !held.has(year.ID)) {
    const books = yearBooks(year);
    held.set(year.ID, books);
    books.catch(() => held.get(year.ID) === books && held.delete(year.ID));
  }
  return held.get(year.ID);
}
// The fiscal years from the selected one back, the latest first, and the one after it. Each is compared with the one right
// before it: for an auditor, who may know of some only, they end where one is missing.
function yearsFrom() {
  const ordered = [...years].sort((a, b) => (a.Starts < b.Starts ? 1 : -1)), at = ordered.findIndex((y) => y.ID === selectedYear);
  if (at < 0) throw Error("Select a fiscal year.");
  const gap = (i) => audits() && !!ordered[i] && ordered[i - 1].Starts !== laterDay(ordered[i].Ends, 1), end = ordered.findIndex((year, i) => i > at && gap(i));
  return { back: ordered.slice(at, end < 0 ? undefined : end), next: at && !gap(at) ? ordered[at - 1] : undefined };
}
const planOf = (year) => api("years/budget?year=" + encodeURIComponent(year.ID));
// An auditor may have been given a single event of another year: its books are not theirs to read, and the years end there.
const ifGiven = (held) => held.catch((error) => {
  if (error.status !== 403) throw error;
  return null;
});
const given = (held) => held.slice(0, [...held, null].indexOf(null));
// What the report and the plan borrow from the page.
const lentTo = (trigger) => ({ api, action, dialog: entryDialog, lines: (all) => bookingLines(all, all), show: (title, content) => openEditor(trigger, title, content) });
// The report for the general assembly (assembly-report.js): the fiscal year and the two before it, and what is planned for
// the one after it.
async function openAssemblyReport(trigger) {
  const session = s, { back, next } = yearsFrom();
  const [script, plan, books, ...held] = await Promise.all([onDemand("assembly-report"), next && ifGiven(planOf(next)), next && ifGiven(booked(next)), booked(back[0]), ...back.slice(1, 3).map((year) => ifGiven(booked(year)))]);
  // Answers that arrive after the session ended or changed are not shown.
  if (s !== session || !s) return;
  const writable = keepsBooks(s.role) && !next?.Closed && !!books?.books.some(({ event }) => !event.Closed);
  script.openAssemblyReport(given(held), lentTo(trigger), plan && books && { books, plan, writable });
}
// What the review package of a workspace is made from (evidenceFiles): its books as they are at one moment, those of a period
// or all of them, and its reports. The receipts come one by one, as they can be too much for one answer. told: how many of
// them are there, of how many; an error it throws ends the reading.
async function reviewed(event, selected = "", told = () => {}) {
  const workspace = onlineSnapshot(await api("online?event=" + encodeURIComponent(event), { EvidenceSnapshot: true, ReceiptsApart: true }));
  // The reports name the installation's organization profile as sender;
  // the package lists and archives the workspace's own records only.
  const entries = visible({ ...workspace, organization: undefined }), sender = visible(workspace), chosen = reportRows(entries, selected);
  const period = entries.find((r) => r.Kind === "period" && r.ID === selected), receipts = chosen.filter((r) => r.Kind === "attachment" && r.Data.FileAvailable);
  let there = 0;
  told(there, receipts.length);
  await severally(receipts, async ({ ID, Revision, Data }) => {
    const file = await storedFile("/api/attachment?" + new URLSearchParams({ event, file: ID, revision: Revision })).catch((error) => {
      throw error.status === 404 ? Error("A receipt was changed in the meantime. Start the download again.") : error;
    });
    Data.File = await b64(file);
    delete Data.FileAvailable;
    told(++there, receipts.length);
  });
  const reports = {}, templates = {}, organization = sender.find((r) => r.Kind === "organization")?.Data.Label || "";
  const { snapshot, render: renderDocument, ownReceipt } = await import("./export.js");
  for (const [i, name] of [[9, "Review-report"], [10, "Document-register"]]) {
    const snap = snapshot(i, workspace, sender, { period: selected, organization }), docs = await renderDocument(snap);
    templates[name] = snap.templateVersionID;
    reports[name + ".pdf"] = docs.pdf;
    reports[name + ".docx"] = docs.docx;
  }
  return [workspace, chosen, reports, {
    allocations: workspace.allocations.filter((item) => !period || (item.Date >= period.Data.Date && item.Date <= period.Data.To)),
    accountDefinitions: entries.filter((r) => ["account", "wallet"].includes(r.Kind)),
    names: entries.filter((r) => ["account", "wallet", "bar"].includes(r.Kind)),
    sheets: new Map(chosen.filter(standsIn).map((r) => [r.ID, ownReceipt(sheetOf(r, sender), interfaceLanguage())])),
    numbering: entries,
    period: selected,
    starts: period?.Data.Date || workspace.event.Starts,
    ends: period?.Data.To || workspace.event.Ends,
    templates,
  }];
}
// One file with the packages of a whole fiscal year, of its cashbook and of each event (year-package.js).
async function openYearPackage(trigger) {
  const session = s, year = fiscalYear(), id = encodeURIComponent;
  const [dialog, spaces] = await Promise.all([onDemand("year-package"), api("events?year=" + id(year.ID))]);
  const books = await Promise.all(spaces.map(async (event) => {
    const book = onlineSnapshot(await api("online?event=" + id(event.ID), {}), { ops: [] });
    return { event, rows: visible(book), documented: !!book.documented };
  }));
  // Answers that arrive after the session ended or changed are not shown.
  if (s !== session || !s) return;
  dialog.openYearPackage({ year, books }, {
    action, dialog: entryDialog, show: (title, content) => openEditor(trigger, title, content), close: closeEditor, mayGiveUp, done: confirmDone, save: laterDownload, open: (booking) => openWaiting(booking, ""),
    async files(event, told) {
      const given = await reviewed(event, "", told);
      return { files: await evidenceFiles(...given), rows: given[1] };
    },
  });
}
// The report's button sits outside the main click handler's list.
article.addEventListener("click", (event) => {
  const b = event.target.closest?.("[data-assembly-report]");
  if (b) action(() => openAssemblyReport(b));
  const whole = event.target.closest?.("[data-year-package]");
  if (whole) action(() => openYearPackage(whole));
  const report = event.target.closest?.("[data-cash-report]");
  if (report) action(() => openCashReport(report, report.dataset.cashReport));
});
// The reports of the general cashbook up to a chosen day of the fiscal year:
// the dialog's title, the file's name and its button.
const cashReports = {
  status: ["Status report", "Status report", "Download PDF"],
  audit: ["Report for the cash audit", "Cash audit", "Download PDF"],
  yearly: ["Yearly report as an Excel file", "Yearly report", "Save Excel file"],
};
async function openCashReport(trigger, kind) {
  const [title, name, save] = cashReports[kind], audit = kind !== "status", sheet = kind === "yearly";
  const org = rows().find((r) => r.Kind === "organization")?.Data || {}, [recorded] = s.cashAudits;
  // Today, or the year's last day when today lies outside it.
  const now = today(), day = now >= (s.event.Starts || "") && now <= (s.event.Ends || now) ? now : s.event.Ends || now;
  // Kept as a total, the cashbook does not know each account's balance on the
  // day: the audit states it as read from the statement or counted.
  const documented = audit && !s.event.Accounts ? await documentedAccounts() : [];
  openEditor(trigger, title,
    form("cash-report",
      field("asOf", "Bookings up to", "date", true, day) +
      (audit
        ? field("auditorA", "First cash auditor", "text", false, recorded?.Auditors[0]) + field("auditorB", "Second cash auditor", "text", false, recorded?.Auditors[1]) +
          field("place", "Place of the audit", "text", false, recorded?.Place || org.Fields?.place) +
          (documented.length
            ? '<fieldset class="cash-balances"><legend>Balance per account on that day (optional)</legend><div class="form">' +
              documented.map((b) => amountField("balance-" + esc(b.ID), "Balance · " + verbatim(b.Name))).join("") +
              "</div>" + (sheet ? '<p class="muted">What stays empty can be typed into the Excel file. Its sums follow.</p>' : "") + "</fieldset>"
            : "") +
          (sheet ? "" : '<p class="form-wide muted">What the auditors found is recorded on the page Closing, under Cash audit.</p>')
        : ""),
      save, button("cancel", "Cancel", true)));
  const f = entryDialog.querySelector("form");
  f.elements.asOf.min = s.event.Starts || "";
  f.elements.asOf.max = s.event.Ends || "";
  f.addEventListener("submit", (event) => {
    event.preventDefault();
    event.stopPropagation();
    action(async () => {
      const values = Object.fromEntries(new FormData(f));
      values.balances = new Map(documented.filter((b) => String(values["balance-" + b.ID] || "").trim()).map((b) => [b.ID, typedCents(values["balance-" + b.ID])]));
      if (!values.asOf || (s.event.Starts && values.asOf < s.event.Starts) || (s.event.Ends && values.asOf > s.event.Ends))
        throw Error("Choose a day of the fiscal year.");
      const file = translatedIn(interfaceLanguage(), name) + " ";
      download(await cashReportFile(kind, values, org), sheet ? plainName(file + reportYear() + ".xlsx") : file + values.asOf + ".pdf");
      closeEditor();
    });
  });
}
const reportYear = () => years.find((y) => y.ID === s.event.Year)?.Name || translatedIn(interfaceLanguage(), namedText(s.event));
// The bookings among these as the reports list them, in the interface's language.
function bookingLines(chosen, all = rows()) {
  const language = interfaceLanguage();
  return reportLines(chosen, { numberOf: journalNumberOf(all), all, wording: (r) => translatedIn(language, describedText(r)) });
}
// The accounts whose balances the fiscal year documents for this cashbook.
async function documentedAccounts() {
  if (!fiscalYear()) return [];
  return (await api("year-balances?year=" + encodeURIComponent(s.event.Year))).filter((b) => b.Documented && b.Workspaces?.includes(s.event.ID));
}
async function reportBalances(all, asOf, money, entered = new Map()) {
  // What the report's day knows: an opening balance of a later period is not yet.
  const until = all.filter((r) => !r.Data.Retired && (!r.Data.Date || r.Data.Date <= asOf));
  const { start, duplicate, opening, contradicting } = openingState(s.event, until);
  if (s.event.Accounts) {
    // With account assignment the cashbook holds each account's balance.
    const unassigned = translatedIn(interfaceLanguage(), "Unassigned");
    const label = (id) => all.find((r) => r.ID === id)?.Data.Label || unassigned;
    const lines = closure(until, true, false, all, asOf)["report.closing"].account_lines || [];
    // Where two contradict each other, the account's own balances are as open as the total.
    const known = (account, amount) => (contradicting.has(account || "") ? null : amount ?? null);
    const opened = (l) => opening.find((r) => (r.Data.Account || "") === (l.account_id || ""))?.Data.Amount;
    return {
      start,
      openings: opening.map((r) => ({ label: label(r.Data.Account), amount: money(known(r.Data.Account, r.Data.Amount)) })),
      closings: lines.map((l) => ({ label: l.account_id ? l.label : unassigned, amount: money(known(l.account_id, l.theoretical_cents)) })),
      // What each account held on the day, as observed; the book balance stands above.
      accounts: lines.map((l) => ({ label: l.account_id ? l.label : unassigned, opening: known(l.account_id, opened(l)), current: l.actual_cents ?? null })),
      note: "",
    };
  }
  // Kept as a total: the documented accounts state how the money is held,
  // at the start of the year and, once recorded, at its end.
  const documented = await documentedAccounts();
  const yearEnd = asOf === s.event.Ends && documented.every((b) => b.Actual != null);
  const opened = documented.length && documented.every((b) => b.Opening != null) ? documented.reduce((n, b) => n + b.Opening, 0) : null;
  return {
    // Two entered that contradict each other leave it open, as in the cashbook.
    start: duplicate ? null : start ?? opened,
    openings: documented.map((b) => ({ label: b.Name, amount: money(b.Opening) })),
    closings: yearEnd ? documented.map((b) => ({ label: b.Name, amount: money(b.Actual) })) : [],
    // A balance stated for the audit counts; at the year's end the recorded one.
    accounts: documented.map((b) => ({ label: b.Name, opening: b.Opening, current: entered.get(b.ID) ?? (asOf === s.event.Ends ? b.Actual ?? null : null) })),
    note: documented.length && !yearEnd
      ? "The cashbook is kept without account assignment: the balance per account is stated at the end of the fiscal year."
      : "",
  };
}
async function cashReportFile(kind, values, org) {
  const language = interfaceLanguage(), t = (text) => translatedIn(language, text), audit = kind === "audit";
  const all = rows(), lines = bookingLines(all.filter((r) => r.Data.Date <= values.asOf), all);
  const money = (v) => (v == null ? "—" : eur(v));
  const income = sumOf(lines, "in"), spent = sumOf(lines, "out");
  const { start, openings, closings, accounts, note } = await reportBalances(all, values.asOf, money, values.balances);
  const auditors = { names: [values.auditorA || "", values.auditorB || ""], place: values.place || "", date: today() };
  const { cashReport, yearlyReport } = await import("./export.js");
  if (kind === "yearly")
    return yearlyReport({
      title: t("Yearly report") + " " + reportYear(), organization: org.Label || "", logo: org.File || "",
      starts: s.event.Starts, asOf: values.asOf, opening: start, lines, accounts, audit: auditors,
    }, { language });
  const end = start == null ? null : start + income - spent;
  // The audit ends with every account, its opening balance and its balance on
  // the day, as the annual report lists them, and what they differ from the book.
  const sum = (key) => (accounts.length && accounts.every((a) => a[key] != null) ? accounts.reduce((n, a) => n + a[key], 0) : null);
  const held = sum("current");
  return cashReport({
    title: t(cashReports[kind][1]) + " " + reportYear(),
    subtitle: t("Bookings up to") + " " + documentDate(values.asOf, language),
    organization: org.Label || "",
    logo: org.File || "",
    openingHeading: t("Opening balance on") + " " + documentDate(s.event.Starts, language),
    openings,
    opening: { label: t("Opening balance"), amount: money(start) },
    lines: lines.map((line) => ({
      ...line,
      text: [line.text, line.category].filter(Boolean).join(" · "),
      out: line.out == null ? "" : eur(line.out),
      in: line.in == null ? "" : eur(line.in),
    })),
    totals: { out: eur(spent), in: eur(income) },
    result: { label: t(income - spent < 0 ? "Loss" : "Profit"), amount: eur(income - spent) },
    closingHeading: t("Balance on") + " " + documentDate(values.asOf, language),
    closings,
    closing: { label: t("Book balance"), amount: money(end) },
    accounts: audit && accounts.length
      ? {
          heading: t("Balances per account"),
          current: t("Balance on") + " " + documentDate(values.asOf, language),
          rows: accounts.map((a) => ({ label: a.label, opening: money(a.opening), current: money(a.current) })),
          total: { opening: money(sum("opening")), current: money(held) },
          book: money(end),
          difference: held != null && end != null && held !== end ? eur(held - end) : "",
        }
      : null,
    // Balances stated for the audit leave nothing to explain.
    note: note && !(audit && held != null) ? t(note) : "",
    audit: audit ? auditors : null,
  }, { language });
}
// The cash audit on record (cash-audit.js): its form, its protocol and the way
// to a booking changed since. What the cash report lists up to a day is what
// the auditors vouch for; the server compares these figures with its own.
function auditedBooks(until) {
  const lines = bookingLines(rows().filter((r) => r.Data.Date <= until));
  return { Until: until, Bookings: lines.length, Income: sumOf(lines, "in"), Spent: sumOf(lines, "out") };
}
const booksText = ({ Bookings, Income, Spent }) =>
  (Bookings === 1 ? "1 booking" : Bookings + " bookings") + " · Income " + eur(Income) + " · Expenses " + eur(Spent);
const wholeNumber = (name, title, value, most) =>
  label(title, '<input name="' + name + '" type="number" inputmode="numeric" min="0" max="' + most + '" step="1" required value="' + esc(value) + '">');
function cashAuditForm(audit) {
  const now = today(), known = audit || s.cashAudits[0];
  const place = known ? known.Place : rows().find((r) => r.Kind === "organization")?.Data.Fields?.place;
  return form("cash-audit-form",
    field("day", "Day of the audit", "date", true, audit?.Day || now) +
      (audit ? "" : field("until", "Bookings up to", "date", true, s.event.Ends && s.event.Ends < now ? s.event.Ends : now)) +
      '<p class="form-wide muted" id="audited-books" role="status"></p>' +
      field("auditorA", "First cash auditor", "text", true, known?.Auditors[0]) + field("auditorB", "Second cash auditor", "text", false, known?.Auditors[1]) +
      field("place", "Place of the audit", "text", false, place) +
      wholeNumber("compared", "Bookings compared with their receipts", audit?.Compared ?? "", audit?.Bookings ?? "") +
      wholeNumber("asked", "Queries asked", audit?.Asked ?? 0, 9999) + wholeNumber("settled", "Of these settled", audit?.Settled ?? 0, 9999) +
      select("result", "Result", [["", "Choose an option"], ...auditResults], audit?.Result, true) +
      '<div class="form-wide">' + label("Remarks of the auditors", '<textarea name="note" rows="3" maxlength="2000">' + esc(audit?.Note || "") + "</textarea>") + "</div>",
    audit ? "Save" : "Record cash audit",
    button("cancel", "Cancel", true) + (audit ? '<button type="button" class="text-button" data-cash-audit="remove">Remove this audit</button>' : ""));
}
function openCashAudit(trigger, audit) {
  const event = s.event.ID, marks = keptMarks(onlineUser.user, event);
  openEditor(trigger, audit ? "Edit cash audit" : "Record cash audit", cashAuditForm(audit));
  const f = entryDialog.querySelector("form"), figures = f.querySelector("#audited-books"), { until, compared, asked } = f.elements;
  const id = audit?.ID || crypto.randomUUID();
  // The auditors vouch for the books as shown here: the server refuses any other state.
  let books = audit, state;
  const count = () => {
    if (!audit) [books, state] = [auditedBooks(until.value), s.booksState];
    figures.textContent = (audit ? "Bookings up to " + dat(audit.Until) + " · " : "") + booksText(books);
    if (audit) return;
    compared.max = books.Bookings;
    // What this account ticked off in the receipt check, until another number is typed.
    const looked = lookedAt(rows(), marks, until.value);
    if (!("typed" in compared.dataset)) compared.value = looked.compared || "";
    if (!("typed" in asked.dataset)) asked.value = looked.queries;
  };
  count();
  f.addEventListener("input", (e) => {
    if (e.target === until) count();
    else e.target.dataset.typed = "";
  });
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    e.stopPropagation();
    action(async () => {
      const v = Object.fromEntries(new FormData(f));
      if (!v.result) throw Object.assign(Error("Choose the result of the audit."), { field: "result" });
      const send = (more) => api("cash-audits", {
        Event: event, ID: id, Day: v.day, Auditors: [v.auditorA, v.auditorB], Place: v.place, Result: v.result, Note: v.note,
        Compared: Number(v.compared), Asked: Number(v.asked), Settled: Number(v.settled), ...more,
      });
      try {
        await send(audit ? { Revision: audit.Revision } : { Books: books, State: state });
      } catch (error) {
        if (error.status !== 409 || audit) throw error;
        // The books changed meanwhile: the form then shows them as they are.
        await sync();
        show();
        count();
        // Or an earlier try was recorded and only its answer got lost: other words since correct it.
        const kept = s.cashAudits.find((a) => a.ID === id);
        if (kept?.Until !== v.until || kept.Revision > 1) throw error;
        await send({ Revision: kept.Revision });
      }
      await auditSaved(audit ? "The cash audit is saved." : "The cash audit is recorded.");
    });
  });
}
async function auditSaved(says) {
  await sync();
  show();
  closeEditor();
  article.querySelector("#cash-audit")?.focus();
  confirmDone(says);
}
async function removeCashAudit(id) {
  const audit = s.cashAudits.find((a) => a.ID === id), event = s.event.ID;
  if (!audit) throw Error("This audit has changed. Reload the page.");
  if (!(await confirmStep("Remove this audit?", "<p>" + esc("The audit of " + dat(audit.Day) + " with everything stated in it is removed. The audit log keeps that there was one.") + "</p><p>The books stay as they are.</p>", "Remove audit"))) return;
  await api("cash-audits/remove", { Event: event, ID: id, Revision: audit.Revision });
  await auditSaved("The cash audit is removed.");
}
async function saveAuditProtocol(audit) {
  const language = interfaceLanguage(), org = rows().find((r) => r.Kind === "organization")?.Data || {};
  const title = translatedIn(language, "Protocol of the cash audit") + " " + reportYear();
  const { auditProtocol } = await import("./export.js");
  download(auditProtocol({ audit, title, organization: org.Label || "", logo: org.File || "", entries: rows() }, { language }), plainName(title + ".pdf"));
}
const auditActs = new Map([
  ["record", (b) => openCashAudit(b)],
  ["edit", (b, audit) => openCashAudit(b, audit)],
  ["protocol", (b, audit) => saveAuditProtocol(audit)],
  ["show", (b) => {
    closingReturn = { workspace: s.event.ID, destination: s.event.ID, year: selectedYear, user: s.user, period: chosenPeriod, audit: true };
    showBooking(b.dataset.audit);
  }],
]);
article.addEventListener("click", (e) => {
  const b = e.target.closest?.("[data-cash-audit]");
  if (b) action(() => auditActs.get(b.dataset.cashAudit)(b, s.cashAudits.find((a) => a.ID === b.dataset.audit)));
});
entryDialog.addEventListener("click", (e) => {
  if (e.target.closest?.('[data-cash-audit="remove"]')) action(() => removeCashAudit(entryTrigger.dataset.audit));
});
// The accounts of the general cashbook with their last check, on its overview.
// The server sends them with the bookings they are compared with, to those who
// keep the books, for a cashbook kept as a total. Balances are read today, so
// only a year under way can be checked.
const underWay = ({ Starts, Ends }, now = today()) => now >= (Starts || "") && now <= (Ends || now);
const cashState = () => ({ opening: openingState(s.event, rows()).start, mayCheck: writableWorkspace() && !s.yearClosed && underWay(s.event) });
const checksCash = () => page === "Übersicht" && !overviewPeriod && !!s.cash;
const cashChecks = () => (checksCash() ? '<div id="cash-check">' + cashCheckHere() + "</div>" : "");
function cashCheckHere() {
  return checkedBalances(s.cash, rows(), {
    ...cashState(),
    mayBook: writableWorkspace() && !s.yearClosed,
    waiting: heldByEvents(events),
    headed: !shortPages(),
  });
}
function openCashCheck(trigger) {
  const day = today(), event = s.event.ID, accounts = s.cash.Accounts;
  let id = "", sent = "";
  openEditor(trigger, "Check the cash",
    form("cash-check-form",
      '<p class="muted form-wide">Balance from the statement or counted, today</p>' +
      accounts.map((account) => amountField(esc(account.ID), verbatim(account.Name), true)).join("") +
      '<div class="form-wide">' + balanceLine("BookOpen", "Book balance", "") + balanceLine("Landmark", "Difference", "") + "</div>",
      "Save check", button("cancel", "Cancel", true)));
  const f = entryDialog.querySelector("form"), [book, difference] = f.querySelectorAll(".balance-row strong");
  const stated = () => Object.fromEntries(accounts.map((account) => [account.ID, typedCents(f.elements[account.ID].value)]));
  const compare = () => {
    const cents = bookOn(rows(), day);
    let apart = null;
    try {
      const held = Object.values(stated()).reduce((n, amount) => n + amount, 0);
      if (cents != null) apart = held - cents;
    } catch {
      // Something is still missing.
    }
    book.textContent = eur(cents);
    difference.textContent = apart == null ? "—" : eur(apart);
    difference.className = apart == null ? "" : apart ? "apart" : "even";
  };
  compare();
  f.addEventListener("input", compare);
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    e.stopPropagation();
    action(async () => {
      // Sent again after a lost answer, it stays one check; with other amounts
      // it is another one.
      const Amounts = stated(), amounts = JSON.stringify(Amounts);
      if (amounts !== sent) [id, sent] = [crypto.randomUUID(), amounts];
      await api("balance-checks", { ID: id, Event: event, Day: day, Amounts });
      await sync();
      show();
      closeEditor();
      confirmDone("The check is saved.");
    });
  });
}
article.addEventListener("click", (event) => {
  const b = event.target.closest?.('[data-act="checkCash"]');
  if (b) action(() => openCashCheck(b));
});
// How much of the balance is free to spend, on the overview of the cashbook of the year that runs, and the money given for a purpose.
function freeHere() {
  if (!s.earmarked || overviewPeriod || page !== "Übersicht") return {};
  const { duplicate, reconciliation } = bookState({ ...s.event, Closed: s.closed }, rows(), rows(), null);
  return freePanel(rows(), duplicate ? null : reconciliation.book_balance_cents, s.earmarked, today());
}
async function openEarmarked(trigger) {
  const Event = s.event.ID, { openFunds } = await onDemand("earmarked-funds");
  const again = async () => {
    await sync();
    show();
  };
  openFunds({
    action, again, dialog: entryDialog, show: (title, content) => openEditor(trigger, title, content), funds: () => s.earmarked, confirm: confirmStep,
    api: (body) => api("events/earmarked", { Event, ...body }),
    async saved(said) {
      await again();
      closeEditor();
      noticeAnswered(said);
    },
  });
}
// What is noted to be done by a day (own-tasks.js), in the list "To do" on that same overview.
const tasksHere = () => (s?.tasks && page === "Übersicht" ? ownTasks(s.tasks, today(), !!article.querySelector("#own-tasks > details[open]")) : null);
const countTasks = () => countToDo(article.querySelector("#to-do"));
// A change belongs to the cashbook and the sign-in it was made in, and so does what comes of it, also where it is refused.
// The server answers with the list as it is then, also to a step it has made already: where the answer was lost, the same
// step once more tells how the list is.
function changeTasks() {
  const Event = s.event.ID, turn = endedSignIns, lasts = () => {
    if (turn !== endedSignIns) throw signInEnded();
  };
  const send = async (body) => {
    lasts();
    const { tasks } = await api("events/tasks", { Event, ...body }, auth, undefined, entryWait).finally(lasts);
    const list = latestTasks(tasks);
    if (s?.tasks) s.tasks = list;
    return list;
  };
  return (body) => send(body).catch(async (error) => {
    if (!noAnswer(error)) throw error;
    await new Promise((resolve) => setTimeout(resolve, settlePauses[0]));
    return send(body);
  });
}
// The lines are drawn first, so that the focus returns to the one the form was opened from.
function tasksSaved(said) {
  const place = article.querySelector("#own-tasks"), now = tasksHere();
  if (place && now) place.innerHTML = now.lines;
  countTasks();
  closeEditor();
  tellTasks(article, said);
}
async function tasksAgain(said) {
  await sync();
  show();
  closeEditor();
  tellTasks(article, said);
}
const tapsSettled = watchTasks({
  article, tasks: () => s?.tasks || null, day: today, changes: changeTasks, count: countTasks,
  // A form opened since stays as it is, and so does another page.
  failed: (said) => {
    tellTasks(article, said);
    if (!entryDialog.open && article.querySelector("#own-tasks"))
      action(async () => {
        await sync();
        show();
        tellTasks(article, said);
      }, true);
  },
  edit: (trigger, task) => action(async () => {
    const send = changeTasks();
    // Tapped just before, a task opens as that leaves it, and not at all where the tap came to nothing or it is done by then.
    if (task && await tapsSettled(task.ID)) return;
    const { editTask } = await onDemand("task-entry"), now = task && s?.tasks?.find(({ ID }) => ID === task.ID);
    if (task && (!now || now.Done)) return;
    // After what was ticked off before, so that the last answer is the newest list.
    const change = (body) => tapsSettled().then(() => send(body));
    editTask({ action, change, dialog: entryDialog, show: (title, content) => openEditor(trigger, title, content), saved: tasksSaved, again: tasksAgain, confirm: confirmStep }, now);
  }),
  calendar: (tasks) => action(async () => {
    const save = laterDownload(), { calendarFile } = await onDemand("task-entry");
    save(new Blob([calendarFile(tasks, new Date())], { type: "text/calendar" }), translatedIn(interfaceLanguage(), tasks.length === 1 ? "Task" : "Tasks") + ".ics");
    tellTasks(article, tasks.length === 1 ? "Open the saved file: your calendar takes the task over and reminds you." : "Open the saved file: your calendar takes the tasks over and reminds you.");
  }),
});
// The plan for the fiscal year beside what was booked, by the groups of the report for the general assembly (year-plan.js):
// with the year's reports and, on a phone, on the cashbook's overview.
let planRequest = 0;
async function fillBudget() {
  if (!article.querySelector("#budget") || !seesReports(s.role) || offlineEnabled) return;
  // Only the latest request's answer is shown; an earlier one may arrive later.
  const session = s, year = selectedYear, mine = ++planRequest, writes = !s.closed && !s.yearClosed && keepsBooks(s.role);
  let inner = "", edit = "Edit plan";
  try {
    const { back } = yearsFrom(), plan = await planOf(back[0]);
    if (s !== session) return;
    if (Object.keys(plan.Income).length + Object.keys(plan.Expenses).length) {
      const [script, ...held] = await Promise.all([onDemand("assembly-report"), yearBooks(back[0], session), ...back.slice(1, 3).map((each) => ifGiven(booked(each, false)))]);
      inner = script.planPanel(plan, given(held));
    } else if (writes) [inner, edit] = ['<p class="muted">No plan for this fiscal year yet. It names what you expect for each group, and shows here beside the bookings.</p>', "Plan the year"];
  } catch {
    return;
  }
  const target = article.querySelector("#budget");
  // An answer from before a new sign-in is not this account's.
  if (!inner || !target || mine !== planRequest || s !== session || selectedYear !== year) return;
  target.outerHTML = foldable("budget", "Plan and actual", inner + (writes ? '<button type="button" class="secondary" data-budget-edit aria-haspopup="dialog">' + edit + "</button>" : ""), shortOverview() ? unfolded : null);
}
async function openPlan(trigger) {
  const session = s, { back } = yearsFrom();
  const [script, plan, ...held] = await Promise.all([onDemand("assembly-report"), planOf(back[0]), ...back.slice(0, 4).map((year) => booked(year))]);
  if (s !== session || !s) return;
  script.openPlan(plan, held, lentTo(trigger), (now, saved) => {
    closeEditor();
    if (now) show();
    if (saved) confirmDone("The plan is saved.");
  });
}
// The plan's buttons sit outside the main click handler's list.
article.addEventListener("click", (event) => {
  const b = event.target.closest?.("[data-budget-edit]");
  if (b) action(() => openPlan(b));
});
// How a sponsorship's money comes. Cash received now is saved with the claim,
// as its payment; a transfer to follow waits on the overview until its
// arrival is confirmed. Only a new claim takes its cash this way: an existing
// one records a payment of its own.
function settlementFields() {
  if (offlineEnabled) return "";
  const stored = edit?.Data.Fields?.settlement || "";
  const options = [["", "Open"], ["transfer", "Bank transfer to follow"]];
  if (!edit || stored === "cash") options.push(["cash", edit ? "Received in cash" : "Received in cash now"]);
  const wallets = edit ? [] : choices(["wallet"]).filter(([id]) => id);
  // An event's cash goes into one of its wallets unless accounts are kept;
  // the general cashbook keeps one cash total.
  const loose = s.event.General || s.event.Accounts;
  return (
    select("field_settlement", "Payment", options) +
    (wallets.length ? select("payWallet", "Wallet for the cash (when received in cash)", [...(loose ? [["", "None"]] : [["", "Select a wallet"]]), ...wallets]) : "")
  );
}
// An incoming invoice: its number, category and the day it is due.
const billFields = () =>
  field("Category", "Category") + field("Reference", "Invoice number") + field("field_due", "Due date", "date") +
  ibanField("field_iban", "IBAN (if not the contact's)");
// The open incoming invoices an expense can pay; one it already pays stays listed.
function billChoice() {
  const open = openBills(rows());
  const chosen = edit?.Data.Fields?.bill;
  if (!open.length && !chosen) return "";
  return select("field_bill", "Pays incoming invoice (optional)", [
    ["", "None"],
    ...open.map(({ bill, open: left }) => [bill.ID, verbatim(bill.Data.Label) + " · open " + eur(left)]),
    ...(chosen && !open.some(({ bill }) => bill.ID === chosen) ? [[chosen, verbatim(rows().find((r) => r.ID === chosen)?.Data.Label || chosen)]] : []),
  ]);
}
// Choosing an incoming invoice fills in what is still open, its text,
// supplier and category, as far as nothing has been typed there yet.
function fillFromBill(form) {
  const found = openBills(rows()).find(({ bill }) => bill.ID === form.elements.field_bill.value);
  // A field the previously chosen invoice filled takes the new one's value;
  // one the user typed stays.
  const filled = JSON.parse(form.dataset.billFilled || "{}"), now = {};
  // An event's payment form has no contact field: the supplier goes with the
  // save as a copied contact, the way a copied booking keeps its contact.
  const hiddenContact = !form.elements.namedItem("Contact");
  // It is kept apart from a copied booking's contact, which comes back when
  // the invoice is cleared.
  delete form.dataset.billContact;
  if (hiddenContact && found?.bill.Data.Contact) form.dataset.billContact = found.bill.Data.Contact;
  if (!found) {
    // No invoice: what the last one filled in goes, what the user typed stays.
    for (const [name, value] of Object.entries(filled)) {
      const input = form.elements.namedItem(name);
      if (input?.value === value) input.value = "";
    }
    form.dataset.billFilled = "{}";
    fillTransfer(form);
    showTransfer(form);
    return;
  }
  const { bill, open } = found, set = (name, value) => {
    const input = form.elements.namedItem(name);
    if (!input || input.value && input.value !== filled[name]) return;
    input.value = value || "";
    if (value) now[name] = value;
  };
  set("Label", bill.Data.Label);
  set("amount", amountInput(open));
  set("Contact", bill.Data.Contact);
  set("Category", bill.Data.Category);
  form.dataset.billFilled = JSON.stringify(now);
  fillTransfer(form);
  showTransfer(form);
}
const chosenBill = (form) => rows().find((r) => r.Kind === "bill" && r.ID === form.elements.field_bill.value);
// Whom the payment of an invoice is booked to: the contact chosen in the form,
// or the invoice's own where the form has no such field.
function payeeOf(form) {
  const field = form.elements.namedItem("Contact"), id = field ? !field.disabled && field.value : form.dataset.billContact;
  return id ? rows().find((r) => r.Kind === "contact" && r.ID === id) : undefined;
}
// The last payment to a contact, asked for once per form: undefined until the
// answer is there, null where none came. An account paid before is taken where
// neither the invoice nor the contact names one.
function lastPaid(form, contact) {
  const asked = (form.lastPaid ??= new Map());
  if (!asked.has(contact)) {
    asked.set(contact, undefined);
    api("contacts/last-transfer?contact=" + encodeURIComponent(contact)).catch(() => null).then((last) => {
      asked.set(contact, last);
      if (!form.isConnected || payeeOf(form)?.ID !== contact) return;
      const untouched = !recordChanged();
      if (last?.iban && !form.elements.field_iban.value && !form.dataset.ibanTyped) fillTransfer(form);
      if (untouched) recordBaseline = recordValues(form);
      else keepDraft();
      showTransfer(form);
    });
  }
  return asked.get(contact);
}
// Whether a correction still pays the invoice it was saved with, to the same
// payee. A contact chosen for a payment saved without one says whom the money
// went to, so the account it went to stays.
function paysAsSaved(form) {
  const f = form.elements, saved = edit?.Data;
  return !!saved && f.field_bill.value === (saved.Fields?.bill || "") && (!f.Contact || !saved.Contact || f.Contact.value === saved.Contact);
}
// The account a payment goes to belongs to its invoice and its payee: with
// another one it is another account, whatever was typed before. The one an
// invoice names is its own contact's; where it has none yet, it stays the
// invoice's with whom is chosen here, and showTransfer says when the contact
// has another. With an account the payment starts as a transfer; a booking
// already saved keeps its method.
function fillTransfer(form) {
  const f = form.elements;
  if (!f.field_bill) return;
  const bill = chosenBill(form), payee = payeeOf(form), added = f.newContact?.checked;
  const issuer = bill?.Data.Contact, other = issuer && (added || payee && payee.ID !== issuer);
  const paid = bill && payee && lastPaid(form, payee.ID);
  const iban = paysAsSaved(form) ? edit.Data.Fields?.iban
    : bill && (!other && bill.Data.Fields?.iban || (added ? f.newContactIban?.value : payee?.Data.Fields?.iban) || paid?.iban);
  f.field_iban.value = groupedIBAN(iban);
  delete form.dataset.ibanTyped;
  if (edit || form.dataset.methodChosen) return;
  if (iban) {
    form.dataset.methodBefore ??= f.Method.value;
    f.Method.value = "Überweisung";
  } else if (form.dataset.methodBefore !== undefined) {
    f.Method.value = form.dataset.methodBefore;
    delete form.dataset.methodBefore;
  }
}
// What a transfer needs stands above the expense that pays an invoice.
const payFields = () =>
  kind !== "expense" || edit || offlineEnabled || !openBills(rows()).length ? ""
    : '<div class="pay-code" hidden><div class="pay-picture"></div><div class="pay-text"><div></div>' + ibanField("field_iban", "IBAN") + '<p></p></div><div role="status"></div></div>';
// An expense that pays an invoice by transfer asks for the account and shows
// what the banking app needs; one counted in notes and coins is none. One
// already saved shows no code, and asks for an account it was saved without
// only where it pays another invoice or payee now.
function showTransfer(form) {
  const f = form.elements;
  if (!f.field_bill) return;
  const bill = chosenBill(form), box = form.querySelector(".pay-code"), transfer = !!bill && f.Method.value === "Überweisung" && !f.withPieces?.checked;
  f.field_iban.disabled = f.field_iban.closest("label").hidden = !transfer || paysAsSaved(form) && !edit.Data.Fields?.iban;
  if (!box) return;
  box.hidden = !transfer;
  if (!transfer) return;
  const payee = payeeOf(form), iban = plainIBAN(f.field_iban.value), last = payee ? lastPaid(form, payee.ID) : { iban: "", date: "" };
  const noted = payee ? payee.Data.Fields?.iban : f.newContact?.checked && f.newContactIban?.value;
  let cents = 0;
  try {
    cents = typedCents(f.amount.value);
  } catch {
    // An amount still being typed gives no code.
  }
  const name = payee?.Data.Label || (f.newContact?.checked && f.newContactName.value.trim()) || f.field_issuer?.value.trim() || "";
  const [picture, text, check] = box.children, shown = payBox({ name, iban, cents, reference: bill.Data.Reference?.trim() || bill.Data.Label });
  picture.innerHTML = shown.picture;
  text.firstElementChild.innerHTML = shown.facts;
  text.lastElementChild.textContent = shown.hint;
  // Said again only when it changes.
  const found = last === undefined ? "" : payCheck(iban, last, plainIBAN(noted));
  if (box.dataset.found !== found) check.innerHTML = box.dataset.found = found;
}
// The overview records only opening balances: an expense is entered among the bookings.
function toBookings() {
  if (editableKinds().includes("expense")) return;
  rememberBookingList();
  // An event enters its expenses among its payments.
  page = s.event.General ? "Journal" : "Zahlungen";
  filter = "";
  journalFilters = {};
  edit = null;
  show();
}
// What is known of a payment: one the cash check misses was made by the day of that check, not today. A line of a bank
// statement names its amount too. The money of a transfer came or went through the bank.
const startFrom = ({ day, cents, account, transfer }, fields) => {
  const known = { Date: day, amount: cents && amountInput(Number(cents)), Account: account, Method: transfer && "Überweisung" };
  for (const [name, value] of Object.entries(known)) if (value && fields[name]) fields[name].value = value;
};
// The payment of an incoming invoice starts from it: an expense that names it.
function openBillPayment(trigger, from = trigger.dataset) {
  if (!openBills(rows()).some(({ bill }) => bill.ID === from.payBill)) throw Error("This entry is no longer available.");
  toBookings();
  kind = "expense";
  openRecord(article.querySelector('[data-act="focusEntry"]') || trigger);
  const form = entryDialog.querySelector("#record");
  if (!form?.elements.field_bill) return;
  form.elements.field_bill.value = from.payBill;
  fillFromBill(form);
  startFrom(from, form.elements);
  recordBaseline = recordValues(form);
  (form.elements.Date || form.elements.amount)?.focus();
}
// The Pay button of the overview's incoming invoices.
article.addEventListener("click", (event) => {
  const b = event.target.closest?.("[data-pay-bill]");
  if (b) action(async () => openBillPayment(b));
});
// A bank statement compared with the cashbook: a page of its own (bank-compare.js), which reads, shows and settles the
// lines. What it needs of the cashbook it is given here.
const comparesBank = () => !offlineEnabled && s.event.General && !!fiscalYear() && writableWorkspace();
let bankCompare = null, bankLeft = true;
// While the entry of a line is open, whichever type it takes: that line, of which the server is told along with what is saved (bank-entry.js).
let lineEntry = null;
function showBankPage(host) {
  const draw = (view) => {
    bankCompare = view;
    const arrived = bankLeft;
    bankLeft = false;
    view.bankPage(host, {
      key: [endedSignIns, s.event.ID, !!s.event.Accounts].join(" "), arrived, event: s.event, year: fiscalYear(), accounts: s.event.Accounts ? choices(["account"], "bankAccount") : null,
      rows, statements: () => s.bankStatements, head: (description, act) => pageHead(titleOf(page), description, act), api, action, confirm: confirmDone,
      beside: booksBeside, refresh: () => sync(), booking: bankBooking, enter: enterBankLine, dialog: { node: entryDialog, open: openEditor, close: closeEditor },
      visit: async (event) => {
        await enterWorkspace(event, selectedYear);
        page = "Zahlungen";
        show();
        article.focus();
      },
    });
  };
  // Once the script is here the page is drawn at once, and stays at its place.
  return bankCompare ? draw(bankCompare) : showScripted(host, "bank-compare", draw);
}
// Up to which day the cashbook was compared, above its list.
const bankLine = () =>
  offlineEnabled || !s.event.General || !fiscalYear() ? "" : bankBar({
    statements: s.bankStatements, year: fiscalYear(), may: comparesBank(), language: interfaceLanguage(),
    accounts: s.event.Accounts ? rows().filter((r) => r.Kind === "account" && !r.Data.Retired) : null,
  });
// The workspaces beside the cashbook that may hold a line's booking: the fiscal year's events, and the cashbook of another
// year the statement comes near to.
async function booksBeside(since, until) {
  const session = s, far = (day, days) => new Date(Date.parse(day) + days * 864e5).toISOString().slice(0, 10);
  const near = new Set(years.filter((y) => y.Starts <= far(until, 60) && y.Ends >= far(since, -60)).map((y) => y.ID));
  allSpaces = await api("events");
  const spaces = allSpaces.filter((e) => e.ID !== session.event.ID && (e.General ? near.has(e.Year) : e.Year === session.event.Year));
  return Promise.all(spaces.map(async (event) => {
    const book = onlineSnapshot(await api("online?event=" + encodeURIComponent(event.ID), {}), { ops: [] });
    // A statement of one account says nothing of the bookings on the others.
    const compared = book.bankStatements.filter(({ Account, Open }) => !Account && !Open).map(({ Since, Until }) => ({ since: Since, until: Until }));
    return { event, rows: visible(book), compared, open: !book.closed };
  }));
}
// A line as the booking entered for it: income or expense like any other, which can be corrected, moved and deleted.
function bankBooking(line, account) {
  const Kind = line.cents > 0 ? "income" : "expense", said = line.text || line.party || line.reference || translatedIn(interfaceLanguage(), "Bank statement line " + line.n);
  return { Kind, Data: {
    Label: clipText(said, 200), Date: line.date, Amount: Math.abs(line.cents), Account: account, Method: "Überweisung", Note: translatedIn(interfaceLanguage(), "Booked from the bank statement"),
    Fields: line.party ? { [Kind === "income" ? "payer" : "issuer"]: clipText(line.party, 200) } : {},
  } };
}
// A line that says it is more than that is entered in the form of that booking, which starts from it.
function enterBankLine(trigger, line, entry) {
  openLineForm(trigger, line);
  lineEntry = entryDialog.querySelector("#record") && entry;
}
function openLineForm(trigger, { what, line, account, row, contact, person }) {
  const from = { day: line.date, cents: Math.abs(line.cents), account, transfer: true, payBill: row?.ID, payClaim: row?.ID };
  if (row) return what === "bill" ? openBillPayment(trigger, from) : openClaimPayment(trigger, from);
  kind = what === "donation" ? "donation" : "payment";
  openRecord(trigger);
  const form = entryDialog.querySelector("#record"), fields = form.elements;
  startFrom(from, fields);
  if (what === "donation") {
    if (contact) [fields.donorMode.value, fields.Contact.value] = ["contact", contact];
    else if (person) [fields.donorGiven.value, fields.donorFamily.value, fields.donorBirth.value] = [person.given, person.family, person.birth];
    if (fields.Label) fields.Label.value = clipText(line.text, 200);
    updateChoices(form);
    // What the bank does not say is asked for first.
    const open = !contact && [fields.donorGiven, fields.donorFamily, fields.donorBirth].find((field) => !field.value);
    if (open) focusOn(open);
  }
  recordBaseline = recordValues(form);
}
// A receipt shared from the phone waits in the share worker's cache. Once a
// workspace is open, it becomes a new supporting document in the cashbook's
// journal, where the booking it belongs to is chosen; a Read account is told
// it cannot record one.
const sharedReceiptLife = 15 * 60 * 1000;
// How the file a share put into the open form is known again, without keeping it.
let sharedFile = "";
const fileMark = ({ name, size, lastModified }) => JSON.stringify([name, size, lastModified]);
const isSharedFile = (file) => fileMark(file) === sharedFile;
// A receipt opened in a document is held for its account for a day.
const heldReceiptLife = 24 * 60 * 60 * 1000;
// Set while a shared receipt waits for the general cashbook to be opened.
let receiptAwaitsCashbook = false;
async function sharedReceiptStored() {
  if (!("caches" in window)) return false;
  const kept = await caches.open("share-pending").then((cache) => cache.keys()).catch(() => []);
  return kept.length > 0;
}
// The action that takes an arrival holds back every tap meanwhile, so it starts
// only where something has arrived.
async function lookForArrival() {
  const lost = new URLSearchParams(location.search).get("share") === "lost";
  if (sheetWaits(receiptBox()) || lost || shortcutWanted() || (await sharedReceiptStored())) offerSharedReceipt();
}
// offerSharedReceipt looks for a shared receipt now, or after the action
// under way, behind whatever already waits for it: a click dropped while busy
// would leave the receipt until the next start.
function offerSharedReceipt() {
  if (!busy) return void action(takeArrival);
  const waiting = afterBusy;
  if (waiting === takeArrival) return;
  afterBusy = waiting ? async () => (await waiting(), await takeArrival()) : takeArrival;
}
// What the start was opened with: a shared receipt first, then a shortcut.
async function takeArrival() {
  // The sheet of receipts a sign-in that ended has closed goes first.
  if (logged && s && !entryDialog.open && onlineUser && sheetToReopen(receiptBox())) return openCollecting(null);
  await takeSharedReceipt();
  if (!offlineEnabled && logged && s) takeShortcut();
}
async function takeSharedReceipt() {
  // The notes need only a signed-in account; a receipt waits for a cashbook.
  if (offlineEnabled || !("caches" in window) || !onlineUser || entryDialog.open) return;
  // The storage may be what failed: the note in the address is shown without it.
  const cache = await caches.open("share-pending").catch(() => null);
  // The server's or the worker's answer when the share could not be kept.
  if (new URLSearchParams(location.search).get("share") === "lost") {
    history.replaceState(null, "", location.pathname + location.hash);
    notice.textContent = "The shared receipt could not be kept on this device. Share it again.";
  }
  if (!cache) return;
  const failed = await cache.match("/share/failed");
  if (failed) {
    await cache.delete("/share/failed");
    if (Date.now() - Number(failed.headers.get("X-Shared-At")) < sharedReceiptLife)
      notice.textContent = {
        several: "Several files were shared at once, and none was kept. Share one receipt at a time.",
        large: "The shared file is too large: a document takes 4 MiB at most. Share a smaller file.",
      }[failed.headers.get("X-Reason")] || "The shared receipt could not be kept on this device. Share it again.";
  }
  // Each receipt has a key of its own, so removing this one never removes a
  // newer share; a worker of an earlier version kept one at /share/pending.
  // One opened already is held for its account under /share/open/, which a
  // later share leaves: it opens again after a reload, unless the draft set
  // aside for its document holds it.
  const user = onlineUser.user;
  const held = new Set([suspendedRecord?.sharedReceipt, entryDialog.dataset.sharedReceipt].filter(Boolean));
  const entries = [];
  for (const request of await cache.keys()) {
    const key = new URL(request.url).pathname, response = await cache.match(request);
    if (!response) continue;
    if (key.startsWith("/share/open/")) {
      // Another account's, or one left for a day, goes.
      if (response.headers.get("X-Taken-By") !== user || !(Date.now() - Number(response.headers.get("X-Taken-At")) < heldReceiptLife)) {
        await cache.delete(request);
        continue;
      }
      // Another tab's stays with that tab.
      if (!held.has(key) && tabReceipts().includes(key)) entries.push({ key, response, opened: true });
    } else if (key.startsWith("/share/pending")) entries.push({ key, response, opened: false });
  }
  // A new share first, the newest of them; then one opened before.
  const newest = entries.sort((a, b) => Number(a.opened) - Number(b.opened) ||
    Number(b.response.headers.get("X-Shared-At")) - Number(a.response.headers.get("X-Shared-At")))[0];
  if (!newest) return;
  const shared = newest.response, key = newest.key;
  const file = new File([await shared.blob()], decodeURIComponent(shared.headers.get("X-File-Name") || "receipt"), { type: shared.headers.get("Content-Type") || "" });
  const stamp = shared.headers.get("X-Shared-At");
  const drop = () => cache.delete(key);
  const role = s?.role ?? onlineUser.role;
  if (!keepsBooks(role) || !(newest.opened || Date.now() - Number(stamp) < sharedReceiptLife)) {
    await drop();
    if (!keepsBooks(role)) notice.textContent = "A receipt was shared with BONFIRE, but this account cannot record supporting documents.";
    return;
  }
  if (!s?.event.General) {
    // A booking opened meanwhile keeps the editor; the receipt waits on.
    if (entryDialog.open) return;
    // The year's one general cashbook; without one the page stays as it is.
    const ledger = defaultLedger(allSpaces.filter((e) => (selectedYear === legacyGroup ? !e.Year : e.Year === selectedYear)));
    if (!ledger) {
      notice.textContent = "Open the general cashbook to record the shared receipt.";
      receiptAwaitsCashbook = true;
      return;
    }
    // Leaving the event ends its unlocked reporting data, as any other way out.
    donorAccess = false;
    await selectFiscalWorkspace(selectedYear, ledger.ID);
  }
  // A closed cashbook takes no new document: the receipt goes, with a word,
  // instead of returning at every sign-in.
  if (!writableWorkspace()) {
    await drop();
    notice.textContent = "A receipt was shared with BONFIRE, but this fiscal year's cashbook is closed. Select an open year and share it again.";
    return;
  }
  // Held for this account from now on, where a later share leaves it.
  let holding = key;
  if (!newest.opened) {
    const claimed = "/share/open/" + crypto.randomUUID();
    try {
      await cache.put(claimed, new Response(file, { headers: {
        "Content-Type": file.type || "application/octet-stream", "X-File-Name": encodeURIComponent(file.name),
        "X-Shared-At": String(stamp), "X-Taken-At": String(Date.now()), "X-Taken-By": user,
      } }));
      // Another tab took it first: that tab holds it.
      if (!(await drop())) {
        await cache.delete(claimed);
        return;
      }
      holding = claimed;
      claimTabReceipt(claimed);
    } catch {
      // Without room for a held copy it stays where the share put it, for a
      // later try; an entry opened with it now could not bring it back.
      await cache.delete(claimed).catch(() => {});
      notice.textContent = "The shared receipt could not be taken over on this device: its storage is full. Free some space, then reload the page.";
      return;
    }
  }
  // A booking opened while this waited keeps the dialog; the receipt waits on.
  if (entryDialog.open || !s || !onlineUser) return;
  page = "Journal";
  show();
  kind = "attachment";
  openRecord(article.querySelector('[data-act="focusEntry"]'));
  const input = entryDialog.querySelector('#record [name="file"]');
  if (!input) return;
  sharedFile = fileMark(file);
  putFiles(input, [file]);
  // Kept until this document is saved or discarded, so a reload brings it back.
  entryDialog.dataset.sharedReceipt = holding;
  confirmDone("The shared receipt is in a new supporting document: choose the booking it belongs to and save.");
  if (!newest.opened) void offerCuts(input, [file], (cut) => holdInstead(cache, holding, file, cut));
}
// A receipt cut out of the shared photo is held in its place, so a reload brings
// back that one. Where there is no room for it none is held: the whole photo
// must not come back instead, and the entry then asks for its file.
async function holdInstead(cache, key, photo, cut) {
  try {
    const held = await cache.match(key), headers = new Headers(held?.headers);
    headers.set("Content-Type", cut.type);
    headers.set("X-File-Name", encodeURIComponent(cut.name));
    if (held) await cache.put(key, new Response(cut, { headers }));
  } catch {
    releaseTabReceipt(key);
  }
  // Nor does it stay for an entry saved or discarded meanwhile.
  if (!tabReceipts().includes(key)) await cache.delete(key).catch(() => {});
  // Another shared receipt may be open by now.
  if (sharedFile === fileMark(photo)) sharedFile = fileMark(cut);
}
async function fileDigest(file) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer())), (x) => x.toString(16).padStart(2, "0")).join("");
}
// The file a save went out with, found again from those chosen: reduced, in
// full resolution, or as it was, the way earlier releases sent it.
async function photoSent(chosen, digest) {
  const variants = [() => fitDocument(chosen), () => fitDocument(chosen, true)];
  if (chosen.length === 1) variants.push(() => ({ file: chosen[0], change: "" }));
  for (const variant of variants) {
    const { file, change } = await variant();
    if (file.size <= attachmentLimit && (await fileDigest(file)) === digest) return { file, change };
  }
  return null;
}
// Says beside a chosen photo how large it will be saved, and offers full
// resolution where that makes a difference.
async function showPhotoSize(form) {
  const box = form.querySelector(".photo-size"), { file, fullPhoto } = form.elements;
  const files = [...file.files], [chosen] = files, full = fullPhoto.checked, says = box.querySelector("p");
  if (files.length > 1) {
    box.hidden = false;
    says.textContent = "The pages are being joined…";
  }
  let usual, saved, problem = "";
  try {
    usual = chosen && (files.length > 1 && full ? null : await fitDocument(files));
    saved = full && chosen ? await fitDocument(files, true) : usual;
  } catch (e) {
    problem = e.message;
  }
  // Another choice was made meanwhile.
  if (file.files.length !== files.length || files.some((one, i) => file.files[i] !== one) || fullPhoto.checked !== full) return;
  if (problem) return void (says.textContent = problem);
  box.hidden = files.length < 2 && (!usual?.change || usual.change === "unreadable");
  if (box.hidden) return;
  const size = (n) => (n < 1e6 ? Math.ceil(n / 1000) + " kB" : new Intl.NumberFormat("de-AT", { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(n / 1e6) + " MB");
  says.textContent = saved.change === "joined"
    ? files.length + " pages will be saved as one PDF with " + size(saved.file.size) + "."
    : saved.change === "converted"
    ? "Will be saved as a JPEG with " + size(saved.file.size) + "."
    : saved.change
      ? "Will be reduced from " + size(chosen.size) + " to " + size(saved.file.size) + "."
      : "Will be saved in full resolution with " + size(saved.file.size) + ".";
}
// What a receipt says of itself is filled in: of an incoming invoice whatever
// its form asks for, of any other the day and the amount.
function readReceipt(form, files) {
  if (kind !== "bill") return void fillFromPhotos(form);
  const own = rows().filter((r) => r.Kind === "organization").map((r) => plainIBAN(r.Data.Fields?.IBAN)).filter(Boolean);
  void fillFromInvoice(form, files, { rows: rows(), own }).then(() => nameNewContact(form));
}
document.addEventListener("change", (e) => {
  const form = e.target.form;
  if (form?.id === "record" && form.elements.fullPhoto && ["file", "fullPhoto"].includes(e.target.name)) {
    if (e.target.name === "file") {
      showPages(form);
      readReceipt(form, [...form.elements.file.files]);
    }
    showPhotoSize(form);
  }
});
// The shared receipt this tab holds, by its key: the tab's storage outlasts
// a reload, and another tab never opens it.
const tabReceiptKey = "bonfire-shared-receipt";
// Every receipt the tab holds, as one may wait in a draft while another is open.
function tabReceipts() {
  try {
    const stored = sessionStorage.getItem(tabReceiptKey) || "[]";
    // A single key, as a page of an earlier version stored it.
    const keys = stored.startsWith("/share/") ? [stored] : JSON.parse(stored);
    return Array.isArray(keys) ? keys.filter((key) => typeof key === "string") : [];
  } catch {
    return [];
  }
}
function storeTabReceipts(keys) {
  try {
    if (keys.length) sessionStorage.setItem(tabReceiptKey, JSON.stringify(keys));
    else sessionStorage.removeItem(tabReceiptKey);
  } catch {
    /* Without storage the receipt stays with this page. */
  }
}
const claimTabReceipt = (key) => storeTabReceipts([...tabReceipts().filter((held) => held !== key), key]);
const releaseTabReceipt = (key) => storeTabReceipts(tabReceipts().filter((held) => held !== key));
// The shared receipt held under a key for this account, or null once it is
// gone or its day has passed.
async function heldReceipt(key) {
  try {
    if (!("caches" in window)) return null;
    const cache = await caches.open("share-pending");
    const response = await cache.match(key);
    if (!response) return null;
    if (response.headers.get("X-Taken-By") !== onlineUser?.user || !(Date.now() - Number(response.headers.get("X-Taken-At")) < heldReceiptLife)) {
      await cache.delete(key);
      releaseTabReceipt(key);
      return null;
    }
    return new File([await response.blob()], decodeURIComponent(response.headers.get("X-File-Name") || "receipt"), { type: response.headers.get("Content-Type") || "" });
  } catch {
    return null;
  }
}
// dropSharedReceipt: a sign-out leaves no shared receipt for the next account.
function dropSharedReceipt() {
  receiptAwaitsCashbook = false;
  storeTabReceipts([]);
  if ("caches" in window) caches.delete("share-pending").catch(() => {});
}
let conflictFiles;
function incidentPanel() {
  const devices = s.devices || [];
  const labels = {
    missing: "Missing",
    incomplete: "Closing incomplete · Exception recorded",
    returning: "Returned · Individual review in progress",
  };
  const cases = devices.filter((d) => d.IncidentState);
  const canReview = !offlineEnabled && logged && onlineUser?.role === "Admin";
  let content = cases
    .map(
      (d) =>
        "<p><strong>" +
        own(d.Name) +
        "</strong> · " +
        esc(labels[d.IncidentState]) +
        " · Confirmed sequence " +
        esc(d.Last) +
        "</p>" +
        (canReview && d.InitialDecision ? decisionControl(d.InitialDecision, "initial incident explanation") : "") +
        (canReview && d.LatestDecision ? decisionControl(d.LatestDecision, "latest incident explanation") : ""),
    )
    .join("");
  if (!offlineEnabled) return content ? panel("Device incidents", content) : "";
  for (const [id, allowed, label, reason] of [
    ["incident", [""], "Report missing device", "Incident and known discrepancy"],
    [
      "incomplete",
      ["missing"],
      "Confirm incomplete records",
      "Reconstruction and remaining discrepancy",
    ],
    [
      "returnDevice",
      ["missing", "incomplete"],
      "Authorize return for review",
      "Evidence of device return",
    ],
  ]) {
    const choices = devices.filter(
      (d) =>
        d.ID !== s.device &&
        !d.Sealed &&
        allowed.includes(d.IncidentState || ""),
    );
    if (choices.length && keepsBooks(s.role) && !s.recovery)
      content += popupForm(
        id,
        label,
        select(
          "device",
          "Affected device",
          choices.map((d) => [d.ID, d.Name, true]),
        ) + field("reason", reason, "text", true),
        label,
      );
  }
  return content ? panel("Device incidents", content) : "";
}
function copyForm() {
  return popupForm(
    "copy",
    "Copy event",
    "<p>Source <strong>" +
      named(s.event) +
      "</strong></p>" +
      field("name", "New event name", "text", true) +
      (years.length
        ? select(
            "year",
            "Destination fiscal year",
            years.filter((y) => !y.Closed).map((y) => [y.ID, y.Name, true]),
            s.event.Year,
          )
        : "") +
      "<fieldset><legend>Copy event structure</legend>" +
      [
        ["bar", "Bars"],
        ["wallet", "Wallets"],
        ["shift", "Shifts"],
        ["price", "Draft prices"],
        ["template", "Templates"],
      ]
        .map(
          ([k, l]) =>
            '<label><input type="checkbox" checked name="copy_' +
            k +
            '">' +
            l +
            "</label>",
        )
        .join("") +
      "</fieldset>" +
      field("start", "New start date", "date", true, s.event.Starts) +
      field("end", "New end date", "date", true, s.event.Ends),
    "Copy structure and draft prices",
  );
}
function devicePage() {
  const conflicts = s.conflicts
    .map((c) => {
      const cur = s.entries.find((r) => r.ID === c.Target);
      const sameName = c.Kind === "contact" && !cur && c.Base === 0;
      return panel(
        "Conflict · " + describedText(c),
        (sameName
          ? "<p>Review the new contact. If another person or company has the same name, explain how to distinguish them. Existing addresses are preserved.</p>"
          : "") +
          "<p>Original revision " +
          esc(c.Base) +
          " · Saved revision " +
          esc(cur?.Revision ?? 0) +
          "</p><p>Saved: " +
          esc(cur?.Data.Label ? describedText(cur) : "Missing") +
          " · " +
          eur(cur?.Data.Amount) +
          "</p><p>Suggested: " +
          esc(describedText(c)) +
          " · " +
          eur(c.Data.Amount) +
          "</p><details><summary>View both versions</summary><pre>" +
          esc(
            JSON.stringify(
              [cur?.Data, c.Data],
              (k, v) =>
                ["File", "PDF", "DOCX"].includes(k)
                  ? v
                    ? "File available"
                    : undefined
                  : v,
              2,
            ),
          ) +
          "</pre></details>" +
          (keepsBooks(s.role) && !s.recovery && !s.closed && (c.Kind !== "organization" || s.role === "Admin")
            ? form(
                "resolve-" + c.ID,
                select("choice", "Decision", [
                  ["beibehalten", "Keep existing value"],
                  ["übernehmen", "Use suggestion"],
                ]) +
                  (s.accounts && monetary.has(c.Kind)
                    ? refs("account", "Account for resolution (optional)", [
                        "account",
                        "wallet",
                      ])
                    : "") +
                  (s.accounts &&
                  [
                    "transfer",
                    "payout",
                    "supply",
                    "skim",
                    "return",
                    "cashback",
                  ].includes(c.Kind)
                    ? refs("destination", "Destination account for resolution (optional)", [
                        "account",
                        "wallet",
                      ])
                    : "") +
                  field("reason", "Reason", "text", true),
                "Save resolution",
              )
            : ""),
      );
    })
    .join("");
  return (
    (offlineEnabled
      ? "<p>" +
        own(s.user) +
        " · " +
        esc(s.role) +
        " · Device access expires " +
        esc(clockTime(s.expires, true)) +
        "</p>" +
        (!s.sealed && !s.recovery
          ? panel(
              "Extend device authorization",
              form(
                "renew",
                field("password", "Online password", "password", true) +
                  field("otp", "TOTP or recovery code (if configured)"),
                "Reauthorize device",
              ),
            )
          : "") +
        panel(
          "Reconcile",
          button("readiness", "Check offline readiness", true) +
            readinessNotes() +
            "<p>" +
            s.ops.length +
            " local transactions pending · " +
            s.conflicts.length +
            " conflicts at the last sync</p><p>" +
            esc(
              s.synced
                ? "Last confirmed sync " +
                    clockTime(s.synced, true)
                : "First sync pending",
            ) +
            '</p><div class="actions">' +
            button("sync", "Sync now") +
            button("recover", "Download encrypted backup", true) +
            "</div>",
        )
      : button("sync", "Refresh entries", true)) +
    conflicts +
    panel(
      "Audit log",
      '<div class="actions">' +
        button("audit", "Show log", true) +
        button("journalHistory", "Show reversal and replacement", true) +
        (auditRows.at(-1)?.next ? button("nextJournalPage", "Next journal page", true) : "") +
        button("numbers", "Review number register", true) +
        button("conflictFiles", "Load disputed originals", true) +
        "</div>" +
        (conflictFiles?.device === s.device && conflictFiles.list.length
          ? form(
              "conflictFile",
              select(
                "operation",
                "Archived conflicting version",
                conflictFiles.list.map((x) => [
                  x.id,
                  "No. " + x.number + " · " + x.outcome + " · " + x.id,
                ]),
              ) +
                select("format", "File type", [
                  ["pdf", "PDF"],
                  ["docx", "DOCX"],
                ]),
              "Download archive",
            )
          : conflictFiles?.device === s.device ? "<p>No disputed originals found.</p>" : "") +
        auditRows.map(logLine).join(""),
    ) +
    (keepsBooks(s.role) && !s.event.General
      ? panel(
          "Manage event",
          copyForm() +
            esc(syncDetail) +
            (s.closed
              ? popupForm(
                  "reopen",
                  "Reopen workspace",
                  field("reason", "Reason", "text", true),
                  "Reopen event",
                )
              : ""),
        )
      : "") +
    (keepsBooks(s.role)
      ? panel(
          "Account allocation",
          button(
            "accounts",
            s.event.Accounts
              ? "Disable account allocation"
              : "Enable account allocation",
            true,
          ),
        )
      : "") +
    incidentPanel() +
    (offlineEnabled
      ? panel(
          "End of recording",
          "<p>Confirm to finish recording this event on this device.</p><p>Devices still recording at the last sync: " +
            esc(s.pending ?? "Unknown") +
            '</p><div class="actions">' +
            (!s.sealed
              ? button("seal", "Confirm end of recording")
              : "<strong>Recording complete</strong>") +
            (keepsBooks(s.role) && !s.closed && !s.recovery
              ? button("close", "Review balances and close")
              : "") +
            "</div>",
        )
      : keepsBooks(s.role) && !s.closed
        ? button("close", "Review balances and close")
        : "")
  );
}
// run: the waiting receipts being booked, whose file is the form's.
function formFields(k, countPhase = "", run = null) {
  // The booking chosen says the rest of its receipt.
  if (run && k === "attachment") return bookingPicker(rows(), "", journalNumberOf());
  if (k === "source-question")
    return field("Label", "Question", "text", true) + recordDateField(k, countPhase) +
      field("Reference", "Source reference", "text", true) +
      select("Status", "Status", [["Open", "Open"], ["Resolved", "Resolved"]]) +
      field("Note", edit ? "Decision or reason for correction" : "Evidence note", "text", !!edit);
  const eventBooking = !offlineEnabled && page === "Zahlungen";
  const walletTopUp = page === "Geldtaschen" && k === "supply" && !edit;
  const simpleBooking = [
    "expense",
    "income",
    "refund",
    "deposit",
    "deposit-return",
  ].includes(k);
  // A donation asks who gave: a person by name and date of birth, a contact
  // chosen, or no one. Its description is optional and says "Donation" unless
  // written otherwise. A device that records while offline keeps the old form.
  const donorChoice = k === "donation" && !offlineEnabled;
  // These say what they are by their type, contact or claim: the description
  // is optional, waits under More details and is filled in when left empty.
  const quickLabel = quickLabelKinds.has(k) && !offlineEnabled;
  // A contact is a person or a company or club: a new person is named by
  // first and last name, which make up the name shown.
  const contactChoice = k === "contact" && !offlineEnabled;
  const contactMode = edit ? (edit.Data.Fields?.given || edit.Data.Fields?.family ? "person" : "company") : "person";
  let extra = "";
  let donorPicker = "";
  let f =
    (quickLabel || contactChoice ? "" : field(
      "Label",
      k === "expense"
        ? "What was it for?"
        : k === "contact"
          ? "Name or company"
          : k === "organization"
            ? "Name of the organization"
            : "Description",
      "text",
      true,
      // A prefilled description is stored text, so it is written in the
      // interface language as if typed.
      translatedIn(
        interfaceLanguage(),
        walletTopUp
          ? "Change top-up"
          : k === "count"
            ? {
                Anfang: "Opening count",
                Ende: "Closing count",
                Zwischenstand: "Interim count",
              }[countPhase] || ""
            : "",
      ),
    )) +
    recordDateField(k, countPhase);
  // A payment names the claim it pays first: the claim fills in the rest.
  if (k === "payment" && quickLabel) f += refs("Reference", "For which receivable?", ["sponsorship"]);
  if (monetary.has(k) && k !== "supply" && !(k === "presale" && quickLabel))
    f += amountField("amount", "Amount in EUR", true);
  // Cash counted at the table, such as a collection, is entered note by note
  // and coin by coin when asked; the total is the booking's amount.
  if (pieceKinds.has(k))
    f +=
      '<label><input type="checkbox" name="withPieces"> Enter denominations</label></div><div class="booking-pieces" hidden>' +
      denominationFields() +
      '</div><div class="form">';
  if (k === "period") f += field("To", "Period end", "date", true);
  // The receipt is taken with the booking and saved in the same step. A booking
  // that seldom has one offers it under More details.
  const note = k === "bill" ? invoiceNote : "";
  if (!edit && !offlineEnabled && !run && receiptKinds.has(k)) {
    if (receiptKinds.get(k)) f += receiptField(note);
    else extra += receiptField();
  }
  // A waiting receipt stands beside the form.
  if (run) f += note;
  // Who paid an income, with the names of earlier incomes to choose from, as
  // an expense names its issuer.
  if (k === "income") {
    const payers = [...new Set(rows().filter((r) => r.Kind === "income").map((r) => r.Data.Fields?.payer).filter(Boolean))].sort(byName);
    f += label(
      "Payer (optional)",
      '<input name="field_payer" list="income-payers" maxlength="200"><datalist id="income-payers">' +
        payers.map((v) => option(v, v, true)).join("") +
        "</datalist>",
    );
  }
  if (k === "expense") {
    const issuers = [
      ...new Set(
        rows()
          .filter((r) => r.Kind === "expense")
          .map((r) => r.Data.Fields?.issuer)
          .filter(Boolean),
      ),
    ].sort();
    f += label(
      "Invoice issuer",
      '<input name="field_issuer" list="expense-issuers" maxlength="200"><datalist id="expense-issuers">' +
        issuers.map((v) => option(v, v, true)).join("") +
        "</datalist>",
    );
  }
  if (
    ![
      "bar",
      "contact",
      "organization",
      "period",
      "template",
      "opening",
      "actual",
      "reserve",
      "count",
    ].includes(k)
  )
    extra += refs("Bar", "Bar (optional)", ["bar"]);
  if (
    [
      "expense",
      "refund",
      "deposit",
      "deposit-return",
      "donation",
      "payment",
      "count",
      "plan",
      "supply",
      "skim",
      "cashback",
      "return",
      "income",
      "presale",
    ].includes(k)
  ) {
    if (k === "count" && (countPhase || edit?.Data.Phase) !== "Zwischenstand")
      f += select("field_countScope", "Count scope", [
        ["wallet", "Single wallet"],
        ["all", "All wallets combined"],
      ]);
    const wallet = refs(
      "Wallet",
      walletTopUp ? "Receiving wallet" : "Wallet",
      ["wallet"],
    );
    // In an event the wallet decides which cash a booking moves, so it stays in
    // view. A general cashbook without wallets has none to offer; a count keeps
    // the field, since its pooled form and its options rely on it.
    const noWallets = k !== "count" && s.event.General && !rows().some((r) => r.Kind === "wallet") && !edit?.Data.Wallet;
    if (!noWallets) {
      if (simpleBooking && s.event.General) extra += wallet;
      else f += wallet;
    }
    if (k === "count" && countPhase === "Anfang")
      f += '<p class="catalog-hint" hidden aria-live="polite"></p>';
  }
  // A donation names its donor wherever it is entered: a thank-you letter and
  // the donation report need the linked contact.
  if (
    k === "sponsorship" ||
    k === "donation" ||
    k === "bill" ||
    (!eventBooking &&
      ["payment", "outlay", "income", "expense"].includes(k))
  ) {
    let contact = refs(
      "Contact",
      donorChoice
        ? "Donor from the contact directory"
        : k === "donation"
        ? "Donor from the contact directory (for thank-you letters)"
        : eventBooking
          ? "Sponsor from the contact directory"
          : "Contact",
      ["contact"],
      eventBooking,
    );
    // A payment's contact is the one its receivable names.
    if (!edit && !offlineEnabled && k !== "payment") contact = withNewContact(contact, ["bill", "expense"].includes(k));
    if (donorChoice) donorPicker = contact;
    else if (simpleBooking && k !== "donation") extra += contact;
    else f += contact;
  } else if (eventBooking && edit?.Data.Contact) {
    const contact = rows().find(
      (r) => r.Kind === "contact" && r.ID === edit.Data.Contact,
    );
    if (contact)
      f += "<p>Linked contact: " + esc(verbatim(contact.Data.Label)) + "</p>";
  }
  if (k === "organization")
    f +=
      label(
        "Organization logo (PNG, optional)",
        '<input type="file" name="logo" accept="image/png">',
      ) +
      // Address and legal texts run over several lines on paper.
      label("Address", '<textarea name="Address" rows="3" required></textarea>') +
      field("field_place", "Place before the date of letters") +
      field("field_IBAN", "Account / IBAN") +
      field("field_holder", "Account holder") +
      field("field_bank", "Bank") +
      label("Approved invoice text", '<textarea name="field_legal" rows="3"></textarea>') +
      label("Closing line of letters", '<textarea name="field_purpose" rows="2"></textarea>') +
      label("Approved donation text", '<textarea name="field_donationLegal" rows="3"></textarea>') +
      field("field_cardProvider", "Usual card provider") +
      // For donation data sent to the tax office.
      field("field_vkz", "Administrative code for the register lookup (VKZ, optional)") +
      field("field_taxNumber", "Tax number for FinanzOnline (9 digits, optional)");
  if (contactChoice) {
    const shown = (m) => (m === contactMode ? "" : " hidden");
    // A contact being corrected keeps its name in view, as it was written.
    const name = field("Label", edit ? "Name as shown" : "Name of the company or club", "text", true);
    f +=
      '<fieldset class="donor-choice contact-choice"><legend>Contact is</legend><div class="segmented">' +
      [["person", "Person"], ["company", "Company / club"]]
        .map(([value, title]) => '<label><input type="radio" name="contactType" value="' + value + '"' + (value === contactMode ? " checked" : "") + "> " + title + "</label>")
        .join("") +
      '</div><div class="donor-person" data-choice-of="contactType" data-choice="person"' + shown("person") + ">" +
      field("field_given", "First name") +
      field("field_family", "Last name") +
      (s.donorAccess ? field("field_birth", "Date of birth for donation reporting", "date") : "") +
      '</div><div class="donor-contact" data-choice-of="contactType" data-choice="company"' + shown("company") + ">" +
      (edit ? "" : name) + "</div></fieldset>" + (edit ? name : "");
    extra +=
      field("field_salutation", "Letter salutation (optional)") +
      field("field_distinct", "Distinguishing detail for contacts with the same name (optional)");
  } else if (k === "contact")
    f +=
      field("field_salutation", "Letter salutation (optional)") +
      field("field_given", "First name") +
      field("field_family", "Last name") +
      (s.donorAccess
        ? field("field_birth", "Date of birth for donation reporting", "date")
        : "");
  if (["card", "fee", "payout", "cashback"].includes(k))
    f += label(
      "Card provider / settlement group",
      '<input name="field_provider" required list="card-providers" maxlength="200"><datalist id="card-providers">' +
        knownProviders().map((v) => option(v, v, true)).join("") +
        "</datalist>",
    );
  if (k === "presale" && quickLabel) {
    // The proceeds are the tickets times their price, worked out as typed.
    f +=
      field("field_saleQuantity", "Advance tickets sold", "number", true) +
      amountField("unitSale", "Unit price in EUR", true) +
      label("Amount (tickets × unit price)", '<input name="amount" inputmode="decimal" readonly tabindex="-1" data-computed="sale" placeholder="0,00">');
    extra += field("field_paymentEvidence", "Proof of payment / receipt number");
  } else if (k === "presale")
    f +=
      field("field_saleQuantity", "Advance tickets sold", "number", true) +
      amountField("unitSale", "Unit price in EUR", true) +
      field("field_paymentEvidence", "Proof of payment / receipt number");
  if (k === "expense")
    extra += refs("field_sale", "Related advance sale (production costs)", [
      "presale",
    ]);
  if (k === "paper")
    f +=
      field(
        "Number",
        "Paper number P- (digits only, " +
          s.first +
          " to " +
          (s.paperLimit ?? s.limit) +
          ")",
        "number",
        true,
      ) +
      select("Status", "Paper receipt status", [
        ["Ausgegeben", "Issued"],
        ["Verworfen", "Voided"],
      ]) +
      refs("Reference", "Previously recorded cash payment", [
        "income",
        "payment",
        "donation",
        "presale",
      ]);
  if (k === "contact" && !contactChoice)
    f += field(
      "field_distinct",
      "Distinguishing detail for contacts with the same name (optional)",
    );
  // Which receivable of last year it was created from, for the list of sponsors.
  if (k === "sponsorship") f += '<input name="field_renews" hidden>';
  if (k === "sponsorship" && quickLabel) {
    // What decides the claim stays in view: type, payment and due date. The
    // line items open on request, the rest waits under More details.
    const lines = label(
      "Invoice line items (optional, one per line: quantity | description | unit price)",
      '<textarea name="positions"></textarea>',
    );
    f +=
      select("field_claimType", "Receivable type", [
        ["sponsor", "Sponsoring"],
        ["invoice", "Outgoing invoice"],
      ]) +
      settlementFields() +
      field("field_due", "Due date", "date") +
      '<details class="line-items"' + (edit?.Data.Lines?.length ? " open" : "") + "><summary>Invoice line items</summary>" + lines + "</details>";
    extra +=
      select(
        "field_pledge",
        "Pledge",
        ["Offen", "Zugesagt", "Zurückgezogen"].map((v) => [v, financialLabel(v)]),
      ) +
      (s.event.General
        ? label(
            "Event named on the document (optional)",
            '<input name="field_event" list="claim-events" maxlength="200"><datalist id="claim-events">' +
              events.filter((e) => !e.General).map((e) => option(e.Name, e.Name, true)).join("") +
              "</datalist>",
          )
        : "") +
      field("field_service", "Service period") +
      field("field_paymentRef", "Bank transfer reference");
  } else if (k === "sponsorship")
    f +=
      select("field_claimType", "Receivable type", [
        ["sponsor", "Sponsoring"],
        ["invoice", "Outgoing invoice"],
      ]) +
      label(
        "Invoice line items (optional, one per line: quantity | description | unit price)",
        '<textarea name="positions"></textarea>',
      ) +
      select(
        "field_pledge",
        "Pledge",
        ["Offen", "Zugesagt", "Zurückgezogen"].map((v) => [v, financialLabel(v)]),
      ) +
      settlementFields() +
      field("field_due", "Due date", "date") +
      // A claim in the cashbook may name the event the thanks or the invoice
      // refers to; inside an event that is the event itself.
      (!offlineEnabled && s.event.General
        ? label(
            "Event named on the document (optional)",
            '<input name="field_event" list="claim-events" maxlength="200"><datalist id="claim-events">' +
              events.filter((e) => !e.General).map((e) => option(e.Name, e.Name, true)).join("") +
              "</datalist>",
          )
        : "") +
      field("field_service", "Service period") +
      field("field_paymentRef", "Bank transfer reference");
  if (k === "price") {
    f +=
      field("field_guest", "Guest-facing name") +
      field("field_allergens", "Confirmed allergens");
    // Only a price whose sources disagree on the unit needs these.
    extra +=
      field("field_unitA", "Unit in the first source (when resolving a discrepancy)") +
      field("field_unitB", "Conflicting source information") +
      field("field_unitReason", "Reason for the agreed sale unit");
  }
  if (k === "contact") {
    const legacy =
      edit?.Data.Address &&
      !edit.Data.Fields?.street &&
      !edit.Data.Fields?.town &&
      !edit.Data.Fields?.zip;
    f +=
      (legacy
        ? label("Previous address", '<textarea name="Address"></textarea>')
        : "") +
      field("field_street", "Street and house number") +
      field("field_zip", "Postal code") +
      field("field_town", "Town or city") +
      (contactChoice ? "" : field("Category", "Person / company")) +
      field("field_email", "Email address (optional)", "email") +
      ibanField("field_iban", "IBAN (optional)");
    if (contactChoice) extra += field("Category", "Group (optional)");
  }
  if (monetary.has(k) && !["price", "cashback", "skim", "return", "bill"].includes(k)) {
    const sourceLabel = walletTopUp
      ? "Taken from (source)"
      : "Account / source";
    if (
      walletTopUp &&
      !s.event.Accounts &&
      rows().filter((r) => r.Kind === "wallet").length > 1
    )
      f += select("sourceWallet", "Change source", [
        ["", "Main cashbox or other source"],
        ...choices(["wallet"]).filter(([id]) => id),
      ]);
    if (s.event.Accounts)
      f += refs("Account", sourceLabel, ["account", "wallet"], false,
        walletTopUp || ["transfer", "payout", "income", "expense", "reimbursement", "fee", "card", "donation", "payment", "presale"].includes(k));
    else if (simpleBooking || quickLabel) extra += field("Account", "Account / source");
    else f += field("Account", sourceLabel, "text", walletTopUp || ["transfer", "payout"].includes(k));
  }
  if (
    !walletTopUp &&
    ["transfer", "payout", "skim", "return", "cashback"].includes(k)
  )
    f += s.event.Accounts
      ? refs(
          "To",
          k === "cashback" ? "Terminal clearing account" : "Destination account",
          k === "cashback" ? ["account"] : ["account", "wallet"],
          false,
          true,
        )
      : field(
          "To",
          k === "cashback" ? "Terminal clearing account" : "Destination account",
          "text",
          true,
        );
  if (k === "bill") f += billFields();
  // An expense can pay an incoming invoice; choosing one fills in what is open.
  const bills = k === "expense" && !offlineEnabled ? billChoice() : "";
  f += bills;
  if (
    [
      "income",
      "expense",
      "refund",
      "deposit",
      "deposit-return",
      "payment",
      "donation",
      "presale",
    ].includes(k)
  )
    f += select("Method", "Payment method", [
      ["Bar", "Cash"],
      ["Überweisung", "Bank transfer"],
      ["Karte", "Card"],
      // Events count their cash, and a receipt without a method or a wallet
      // stays out of that count. So only the general cashbook, which has no
      // counts, or the correction of a booking without a method offers none.
      ...(s.event.General || (edit && !edit.Data.Method)
        ? [["", "Not specified"]]
        : []),
    ]);
  if (bills && edit) f += ibanField("field_iban", "IBAN");
  if (
    [
      "income",
      "expense",
      "payment",
      "donation",
      "card",
      "supply",
      "skim",
      "cashback",
      "return",
    ].includes(k)
  )
    extra += field("field_matter", "External transaction ID");
  if (k === "payment" && !quickLabel) f += refs("Reference", "Receivable", ["sponsorship"]);
  else if (k === "reimbursement") {
    const advances = openAdvances(rows(), edit);
    f += select("Reference", "Individual personal advance", [
      ["", "—"],
      ...advances.map(({ advance, open }) => [advance.ID, describedText(advance) + " · open " + eur(open)]),
    ]);
    f += advances.length
      ? "<details" + (edit?.Data.Allocations ? " open" : "") + "><summary>Allocate grouped reimbursement</summary>" +
        advances
          .map(({ advance, open }) => amountField("alloc_" + advance.ID, describedText(advance) + " · maximum " + eur(open)))
          .join("") +
        "</details>"
      : '<p class="hint">Every personal advance recorded here has been repaid.</p>';
  } else if (k === "attachment")
    f +=
      (offlineEnabled
        ? refs(
            "Reference",
            "Associated transaction",
            Object.keys(types).filter((n) => n !== "attachment"),
          )
        : bookingPicker(rows(), edit?.Data.Reference || "", journalNumberOf())) +
      documentField(keepsFile(edit) ? edit.Data.Filename || edit.Data.Label : null) +
      '<p class="hint muted">Photos are saved without the place they were taken, large ones reduced. The saved picture is the one archived. Several photos become one PDF, a page each.</p>' +
      '<div class="photo-size" hidden><p role="status"></p><label><input type="checkbox" name="fullPhoto"> Keep full resolution, for a receipt that is hard to read</label></div>';
  else if (k === "template")
    f += select(
      "Reference",
      "Issuing profile",
      templateGroups.flatMap(([, members]) => members.map((i) => [profileID(i), profiles[i]])),
    );
  else if (k === "price")
    f +=
      select("Category", "Product range", [
        ["Getränk", "Drink"],
        ["Essen", "Food"],
      ]) +
      field("Unit", "Unit") +
      field("Variant", "Variant") +
      select(
        "Status",
        "Price version",
        keepsBooks(s.role)
          ? [
              ["Entwurf", "Draft"],
              ["Freigegeben", "Approved"],
            ]
          : [["Entwurf", "Draft"]],
      );
  else if (donorChoice) {
    const mode = edit?.Data.Status === "Anonym" ? "anonymous" : edit?.Data.Contact ? "contact" : "person";
    const shown = (m) => (m === mode ? "" : " hidden");
    f +=
      '<fieldset class="donor-choice"><legend>Donor</legend><div class="segmented">' +
      [["person", "Person"], ["contact", "From contacts"], ["anonymous", "Anonymous"]]
        .map(([value, title]) => '<label><input type="radio" name="donorMode" value="' + value + '"' + (value === mode ? " checked" : "") + "> " + title + "</label>")
        .join("") +
      '</div><div class="donor-person" data-choice-of="donorMode" data-choice="person"' + shown("person") + ">" +
      field("donorGiven", "First name") +
      field("donorFamily", "Last name") +
      field("donorBirth", "Date of birth", "date") +
      '</div><div class="donor-contact" data-choice-of="donorMode" data-choice="contact"' + shown("contact") + ">" + donorPicker + "</div></fieldset>";
    extra +=
      field("Reference", "Collector") +
      field("field_reporting", "Reporting period (independent of the accounting period)");
  } else if (k === "donation")
    f +=
      // A person gives name and date of birth, as the tax office needs them;
      // a company or a known donor is chosen from the contact directory.
      (!offlineEnabled && !edit?.Data.Contact
        ? '<fieldset class="donor-person"><legend>Donor as a person</legend><p class="hint">Leave empty for a company or a donor chosen above, and for an anonymous donation.</p>' +
          field("donorGiven", "First name") +
          field("donorFamily", "Last name") +
          field("donorBirth", "Date of birth", "date") +
          "</fieldset>"
        : "") +
      field("Reference", "Collector") +
      field(
        "field_reporting",
        "Reporting period (independent of the accounting period)",
      ) +
      select("Status", "Donation type", [
        [
          "Offen",
          eventBooking && !edit?.Data.Contact && offlineEnabled
            ? "Donor details pending"
            : "Named",
        ],
        ["Anonym", "Anonymous"],
      ]);
  else if (simpleBooking)
    extra +=
      field("Category", "Category") + (isImportedBooking(edit) ? "" : field("Reference", "Receipt reference"));
  if (k === "count")
    f += select("Status", "Recording status", [
      ["Unbestätigt", "Recorded, not yet confirmed"],
      ["Bestätigt", "Confirm count"],
    ]);
  if (["count", "plan", "reserve", "supply"].includes(k)) {
    if (countPhase)
      f += '<input type="hidden" name="Phase" value="' + esc(countPhase) + '">';
    else if (k === "count" || k === "plan")
      f += select(
        "Phase",
        "Phase",
        ["Anfang", "Zwischenstand", "Ende"].map((p) => [p, financialLabel(p)]),
      );
    if (k === "count" || k === "supply")
      f +=
        select("field_countMode", "Enter amount", [
          ["amount", "Enter total amount"],
          ["pieces", "Count coins and notes"],
        ]) +
        amountField("amount", k === "supply" ? "Amount in EUR" : "Counted amount in EUR");
    f +=
      '</div>' + denominationFields() + '<div class="form">';
  }
  if (edit && ownOpenBooking(edit) && journalKinds.has(edit.Kind))
    f += field("Note", "Reason for correction (optional for a booking of your own)");
  else if (edit) f += field("Note", "Reason for correction", "text", true);
  else if (k === "contact") extra += field("Note", "Note");
  else if (k !== "organization") extra += field("Note", "Note / text snippet");
  if (isImportedBooking(edit))
    f = sourceDetails(edit, rows()) +
      '<p class="booking-current">Current booking · ' + described(edit) + ' · ' +
      esc(dat(edit.Data.Date)) + ' · ' + esc(eur(edit.Data.Amount)) + ' · ' + (edit.Data.Category ? own(edit.Data.Category) : "No category") + "</p>" + f;
  if (quickLabel) extra = field("Label", "Description (optional)") + extra;
  if (extra)
    f +=
      // A booking being corrected whose description waits here shows it.
      '<details class="record-extra"' + ((quickLabel || contactChoice) && edit ? " open" : "") + "><summary>More details</summary><div class=\"form\">" +
      extra +
      "</div></details>";
  return f;
}
// The bookings that take their receipt along: true where the field stands in
// view, as paper mostly comes with them.
const receiptKinds = new Map([
  ["expense", true], ["bill", true], ["outlay", true], ["fee", true],
  ["income", false], ["refund", false], ["donation", false], ["payment", false],
]);
// A contact not in the directory yet is entered where it is needed: its fields
// take the place of the list and are saved with the booking.
const withNewContact = (contact, payee) =>
  '<input type="checkbox" name="newContact" hidden><div class="contact-cell">' + contact + '<button type="button" class="text-button" data-new-contact="open">Add a new contact</button></div>' +
  '<fieldset class="new-contact" hidden disabled><legend>New contact</legend><div class="form">' +
  field("newContactName", "Name of the person, company or club", "text", true) +
  field("newContactStreet", "Street and house number") +
  field("newContactZip", "Postal code") +
  field("newContactTown", "Town or city") +
  field("newContactEmail", "Email address (optional)", "email") +
  (payee ? ibanField("newContactIban", "IBAN (optional)") : "") +
  '</div><p class="hint">The contact is saved together with this entry.</p>' +
  '<button type="button" class="text-button" data-new-contact="close">Choose from the contacts instead</button></fieldset>';
function updateNewContact(form) {
  const box = form.querySelector(".new-contact");
  if (!box) return;
  const cell = box.previousElementSibling, off = !!box.closest("[data-choice-of][hidden]"), open = form.elements.newContact.checked;
  box.hidden = box.disabled = !open;
  cell.hidden = open;
  // Its name must be entered, so it never waits folded away.
  if (open && !off) box.closest("details")?.setAttribute("open", "");
  for (const input of cell.querySelectorAll("select, input")) input.disabled = off || open;
}
// Whom a new contact would name: what was searched for, or whom an invoice is
// from that no contact has the name of.
const searchedContact = (form) => form.querySelector(".contact-cell .picker-search")?.value.trim() || "";
const wantedContact = (form) => searchedContact(form) || form.fromInvoice?.unknown || "";
// Says which name would be added, unless the search finds a contact.
function nameNewContact(form) {
  const add = form.querySelector('[data-new-contact="open"]'), name = wantedContact(form);
  if (!add) return;
  const found = searchedContact(form) && [...form.elements.Contact.options].some((option) => option.value && !option.hidden);
  add.textContent = name && !found ? "Add “" + verbatim(name) + "” as a new contact" : "Add a new contact";
}
entryDialog.addEventListener("click", (e) => {
  const b = e.target.closest("[data-new-contact]"), form = b?.form;
  if (!form) return;
  const open = b.dataset.newContact === "open", f = form.elements;
  f.newContact.checked = open;
  if (open) {
    f.Contact.value = "";
    if (!f.newContactName.value) f.newContactName.value = wantedContact(form);
  }
  updateNewContact(form);
  fillTransfer(form);
  showTransfer(form);
  (open ? f.newContactName : form.querySelector('[data-new-contact="open"]')).focus();
  keepDraft();
});
// Takes a new contact out of an entry's values: the entry names it, and it is
// saved before it. Its identity stays with the form, so an entry sent again
// after a refusal names the same one.
function newContact(form, d) {
  const given = {};
  for (const name of ["Name", "Street", "Zip", "Town", "Email", "Iban"]) {
    given[name] = String(d["newContact" + name] ?? "").trim();
    delete d["newContact" + name];
  }
  const wanted = d.newContact;
  delete d.newContact;
  if (!wanted) return [];
  if (!given.Name) throw Object.assign(Error("Enter the name of the new contact."), { field: "newContactName" });
  const same = (name) => name.trim().replace(/\s+/g, " ").toLocaleLowerCase("de");
  if (rows().some((r) => r.Kind === "contact" && same(r.Data.Label) === same(given.Name)))
    throw Object.assign(Error("A contact with this name exists already. Choose it from the contacts, or add what tells the two apart to the name."), { field: "newContactName" });
  d.Contact = form.dataset.newContact ||= crypto.randomUUID();
  const Fields = Object.fromEntries([["street", given.Street], ["zip", given.Zip], ["town", given.Town], ["email", given.Email], ["iban", checkedIBAN("newContactIban", given.Iban)]].filter(([, v]) => v));
  const Address = [given.Street, [given.Zip, given.Town].filter(Boolean).join(" ")].filter(Boolean).join("\n");
  return [["contact", { Label: given.Name, Date: d.Date || today(), ...(Address && { Address }), Fields }, d.Contact]];
}
// Contacts and the organization profile are no bookings: they keep a date
// for the record, which the form does not ask for.
const undatedKinds = new Set(["contact", "organization"]);
function recordDateField(k, phase) {
  if (undatedKinds.has(k)) return '<input type="hidden" name="Date" value="' + esc(defaultDay(s.event)) + '">';
  const title = k === "period" ? "Period start" : k === "price" ? "Valid from" : "Date";
  if (offlineEnabled) return field("Date", title, "date", true, today());
  const ordinary = monetary.has(k) && k !== "price" || ["count", "paper"].includes(k);
  if (!ordinary) return field("Date", title, "date", true, defaultDay(s.event));
  const {Starts, Ends} = fiscalYear() || s.event;
  const day = bookingDate(s.event, k, phase);
  return '<div>' + label(title, '<input name="Date" type="date" required value="' + esc(day) +
    '" min="' + esc(Starts) + '" max="' + esc(Ends) + '" aria-describedby="entry-date-range">') +
    '<small id="entry-date-range">Fiscal year: ' + dat(Starts) + ' – ' + dat(Ends) +
    (s.event.General ? '' : ' · Event: ' + dat(s.event.Starts) + ' – ' + dat(s.event.Ends)) + '</small></div>';
}
function journalFilterFields() {
  const all = rows(), kinds = listedKinds(),
    labels = new Map(all.map((r) => [r.ID, r.Data.Label]));
  const choice = (key, values) =>
    label(
      filterTitles[key],
      '<select name="' + key + '"><option value="">All</option>' +
        // One in force that the list no longer offers stays chosen, as its chip says.
        (journalFilters[key] && !values.some(([v]) => v === journalFilters[key]) ? [...values, [journalFilters[key], activeFilters().find(([name]) => name === key)[1].split(": ").slice(1).join(": ")]] : values)
          .map(([v, t, mine]) => "<option" + wording(mine) + ' value="' + esc(v) + '"' + (journalFilters[key] === v ? " selected" : "") + ">" + esc(t) + "</option>")
          .join("") +
        "</select>",
    );
  const held = (key, attr) =>
    choice(key, [...new Set(all.map((r) => r.Data[attr]).filter(Boolean))].sort()
      .map((v) => [v, labels.get(v) || (attr === "Method" ? financialLabel(v) : v), attr !== "Method"]));
  const amount = (key) => amountField(key, filterTitles[key], false, journalFilters[key] ? amountInput(Number(journalFilters[key])) : "");
  const day = (key) => field(key, filterTitles[key], "date", false, journalFilters[key] || "");
  const partners = bookingPartners(all, kinds);
  return (
    (offlineEnabled ? "" : choice("partner", partners.map(({ key, count }) => [key, partnerName(key, partners) + " (" + count + ")"])) + amount("min") + amount("max")) +
    day("from") + day("until") +
    choice("kind", kinds.map((k) => [k, types[k]])) +
    (offlineEnabled ? "" : choice("flow", flowChoices)) +
    held("category", "Category") + held("method", "Method") + held("account", "Account") + held("bar", "Bar") +
    (eventChoices().length ? choice("event", eventChoices()) : "") +
    choice("document", documentChoices)
  );
}
function isBookingList() {
  return page === "Journal" || (!offlineEnabled && page === "Zahlungen");
}
let bookingReturn = null, lastBookingRow = "";
function bookingScope() {
  return JSON.stringify([onlineUser?.user, selectedYear, s?.event.ID, page]);
}
function rememberBookingList() {
  if (offlineEnabled || !s || !isBookingList()) return;
  bookingReturn = {scope: bookingScope(), filter, journalFilters, row: lastBookingRow, scroll: window.scrollY};
}
// A booking in the open cashbook can be deleted with a reason by anyone who
// keeps the books, while nothing refers to it but its receipts, which go with
// it; the server checks the rest. An open event deletes its own bookings the
// same way, a receivable included; a settlement's booking or a correction's
// replacement keeps its workflow.
const receiptsOf = (row) => rows().filter((r) => r.Kind === "attachment" && r.Data.Reference === row.ID);
function deletableBooking(row, receipts = []) {
  const general = s.event.General;
  return (
    !offlineEnabled && !!row && !s.closed && keepsBooks(s.role) &&
    (journalKinds.has(row.Kind) || row.Kind === "bill" || (!general && row.Kind === "sponsorship")) &&
    !["card", "fee", "payout", "cashback"].includes(row.Kind) &&
    !isImportedBooking(row) && (general ? !assignmentOf(row) : !row.ID.startsWith("settlement") && !row.Data.Fields?.previous) &&
    !rows().some((r) => r.ID !== row.ID && !receipts.includes(r) && refersTo(r, row.ID))
  );
}
// One of one's own is corrected without a typed reason under the same limit,
// and one without a receipt.
function ownOpenBooking(row) {
  return s.event.General && deletableBooking(row) && row.Device === s.device;
}
// The bookings a cashbook moves into an event, as the server carries them.
const movableBookingKinds = new Set("income expense refund deposit deposit-return donation presale transfer".split(" "));
// The open events of the cashbook's fiscal year a booking can move into.
function moveDestinations(row, receipts) {
  if (!s.event.General || !deletableBooking(row, receipts) || !movableBookingKinds.has(row.Kind) || row.Data.Fields?.bill) return [];
  return events.filter((e) => e.Year && e.Year === s.event.Year && e.ID !== s.event.ID && !e.General && !e.Closed);
}
// What a moved entry has to be assigned to again in its destination.
function moveRequirements(kind, data, target) {
  const moneyAccount = ["income", "expense", "refund", "deposit", "deposit-return", "donation", "presale", "transfer"].includes(kind);
  return [
    ["Bar", "Destination bar", ["bar"], data.Bar],
    ["Wallet", "Destination wallet", ["wallet"], data.Wallet],
    ["Account", "Destination account", ["wallet", "account"], data.Account || (target.Accounts && moneyAccount)],
    ["To", "Destination counterparty account", ["wallet", "account"], kind === "transfer"],
  ].filter(([, , , needed]) => needed);
}
function moveMappingFields(required, destinationRows) {
  return required
    .map(([key, title, kinds]) =>
      select(key, title, [
        ["", "Choose an option"],
        ...destinationRows.filter((r) => kinds.includes(r.Kind)).map((r) => [r.ID, r.Label, true]),
      ]),
    )
    .join("");
}
// As the server sees it: an original document or another entry that names
// the booking as its wallet, account, target, reference, sale or allocation.
function refersTo(r, id) {
  const d = r.Data || {};
  // What the donation report notes beside a donation does not hold it.
  if (r.Kind === "donor-link") return false;
  if ([d.Bar, d.Wallet, d.Account, d.To, d.Reference, d.Subject, d.Fields?.sale, d.Fields?.bill].includes(id)) return true;
  const allocations = d.Allocations;
  return Array.isArray(allocations) ? allocations.includes(id) : !!allocations && typeof allocations === "object" && id in allocations;
}
// A file the server keeps, fetched by this page in its account's name.
async function storedFile(url, headers = {}) {
  const own = new AbortController();
  const response = await listening(reach(url, { cache: "no-store", headers: { ...ofThisPage(), ...headers }, signal: own.signal }), own, answerWait, () => silence(false));
  if (response.ok) return response.blob();
  // A sign-in that has ended signs out here, as with any other request.
  if (response.status === 401) await watchSession();
  throw Object.assign(Error((await refusal(response)).slice(0, 240)), { status: response.status });
}
// On a phone a link to a file leaves the installed app: its window counts as
// another site's, and the sign-in goes only with requests that come from a
// page of BONFIRE. There the page fetches a receipt itself: one to open shows
// above the details, any other goes to the device, as does a PDF that cannot
// be shown. A phone's browser that shows no PDF itself opens them here too.
function receiptOpensHere(link, name) {
  if (!matchMedia("(any-pointer: coarse)").matches) return false;
  return matchMedia("(display-mode: standalone)").matches || (!navigator.pdfViewerEnabled && !link.hasAttribute("download") && /\.pdf$/i.test(name));
}
// Loading one changes nothing, so the details can be left meanwhile; the
// receipt asked for last is the one that shows.
let receiptAsked = null;
entryDialog.addEventListener("click", async (e) => {
  const link = e.target.closest("a[data-receipt]"), stored = link && rows().find((r) => r.ID === link.dataset.receipt)?.Data.Filename;
  if (!link || !receiptOpensHere(link, stored)) return;
  e.preventDefault();
  const said = link.closest("li").querySelector("[role=status]"), open = !link.hasAttribute("download");
  if (receiptAsked === said) return;
  receiptAsked = said;
  const wanted = () => receiptAsked === said && link.getClientRects().length > 0;
  entryDialog.querySelector(".entry-error").textContent = "";
  said.textContent = "Loading…";
  let result = "";
  try {
    const file = await storedFile(link.href), name = evidenceName(stored, file.type);
    const shown = open && wanted() && (await showReceipt(file, name, entryDialog, wanted));
    if (!shown && wanted()) {
      download(file, name);
      result = (open ? "This file cannot be shown here. " : "") + "Saved on this device, in its downloads.";
    }
  } catch (failed) {
    if (wanted()) action(() => { throw failed; });
  }
  if (receiptAsked === said) receiptAsked = null;
  said.textContent = result;
  if (result) said.scrollIntoView({ block: "nearest" });
});
function inspectBooking(trigger) {
  const list = rows(), row = list.find(r => r.ID === trigger.dataset.bookingDetail);
  if (!(isBookingList() || page === "Kontoauszug") || !row || !monetary.has(row.Kind)) return;
  lastBookingRow = row.ID;
  const canAttach = editableKinds().includes("attachment") && row.Kind !== "attachment";
  const open = row.Kind === "sponsorship" ? row.Data.Amount - paidOn(list, row.ID) : 0;
  const pay = open > 0 && editableKinds().includes("payment")
    ? '<button type="button" data-pay-claim="' + esc(row.ID) + '">Record payment</button>'
    : "";
  const receipts = receiptsOf(row), removable = deletableBooking(row, receipts), { act, kept } = deletion(receipts.length);
  const destinations = moveDestinations(row, receipts), move = moving(receipts.length);
  const slip = canPrintSlips() && slippable(row)
    ? '<button type="button" class="secondary" data-print-slip="' + esc(row.ID) + '">' + (s.slips?.[row.ID] ? "Print receipt slip again" : "Print receipt slip") + "</button>" +
      (evidenceOf(list)(row).length || standsIn(row) ? '<button type="button" class="secondary" data-print-slip="' + esc(row.ID) + '" data-below>Print slip with receipt</button>' : "")
    : "";
  const repeat = repeatableKinds.includes(row.Kind) && editableKinds().includes(row.Kind)
    ? '<button type="button" class="secondary" data-repeat-booking="' + esc(row.ID) + '" aria-haspopup="dialog">Use as new booking</button>'
    : "";
  const whom = offlineEnabled ? "" : partnerOf(list)(row), partner = whom && bookingPartners(list, listedKinds()).find(({ key }) => key === whom);
  const asked = s.receiptRequests.find((q) => q.Event === s.event.ID && q.Booking === row.ID), requests = canAttach && (!!asked || receiptAskable(row, list));
  const stands = !offlineEnabled && !!(row.Own || (canAttach && !asked?.Came && lacksReceipt(row, list))), talks = !offlineEnabled && (audits() || !!messagesOf(row).length);
  openEditor(trigger, "Booking details", bookingDetail(row, list, s.event, {
    assigned: assignmentOf(row), canAttach, number: journalNumberOf(list).get(row.ID), partner: partner && { ...partner, page }, requests, history: seesReports(s.role) && !offlineEnabled, stands, talks,
  }) +
    // Deleting and moving are rare: they wait folded below the details.
    (removable || destinations.length
      ? '<details class="booking-manage"><summary>' + (removable && destinations.length ? "Delete or move" : removable ? "Delete booking" : "Move to an event") + "</summary>" +
        (removable && kept ? '<p class="muted">' + kept + "</p>" : "") +
        "<p class=\"muted\">Later bookings move up one journal number. The reason is recorded in the audit trail.</p>" +
        (removable
          ? '<form id="booking-delete" class="booking-manage-step">' +
            // The prefilled reason is stored as written, so it takes the interface language.
            field("reason", "Reason for deleting", "text", true, translatedIn(interfaceLanguage(), "Entered by mistake")) +
            '<div class="actions"><button class="secondary">' + act + "</button></div></form>"
          : "") +
        (destinations.length
          ? '<form id="booking-move" class="booking-manage-step">' +
            select("Destination", "Move to event", [["", "Choose an option"], ...destinations.map((e) => [e.ID, namedText(e)])]) +
            '<div class="form move-mapping" hidden></div>' +
            field("Reason", "Reason for moving", "text", true) +
            (move.along ? '<p class="muted">' + move.along + "</p>" : "") +
            '<div class="actions"><button class="secondary" disabled>' + move.act + "</button></div></form>"
          : "") +
        "</details>"
      : "") +
    // Its line has these buttons only where there is room for them.
    '<div class="actions">' + entryActions(row, correctableKinds()) + pay + slip + repeat + button("cancel", "Back to entries", true) + "</div>");
  if (requests) cameShown = showReceiptRequest(row, asked);
  if (stands) standShown = showStandIn(row, list, canAttach && takesReceipt(row));
  if (talks) talkShown = showTalk(row);
  entryDialog.querySelector("#booking-delete")?.addEventListener("submit", (event) => {
    event.preventDefault();
    event.stopPropagation();
    action(async () => {
      const reason = String(new FormData(event.target).get("reason") || "").trim();
      if (reason.length < 3) throw Error("Enter a reason.");
      const number = journalNumberOf(list).get(row.ID);
      if (!(await confirmStep("Delete this booking?",
        "<p><strong>" + (number ? "<span>" + esc("No. " + number) + "</span> · " : "") + described(row) + "</strong>" +
          (row.Data.Amount == null ? "" : " · " + esc(eur(row.Data.Amount))) + (row.Data.Date ? " · " + esc(dat(row.Data.Date)) : "") + "</p>" +
          '<p><span>Reason for deleting</span>: <span translate="no">' + esc(reason) + "</span></p>" +
          (kept ? "<p>" + kept + "</p>" : "") +
          "<p>You can undo this for 20 seconds, and enter the booking again later under “Deleted bookings”. Later bookings move up one journal number; the reason is recorded in the audit trail.</p>",
        act))) return;
      const removal = crypto.randomUUID();
      await api("events/entries", {
        Event: s.event.ID,
        Target: row.ID,
        Revision: row.Revision,
        Action: "remove",
        Destination: "",
        Reason: reason,
        Request: removal,
        ...goingAlong(receipts),
      });
      lastBookingRow = "";
      await sync();
      show();
      closeEditor();
      offerBringBack({ removal, what: described(row) + (row.Data.Amount == null ? "" : " · " + esc(eur(row.Data.Amount))) });
    });
  });
  const mover = entryDialog.querySelector("#booking-move");
  if (mover) {
    const mapping = mover.querySelector(".move-mapping"), submit = mover.querySelector("button");
    let serial = 0;
    mover.elements.Destination.addEventListener("change", async () => {
      const turn = ++serial, target = destinations.find((e) => e.ID === mover.elements.Destination.value);
      submit.disabled = true;
      mapping.replaceChildren();
      mapping.hidden = true;
      if (!target) return;
      const required = moveRequirements(row.Kind, row.Data, target);
      if (required.length) {
        try {
          const destinationRows = await api("events/entries?event=" + encodeURIComponent(target.ID));
          if (!mover.isConnected || turn !== serial) return;
          mapping.innerHTML = moveMappingFields(required, destinationRows);
          mapping.hidden = false;
          for (const input of mapping.querySelectorAll("select")) input.required = true;
        } catch (err) {
          const alert = entryDialog.querySelector(".entry-error");
          if (alert && mover.isConnected && turn === serial) alert.textContent = err.message;
          return;
        }
      }
      submit.disabled = false;
    });
    mover.addEventListener("submit", (event) => {
      event.preventDefault();
      event.stopPropagation();
      action(async () => {
        const values = Object.fromEntries(new FormData(mover));
        const reason = String(values.Reason || "").trim();
        if (reason.length < 3) throw Error("Enter a reason.");
        if (!values.Destination) throw Error("Select an action or a destination.");
        await api("events/entries", {
          ...values,
          Reason: reason,
          Event: s.event.ID,
          Target: row.ID,
          Revision: row.Revision,
          Action: "move",
          Request: crypto.randomUUID(),
          ...goingAlong(receipts),
        });
        lastBookingRow = "";
        await sync();
        show();
        closeEditor();
        confirmDone("The booking was moved to " + namedText(destinations.find((e) => e.ID === values.Destination)) + ".");
      });
    });
  }
  entryDialog.classList.add("detail-drawer");
  // The details open at their top with the focus on the close button, not in
  // the deletion's reason further down, so no phone keyboard covers them.
  entryDialog.scrollTop = 0;
  entryDialog.querySelector(".entry-close")?.focus({ preventScroll: true });
  void tellHistory(row, list);
  const host = entryDialog.querySelector("[data-receipt-links]");
  if (!host) return;
  const empty = keepsBooks(s.role) ? "Not assigned" : "No allocations in your available events.";
  api("events/wallet-links?" + new URLSearchParams({event: s.event.ID, receipt: row.ID})).then(links => {
    if (!host.isConnected) return;
    host.textContent = links.length ? links.map(link =>
      [verbatim(link.EventName), verbatim(link.WalletName), dat(link.Date), eur(link.Amount)].filter(Boolean).join(" · ")
    ).join(" / ") : empty;
  }).catch(err => {
    if (host.isConnected) host.textContent = err.message || "Could not load event allocations.";
  });
}
// What became of a booking since it was entered, in the place its details leave for it.
async function tellHistory(row, list) {
  const host = entryDialog.querySelector("[data-booking-history]");
  if (!host) return;
  let told;
  try {
    const [steps, { bookingHistory }] = await Promise.all([api("events/history?" + new URLSearchParams({ event: s.event.ID, booking: row.ID })), onDemand("booking-history")]);
    const names = new Map(list.map((r) => [r.ID, r]));
    told = bookingHistory(steps, (id) => (names.has(id) ? described(names.get(id)) : ""), isImportedBooking(row));
  } catch (error) {
    told = '<p class="muted">' + esc(error.message || "The history could not be loaded.") + "</p>";
  }
  if (host.isConnected) host.innerHTML = told;
}
// Enters a deleted booking again. Asked for once more, as after a lost answer,
// it is the same booking.
async function enterAgain(removal) {
  const { ID } = await api("events/removed", { Event: s.event.ID, Removal: removal });
  await sync();
  return ID;
}
async function undoDeletion(offer) {
  const turn = endedSignIns;
  dropDiscarded();
  try {
    lastBookingRow = await enterAgain(offer.removal);
  } catch (error) {
    // Without an answer the offer stands again; a refusal is final.
    if (!error.signedOut && turn === endedSignIns && noAnswer(error)) offerBringBack(offer);
    throw error;
  }
  show();
  article.querySelector('[data-booking-detail="' + CSS.escape(lastBookingRow) + '"]')?.focus({ preventScroll: true });
  confirmDone("The booking is back.");
}
// The bookings deleted from this workspace stand folded at the end of its
// list, once there are any. They are read when they are looked at.
let removedShown = {}, removedAsked = 0;
const removedHere = () =>
  removedShown.event === s.event.ID && removedShown.turn === endedSignIns ? removedList(removedShown.list, rows()) : '<p class="muted">Loading…</p>';
const removedPanel = () =>
  !offlineEnabled && s.removed && writableWorkspace()
    ? foldable("removed-bookings", "Deleted bookings", "<div>" + removedHere() + "</div>", unfolded, { hint: String(s.removed) })
    : "";
async function fillRemoved() {
  const host = article.querySelector("#removed-bookings");
  if (!host?.open) return;
  const event = s.event.ID, turn = endedSignIns, mine = ++removedAsked;
  // Only the latest answer is shown, and only to the sign-in that asked.
  const current = () => mine === removedAsked && turn === endedSignIns && s?.event.ID === event && host.isConnected;
  try {
    const list = await api("events/removed?event=" + encodeURIComponent(event));
    if (!current()) return;
    removedShown = { event, turn, list };
    host.lastElementChild.innerHTML = removedHere();
  } catch (error) {
    if (current()) host.lastElementChild.textContent = error.message;
  }
}
article.addEventListener("toggle", ({ target }) => {
  if (target.id === "removed-bookings") void fillRemoved();
}, true);
// The bookings of the journal, as the server names them.
const journalKinds = new Set("income expense refund deposit deposit-return transfer payment donation reimbursement card fee payout presale supply skim return cashback".split(" "));
// What the list of deleted bookings holds, and can be entered again.
const returnable = (kind) => journalKinds.has(kind) || ["bill", "sponsorship", "outlay"].includes(kind);
const paidOn = (list, claim) =>
  list.filter((r) => r.Kind === "payment" && r.Data.Reference === claim).reduce((n, r) => n + (r.Data.Amount || 0), 0);
// A payment for a claim starts from the claim: its label, contact and the
// amount still open; only the date and the payment method are chosen.
function openClaimPayment(trigger, from = trigger.dataset) {
  const list = rows(),
    claim = list.find((r) => r.ID === from.payClaim && r.Kind === "sponsorship");
  if (!claim) throw Error("This entry is no longer available.");
  closeEditor();
  // The overview records only opening balances: an expected transfer is
  // confirmed among the bookings, where its payment is entered.
  if (!editableKinds().includes("payment")) {
    rememberBookingList();
    page = s.event.General ? "Journal" : "Zahlungen";
    filter = "";
    journalFilters = {};
    edit = null;
    show();
  }
  kind = "payment";
  openRecord(article.querySelector('[data-booking-detail="' + CSS.escape(claim.ID) + '"]') || article.querySelector('[data-act="focusEntry"]') || trigger);
  const fields = entryDialog.querySelector("#record")?.elements;
  if (!fields) return;
  if (fields.Reference) fields.Reference.value = claim.ID;
  if (fields.Label && !fields.Label.value) fields.Label.value = claim.Data.Label || "";
  if (fields.Contact && claim.Data.Contact) fields.Contact.value = claim.Data.Contact;
  if (fields.amount) fields.amount.value = amountInput(claim.Data.Amount - paidOn(list, claim.ID));
  // Another receivable chosen afterwards replaces what this one filled in.
  const filled = {};
  for (const input of [fields.Contact, fields.amount]) if (input?.value) filled[input.name] = input.value;
  entryDialog.querySelector("#record").dataset.claimFilled = JSON.stringify(filled);
  startFrom(from, fields);
  recordBaseline = recordValues(entryDialog.querySelector("#record"));
  (fields.Date || fields.amount)?.focus();
}
// Wallets whose takings are counted and not yet posted, with the income each
// would book. A correction of income posted before stays with its own wallet.
function unpostedSettlements(entries) {
  return entries
    .filter((r) => r.Kind === "wallet")
    .map((wallet) => {
      const state = cashSettlement(entries, wallet.ID),
        end = entries.find((r) => r.Kind === "count" && r.Data.Phase === "Ende" && r.Data.Wallet === wallet.ID);
      return { wallet, state, end, amount: state.countedCash == null ? null : state.countedCash - state.linked };
    })
    .filter(({ state, end, amount }) => end && !state.posted && amount > 0);
}
// The handover of a count's takings to the general cashbook: a new cash
// receipt there, or one entered there already, allocated to the count in one
// step, with the event's own posting of the takings brought to zero.
// Why the server would refuse to hand over this receipt for the amount, as it
// checks it; empty when it takes it. Only a receipt a handover took follows a
// recount, while it still states what was handed over and counts for no other
// event; a release leaves the receipt as it is and only needs its allocation.
function handoverChange(receipt, amount) {
  if (amount > 0 && receipt.Method && receipt.Method !== "Bar") return "Choose a cash receipt for the handover.";
  // A receipt assigned to an event as a whole counts there already.
  if (amount > 0 && receipt.EventAssigned) return "This receipt is assigned to an event. Remove that assignment first.";
  if (receipt.Total === amount) return amount > receipt.Available ? "The receipt has insufficient unallocated funds for this allocation." : "";
  if (amount === 0 && receipt.Assigned > 0) return "";
  const taken = receipt.Assigned > 0 && receipt.Handed === receipt.Total;
  if (taken && receipt.Total - receipt.Available > 0)
    return "This receipt also counts for another event. Choose a receipt of this event alone.";
  return taken ? "" : "This receipt states another amount than the cash to hand over. Choose the receipt of this handover, or book a new one.";
}
async function openHandover(b) {
  canWrite();
  const wallet = b.dataset.handover === "settlement-total" ? "" : b.dataset.handover;
  // From the closing page the event closes in the same step, or nothing is recorded.
  const closing = !!b.dataset.thenClose;
  const ready = (state) => state.due > 0 || state.due === 0 && state.linked > 0;
  if (!ready(cashSettlement(rows(), wallet))) throw Error("Review the counts first.");
  const eventID = s.event.ID;
  const fetchReceipts = (search, page = 0) => api("events/wallet-links?" + new URLSearchParams({ event: eventID, wallet, search, page }));
  const receipts = await fetchReceipts("");
  // The receipts list every allocation of this count first; a page full of them may continue on the next.
  let assigned = receipts.reduce((n, r) => n + (r.Assigned || 0), 0);
  for (let page = 1, last = receipts; last.length > 100 && last.every((r) => r.Assigned); page++) {
    last = await fetchReceipts("", page);
    assigned += last.slice(1).reduce((n, r) => n + (r.Assigned || 0), 0);
  }
  if (s.event.ID !== eventID) return;
  // The event may have reloaded during the request, so everything shown is read from it as it is now.
  const state = cashSettlement(rows(), wallet);
  if (!ready(state)) throw Error("Review the counts first.");
  // Allocations of another sum than the event shows mean one changed meanwhile.
  if (assigned !== state.linked) throw Error("The count changed. Review settlement again.");
  const ledgerAccounts = !!allSpaces.find((w) => w.General && w.Year === s.event.Year)?.Accounts;
  const actuals = standingBalances(rows(), s.event.Accounts).filter((r) => r.Kind === "actual");
  const book = closure(rows(), false, false, rows(), undefined, true)["report.closing"].book_balance_cents;
  // What the event holds once the cash is in the cashbook, on all accounts together. A balance is
  // suggested only where the event keeps a single one, and none below zero.
  const left = book == null ? null : book - state.posting + state.kept;
  const observed = left != null && left >= 0 && !s.event.Accounts && actuals.length <= 1 ? left : null;
  // The other wallets' takings cover what they paid, also those of a wallet still to be counted.
  // What is then still below zero no till covers, such as a payment by bank transfer.
  const others = wallet ? rows().filter((r) => r.Kind === "wallet" && r.ID !== wallet).map((r) => cashSettlement(rows(), r.ID)) : [];
  const uncovered = left != null && others.reduce((n, other) => n - other.posting + other.kept, left) < 0;
  const walletLabel = rows().find((r) => r.ID === wallet)?.Data.Label;
  openEditor(b, "Hand over to the cashbook", "<p>" + named(s.event) + " · " + (walletLabel ? own(walletLabel) : "All wallets") + "</p>" +
    "<p>Counted takings " + eur(state.countedCash) + (state.kept ? " · Paid from the till " + eur(state.kept) : "") + " · Already in the cashbook " + eur(state.linked) + " · Posted here " + eur(state.posting) + "</p>" +
    (state.kept
      ? "<p>The cash that is left goes into the general cashbook as one cash receipt and counts there once. What the till paid stays in the event together with its expenses.</p>"
      : "<p>The takings go into the general cashbook as one cash receipt and count there once. The event shows them as handed over.</p>") +
    (uncovered ? "<p>After the handover the event still has payments its tills do not cover. Choose the wallet that paid them, or move them to the cashbook; otherwise the event cannot be closed.</p>" : "") +
    form("event-handover", handoverFields(ledgerAccounts, s.event.Ends, observed) + (closing ? unpaidBillsNote(rows()) + receiptsNote() + closingNoteField() : ""),
      closing ? "Hand over and close" : "Hand over", button("cancel", "Cancel", true)));
  const f = entryDialog.querySelector("form");
  // The observed balance holds only while the event is as shown; the server refuses it after a later change.
  const seen = rows().reduce((m, r) => (BigInt(r.Data.BalanceOrder || 0) > m ? BigInt(r.Data.BalanceOrder) : m), 0n);
  const seenRows = rows().filter((r) => r.Data.Amount != null).map((r) => r.ID);
  Object.assign(f, { settlement: state, receipts, request: crypto.randomUUID(), actual: actuals[0] || null, observed, seen, seenRows, closing });
  f.dataset.event = eventID; f.dataset.wallet = wallet;
  f.addEventListener("input", () => (f.request = crypto.randomUUID()));
  const existing = () => ledgerAccounts || f.elements.source.value === "existing";
  const show = (receipt = f.receipts.find((r) => r.ID === f.elements.receipt.value)) => {
    f.querySelector("[data-handover-new]").hidden = existing();
    f.querySelector("[data-handover-existing]").hidden = !existing();
    f.elements.receipt.required = existing();
    if (f.elements.date) f.elements.date.required = !existing();
    const amount = state.due - state.linked + (existing() ? receipt?.Assigned || 0 : 0);
    f.elements.reason.required = !!(amount >= 0 && existing() && receipt && receipt.Total !== amount && handoverChange(receipt, amount) === "");
    f.querySelector("[data-handover-reason]").textContent = f.elements.reason.required ? "Reason for correction" : "Note (optional)";
    f.querySelector("[data-handover-amount]").textContent = amount < 0 ? "Other receipts allocated to this count exceed the cash to hand over. Reduce them first."
      : !existing() && amount === 0 ? "Nothing is left to hand over. Review the wallet settlement again." : !existing() ? "Handed over " + eur(amount) : !receipt ? "" : handoverChange(receipt, amount) ||
      (amount === 0 ? receipt.Total - receipt.Available > 0
        ? "Nothing is handed over any more. The receipt stays unchanged in the cashbook, where it also counts for another event."
        : "Nothing is handed over any more. The receipt stays in the cashbook; delete it there with a reason."
        : receipt.Total !== amount ? "Handed over " + eur(amount) + " · The receipt is corrected from " + eur(receipt.Total) : "Handed over " + eur(amount));
  };
  f.onreceipt = (receipt) => show(receipt);
  bindReceiptChoices(f, f.querySelector("[data-receipt-search]"), receipts, fetchReceipts);
  // A receipt that holds these takings already is the one to adjust.
  const held = receipts.find((r) => r.Assigned > 0);
  if (held && f.elements.source) f.elements.source.value = "existing";
  if (held) { f.elements.receipt.value = held.ID; f.elements.receipt.onchange(); }
  f.elements.source?.addEventListener("change", () => show());
  show();
}
async function handOver(f, vals) {
  canWrite();
  if (f.dataset.event !== s.event.ID) throw Error("Reopen the event.");
  const wallet = f.dataset.wallet, state = cashSettlement(rows(), wallet);
  if (state.countedCash !== f.settlement.countedCash || state.linked !== f.settlement.linked || state.posting !== f.settlement.posting || state.kept !== f.settlement.kept) throw Error("The count changed. Review settlement again.");
  const existing = !f.elements.source || vals.source === "existing";
  const receipt = existing ? f.receipts.find((r) => r.ID === vals.receipt) : null;
  if (existing && !receipt) throw Error("Select the actual cashbook receipt.");
  if (f.elements.reason?.required && !vals.reason.trim()) throw Error("Enter a reason.");
  const observe = !!f.elements.observe?.checked;
  const body = { Event: s.event.ID, Wallet: wallet, Request: f.request, Counted: state.countedCash, Linked: f.settlement.linked, Kept: state.kept, PostRevision: state.posted?.Revision || 0,
    Reason: vals.reason.trim() || translatedIn(interfaceLanguage(), "Handed over to the cashbook"),
    ...(receipt ? { Receipt: receipt.ID, SourceRevision: receipt.SourceRevision, Revision: receipt.Revision }
      : { Label: "Handover " + s.event.Name, Date: vals.date, Revision: 0 }),
    ...(observe ? { Observe: true, Seen: String(f.seen), SeenRows: f.seenRows, Actual: f.observed, ActualTarget: f.actual?.ID || "", ActualRevision: f.actual?.Revision || 0,
      ActualLabel: "Observed balance after the handover" } : {}),
    // The server closes the event in the same transaction; a refused close records nothing.
    ...(f.closing ? { Close: true, ClosingNote: (vals.closingNote || "").trim() } : {}) };
  await api("events/handover", body);
  // Recorded: until a reading sent from now on answers, the page offers no handover.
  s.handoverUnread = readsSent + 1;
  try {
    await sync();
    if (f.closing) await reloadYearLists();
  } catch (e) {
    // The dialog has done its part; the page says what could not be read.
    closeEditor();
    show();
    e.refresh = true;
    throw e;
  }
}
function walletSettlementSummary(entries) {
  const pooled = poolCount(entries, "Anfang") || poolCount(entries, "Ende"), pending = new Set(handoverOffers(entries));
  const missing = (names) => '<section><p class="settle-line">Opening and closing counts are needed to settle ' + esc(names) + ".</p></section>";
  const writable = writableWorkspace(), counting = page === "Geldtaschen" && writable;
  // What became of a count's takings, how they come about, and the ways to settle the rest. Wallets counted together have no ID.
  function settlement(a, id = "") {
    const key=esc(id || "settlement-total");
    const link=writable && (a.countedCash>=0 || a.linked>0) ? '<button type="button" class="secondary" data-link-wallet="'+key+'">Assign existing receipt</button>' : "";
    const post=writable && a.countedCash>=a.linked && (a.remaining!==0 || (!a.posted && !a.linked)) ? '<button type="button" class="strong" data-settle="'+key+'">'+(a.posted?"Review posting correction":"Post remaining income")+'</button>' : "";
    const handover=writable && pending.has(id) ? handoverButton(id, a.linked > 0) : "";
    const adjustment = a.countedCash - (a.closing.Amount - a.opening);
    return {
      line: '<p class="settle-line">Counted takings <strong>'+eur(a.countedCash)+'</strong> · Linked cashbook receipts <strong>'+eur(a.linked)+'</strong> · Posted here <strong>'+eur(a.posting)+'</strong> · Remaining <strong>'+eur(a.remaining)+'</strong></p>',
      calculation: '<details><summary>How the count was calculated</summary><p>Closing count '+
        eur(a.closing.Amount)+' − opening count '+eur(a.opening)+' + net adjustment '+
        eur(adjustment)+' = '+eur(a.countedCash)+'.</p><p>The adjustment includes cash collections, change delivered and cash transactions already recorded within the count window. A later return changes custody.</p></details>',
      buttons: handover + link + post,
    };
  }
  function actionRow(wallet) {
    const a = cashSettlement(entries, wallet?.ID || "");
    if (a.countedCash==null) return wallet ? "" : missing("all wallets");
    const { line, calculation, buttons } = settlement(a, wallet?.ID);
    return '<section><h3>'+(wallet?.Data.Label ? own(wallet.Data.Label) : "All wallets")+'</h3>'+line+calculation+'<div class="actions">'+buttons+'</div></section>';
  }
  const wallets = [...walletsByBar(entries).values()].flat();
  const ready = pooled ? [] : unpostedSettlements(entries);
  const open = pooled ? [] : wallets.filter((w) => cashSettlement(entries, w.ID).countedCash == null);
  const postAll = (css) => ready.length > 1 && writable
    ? '<div class="actions"><button type="button" class="' + css + '" data-act="settleAll" aria-haspopup="dialog">Post income of all ' + ready.length + " counted wallets</button></div>"
    : "";
  if (shortPages())
    return walletCard(entries, {
      countable: writable,
      // The closing page has the handover beside the closing itself.
      next: counting ? handoverNotice() : "",
      more: (a) => {
        const { line, calculation, buttons } = settlement(a, a.wallet?.ID);
        const count = counting && entries.find((r) => r.Kind === "count" && r.Data === a.closing);
        return line + calculation + '<div class="actions">' + buttons + (count ? '<button type="button" class="secondary" data-edit="' + esc(count.ID) + '">Correct the closing count</button>' : "") + "</div>";
      },
      folds: unfolded,
      foot: postAll("secondary"),
    });
  const actions = pooled
    ? actionRow(null)
    : postAll("strong") + wallets.map(actionRow).join("") +
      (open.length ? missing(open.map((w) => verbatim(w.Data.Label)).join(", ")) : "");
  return walletTable(entries, actions, counting);
}
// The ways to change an event's wallets, on a phone folded below them: open
// while change money is still to be counted, and with no wallet all there is.
function walletTools(entries) {
  if (!writableWorkspace()) return "";
  const wallets = entries.filter((r) => r.Kind === "wallet"), counts = entries.filter((r) => r.Kind === "count");
  if (!wallets.length) return walletActions();
  const preparing = !poolCount(entries, "Anfang") && !counts.some((r) => r.Data.Phase === "Ende") &&
    wallets.some((w) => !counts.some((r) => r.Data.Wallet === w.ID && r.Data.Phase === "Anfang"));
  return foldable("wallet-tools", "Add or remove wallets, change money", walletActions(), preparing ? new Set(["wallet-tools"]) : unfolded);
}
// What follows the overview of an event: the way to all of them, and what changes this one.
const eventButtons = () =>
  '<div class="actions">' +
  route("Veranstaltungsliste", "All events in the fiscal year", "secondary", "CalendarDays") +
  eventAdminButtons(s.event, s.closed, !!s.documented, !!s.assigned?.length) +
  (keepsBooks(s.role) ? copyForm() : "") +
  "</div>";
// The overview of an event on a phone. results: what the cashbook or a settlement
// sheet says of its result; that comes first where no wallet was counted, and is
// folded while it says nothing. One closed with nothing of its own has only these
// ways left to get a result.
function shortEvent(results) {
  const said = !!s.documented || !!s.assigned?.length || !!s.sheetAllowed, first = said && (!!s.documented || !rows().some((r) => r.Kind === "count"));
  return eventOverview({ ...s.event, Closed: s.closed }, [...rows(), ...eventResultRows(s)], {
    role: s.role,
    periodID: overviewPeriod,
    day: writableWorkspace() ? today() : "",
    documented: !!s.documented,
    address: sectionAddress,
    lead: first ? results : "",
    tail: first || !results ? "" : said ? results : foldable("event-results", "Other ways to enter the result", results, unfolded),
    folds: unfolded,
    handover: handoverOffers(rows()).map((id) => cashSettlement(rows(), id)).reduce((n, a) => n + a.due - a.linked, 0),
    receipts: waitingTask(s.waitingReceipts, s.readReceipts),
    came: cameTask(cameReceipts().length),
    unsent: unsentReceipts(),
    asked: askedHere(),
  });
}
// The search of a list, by the rules of the search across workspaces: each
// entry with the texts its details show, a booking also with its journal
// number. A contact is found by its name, group and address: its note, which
// shows nowhere, may be the reason of a correction.
function listSearch(query, numbers = isBookingList() ? journalNumberOf() : new Map()) {
  const byID = new Map(rows().map((r) => [r.ID, r])), find = bookingSearch(query);
  const text = (id) => byID.get(id)?.Data.Label;
  return (r) => {
    const v = r.Data, imported = isImportedBooking(r), linked = byID.get(v.Reference);
    if (r.Kind === "contact") return find({ Label: v.Label, Group: v.Category, Address: v.Address });
    return find({
      Label: v.Label, Date: v.Date, Amount: v.Amount, Number: numbers.get(r.ID), Category: v.Category,
      Payer: v.Fields?.payer, Issuer: v.Fields?.issuer, Receipt: v.Fields?.receipt,
      // A payment names no contact: it is that of the receivable it pays.
      Contact: text(v.Contact || (linked?.Kind === "sponsorship" ? linked.Data.Contact : "")), Bar: text(v.Bar),
      Reference: imported ? "" : linked ? linked.Data.Label : v.Reference,
      Note: imported && r.Revision === 1 ? "" : v.Note,
    });
  };
}
// The same for a list that shows documents with their booking: held names the
// booking of each, which is found by them too, as they have no line.
function searchWithDocuments(query, held) {
  const found = listSearch(query);
  const byDocument = new Set(rows().filter((r) => held.has(r.ID) && found(r)).map((r) => held.get(r.ID)));
  return (r) => byDocument.has(r.ID) || !!found(r);
}
function records() {
  const kinds = recordKinds(page, !offlineEnabled);
  if (!kinds.includes(kind)) kind = kinds[0];
  const set = listedRows();
  // Donations are listed by date, the newest first, under their number and sum.
  if (page === "Spenden")
    set.sort((a, b) => (b.Data.Date || "").localeCompare(a.Data.Date || "") || byName(a.Data.Label, b.Data.Label));
  const asIncome = page === "Spenden" ? set.filter((r) => r.Kind === "income").length : 0;
  const donationSum =
    page === "Spenden" && set.length
      ? '<p class="list-summary">' +
        (set.length === 1 ? "1 donation" : set.length + " donations") +
        " · Total " +
        eur(set.reduce((n, r) => n + (r.Data.Amount || 0), 0)) +
        "</p>" +
        (asIncome ? "<p>" + esc(asIncome === 1 ? "1 of them is booked as income. It counts because its description says “Spende”."
          : asIncome + " of them are booked as income. They count because their description says “Spende”.") + "</p>" : "")
      : "";
  let detail = "", float = null;
  if (isBookingList()) {
    const balances = new Map();
    for (const r of rows()) {
      const provider = r.Data.Fields?.provider;
      if (provider && ["card", "fee", "payout", "cashback"].includes(r.Kind))
        balances.set(
          provider,
          (balances.get(provider) || 0) +
            (["card", "cashback"].includes(r.Kind) ? 1 : -1) * r.Data.Amount,
        );
    }
    detail = [...balances]
      .map(
        ([name, balance]) =>
          "<p>Provider balance " + esc(verbatim(name)) + " · " + eur(balance) + "</p>",
      )
      .join("");
  }
  if (page === "Sponsoring" || (!offlineEnabled && page === "Zahlungen")) {
    const claims = sponsorshipStatus(rows());
    if (claims.length) {
      const notes = sendingNotes(rows()), issued = new Map(issuedOriginals(rows()).map((item) => [item.row.ID, item]));
      const originals = claims.flatMap((c) =>
        c.originals.map((doc) => [
          doc.id,
          describedText(c.claim) + " · No. " + doc.number,
        ]),
      );
      detail += panel(
        "Sponsoring",
        '<div class="list"><table><tr><th>Receivable</th><th>Pledge</th><th>Amount</th><th>Paid</th><th>Open</th><th>Receipts and delivery</th></tr>' +
          claims
            .map(
              (c) =>
                "<tr><td>" +
                own(c.claim.Data.Label) +
                "</td><td>" +
                esc(c.pledge) +
                "</td><td>" +
                eur(c.claim.Data.Amount) +
                "</td><td>" +
                eur(c.paid) +
                "</td><td>" +
                eur(c.outstanding) +
                "</td><td>" +
                (c.originals
                  .map((o) => offlineEnabled ? "No. " + o.number + " · " + esc(financialLabel(o.dispatch)) + "<br>"
                    : '<div class="claim-original"><span>No. ' + o.number + "</span>" + sendingOf(issued.get(o.id), notes) + "</div>")
                  .join("") || "No original issued") +
                (page === "Zahlungen"
                  ? ' <button type="button" class="secondary" data-claim-invoice="' +
                    esc(c.claim.ID) +
                    '">Open invoice</button>'
                  : "") +
                "</td></tr>",
            )
            .join("") +
          "</table></div>" +
          (offlineEnabled && keepsBooks(s.role) && !s.closed && originals.length
            ? popupForm(
                "dispatch",
                "Record handover",
                select("original", "Issued receipt", originals) +
                  select(
                    "delivery",
                    "External handover",
                    [
                      "Extern übergeben",
                      "Extern versandt",
                      "Vermerk aufgehoben",
                    ].map((v) => [v, financialLabel(v)]),
                  ) +
                  field(
                    "evidence",
                    "Supporting evidence or reason for correction",
                    "text",
                    true,
                  ),
                "Record handover",
              )
            : ""),
      );
    }
  }
  // Last year's sponsors are filled in once the server has answered.
  if (page === (s.event.General ? "Journal" : "Zahlungen") && !offlineEnabled && writableWorkspace()) detail += '<section id="renewals" hidden></section>';
  if (page === "Perioden") {
    detail =
      form(
        "globalPeriod",
        field("start", "Report from", "date", true, s.event.Starts) +
          field("end", "to", "date", true, s.event.Ends) +
          select("scope", "Report", [
            ["period", "Current records"],
            ["journal-period", "Bookings including reversals and replacements"],
          ]),
        "Analyze assigned events",
        "",
        "secondary",
      ) +
      globalRows
        .map(
          (r) =>
            "<p>" +
            esc(r.datum) +
            " · " +
            esc(verbatim(r.veranstaltung)) +
            " · " +
            esc(verbatim(r.bezeichnung)) +
            (r.revision
              ? " · " +
                esc(r.richtung) +
                " · Revision " +
                esc(r.revision) +
                " · " +
                esc(verbatim(r.akteur))
              : "") +
            " · " +
            eur(r.cent) +
            "</p>",
        )
        .join("");
  }
  if (page === "Perioden" && s.event.General && fiscalYear() && keepsBooks(s.role) && !offlineEnabled)
    detail += panel("Reports", "<p>The report for the general assembly, the one for the cash auditors and the yearly report as an Excel file have a page of their own.</p>" + route("Berichte", "Open the reports", "secondary", "ChartColumn"));
  if (page === "Perioden" && keepsBooks(s.role) && !s.recovery && !s.closed) {
    detail += popupForm(
      "periodAction",
      "Change period status",
      refs("id", "Accounting period", ["period"]) +
        select("action", "Action", [
          ["period-close", "Approve period"],
          ["period-open", "Reopen period"],
        ]) +
        // Only a reopening gives a reason.
        '<div class="choice-field" data-choice-of="action" data-choice="period-open" hidden>' + field("reason", "Reason for reopening") + "</div>",
      "Confirm period status",
    );
  }
  // The transfer goes into an accounting period of this workspace; without
  // one there is nothing to choose, so the page says how to start.
  if (page === "Perioden" && keepsBooks(s.role) && !s.closed && !rows().some((r) => r.Kind === "period"))
    detail += '<p class="hint">To carry a prior balance into an accounting period, add the period first. The opening balance dialog offers the carry-forward from the prior fiscal year.</p>';
  else if (page === "Perioden" && keepsBooks(s.role) && !s.closed)
    detail += popupForm(
      "carry",
      "Carry forward prior balance",
      refs("period", "Destination period", ["period"]) +
        field("reason", "Reason for replacing an earlier carry-forward"),
      "Carry forward the confirmed prior balance",
    );
  if (page === "Geldtaschen") {
    const plan = denominationNeeds(rows()).filter((r) => r.need || r.stock);
    const starts = rows().filter(
        (r) => r.Kind === "count" && r.Data.Phase === "Anfang",
      ),
      plans = rows().filter(
        (r) => r.Kind === "plan" && r.Data.Phase === "Anfang",
      );
    const needed =
      starts.some((r) => r.Data.Fields?.countScope === "all") && !plans.length
        ? starts
        : [
            ...plans,
            ...starts.filter(
              (r) =>
                r.Data.Fields?.countScope !== "all" &&
                !plans.some((p) => p.Data.Wallet === r.Data.Wallet),
            ),
          ];
    if (needed.length) {
      float = needed.reduce((sum, r) => sum + (r.Data.Amount ?? 0), 0);
      detail += panel(
        "Prepare change",
        "<p>Required amount · <strong>" +
          eur(float) +
          "</strong></p>" +
          (needed.some((r) => !r.Data.Pieces)
            ? "<p>Denomination counts are missing for part of the amount.</p>"
            : ""),
      );
    }
    if (plan.length)
      detail += panel(
        "Change across all wallets",
        '<div class="list" tabindex="0" role="region" aria-label="Change across all wallets, scrollable sideways"><table><thead><tr><th>Denomination</th><th>Required</th><th>Available</th><th>Shortfall</th></tr></thead><tbody>' +
          plan
            .map(
              (r) =>
                "<tr><td>" +
                eur(r.cent) +
                "</td><td>" +
                r.need +
                "</td><td>" +
                (r.stock ?? "Unknown") +
                "</td><td>" +
                (r.missing ?? "Unknown") +
                "</td></tr>",
            )
            .join("") +
          "</tbody></table></div>",
      );
  }
  if (offlineEnabled && page === "Geldtaschen" && writableWorkspace()) {
    detail += popupForm(
      "handover",
      "Record physical handover",
      refs("wallet", "Wallet", ["wallet"]) +
        select(
          "to",
          "Receiving device",
          (s.devices || []).filter((d) => !d.Sealed).map((d) => [d.ID, d.Name, true]),
        ) +
        select("status", "Handover", [
          ["Angeboten", "Offer handover"],
          ["Bestätigt", "Confirm receipt"],
        ]),
      "Record handover",
    );
  }
  if (page === "Verwaltung" && !offlineEnabled)
    return organizationProfile(rows().find((r) => r.Kind === "organization")) + detail;
  if (page === "Kontakte" && !offlineEnabled) return contactsPage() + detail;
  const search = '<form id="filter" class="tools" role="search"><label class="search">Search<input name="filter" type="search" value="' + esc(filter) + '"></label>' +
    '<div class="actions"><button class="strong">Filter</button></div></form>';
  const refresh = !offlineEnabled ? button("sync", "Refresh entries", true) : "";
  if (page === "Geldtaschen" && shortPages())
    return (
      walletSettlementSummary(rows()) + walletTools(rows()) +
      (detail && foldable("wallet-change", "Change money", detail, unfolded, { hint: float == null ? "" : eur(float) })) +
      foldable("wallet-entries", "Entries", search + table(set, editableKinds()) + '<div class="actions">' + refresh + "</div>", unfolded, { hint: String(set.length) })
    );
  return (
    (page === "Perioden" && !offlineEnabled
      ? closingChecklist(s, rows(), fiscalYear()?.Name, chosenPeriod, writableWorkspace(), keepsBooks(s.role))
      : "") +
    (page === "Perioden" && !s.event.General
      ? festivalPanel([...rows(), ...eventResultRows(s)], previousStatement?.event === s.event.ID && previousStatement.who === onlineUser ? previousStatement.last : null) +
        walletSettlementSummary(rows())
      : "") +
    (page === "Geldtaschen" ? walletSettlementSummary(rows()) : "") +
    (page === "Journal" && !offlineEnabled ? balanceStrip(s.event, rows()) : "") +
    (isBookingList()
      ? '<section class="booking-list"><h2 class="visually-hidden">Entries</h2>' + bookingSearchForm() +
        '<p id="booking-count" class="visually-hidden" role="status"></p><div id="booking-list">' + journalTable(set, correctableKinds()) + "</div>"
      : (page === "Perioden" ? '<section id="closing-records" tabindex="-1">' : "<section>") +
        panelHeading("Entries", refresh) +
        search +
        (page === "Preise"
          ? pricesTable(set, editableKinds())
          : donationSum + table(set, editableKinds()))) +
    detail +
    "</section>" +
    (isBookingList() ? removedPanel() : "")
  );
}
// The bookings' search, which the list follows while it is typed, the button
// that unfolds the filters, and those one click sets. The search and filters
// in force stand above the list as chips, which also print.
function bookingSearchForm() {
  const set = Object.keys(filterTitles).filter((key) => journalFilters[key]).length;
  return (
    '<form id="filter" class="tools search-chips" role="search"><label class="search"><span class="visually-hidden">Search by text, amount or date</span>' + icon("Search") +
    '<input name="filter" type="search" autocomplete="off" enterkeyhint="search" value="' + esc(filter) + '" placeholder="Search: ' + searchExample + '"></label>' +
    '<button type="button" class="secondary filter-toggle' + (set ? " set" : "") + '" data-act="filterBox" aria-expanded="false" aria-controls="filter-box">' + icon("ListFilter") + "<span>Filter" + (set ? " (" + set + ")" : "") + "</span></button>" +
    '<div id="filter-box" class="filter-box" hidden><div class="form">' + journalFilterFields() + '</div><div class="actions"><button class="strong">Show entries</button></div></div>' +
    '<div class="preset-place">' + presetBar() + "</div></form>"
  );
}
// The organization profile is one record: it is shown as the profile it is,
// not as a list entry with a date and an amount.
function organizationProfile(org) {
  if (!org)
    return panel(
      "Organization profile",
      "<p>No organization profile yet. It names the brigade as sender of invoices, receipts and letters.</p>",
    );
  const d = org.Data,
    f = d.Fields || {};
  const lines = (v) =>
    String(v || "")
      .split(/\r?\n/)
      .filter((l) => l.trim())
      .map((l) => own(l))
      .join("<br>");
  const row = (title, value, html = own(value)) =>
    String(value || "").trim() ? "<dt>" + title + "</dt><dd>" + html + "</dd>" : "";
  return panel(
    "Organization profile",
    '<dl class="profile-list">' +
      row("Name", d.Label) +
      row("Address", d.Address, lines(d.Address)) +
      row("Place before the date of letters", f.place) +
      row("Account / IBAN", f.IBAN) +
      row("Account holder", f.holder) +
      row("Bank", f.bank) +
      row("Approved invoice text", f.legal, lines(f.legal)) +
      row("Closing line of letters", f.purpose, lines(f.purpose)) +
      row("Approved donation text", f.donationLegal, lines(f.donationLegal)) +
      row("Usual card provider", f.cardProvider) +
      row("Organization logo", d.File ? "1" : "", "Stored") +
      "</dl>",
  );
}
// The fields scroll inside .form-body so the action bar stays reachable without covering a control.
// Bookings entered one after another, such as a backlog of receipts, can be
// saved with the form staying open for the next one.
const nextKinds = new Set(["income", "expense", "donation", "sponsorship", "payment", "refund", "deposit", "deposit-return"]);
function recordForm(countPhase = "", run = receiptRun) {
  const body = '<form id="record"' + (run && kind === "attachment" ? " data-holds-all" : "") + '><div class="form-body"><p class="form-legend visually-hidden">Fields marked * are required.</p>' +
    payFields() + '<div class="form">' + formFields(kind, countPhase, run) + "</div></div>" + (run ? takenLine(receiptInHand(run)) : "") + '<div class="actions"><button>';
  if (run)
    return body + (run.at + 1 < run.list.length ? "Save and next receipt" : "Save") + "</button>" + button("laterReceipt", "Later", true) +
      (kind === "attachment" ? button("newForReceipt", "New booking", true) : button("receiptToBooking", "Add to a booking", true)) + "</div></form>";
  return (
    body +
    (edit ? "Save correction" : offlineEnabled ? "Save locally" : "Save") +
    "</button>" +
    (!edit && !offlineEnabled && nextKinds.has(kind) && isBookingList()
      ? '<button class="secondary" data-next="1">Save and next</button>'
      : "") +
    (!edit && countPhase === "Ende" && uncountedWallets(rows()).length > 1
      ? '<button class="secondary" data-next="wallet">Save and next wallet</button>'
      : "") +
    button("cancel", "Cancel", true) +
    "</div></form>"
  );
}
function entryLabel(page) {
  return (
    {
      Übersicht: "Enter opening balance",
      Veranstaltungen: "Enter opening balance",
      Journal: "Record transaction",
      Kontoauszug: "Record transaction",
      Zahlungen: offlineEnabled
        ? "Add entry"
        : "Record event transaction",
      Kontakte: "Add contact",
      Spenden: "Record donation",
      Preise: "Add price",
      Verwaltung: rows().some((r) => r.Kind === "organization")
        ? "Edit organization profile"
        : "Record organization profile",
    }[page] || "Add entry"
  );
}
// What the Record button of the quick navigation offers in the chosen
// workspace, each on the page that records it: [page, kind, title, hint, icon].
// The button shows only where one of them can be recorded.
function quickRecordChoices() {
  if (offlineEnabled || !logged || !s || !writableWorkspace()) return [];
  const general = s.event.General;
  const book = general ? "Journal" : "Zahlungen";
  // Only Admin and Write reach this point, and both record every kind.
  const allowed = (target, k) => recordKinds(target, true).includes(k);
  return [
    // What comes up every week starts with one tap; the camera opens with it.
    [book, "expense+receipt", "Expense with receipt", "Take the photo right away", "Camera"],
    [book, "receipts", collectTitle(), "Book them later, one after the other", "Files"],
    [book, "income", "Income received", "Straight to the amount", "Plus"],
    [book, "any", general ? "Another transaction" : "Another event transaction", "Choose the type yourself", "BookOpen"],
    [book, "donation", "Record donation", "With the donor's details", "HeartHandshake"],
    ...(general ? [] : [["Geldtaschen", "count:Zwischenstand", "Record interim count", "Count a wallet during the event", "Wallet"]]),
    [book, "paper", "Record paper receipt", "From the paper receipt book", "FileText"],
    [book, "transfer", "Internal transfer", "Between the accounts of this workspace", "ArrowLeftRight"],
  ].filter(([target, k]) => allowed(target, { any: "income", receipts: "expense" }[k] || k.split(/[:+]/)[0]));
}
function openQuickRecord(trigger) {
  const choices = quickRecordChoices();
  if (!choices.length) return;
  openEditor(
    trigger,
    "Record",
    '<p class="booking-target">Booking destination <strong>' +
      esc(workspaceLabel()) +
      '</strong></p><div class="quick-records">' +
      choices
        .map(
          ([target, k, title, hint, glyph]) =>
            '<button type="button" class="quick-record" data-act="quickKind" data-quick-page="' +
            esc(target) +
            '" data-quick-kind="' +
            esc(k) +
            '">' +
            icon(glyph) +
            "<span><strong>" +
            esc(title) +
            "</strong><small>" +
            esc(hint) +
            "</small></span></button>",
        )
        .join("") +
      '</div><div class="actions">' +
      button("cancel", "Cancel", true) +
      "</div>",
  );
}
// A choice opens the page that records it with its own entry dialog, as if
// its button there had been pressed.
function quickRecord(choice, offered = quickRecordChoices().some(([p, k]) => p === choice.dataset.quickPage && k === choice.dataset.quickKind)) {
  const wanted = choice.dataset.quickKind;
  const target = choice.dataset.quickPage;
  if (!offered) return;
  // The page stays: which workspace a receipt goes to is decided with its booking.
  if (wanted === "receipts") return openCollecting(shownFirst(document.querySelectorAll('[data-act="quickRecord"]')));
  closeEditor();
  page = target;
  filter = "";
  journalFilters = {};
  edit = null;
  show();
  if (wanted.includes(":")) {
    const more = article.querySelector(".wallet-more");
    if (more) more.open = true;
    const trigger = article.querySelector('[data-wallet-action="' + CSS.escape(wanted) + '"]');
    if (trigger) return openRecord(trigger);
    return;
  }
  // A page alone, such as the donations to correct one of them.
  if (!wanted) return;
  const withReceipt = wanted === "expense+receipt";
  kind = withReceipt ? "expense" : wanted === "any" ? "income" : wanted;
  openRecord(article.querySelector('[data-act="focusEntry"]'));
  const record = entryDialog.querySelector("#record");
  if (wanted === "income" && record) focusAmount(record);
  if (withReceipt) openCamera();
}
// The tap that chose a form for a receipt may open the camera; where a browser
// refuses, its button waits in the form.
function openCamera() {
  if (navigator.userActivation?.isActive && holdsCamera()) entryDialog.querySelector("#record [data-take-photo]")?.click();
}
// Which news this account has read; null while that is not known, and on a
// server that cannot say, when the overview lists none. They are only loaded
// for an account that has some to read.
let newsSeen = null, whatsNew = null;
const newsHere = () => (offlineEnabled || newsSeen === null || !whatsNew || !keepsBooks(onlineUser?.role) ? "" : whatsNew.newsCard(newsSeen, writableWorkspace() ? (s.event.General ? "Journal" : "Zahlungen") : "", unfolded, unfolded.has("older-news")));
const newsPlace = () => '<div id="news">' + newsHere() + "</div>";
async function askNews() {
  const user = onlineUser, turn = endedSignIns;
  newsSeen = null;
  try {
    let { seen } = await api("news");
    const same = () => user === onlineUser && turn === endedSignIns;
    // Nothing is new to an account created since the last news.
    if (seen === null && same()) ({ seen } = await api("news", { Seen: newsEdition }));
    if (!same() || !Number.isInteger(seen)) return;
    if (seen < newsEdition && keepsBooks(user?.role)) whatsNew ??= await onDemand("news");
    if (!same()) return;
    newsSeen = seen;
    const place = article.querySelector("#news");
    if (place) place.innerHTML = newsHere();
  } catch {
    // Asked again with the next sign-in or reload.
  }
}
async function readNews() {
  const turn = endedSignIns;
  await api("news", { Seen: newsEdition });
  // Whoever signed in meanwhile has news of their own.
  if (turn !== endedSignIns) return;
  newsSeen = newsEdition;
  article.querySelector("#news")?.replaceChildren();
  article.focus();
}
// The shortcuts of the installed app, on a long press of its icon, open an
// entry: ?record=expense or ?record=income (manifest.webmanifest).
const shortcutEntries = { expense: "expense+receipt", income: "income" };
const shortcutWanted = () => shortcutEntries[new URLSearchParams(location.search).get("record")];
function takeShortcut() {
  const wanted = shortcutWanted();
  // An entry left open is dealt with first.
  if (!wanted || entryDialog.open) return;
  history.replaceState(history.state, "", location.pathname + location.hash);
  const [quickPage] = quickRecordChoices().find(([, k]) => k === wanted) || [];
  if (!quickPage) return void (notice.textContent = "Nothing can be recorded in this workspace.");
  quickRecord({ dataset: { quickPage, quickKind: wanted } });
}
const walletStages = [
  [
    "Before the event",
    [
      ["bar", "Add bar"],
      ["shift", "Add shift"],
      ["reserve", "Record available change"],
      ["plan", "Plan change per wallet"],
    ],
  ],
  [
    "During the event",
    [
      ["skim", "Collect cash"],
      ["count:Zwischenstand", "Record interim count"],
    ],
  ],
  ["At event close", [["return", "Return remaining cash"]]],
];
function walletButton(action, title) {
  return (
    '<button type="button" class="secondary" aria-haspopup="dialog" data-wallet-action="' +
    esc(action) +
    '">' +
    esc(title) +
    "</button>"
  );
}
// The entries that belong to a wallet alone and go with it: its counts,
// plans, reserves and change top-ups. Anything else naming it is a booking,
// which is moved or removed on its own first.
const walletOwnKinds = new Set(["count", "plan", "reserve", "supply"]);
function walletDependents(list, id) {
  const naming = list.filter((r) => r.ID !== id && [r.Data.Wallet, r.Data.Account, r.Data.To].includes(id));
  return {
    own: naming.filter((r) => walletOwnKinds.has(r.Kind)),
    other: naming.filter((r) => !walletOwnKinds.has(r.Kind)),
  };
}
function openWalletRemoval(trigger) {
  const wallets = rows().filter((r) => r.Kind === "wallet").sort((a, b) => byName(a.Data.Label, b.Data.Label));
  openEditor(trigger, "Remove wallet",
    "<p>The wallet leaves this event together with its counts and change top-ups. Bookings on the wallet are moved or deleted first. The removal and its reason are recorded in the audit trail.</p>" +
    form("wallet-remove",
      select("Wallet", "Wallet", [["", "Choose an option"], ...wallets.map((w) => [w.ID, w.Data.Label, true])]) +
      '<div class="wallet-remove-scope"></div>' +
      field("Reason", "Reason", "text", true),
      "Remove wallet", button("cancel", "Cancel", true)));
  const f = entryDialog.querySelector("form"), scope = f.querySelector(".wallet-remove-scope");
  f.elements.Wallet.addEventListener("change", () => {
    const id = f.elements.Wallet.value;
    if (!id) return scope.replaceChildren();
    const { own: mine, other } = walletDependents(rows(), id);
    scope.innerHTML = other.length
      ? '<p class="entry-error">Move or delete these bookings first:</p><ul>' +
        other.map((r) => "<li>" + esc(types[r.Kind] || r.Kind) + " · " + own(r.Data.Label || "") + " · " + esc(dat(r.Data.Date)) + (r.Data.Amount == null ? "" : " · " + esc(eur(r.Data.Amount))) + "</li>").join("") + "</ul>"
      : mine.length
        ? "<p>Removed with it:</p><ul>" + mine.map((r) => "<li>" + esc(types[r.Kind] || r.Kind) + " · " + esc(dat(r.Data.Date)) + (r.Data.Amount == null ? "" : " · " + esc(eur(r.Data.Amount))) + "</li>").join("") + "</ul>"
        : "";
  });
  f.addEventListener("submit", (event) => {
    event.preventDefault();
    event.stopPropagation();
    action(async () => {
      const values = Object.fromEntries(new FormData(f));
      const reason = String(values.Reason || "").trim();
      const wallet = rows().find((r) => r.ID === values.Wallet && r.Kind === "wallet");
      if (!wallet) throw Error("Choose a wallet.");
      if (reason.length < 3) throw Error("Enter a reason.");
      const { own: mine, other } = walletDependents(rows(), wallet.ID);
      if (other.length) throw Error("Move or delete the bookings on this wallet first.");
      if (!(await confirmStep("Remove this wallet?",
        "<p><strong>" + own(wallet.Data.Label) + "</strong></p>" +
          "<p>" + (mine.length ? "Removing cannot be undone. Its counts, plans and change top-ups go with it. The reason is recorded in the audit trail." : "Removing cannot be undone. The reason is recorded in the audit trail.") + "</p>",
        "Remove wallet"))) return;
      // The wallet and its own entries go in one request: all or nothing.
      await api("events/entries", {
        Event: s.event.ID, Target: wallet.ID, Revision: wallet.Revision,
        Action: "remove", Destination: "", Reason: reason, Request: crypto.randomUUID(),
        ...goingAlong(mine),
      });
      await sync();
      show();
      closeEditor();
      confirmDone(verbatim(wallet.Data.Label) + " was removed.");
    });
  });
}
function walletActions() {
  return (
    '<section class="wallet-menu" aria-label="Manage wallets"><div class="actions">' +
    walletButton("wallet", "Add wallet") +
    (!offlineEnabled ? '<button type="button" class="secondary" data-act="pickWallets" aria-haspopup="dialog">Add from wallet list</button>' : "") +
    walletButton("count:Anfang", "Count opening balance") +
    walletButton("supply", "Add change") +
    walletButton("count:Ende", "Count closing balance") +
    (!offlineEnabled && !s.event.General ? '<button type="button" class="secondary" data-act="bulkWallets" aria-haspopup="dialog">Bulk wallet entry</button>' : "") +
    (!offlineEnabled && !s.event.General && keepsBooks(s.role) && rows().some((r) => r.Kind === "wallet")
      ? '<button type="button" class="secondary" data-act="removeWallet" aria-haspopup="dialog">Remove wallet</button>'
      : "") +
    '</div><details class="wallet-more"' +
    (article.querySelector(".wallet-more[open]") ? " open" : "") +
    '><summary>More actions</summary><div class="wallet-actions">' +
    walletStages
      .map(
        ([stage, actions]) =>
          "<div><h2>" +
          esc(stage) +
          "</h2>" +
          actions
            .map(([action, title]) => walletButton(action, title))
            .join("") +
          "</div>",
      )
      .join("") +
    "</div></details></section>"
  );
}
// The transactions in groups as the work comes: the four most frequent first
// (income, expense, donation, sponsorship) with the payment of a claim, then
// the rest of every day, at an event, and the rare cases last.
function bookingTypeSelector(kinds) {
  const sections = [
    ["Most frequent", ["income", "expense", "donation", "sponsorship", "payment"]],
    ["Everyday", ["transfer", "refund", "attachment"]],
    ["At events", ["card", "fee", "payout", "cashback", "presale", "deposit", "deposit-return", "supply", "skim", "return"]],
  ];
  sections.push(["Special cases", kinds.filter((k) => !sections.some(([, items]) => items.includes(k)))]);
  return label(
    "Transaction",
    '<select name="type">' +
      sections
        .map(([title, items]) => {
          const options = items
            .filter((k) => kinds.includes(k))
            .map((k) =>
              option(
                k,
                k === "sponsorship"
                  ? "Sponsorship receivable / invoice"
                  : types[k],
              ),
            )
            .join("");
          return options
            ? '<optgroup label="' + esc(title) + '">' + options + "</optgroup>"
            : "";
        })
        .join("") +
      "</select>",
  );
}
// The receipts kept for later: asked for with a button, the camera opens at once
// where there is one to hold over the paper, and where the browser lets it.
const holdsCamera = () => matchMedia("(pointer: coarse)").matches;
const collectTitle = () => (holdsCamera() ? "Photograph receipts" : "Add receipts for later");
function openCollecting(trigger) {
  openEditor(trigger, collectTitle(), collectFrame);
  collectReceipts(entryDialog, {
    box: receiptBox(), api, signedIn: () => logged, ask: confirmStep, leave: dismissEditor,
    book: (id) => action(() => bookReceipts(null, id), true), fits: receiptsFit, booked: receiptsBooked, attach: attachReceipt,
  });
  if (trigger && holdsCamera() && navigator.userActivation?.isActive) entryDialog.querySelector('[data-collect="photo"]').click();
}
// The booking each waiting receipt fits (receipt-match.js), of those that usually have a receipt, lack it and still take one.
function receiptsFit(receipts) {
  if (!writableWorkspace() || !receipts.some((r) => r.Printed && r.Amount)) return new Map();
  const all = rows(), known = new Set(all.map((r) => r.ID)), documented = documentedBookings(all);
  // One booked meanwhile gave its ID to the document it became.
  return numbered([...matches(receipts.filter((r) => !known.has(r.ID)), all.filter((r) => receiptKinds.get(r.Kind) && !r.Data.Retired && !documented.has(r.ID) && !approvedDay(r.Data.Date)))]);
}
// The booking of each one that is a document here by now, though the sheet has not heard of it: an answer was lost, or someone else booked it.
function receiptsBooked(receipts) {
  if (!s || !receipts.length) return new Map();
  const byID = new Map(rows().map((r) => [r.ID, r]));
  return numbered(receipts.map(({ ID }) => [ID, byID.get(byID.get(ID)?.Data.Reference)]).filter(([, row]) => row));
}
function numbered(found) {
  const numbers = found.length ? journalNumberOf() : new Map();
  return new Map(found.map(([id, row]) => [id, { row, number: numbers.get(row.ID) }]));
}
// Attaches one from the sheet, once no other action runs. mine: whether the account is still the one that asked for it.
async function attachReceipt(id, booking, mine) {
  let done = null;
  const attach = async () => {
    if (!mine()) throw Object.assign(Error("Your session has expired. Sign in again."), { status: 401 });
    // The answer to an earlier try may have been lost: then the server says first what became of it.
    if (unconfirmedWrites.has(s.event.ID)) await sync();
    const there = rows().find((r) => r.ID === id);
    if (there?.Data.Reference === booking) return;
    if (there) throw Error("This receipt is no longer waiting: someone booked or removed it.");
    if (!rows().some((r) => r.ID === booking && !r.Data.Retired)) throw Error("This entry is no longer available.");
    await queue("attachment", { ...asItsBooking(booking), Reference: booking }, id);
  };
  while (!done) {
    await action(async () => (done = await attach().then(() => ({}), (error) => ({ error }))));
    if (!done) await new Promise((next) => setTimeout(next, 100));
  }
  if (done.error) throw done.error;
  showBehind();
}
// Whether a booking is one that usually has a receipt and still takes one, and whether it lacks it: then it can be asked for
// with a link, or replaced.
const takesReceipt = (row) => receiptKinds.get(row.Kind) && !row.Data.Retired && !approvedDay(row.Data.Date);
const lacksReceipt = (row, list) => takesReceipt(row) && !documentedBookings(list).has(row.ID);
const receiptAskable = (row, list) => s.receiptLinks && lacksReceipt(row, list);
const cameReceipts = () => s.receiptRequests.filter((q) => q.Came);
// What is said of the receipts that wait before the workspace is closed.
const receiptsNote = () => waitingReceiptsNote(s.waitingReceipts, cameReceipts().filter((q) => q.Event === s.event.ID).length);
// How that stands, in the details of its booking.
function showReceiptRequest(row, asked) {
  const host = entryDialog.querySelector(".receipt-request"), { user } = onlineUser;
  return showRequest(host, {
    booking: { Event: s.event.ID, Booking: row.ID }, asked, attach: attachButton(row, holdsCamera() ? "Photograph it yourself" : undefined),
    api, action, confirm: confirmStep, load: waitingFile,
    accept: (id) => attachReceipt(id, row.ID, () => logged && onlineUser?.user === user),
    refresh: () => sync().catch(() => {}),
    async again(said = "", read = true) {
      if (read) await sync();
      if (detailsAgain(row, host, said)) entryDialog.querySelector(".receipt-request h4, .booking-documents a")?.focus();
    },
  });
}
// Shows the details of a booking as they are now, unless whoever asked for it has left them: then they hold its host no more.
function detailsAgain(row, host, said) {
  show();
  if (!host.isConnected) return false;
  if (!rows().some((r) => r.ID === row.ID)) {
    closeEditor();
    throw Error("This entry is no longer available.");
  }
  // With its receipt it may have left a filtered list, so its line there does not count.
  inspectBooking(entryTrigger);
  entryDialog.querySelector(".entry-status").textContent = said;
  return true;
}
// Whether a substitute receipt stands in for the one of a booking, and what is on it. Whom an outlay was paid to is not
// known: its contact is who paid.
const standsIn = (row) => row.Own?.Proof === "own";
const sheetOf = (row, list) => ({
  number: journalNumberOf(list).get(row.ID), organization: list.find((r) => r.Kind === "organization")?.Data.Label || "", amount: eur(row.Data.Amount), date: row.Data.Date,
  payee: row.Kind === "outlay" ? "" : partnerNames(list)(row), purpose: row.Data.Label || "", reason: row.Own?.Reason || "",
});
// What stands in for its receipt, or how to get there, in the details of a booking. It is there only after them.
let standShown = null;
async function showStandIn(row, list, may) {
  const host = entryDialog.querySelector(".own-receipt");
  try {
    const { showOwnReceipt } = await onDemand("own-receipt");
    showOwnReceipt(host, {
      booking: { Event: s.event.ID, Booking: row.ID }, stated: row.Own, sheet: sheetOf(row, list), may, filed: documentedBookings(list).get(row.ID) === "file",
      api, action, confirm: confirmStep, print: () => printOwnReceipt(row),
      async again(said = "") {
        await sync();
        if (!detailsAgain(row, host, said)) return;
        await standShown;
        entryDialog.querySelector(".own-receipt h4, .own-receipt button, .booking-documents a")?.focus({ preventScroll: true });
      },
    });
  } catch (error) {
    host.innerHTML = '<p class="muted">' + esc(error.message) + "</p>";
  }
}
async function printOwnReceipt(row) {
  const language = interfaceLanguage(), say = (text) => translatedIn(language, text), tab = pdfTab(say("The PDF is being created…"));
  try {
    const { ownReceipt } = await import("./export.js"), sheet = sheetOf(row, rows());
    tab.show(ownReceipt(sheet, language), [say("Substitute receipt"), sheet.number].filter(Boolean).join(" ") + ".pdf");
  } finally {
    tab.drop();
  }
}
// Opens a booking where something waits, in whichever workspace. gone: what is said where nothing does any more.
async function openWaiting(first, gone) {
  if (!first) {
    show();
    throw Error(gone);
  }
  const known = (spaces) => spaces.find((e) => e.ID === first.Event), space = known(allSpaces) || known((allSpaces = await api("events")));
  await enterWorkspace(first.Event, space?.Year, first.Booking);
  showBooking(first.Booking);
}
// The booking whose receipt came first of those that were asked for.
async function openRequested() {
  await sync();
  await openWaiting(cameReceipts()[0], "This receipt is no longer waiting: someone booked or removed it.");
  entryDialog.querySelector(".receipt-request h4")?.focus();
}
// What auditors ask about the bookings (server/booking_questions.go): the messages of one, and the bookings where the last
// one waits for this account.
const audits = () => s?.role === "Audit";
const messagesOf = (row) => (Object.hasOwn(s.questions, row.ID) ? s.questions[row.ID] : []);
const askedBookings = () => (audits() ? unreadAnswers(onlineUser.user, s.asked) : s.asked);
const askedHere = () => askedLine(askedBookings(), audits());
const answerRead = (row) => {
  const last = messagesOf(row).at(-1);
  if (audits() && last?.Answer) answerShown(onlineUser.user, s.asked, last.ID);
};
let talkShown = null;
async function showTalk(row) {
  const host = entryDialog.querySelector(".booking-questions"), here = (q) => q.Event === s.event.ID && q.Booking === row.ID;
  try {
    const { showQuestions } = await onDemand("booking-questions");
    // Closed meanwhile, its messages were not read.
    if (!host.isConnected) return;
    showQuestions(host, {
      booking: { Event: s.event.ID, Booking: row.ID }, messages: messagesOf(row), audits: audits(), more: askedBookings().filter((q) => !here(q)).length, api, action,
      async again(said = "") {
        await sync();
        if (!detailsAgain(row, host, said)) return;
        await talkShown;
        entryDialog.querySelector(".booking-questions h3")?.focus({ preventScroll: true });
      },
    });
    answerRead(row);
  } catch (error) {
    host.innerHTML = '<p class="muted">' + esc(error.message) + "</p>";
  }
}
// The booking where the oldest message waits.
async function openAsked() {
  await sync();
  await openWaiting(askedBookings()[0], audits() ? "You have read every answer." : "No question of the auditors waits for an answer any more.");
  await talkShown;
  const title = entryDialog.querySelector(".booking-questions h3");
  title?.focus({ preventScroll: true });
  title?.scrollIntoView({ block: "start" });
}
// Attaches a receipt to a booking from its details.
function openAttaching(b) {
  const asked = b.closest(".receipt-request");
  openRecord(b);
  if (asked) openCamera();
}
// What brings this account's receipts to the server, with the sheet or without.
const receiptBox = () => receiptOutbox(onlineUser.user, { api, account: () => (logged ? onlineUser?.user : ""), changed: receiptsChanged });
// Those left on this device go out as soon as the page stands there.
function sendLeftReceipts() {
  if (!offlineEnabled && logged && onlineUser && keepsBooks(onlineUser.role)) void receiptBox().start();
}
// What the overview says of those only this device has.
function unsentReceipts() {
  const n = !offlineEnabled && onlineUser ? receiptBox().stuck() : 0;
  return n ? stuckText(n) : "";
}
function receiptsChanged({ waiting = s?.waitingReceipts, read = s?.readReceipts, sent = 0 }) {
  if (!s || !onlineUser) return;
  const box = receiptBox(), unsent = unsentReceipts(), same = waiting === s.waitingReceipts && read === s.readReceipts && unsent === box.told;
  [s.waitingReceipts, s.readReceipts, box.told] = [waiting, read, unsent];
  if (!same && (box.shown || !entryDialog.open) && (onOverview() || isBookingList())) showBehind();
  if (sent && !entryDialog.open && !notice.textContent) confirmDone(sentText(sent));
}
// What only this device has goes with a sign-out: it is sent first where that works, and otherwise asked about.
async function receiptsLeave() {
  const box = receiptBox(), n = await box.left(), asks = ({ title, body, act }) => confirmStep(title, body, act, null);
  if (n && !(await asks(signOutQuestion(n)))) return false;
  if ((await box.forget()) || (await asks(signOutLeaves()))) return true;
  sendLeftReceipts();
  return false;
}
// The receipts waiting now, from the one asked for, or none.
async function waitingRun(id = "") {
  const list = await api("waiting-receipts"), at = id ? list.findIndex((r) => r.ID === id) : 0;
  ({ waiting: s.waitingReceipts, read: s.readReceipts } = countWaiting(list));
  return list[at] ? { list, at, files: shelf(waitingFile, (r) => r.ID) } : null;
}
async function waitingFile({ ID, Name }) {
  const file = await storedFile("/api/waiting-receipts/file?" + new URLSearchParams({ id: ID }));
  return { file, name: evidenceName(Name, file.type) };
}
async function bookReceipts(trigger, id = "") {
  canWrite();
  const run = await waitingRun(id);
  closeEditor();
  toBookings();
  show();
  if (!run) return void (notice.textContent = id ? "This receipt is no longer waiting: someone booked or removed it." : "No receipt is waiting for its booking.");
  bookReceipt(trigger, run);
}
// One of them, beside a new booking that starts from its note, and from the day and the amount in its code or the day it was taken.
function bookReceipt(trigger, run) {
  const receipt = receiptInHand(run), taken = today(new Date(receipt.At));
  kind = "expense";
  openRecord((trigger?.isConnected && trigger) || article.querySelector('[data-act="bookReceipts"], [data-act="focusEntry"]'), null, null, run);
  const form = entryDialog.querySelector("#record");
  if (!form) return;
  const { Label, Date: day } = form.elements;
  if (takesDay(day, taken)) day.value = taken;
  fillFromCode(form, receipt);
  if (receipt.Note) Label.value = receipt.Note;
  recordBaseline = recordValues(form);
  // On a phone the receipt is what to look at first, without the keyboard over it.
  if (phoneScreen.matches) entryDialog.querySelector("#entry-title").focus();
  else Label.select();
}
// Goes on to the one after it; past the last one the page says what is left.
function nextReceipt(run) {
  closeEditor();
  if (run.at + 1 < run.list.length) return bookReceipt(null, { ...run, at: run.at + 1 });
  show();
  confirmDone(s.waitingReceipts ? (s.waitingReceipts === 1 ? "1 receipt is still waiting for its booking." : s.waitingReceipts + " receipts are still waiting for their booking.") : "All receipts are booked.");
}
async function laterReceipt() {
  const run = receiptRun;
  if (recordChanged() && !(await confirmStep("Leave this receipt for later?", "<p>It keeps waiting. What you typed for its booking is not kept.</p>", "Leave for later"))) return;
  nextReceipt(run);
}
// Whether the receipt belongs to one entered before or to a new booking, of the
// type and with the values it had when it was left.
function chooseReceiptType(chosen, field) {
  const type = entryDialog.querySelector("[name=type]");
  if (kind !== "attachment") receiptRun.type = kind;
  type.value = chosen;
  type.dispatchEvent(new Event("change", { bubbles: true }));
  entryDialog.querySelector(field)?.focus();
}
// A receipt given to a booking is named and dated like it.
function asItsBooking(id) {
  const booking = rows().find((r) => r.ID === id)?.Data;
  return { Label: booking?.Label, Date: booking?.Date || today() };
}
// Beside its form, the booking a receipt fits gets it as if it had been chosen in the list and saved: a lost answer and a
// refusal are dealt with there.
entryDialog.addEventListener("click", (e) => {
  const booking = e.target.closest("[data-attach-to]")?.dataset.attachTo;
  if (!booking || busy || !receiptRun) return;
  if (kind !== "attachment") chooseReceiptType("attachment", "[data-pick-search]");
  const form = entryDialog.querySelector("#record");
  form.querySelector('[name="Reference"][value="' + CSS.escape(booking) + '"]').checked = true;
  form.requestSubmit(form.querySelector(".actions button"));
});
const moreActs = new Map([
  ["collectReceipts", openCollecting],
  ["bookReceipts", (b) => bookReceipts(b)],
  ["requestedReceipt", openRequested],
  ["askedBooking", openAsked],
  ["laterReceipt", laterReceipt],
  ["receiptToBooking", () => chooseReceiptType("attachment", "[data-pick-search]")],
  ["newForReceipt", () => chooseReceiptType(receiptRun.type || "expense", "#record [name=Label]")],
  ["bookFigures", openBookFigures],
  ["checkBooks", checkBooksAgain],
  ["donationReport", (b) => openDonationReport(b.dataset.period)],
  ["earmarked", openEarmarked],
  ["helpAccount", helpAccount],
  ["knowAttempts", knowAttempts],
  ["confirmLogin", () => confirmLogin()],
  ["loginPasskey", () => confirmLoginBy("passkey")],
  ["loginCode", () => confirmLoginBy("code")],
  ["loginRecovery", () => confirmLoginBy("recovery")],
  ["passkeyLogin", signInByFinger],
  ["passwordLogin", askPassword],
  ["setUpFinger", setUpFinger],
  ["declineFinger", () => {
    answerFinger({});
    noticeAnswered("All right. You can set it up later under “Account and security”.");
  }],
]);
document.addEventListener("click", (e) => {
  const b = e.target.closest?.("[data-act]"), act = moreActs.get(b?.dataset.act);
  if (act) action(async () => act(b));
});
// Its booking's form keeps the right side of the dialog, or what is below the receipt.
function showReceiptInHand(run) {
  const [head, ...rest] = entryDialog.children, sides = document.createElement("div"), title = head.querySelector("h2");
  sides.className = "receipt-sides";
  sides.innerHTML = '<div class="receipt-pages"></div><div class="receipt-form"></div>';
  sides.lastElementChild.append(...rest);
  head.after(sides);
  title.tabIndex = -1;
  title.insertAdjacentHTML("afterend", '<p class="check-count">' + esc("Receipt " + (run.at + 1) + " of " + run.list.length) + "</p>");
  entryDialog.classList.add("receipt-booking");
  const now = receiptInHand(run), then = run.list[run.at + 1], fit = receiptsFit(run.list).get(now.ID);
  if (fit)
    sides.lastElementChild.insertAdjacentHTML("afterbegin", '<div class="receipt-match">' + matchText(fit) + '<button type="button" data-attach-to="' + esc(fit.row.ID) + '">Attach receipt</button></div>');
  receiptRun = { ...run, place: receiptPlace(sides.firstElementChild) };
  run.files.keepOnly(now, then);
  void receiptRun.place.show(run.files.take(now)).then(() => then && receiptInHand() === now && run.files.take(then).catch(() => {}));
}
// item: the entry to correct. copy: a booking whose text, amount and parties
// a new booking takes over. run: the waiting receipts it is entered from.
function openRecord(trigger, item = null, copy = null, run = null) {
  canWrite();
  const kinds = item ? correctableKinds() : editableKinds().filter((k) => !run || k === "attachment" || receiptKinds.has(k));
  if (!kinds.length || (item && !kinds.includes(item.Kind)) || (copy && !kinds.includes(copy.Kind))) return;
  edit = item;
  const [walletKind, countPhase] = (trigger?.dataset.walletAction || "").split(
    ":",
  );
  if (walletKind && (page !== "Geldtaschen" || !kinds.includes(walletKind)))
    return;
  // A receipt attached from a booking's details belongs to that booking.
  const attachTo = !item && kinds.includes("attachment") ? rows().find((r) => r.ID === trigger?.dataset.attachTo) : null;
  if (attachTo) {
    kind = "attachment";
    // Focus goes back to the booking in the list, as the details close.
    trigger = article.querySelector('[data-booking-detail="' + CSS.escape(attachTo.ID) + '"]') || trigger;
  }
  // So it does from a document corrected there.
  if (item?.Kind === "attachment" && entryDialog.contains(trigger))
    trigger = article.querySelector('[data-booking-detail="' + CSS.escape(item.Data.Reference || "") + '"]') || trigger;
  kind = item?.Kind || copy?.Kind || walletKind || (kinds.includes(kind) ? kind : kinds[0]);
  // On the closing page a new entry starts with what still blocks the
  // closing: the opening balance, then the actual balance.
  if (!item && !walletKind && page === "Perioden" && trigger?.dataset.act === "focusEntry") {
    const missing = ["opening", "actual"].find((k) => kinds.includes(k) && !rows().some((r) => r.Kind === k));
    kind = missing || kinds[0];
  }
  const selector =
    !attachTo && kinds.length > 1 && page !== "Geldtaschen"
      ? !offlineEnabled && (isBookingList() || page === "Kontoauszug")
        ? bookingTypeSelector(kinds)
        : select(
            "type",
            "Transaction",
            kinds.map((k) => [k, types[k]]),
          )
      : "";
  openEditor(
    trigger,
    item
      ? types[kind] + " correct"
      : attachTo
        ? "Attach receipt"
        : walletKind
          ? trigger.dataset.title || sourceText(trigger)
          : run
            ? "Book receipts"
            : entryLabel(page),
    recordForm(countPhase, run),
    (offlineEnabled || undatedKinds.has(kind)
      ? ""
      : // A price is no booking: it belongs to the workspace it is entered in.
        '<p class="booking-target">' + (kind === "price" ? "Workspace" : "Booking destination") + " <strong>" +
        esc(workspaceLabel()) +
        "</strong></p>") + selector,
  );
  if (!offlineEnabled) entryDialog.dataset.recordWorkspace = s.event.ID;
  if (run) showReceiptInHand(run);
  const type = entryDialog.querySelector("[name=type]");
  if (type) {
    type.value = kind;
    type.disabled = !!item;
  }
  const record = entryDialog.querySelector("#record");
  if (item) fillRecord(record);
  if (attachTo) {
    setField(record, "Reference", attachTo.ID);
    if (record.elements.Label && !record.elements.Label.value) record.elements.Label.value = attachTo.Data.Label || "";
    if (record.elements.Date && attachTo.Data.Date) record.elements.Date.value = attachTo.Data.Date;
    record.querySelector("[name=file]")?.focus();
  }
  if (record.elements.field_countMode) {
    const fields = record.elements;
    if (fields.field_countScope) {
      if (
        !item &&
        (!rows().some((r) => r.Kind === "wallet") ||
          poolCount(rows(), "Anfang") ||
          (countPhase === "Ende" && poolCount(rows(), "Ende")))
      )
        fields.field_countScope.value = "all";
      if (item)
        fields.field_countScope.value =
          item.Data.Fields?.countScope || "wallet";
      for (const opt of fields.field_countScope.options) {
        opt.disabled = item
          ? opt.value !== fields.field_countScope.value
          : overlapsCountScope(
              rows(),
              opt.value === "all",
              fields.Phase.value,
            ) ||
            (opt.value === "wallet" &&
              !rows().some((r) => r.Kind === "wallet"));
      }
      if (fields.field_countScope.selectedOptions[0]?.disabled)
        fields.field_countScope.value =
          [...fields.field_countScope.options].find((opt) => !opt.disabled)
            ?.value || "";
    }
    if (item)
      fields.field_countMode.value = item.Data.Pieces ? "pieces" : "amount";
    updateCountOptions(record);
  }
  if (!item && kind === "opening") prepareOpening(record);
  if (item && kind === "opening") carriedOpening(record, item.Data);
  if (!item) suggestDefaults(record);
  delete record.dataset.copiedContact;
  delete record.dataset.copied;
  if (copy) fillCopy(record, copy);
  markPriceApproval(record);
  // A count of the event's only wallet needs no choice, nor one opened from
  // the wallet itself.
  const walletChoice = record.elements.Wallet;
  if (!item && ["count", "plan", "supply"].includes(kind) && walletChoice instanceof HTMLSelectElement && !walletChoice.value) {
    const wallets = [...walletChoice.options].filter((o) => o.value && !o.disabled);
    const wallet = wallets.length === 1 ? wallets[0] : wallets.find((o) => o.value === trigger?.dataset.countWallet);
    if (wallet) {
      walletChoice.value = wallet.value;
      // The hints, such as the suggested opening float, follow the wallet.
      if (kind === "count") updateCountOptions(record);
    }
    if (trigger?.dataset.countWallet) focusAmount(record);
  }
  bindLineEditor(record);
  updateChoices(record);
  showPicked(record);
  showTransfer(record);
  followCounting(record);
  recordBaseline = recordValues(record);
}
// A wallet's step. From another page of the event, the wallets' page opens with it: the counting goes on there.
function openWalletStep(trigger) {
  if (page === "Geldtaschen") return openRecord(trigger);
  const { walletAction, countWallet } = trigger.dataset;
  page = "Geldtaschen";
  filter = "";
  edit = null;
  show();
  openRecord(article.querySelector('[data-wallet-action="' + CSS.escape(walletAction) + '"]' + (countWallet ? '[data-count-wallet="' + CSS.escape(countWallet) + '"]' : "")));
}
// The amount, or the first denomination of a count, in view on a phone too, where
// the form is longer than the screen; the German wording has settled a frame later.
const focusAmount = (form) => focusOn(form.elements.amount.disabled ? form.querySelector(".pieces input") : form.elements.amount);
function focusOn(field) {
  field.focus({ preventScroll: true });
  requestAnimationFrame(() => field.scrollIntoView({ block: "center" }));
}
// After the closing count of one wallet the next one's form follows, with the
// same day, status and way of counting. The last count shows the takings of all.
function followClosingCount({ wallet, ...values }, again) {
  const next = nextWallet(rows(), wallet);
  if (!next) {
    const summary = countSummary(rows());
    if (summary)
      openEditor(article.querySelector('[data-wallet-action="count:Ende"]'), "All wallets are counted",
        summary + '<div class="actions">' + button("cancel", "Close", true) + "</div>");
    return;
  }
  if (!again) return;
  openRecord(article.querySelector('[data-wallet-action="count:Ende"][data-count-wallet="' + CSS.escape(next.ID) + '"]'));
  const form = entryDialog.querySelector("#record");
  if (!form) return;
  for (const [name, value] of Object.entries(values)) form.elements[name].value = value;
  updateCountOptions(form);
  recordBaseline = recordValues(form);
  entryDialog.querySelector(".panel-head").insertAdjacentHTML("afterend", '<p class="note" role="status">' + icon("CircleCheck") + "<span>" + esc(savedCount(rows(), wallet)) + "</span></p>");
  focusAmount(form);
}
// The observed balance is confirmed again, dated no earlier than the last
// posting it has to cover, from what the closing counts found. One within an
// approved or recorded period stays with it: what followed gets its own.
function reconfirmActual(trigger) {
  const late = latePostings(rows(), s.event.Accounts);
  const observed = late[0]?.actual || untracedObservation(rows(), s.event.Accounts);
  if (!observed || !writableWorkspace()) return;
  const last = late
    .filter((l) => l.actual === observed)
    .map((l) => l.row.Data.Date)
    .sort()
    .at(-1);
  const day = last || s.event.Ends;
  const recorded = rows().filter((r) => r.Kind === "period").map((r) => ({ Starts: r.Data.Date, Ends: r.Data.To }));
  const separate = staysInPeriod(observed, day, [...(s.approved || []), ...recorded]);
  kind = "actual";
  openRecord(separate ? trigger : article.querySelector('[data-act="focusEntry"]'), separate ? null : observed);
  const form = entryDialog.querySelector("#record");
  if (!form) return;
  if (separate) {
    // An amount from the closing counts is already suggested.
    form.elements.Date.value = day;
    if (s.event.Accounts) form.elements.Account.value = observed.Data.Account;
    recordBaseline = recordValues(form);
    return;
  }
  if (last && last > form.elements.Date.value) form.elements.Date.value = last;
  const counted = s.event.Accounts ? null : closingCountTotal(rows());
  if (counted == null || counted === observed.Data.Amount) return;
  form.elements.amount.value = amountInput(counted);
  form.elements.amount.insertAdjacentHTML(
    "afterend",
    '<small class="field-hint">Prefilled from the closing counts; confirmed before: ' + esc(eur(observed.Data.Amount)) +
      ". Check it against the cash before saving.</small>",
  );
}
// The card providers this workspace has used, the most recent first.
function knownProviders() {
  const seen = recent(rows())
    .filter((r) => ["card", "fee", "payout", "cashback"].includes(r.Kind))
    .map((r) => r.Data.Fields?.provider?.trim())
    .filter(Boolean);
  return [...new Set(seen)];
}
const recent = (list) =>
  [...list].sort((a, b) =>
    (b.Data.Date || "").localeCompare(a.Data.Date || "") || (Number(b.Data.PostingOrder) || 0) - (Number(a.Data.PostingOrder) || 0));
// A new entry starts from what was entered last time: the card provider, else
// the organization's usual one, and the source change was last taken from.
// The date and payment method of the last new booking, offered again for the
// next one in the same workspace, as receipts are mostly entered by the day.
let lastBooking = null;
function rememberBooking(vals) {
  lastBooking = { workspace: s?.event.ID, date: vals.Date || "", method: vals.Method ?? null };
}
// Values carried over from the form before a change of type stay as entered.
function suggestDefaults(form, restored = new Set()) {
  const fields = form.elements;
  // Only an ordinary booking takes the last one's day; an opening balance or a count keeps its own.
  if (lastBooking && lastBooking.workspace === s?.event.ID && nextKinds.has(kind)) {
    const day = restored.has("Date") ? null : fields.Date;
    if (day?.type === "date" && lastBooking.date && (!day.min || lastBooking.date >= day.min) && (!day.max || lastBooking.date <= day.max))
      day.value = lastBooking.date;
    const method = restored.has("Method") ? null : fields.Method;
    if (method && lastBooking.method != null && [...method.options].some((o) => o.value === lastBooking.method))
      method.value = lastBooking.method;
  }
  if (fields.field_provider && !fields.field_provider.value)
    fields.field_provider.value =
      knownProviders()[0] || rows().find((r) => r.Kind === "organization")?.Data.Fields?.cardProvider || "";
  if (kind === "supply" && fields.Account?.type === "text" && !fields.Account.value)
    fields.Account.value = recent(rows()).find((r) => r.Kind === "supply" && r.Data.Account)?.Data.Account || "";
  if (kind === "actual") suggestActual(form);
}
// A new observed balance starts from what the closing counts found. It is a
// suggestion only: the person checks it against the cash and saves it.
function suggestActual(form) {
  const counted = s.event.Accounts ? null : closingCountTotal(rows());
  if (counted == null || !form.elements.amount || form.elements.amount.value) return;
  form.elements.amount.value = amountInput(counted);
  form.elements.amount.insertAdjacentHTML(
    "afterend",
    '<small class="field-hint">Prefilled from the closing counts. Check it against the cash before saving.</small>',
  );
}

// An account that still lacks the second step it needs is led to where it sets one up, and from there to this page.
let wantedPage = "";
async function finishRecordSignIn() {
  await onlineStart(await api("workplace"));
  page = destination;
  if (onlineUser.step) [wantedPage, page] = [page === "Konto und Sicherheit" ? "Übersicht" : page, "Konto und Sicherheit"];
  offerResume("<p>Your previous session ended while this tab had an entry open. Resume to check the server and review your draft.</p>");
  void lookForArrival();
  sendLeftReceipts();
}
// Offers an entry left open by an ended session or a reload of this tab.
function offerResume(text) {
  const draft = suspendedRecord;
  if (!draft || !onlineUser) return;
  if (draft.user !== onlineUser.user || draft.role !== onlineUser.role ||
      !allSpaces.some(space => space.ID === draft.workspace && !space.Closed)) {
    suspendedRecord = null;
    dropDraft();
    return;
  }
  openEditor(null, "Resume your unsaved entry?",
    text + '<div class="actions">' + button("resumeRecord", "Resume entry") + button("cancel", "Discard draft", true) + "</div>");
}

async function resumeRecord(files = []) {
  const draft = suspendedRecord;
  if (!draft || draft.user !== onlineUser?.user) return;
  donorAccess = draft.donorAccess && keepsBooks(onlineUser.role);
  try {
    await selectFiscalWorkspace(draft.year, draft.workspace);
  } catch (error) {
    donorAccess = false;
    throw error;
  }
  page = draft.page;
  if (!writableWorkspace() || !(draft.edited ? correctableKinds() : editableKinds()).includes(draft.kind)) {
    throw Error("This entry can no longer be edited in this workspace.");
  }
  const latest = draft.edited && rows().find(row => row.ID === draft.edited);
  if (draft.edited && !latest) {
    throw Error("The original entry is no longer available.");
  }
  const run = draft.waitingReceipt ? await waitingRun(draft.waitingReceipt) : null;
  closeEditor();
  show();
  kind = draft.kind;
  const trigger = draft.walletAction && article.querySelector('[data-wallet-action="' + CSS.escape(draft.walletAction) + '"]');
  await openRecord(trigger || article.querySelector('[data-act="focusEntry"]'), latest, null, run);
  const form = entryDialog.querySelector("#record");
  if (!form) return;
  lineEntry = draft.line;
  const compare = latest && draft.revision !== latest.Revision;
  if (compare) showCorrection(form, draft.baseline, draft.values);
  else restoreValues(form, draft.values);
  if (run) knowCode(form, receiptInHand(run));
  // What was held goes by itself: a receipt number typed before and the booking chosen since are both a Reference.
  if (!compare && draft.held) form.heldValues = draft.held;
  // A copied booking's contact went along unseen, and goes along again.
  if (!compare) carryContact(form, draft.copiedContact);
  // So does the supplier of the invoice chosen, with what it filled in.
  // Only while that invoice is still open and chosen again.
  const billKept = !!draft.values.get("field_bill") && form.elements.field_bill?.value === draft.values.get("field_bill");
  if (!compare && billKept && draft.billFilled) form.dataset.billFilled = draft.billFilled;
  // A payment keeps track of what its receivable filled in, even when that
  // receivable can no longer be chosen, so the next one replaces it.
  if (!compare && draft.claimFilled) form.dataset.claimFilled = draft.claimFilled;
  if (!compare && billKept && draft.billContact && !form.elements.namedItem("Contact")) form.dataset.billContact = draft.billContact;
  const billGone = !compare && !!draft.values.get("field_bill") && !billKept;
  // A shared receipt the document held comes back with it. One taken out of
  // the form does not, but still leaves the device with this document.
  const takenOut = draft.sharedChosen === false;
  const receipt = draft.sharedReceipt && !takenOut ? await heldReceipt(draft.sharedReceipt) : null;
  const fileInput = form.querySelector('[name="file"]');
  if (receipt && fileInput) {
    sharedFile = fileMark(receipt);
    putFiles(fileInput, [receipt]);
  }
  if (draft.sharedReceipt && (receipt || takenOut) && fileInput) entryDialog.dataset.sharedReceipt = draft.sharedReceipt;
  // Said again at every resumption until files are chosen.
  if (files.length && fileInput) putFiles(fileInput, files);
  else form.heldFiles = files;
  // Pages missing before the entry was closed are missing still.
  const filesGone = files.length ? (draft.filesGone === "pages" ? "pages" : "") : receipt && fileInput ? (draft.files > 1 || draft.filesGone === "pages" ? "pages" : "") : draft.file || draft.filesGone ? "all" : "";
  if (filesGone) form.dataset.filesGone = filesGone;
  // The field to choose them again is in view.
  if (filesGone || draft.attempt?.Trimmed) fileInput?.closest("details")?.setAttribute("open", "");
  bindLineEditor(form);
  showPicked(form);
  // The method, the account, the day and the amount are the ones the entry was left with.
  form.dataset.methodChosen = form.dataset.ibanTyped = form.dataset.dayTyped = form.dataset.amountTyped = "true";
  showTransfer(form);
  if (form.elements.field_countMode) updateCountOptions(form);
  if (form.querySelector("#count-total")) showPieces(form);
  if (form.elements.withPieces) updateBookingPieces(form);
  updateChoices(form);
  if (form.elements.sourceWallet) updateChangeSource(form);
  recordAttempt = draft.attempt;
  // Drafts of older pages hold true for a reduced photo.
  photoReduced = !draft.attempt || !draft.photoReduced ? "" : draft.photoReduced === true ? "reduced" : String(draft.photoReduced);
  suspendedRecord = null;
  if (recordAttempt) {
    unconfirmedWrites.add(s.event.ID);
    lockRecordForm(form, true);
    // Kept again before the check, which may get no answer.
    keepDraft();
    await checkRecordSave();
  } else if (!compare) {
    entryDialog.querySelector(".entry-status").textContent =
      filesGone === "pages"
        ? "Draft restored. Review it before saving. Only the shared photo is still here: add the other pages again."
        : "Draft restored. Review it before saving." +
          (draft.waitingReceipt && !run ? " Its receipt is no longer waiting: someone booked or removed it." : filesGone ? " Select the attachment again." : "") +
          (billGone ? " The invoice this entry paid is no longer open: check the entry before saving." : "");
  }
}

function lockRecordForm(form, locked) {
  form.inert = locked;
  // A save that only lacks its file goes out as it was: nothing else changes.
  const fileOnly = !locked && !!recordAttempt?.Trimmed;
  for (const input of form.querySelectorAll("input:not([type=file]):not([name=fullPhoto]), select, textarea, button[type=button]:not([data-act=cancel], [data-page-up], [data-page-remove])")) input.inert = fileOnly;
  for (const save of form.querySelectorAll("button:not([type=button])")) save.disabled = locked;
  const type = entryDialog.querySelector("[name=type]");
  if (type) type.disabled = locked || fileOnly || !!edit;
  const openingMethod = entryDialog.querySelector(".opening-method");
  if (openingMethod) openingMethod.disabled = locked;
}

function showCorrection(form, baseline, proposed) {
  const status = entryDialog.querySelector(".entry-status");
  const differences = correctionDifferences(form, baseline, proposed);
  status.innerHTML = "<p>A newer version is open. Review your proposed changes and enter the corrections you still want to make.</p>" +
    (differences.length ? "<dl>" + differences.map(change =>
      "<dt>" + esc(change.caption) + "</dt><dd>Current: " + esc(change.saved) +
      " · Your draft: " + esc(change.proposed) + "</dd>").join("") + "</dl>" : "");
  status.scrollIntoView({block: "nearest"});
}

async function reviewLatestRecord() {
  const form = entryDialog.querySelector("#record");
  const target = edit?.ID, proposed = recordValues(form), baseline = recordBaseline;
  await sync();
  const latest = rows().find(row => row.ID === target);
  if (!latest || !writableWorkspace()) throw Error("This entry can no longer be edited.");
  recordAttempt = null;
  openRecord(entryTrigger, latest);
  showCorrection(entryDialog.querySelector("#record"), baseline, proposed);
}

// resend: a check BONFIRE makes by itself, moments after the save was asked
// for, sends an entry that did not arrive once more instead of asking.
async function checkRecordSave(retry = false, resend = false) {
  const since = awaitsServer;
  awaitsServer = 0;
  try {
    await settleRecord(retry, resend);
  } catch (error) {
    // Still open whether it is saved: the next answer is waited for as before.
    if (recordAttempt && !error.signedOut && !refusedEntry(error))
      awaitsServer = error.resent && !undecided(error) ? checkOnly
        // Asked for just now, it may go out again; one resumed may be old.
        : since || (error.resent ? Date.now() : checkOnly);
    throw error;
  }
}
async function settleRecord(retry, resend) {
  const body = recordAttempt, event = s.event.ID;
  if (!body || entryDialog.dataset.recordWorkspace !== event) throw Error("Reopen the original entry.");
  const path = "online?event=" + encodeURIComponent(event);
  if (retry) {
    // An explicit retry reuses the exact payload, operation ID and target.
    // The server's existing operation digest makes a late first response safe.
    try {
      await api(path, body);
    } catch (error) {
      if (refusedEntry(error)) {
        unconfirmedWrites.delete(event);
        recordAttempt = null;
        lockRecordForm(entryDialog.querySelector("#record"), false);
        keepDraft();
      }
      throw Object.assign(error, { resent: true });
    }
  } else {
    const receipt = await api(path, { CheckOperation: body.Ops[0].ID });
    if (receipt.applied !== true) {
      if (receipt.applied !== false) throw Error("The server could not verify this entry.");
      if (body.Trimmed) {
        // The file did not fit the tab's storage, and the first request may
        // still arrive: with its file chosen again, the entry goes out under
        // the same reference, so both are one save.
        lockRecordForm(entryDialog.querySelector("#record"), false);
        entryDialog.querySelector(".entry-error").textContent =
          "The server has not confirmed this entry yet. Choose its file again and save: it is sent under the same reference.";
        return;
      }
      if (resend) return settleRecord(true);
      const alert = entryDialog.querySelector(".entry-error");
      lockRecordForm(entryDialog.querySelector("#record"), true);
      alert.innerHTML = "The server has no confirmation for this submission. Retry the original entry once using the same reference." +
        button("retryRecord", "Retry original entry", true);
      return;
    }
  }
  const change = photoReduced;
  await sync();
  closeEditor();
  show();
  confirmDone(
    {
      reduced: "Saved. The server confirmed this entry. The photo was reduced; the reduced picture is the one archived.",
      joined: "Saved. The server confirmed this entry. The photos were stored as one PDF; that PDF is the one archived.",
      converted: "Saved. The server confirmed this entry. The picture was stored as a JPEG; that picture is the one archived.",
    }[change] || "Saved. The server confirmed this entry.",
  );
}
// A general cashbook kept in total mode starts from what its documented
// accounts hold: their recorded openings are offered as the total, which is
// saved only when the entry is saved. Nothing is derived on its own.
async function suggestOpeningTotal(fields) {
  const workspace = s.event;
  let balances;
  try {
    balances = await api("year-balances?year=" + encodeURIComponent(workspace.Year));
  } catch {
    return;
  }
  // Only the accounts that belong to this cashbook, as when carrying forward.
  const documented = (balances || []).filter((b) => b.Documented && b.Opening != null && b.Workspaces?.includes(workspace.ID));
  if (!documented.length || s?.event !== workspace || !fields.amount.isConnected || fields.amount.value) return;
  fields.amount.value = amountInput(documented.reduce((n, b) => n + b.Opening, 0));
  fields.amount.insertAdjacentHTML(
    "afterend",
    '<small class="hint">Sum of the opening balances recorded for the treasury accounts. Check it before saving.</small>',
  );
}
// A carried opening stays linked to the closing it came from until the form
// ends that link. Where those carried from the prior year no longer add up to
// its closing, or it was replaced, the form names what it shows now; a single
// opening takes that total over on request.
async function carriedOpening(record, data) {
  const source = data.Fields?.yearSource, amount = record.elements.amount;
  if (!(source || data.Fields?.previous) || !amount) return;
  amount.closest("label").insertAdjacentHTML(
    "afterend",
    '<div><label><input type="checkbox" name="field_unlinkClosing" value="ja"> ' +
      (source ? "Unlink from the prior-year closing" : "Unlink from the period closing") +
      '</label><small class="hint">The opening balance then no longer has to match it.</small></div>',
  );
  if (offlineEnabled || !source) return;
  let lines;
  try {
    lines = await api("manage", { Action: "year-carry", Target: source });
  } catch {
    return;
  }
  const carried = rows().filter((r) => r.Kind === "opening" && r.Data.Fields?.yearSource === source);
  const sum = (list) => list.reduce((n, v) => n + v, 0);
  const total = sum(lines.map((l) => l.Amount)), matches = total === sum(carried.map((r) => r.Data.Amount));
  if (!record.isConnected || (matches && lines[0]?.Stamp === data.Fields.yearStamp)) return;
  // This one stands for the whole closing unless it is one of several, carried
  // with it or of the same day, or that of one account beside others there.
  const several = rows().filter((r) => r.Kind === "opening" && (carried.includes(r) || r.Data.Date === data.Date)).length > 1;
  const whole = !several && (lines.length === 1 || !rows().some((r) => r.ID === data.Account));
  // One value of the sentence: its middle dots join no statements of their own.
  const now = whole ? eur(total) : verbatim(lines.map((l) => l.Label + " " + eur(l.Amount)).join(" · "));
  amount.insertAdjacentHTML(
    "afterend",
    '<small class="hint" role="status">' +
      esc(!lines.length
        ? "No confirmed prior-year closing balance at the moment."
        : matches
          ? "The carried opening balances match the new prior-year closing. Saving with a reason confirms this one."
          : "The prior-year closing now shows " + now + ".") +
      "</small>" +
      (lines.length && !matches && whole ? '<button type="button" class="secondary" data-prior-closing="' + total + '">Use this amount</button>' : ""),
  );
}
function usePriorClosing(b) {
  const { amount } = b.form.elements;
  amount.value = amountInput(Number(b.dataset.priorClosing));
  amount.dispatchEvent(new Event("input", { bubbles: true }));
  amount.focus();
}
// A new opening balance starts on the first day of its period, named in the
// interface language, and offers the carry-forward from the prior year
// wherever it is entered: on the overview and on the closing page.
function prepareOpening(record) {
  const period = onOverview() ? rows().find((r) => r.Kind === "period" && r.ID === overviewPeriod) : null;
  const fields = record.elements;
  if (!fields.Label || !fields.Date || !fields.amount) return;
  // The label is stored as written, so it takes the interface language.
  if (!fields.Label.value) fields.Label.value = translatedIn(interfaceLanguage(), "Opening balance");
  fields.Date.min = period?.Data.Date || s.event.Starts;
  fields.Date.max = period?.Data.To || s.event.Ends;
  fields.Date.value = fields.Date.min;
  if (!offlineEnabled && s.event.Year && fields.Date.min === s.event.Starts && !entryDialog.querySelector(".opening-method")) {
    addYearCarryChoice(record);
    if (s.event.General && !s.event.Accounts) suggestOpeningTotal(fields);
  }
  fields.amount.focus();
}
function addYearCarryChoice(manual) {
  manual.insertAdjacentHTML(
    "beforebegin",
    '<fieldset class="opening-method"><legend>Opening balance</legend>' +
      '<label><input type="radio" name="openingMethod" value="manual" checked> Enter manually</label>' +
      '<label><input type="radio" name="openingMethod" value="prior"> Carry forward from prior year</label></fieldset>',
  );
  const choice = manual.previousElementSibling;
  const preview = document.createElement("div");
  preview.className = "opening-carry";
  manual.after(preview);
  preview.hidden = true;
  const workspace = s.event;
  let sources;
  choice.addEventListener("change", async () => {
    const prior = choice.querySelector(":checked").value === "prior";
    manual.hidden = prior;
    preview.hidden = !prior;
    if (!prior || sources || preview.getAttribute("aria-busy") === "true")
      return;
    preview.setAttribute("aria-busy", "true");
    preview.textContent = "Loading prior closing balance…";
    try {
      // A general cashbook kept in total mode carries its documented accounts' openings in the same step.
      const documenting = workspace.General && !workspace.Accounts && workspace.Year;
      const [found, balances] = await Promise.all([
        api("manage", { Action: "year-carry" }),
        documenting
          ? api("year-balances?year=" + encodeURIComponent(workspace.Year))
          : [],
      ]);
      sources = found;
      const known = balances.filter(
        (b) =>
          b.Documented &&
          b.Workspaces?.includes(workspace.ID) &&
          b.PriorActual != null,
      );
      const documented = known.filter((b) => b.Opening == null);
      const kept = known.filter((b) => b.Opening != null);
      if (!preview.isConnected) return;
      if (!sources.length) {
        preview.textContent =
          "There is no confirmed closing balance for this workspace in the previous fiscal year. Enter the opening balance manually.";
        return;
      }
      const sourceOptions = new Map(
        sources.map((l) => [l.Source, l.Name + " · " + l.Year]),
      );
      preview.innerHTML =
        select("source", "Source in prior year", [
          ["", "Select an option"],
          ...[...sourceOptions].map(([id, text]) => [id, text, true]),
        ]) + '<div class="year-carry-preview"></div>';
      const picker = preview.querySelector("select");
      if (workspace.General && sourceOptions.size === 1)
        picker.value = sources[0].Source;
      const targetAccounts = workspace.Accounts
        ? choices(["account", "wallet"])
        : [];
      const render = () => {
        const lines = sources.filter((l) => l.Source === picker.value);
        const box = preview.querySelector(".year-carry-preview");
        if (!lines.length) {
          box.replaceChildren();
          return;
        }
        box.innerHTML =
          "<p>Confirmed closing balance as of " +
          dat(lines[0].End) +
          " · <strong>" +
          eur(lines.reduce((sum, l) => sum + l.Amount, 0)) +
          "</strong></p>" +
          form(
            "year-carry",
            '<input type="hidden" name="source" value="' +
              esc(picker.value) +
              '">' +
              '<input type="hidden" name="stamp" value="' +
              esc(lines[0].Stamp) +
              '">' +
              lines
                .map((l) =>
                  workspace.Accounts
                    ? select(
                        "account:" + l.Account,
                        verbatim(l.Label) + " · " + eur(l.Amount) + " → Destination account",
                        targetAccounts,
                      )
                    : lines.length > 1
                      ? "<p>" + own(l.Label) + " · " + eur(l.Amount) + "</p>"
                      : "",
                )
                .join("") +
              "<p>Opening balance as of " +
              dat(workspace.Starts) +
              "</p>" +
              (documented.length
                ? "<p>The documented accounts take their confirmed closing balance as their opening balance:</p><ul>" +
                  documented
                    .map((b) => "<li>" + own(b.Name) + " · " + eur(b.PriorActual) + "</li>")
                    .join("") +
                  "</ul>" +
                  // The server fills exactly the accounts listed here, or asks for a fresh look.
                  documented
                    .map((b) => '<input type="hidden" name="documented:' + esc(b.ID) + '" value="1">')
                    .join("")
                : "") +
              (kept.length
                ? "<p>These accounts already have an opening balance and keep it:</p><ul>" +
                  kept
                    .map((b) => "<li>" + own(b.Name) + " · " + eur(b.Opening) +
                      (b.Opening === b.PriorActual ? "" : " · <span>Prior-year closing balance: " + eur(b.PriorActual) + "</span>") + "</li>")
                    .join("") +
                  "</ul>" +
                  (kept.some((b) => b.Opening !== b.PriorActual)
                    ? '<p class="hint">The account reconciliation offers to replace them afterwards.</p>'
                    : "")
                : ""),
            "Carry forward opening balance",
            button("cancel", "Cancel", true),
          );
        for (const account of box.querySelectorAll("select"))
          account.required = true;
        if (workspace.Accounts && targetAccounts.length === 1) {
          box
            .querySelector("form")
            .replaceWith(
              document.createTextNode(
                "Create a destination account under Closing first.",
              ),
            );
        }
      };
      picker.addEventListener("change", render);
      render();
    } catch (err) {
      preview.textContent = err.message;
    } finally {
      preview.removeAttribute("aria-busy");
    }
  });
}
// The donations of a reporting period as the server reviews them, and the script that offers what their texts name.
let donorReview, donorCheck;
// What a general cashbook notes beside a donation: the donor of one whose fiscal year is closed, which stays as it was, or
// that it is not to be reported.
const donorLinkOf = (space, id) =>
  rows().find((r) => r.Kind === "donor-link" && r.Data.Reference === id && r.Data.Fields?.workspace === space);
// What the report on last year's donations still lacks, as the server counted it for this account, and the state of the
// books it was asked in. The overview of the general cashbook says so until the report is transmitted.
let donorsDue = { user: null, books: null, answer: null }, donorsAsked = 0;
const donorsDueNow = () => (donorsDue.user === onlineUser ? donorsDue.answer : null);
// On a phone a card of its own, on a computer a line of what is to be done.
const donorsDueHere = () => (donorsDueNow() && donorCheck ? donorCheck[shortOverview() ? "dueCard" : "dueTask"](donorsDueNow(), today()) : "");
async function fillDonorsDue() {
  // Its place is on the overview alone, where a workspace is open.
  if (offlineEnabled || !article.querySelector("#donors-due") || !keepsBooks(s.role) || (donorsDue.books === s && donorsDue.user === onlineUser)) return;
  const books = s, user = onlineUser, asked = ++donorsAsked;
  let answer;
  try {
    answer = await api("donation-reports/due");
    if (answer) donorCheck ??= await onDemand("donor-check");
  } catch {
    // Asked again when the overview is drawn next.
    return;
  }
  // An answer for a sign-in that has ended, or from before a later change, question or decision, is not this one's.
  if (user !== onlineUser || books !== s || asked !== donorsAsked) return;
  const before = donorsDueHere();
  donorsDue = { user, books, answer };
  const place = article.querySelector("#donors-due");
  if (place && before !== donorsDueHere()) joinToDo(place, donorsDueHere());
}
// The card leads to the cashbook and the period whose donors are to be checked, with the reporting data unlocked.
async function checkDonors() {
  const { Ledger, FiscalYear, Year } = donorsDue.answer;
  await enterWorkspace(Ledger, FiscalYear);
  await openDonationReport(Year);
}
async function openDonationReport(period) {
  page = "Spenden";
  edit = null;
  filter = "";
  journalFilters = {};
  await unlockDonorData();
  await loadDonorReview(period);
  show();
  window.scrollTo(0, 0);
  article.querySelector(".donor-box h3, #donorLoad button")?.focus();
}
async function loadDonorReview(period) {
  await sync();
  const preview = await donorRequest({ Action: "Vorschau", Period: period });
  const history = await donorRequest({ Action: "Verlauf", Period: period });
  const files = await donorRequest({ Action: "Dateien", Period: period });
  donorCheck ??= await onDemand("donor-check");
  donorReview = { device: s.device, period, preview, history, files, report: crypto.randomUUID() };
}
// A donation of the review as it is known here: from its entry in this workspace, else as the server describes it. way:
// how its donor can be named, by correcting it ("own"), or beside it in this open general cashbook. notes: whether this
// cashbook can note that it is not to be reported. fixed: it lies in an approved period. income: it is booked as one.
function donorCase(x) {
  const { Vorgang: id, ArbeitsbereichID: space } = x, info = donorReview.preview.details?.find((d) => d.Vorgang === id && d.ArbeitsbereichID === space) || x;
  const row = space === s.event.ID ? rows().find((r) => r.ID === id) : undefined, link = donorLinkOf(space, id), notes = !!s.event.General && writableWorkspace();
  const day = row?.Data.Date || info.Datum, fixed = !!row && approvedDay(day);
  const contact = x.Kontakt || row?.Data.Contact || link?.Data.Contact;
  return {
    id, space, row, link, notes, day, fixed, note: info.Vermerk, income: row ? row.Kind === "income" : !!info.Einnahme,
    text: row?.Data.Label ?? info.Bezeichnung ?? link?.Data.Fields?.text ?? "", amount: row?.Data.Amount ?? info.BetragCent, revision: row?.Revision ?? info.Revision,
    where: row || info.Kassenbuch ? "" : allSpaces.find((e) => e.ID === space)?.Name || "",
    contact: rows().find((r) => r.Kind === "contact" && r.ID === contact),
    way: row ? (editableKinds().includes("donation") && !fixed ? "own" : "") : notes && (info.Abgeschlossen ?? !!link) ? "beside" : "",
  };
}
function donorCaseOf(b) {
  if (donorReview?.device !== s.device) throw Error("Reload review status.");
  const { donor: id, donorSpace: space } = b.closest("[data-donor]").dataset, { Spenden, Ausgeschlossen } = donorReview.preview.daten;
  return donorCase([...Ausgeschlossen, ...Spenden].find((x) => x.Vorgang === id && x.ArbeitsbereichID === space));
}
// The contact that takes a donor's details: the one linked to the donation, where it is this person's and lacks them, one the
// directory or this same save already has, or a new one. What has to be saved for it is added to made.
function donorsContact(c, person, reason, made) {
  const list = [...made.map(([, Data, ID]) => ({ ID, Data })), ...rows().filter((r) => r.Kind === "contact" && !made.some(([, , id]) => id === r.ID))];
  const linked = list.find((r) => r.ID === c.contact?.ID && !r.Data.Retired), birth = linked?.Data.Fields?.birth;
  if (linked && donorCheck.isPerson(linked.Data, person) && (!birth || birth === person.birth)) {
    if (birth !== person.birth || !linked.Data.Fields?.given || !linked.Data.Fields?.family)
      made.push(["contact", { ...linked.Data, Fields: { ...linked.Data.Fields, ...person }, Note: noted(reason, linked.Data.Note) }, linked.ID, linked.Revision]);
    return linked.ID;
  }
  const { id, add } = personContact(person, c.day, list);
  made.push(...add);
  return id;
}
// A correction's reason, before what the note said until then.
const noted = (reason, former) => (!former || former === reason ? reason : former.startsWith(reason + " · ") ? former : reason + " · " + former);
// A reason the page gives itself is stored in the interface language.
const stated = (text) => translatedIn(interfaceLanguage(), text);
async function donorEntry(c, contact, reason) {
  if (c.way !== "own") return donorNote(c, { Contact: contact, Note: reason });
  const data = { ...c.row.Data, Contact: contact, Note: noted(reason, c.row.Data.Note) };
  // An income called a donation stays an income.
  if (c.row.Kind === "donation") data.Status = "Offen";
  // Where it stands among the bookings is the server's to say.
  delete data.PostingOrder;
  delete data.BalanceOrder;
  return [c.row.Kind, data, c.id, c.row.Revision];
}
// Its label names no donation: a reader without donor access sees it.
const donorNote = async (c, data) =>
  ["donor-link", { Date: entryDay(), Label: "Donor assignment", Reference: c.id, Fields: { workspace: c.space, revision: String(c.revision), text: c.text }, ...data },
    c.link?.ID || (await countID("donor-link", c.space, c.id)), c.link?.Revision || 0];
// Whether a day lies in an approved period, whose entries stay as they are.
const approvedDay = (day) => (s.approved || []).some((p) => day >= p.Starts && day <= p.Ends);
// The day of what is noted now: today, or the nearest day of the fiscal year outside its approved periods.
function entryDay() {
  const { Starts, Ends } = fiscalYear() || s.event, now = today(), nearest = now > Ends ? Ends : now < Starts ? Starts : now, approved = s.approved || [];
  let day = nearest;
  for (const p of approved) if (day >= p.Starts && day <= p.Ends) day = laterDay(p.Ends, 1);
  if (day <= Ends) return day;
  day = nearest;
  for (const p of [...approved].reverse()) if (day >= p.Starts && day <= p.Ends) day = laterDay(p.Starts, -1);
  return day >= Starts ? day : nearest;
}
// Saved, the review is read again. One that cannot be read now is closed and says so, so neither its old donors nor a second
// entry come from it. The next donation takes the place of the one settled, and the focus.
async function donorsSaved(entries, done, at = 0) {
  await queueBatch(entries);
  if (entryDialog.open) closeEditor();
  const stale = !(await rereadDonors());
  show();
  if (stale) throw Error("The donors are saved. Load the review again to see them.");
  confirmDone(done);
  const open = article.querySelectorAll(".donor-open > li");
  (open[Math.min(at, open.length - 1)]?.querySelector("button") || article.querySelector(".donor-box h3, #donorLoad button"))?.focus({ preventScroll: true });
}
async function rereadDonors() {
  const preview = await donorRequest({ Action: "Vorschau", Period: donorReview.period }).catch(() => null);
  if (preview) donorReview.preview = preview;
  else donorReview = null;
  return !!preview;
}
async function takeOverDonors(list) {
  if (donorReview?.device !== s.device) throw Error("Reload review status.");
  const reason = stated("Donor taken over from the description"), contacts = [], donors = [];
  for (const [key, { off, ...person }] of donorCheck.typedIn(list)) {
    if (off) continue;
    const c = donorCaseOf(list.querySelector('tr[data-donor="' + CSS.escape(key.slice(key.indexOf("|") + 1)) + '"][data-donor-space="' + CSS.escape(key.slice(0, key.indexOf("|"))) + '"]'));
    donors.push(await donorEntry(c, donorsContact(c, person, reason, contacts), reason));
  }
  await donorsSaved([...contacts, ...donors], donors.length === 1 ? "1 donor taken over." : donors.length + " donors taken over.");
}
const openDonorAt = (b) => [...article.querySelectorAll(".donor-open > li")].indexOf(b.closest("li"));
// Names the donor of one donation, or another one where it has one from here.
function openDonorDetails(b) {
  const c = donorCaseOf(b), again = !c.note && !!c.link?.Data.Contact && !b.closest(".donor-box"), at = openDonorAt(b);
  openEditor(b, again ? "Change donor" : "Add donor details", donorCheck.detailsForm(c, refs("Contact", "Donor from the contact directory", ["contact"], true, true), again));
  const f = entryDialog.querySelector("form");
  if (c.contact) f.elements.Contact.value = c.contact.ID;
  updateChoices(f);
  f.addEventListener("submit", (event) => {
    event.preventDefault();
    event.stopPropagation();
    action(async () => {
      const { donorMode: mode, Contact = "", given = "", family = "", birth = "", reason = "" } = Object.fromEntries(new FormData(f)), contacts = [];
      const why = again ? reason.trim() : stated("Donor's details added"), person = { given: given.trim(), family: family.trim(), birth };
      if (mode === "contact" ? !Contact : !person.given || !person.family) throw Error(mode === "contact" ? "Select a contact." : "Enter the donor's first name, last name and date of birth.");
      if ([...why].length < 3) throw Error("Enter a reason.");
      if ([...why].length > 500) throw Error("Keep the reason to 500 characters.");
      const donor = mode === "contact" ? Contact : donorsContact(c, person, why, contacts);
      await donorsSaved([...contacts, await donorEntry(c, donor, why)], "The donor's details are saved.", at);
    });
  });
}
function openDonorWithhold(b) {
  const c = donorCaseOf(b), at = openDonorAt(b);
  openEditor(b, "Not to be reported", donorCheck.withholdForm(c));
  const f = entryDialog.querySelector("form");
  updateChoices(f);
  f.addEventListener("submit", (event) => {
    event.preventDefault();
    event.stopPropagation();
    action(async () => {
      const { why, reason = "" } = Object.fromEntries(new FormData(f)), says = why === "other" ? reason.trim() : stated(why);
      if ([...says].length < 3) throw Error("Enter a reason.");
      if ([...says].length > 500) throw Error("Keep the reason to 500 characters.");
      await donorsSaved([await donorNote(c, { Status: "Nicht zu melden", Note: says })], "Noted: this donation is not reported.", at);
    });
  });
}
// The decision not to report one is taken back; its donor is asked for again.
const reportAfterAll = async (b) =>
  donorsSaved([await donorNote(donorCaseOf(b), { Status: "Offen", Note: stated("To be reported after all") })], "This donation is up for the report again.");
// A time the database wrote, such as "2026-03-01 09:30:12.5+00", as a date and
// a time of day; one it cannot read stays as written.
const when = (text) => {
  const time = new Date(String(text || "").replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00"));
  return Number.isNaN(time.getTime()) ? String(text || "") : clockTime(time);
};
const donorRequest = (body) => api("donation-reports", body, bearer());
// After the server records were read again for a save whose answer was lost.
// A loaded donation review is read again too, as a donor assignment may be
// the save; one that cannot be read is closed, so its old data is not used.
async function settleUncertainSave() {
  const reviewRead = !donorReview?.period || (await rereadDonors());
  show();
  closeEditor();
  notice.textContent = reviewRead
    ? "Server records loaded. Check whether your last transaction is present."
    : "Server records loaded. Check whether your last transaction is present. The donation review could not be read again: load it again.";
}
const donationPanel = (content = donorData()) => content && panel("Donation reporting data", content);
function donorData() {
  if (!offlineEnabled && keepsBooks(s.role) && !s.donorAccess) return button("viewDonors", "Unlock reporting data for this session", true);
  if (!keepsBooks(s.role) || !s.donorAccess || s.recovery) return "";
  const review = donorReview?.device === s.device ? donorReview : null;
  const loading = form(
    "donorLoad",
    field(
      "period",
      "Reporting period",
      "text",
      true,
      // It starts as the calendar year to be reported next, as the page of the reports names it.
      review?.period || (fiscalYear() ? donationYear(fiscalYear(), today()) : today().slice(0, 4)),
    ),
    "Load current review status",
  );
  if (!review) return loading;
  const data = review.preview.daten;
  // Those that lack only their donor's details are settled above, where something can be done about them from here.
  const cases = data.Ausgeschlossen.filter((x) => x.Grund === "Personendaten unvollständig oder ungültig").map(donorCase).filter((c) => c.way || c.notes);
  const excluded = data.Ausgeschlossen.filter((x) => !cases.some((c) => c.id === x.Vorgang && c.space === x.ArbeitsbereichID));
  let content = donorCheck.donorBoxes(cases, { typed: review.typed, due: donorsDueNow(), period: review.period, day: today() }) + loading;
  // A booking's ID is unique only within its workspace: one of another
  // workspace is named by that workspace and corrected there.
  const booking = (id, space) => (space === s.event.ID ? rows().find((r) => r.ID === id) : undefined);
  // A donation of another workspace is named by its text and workspace, as
  // the server describes it beside the snapshot; the general cashbook by its
  // fiscal year.
  const detail = (id, space) => (review.preview.details || []).find((x) => x.Vorgang === id && x.ArbeitsbereichID === space);
  const spaceName = (space) => {
    const found = allSpaces.find((e) => e.ID === space), info = (review.preview.details || []).find((x) => x.ArbeitsbereichID === space);
    if (found?.General || info?.Kassenbuch)
      return "General cashbook" + (info?.Geschaeftsjahr ? " · " + verbatim(info.Geschaeftsjahr) : "");
    return verbatim(found?.Name || "");
  };
  // The review is a snapshot; a donation corrected since then says so.
  const income = (id, space) => (booking(id, space)?.Kind || (detail(id, space)?.Einnahme && "income")) === "income";
  const named = (id, space, day, amount) => {
    const r = booking(id, space), as = income(id, space) ? "<br><small>Booked as income</small>" : "";
    const where = space === s.event.ID ? "" : spaceName(space);
    const other = r ? null : detail(id, space);
    if (other) return esc([where, verbatim(other.Bezeichnung || "—")].filter(Boolean).join(" · ")) + as;
    if (!r) return esc((where ? where + " · " : "") + id);
    const changed = day !== undefined && (r.Data.Date !== day || r.Data.Amount !== amount);
    return described(r) + (changed ? ' · <em>Changed since the review was loaded</em>' : "") + as;
  };
  // What this cashbook noted beside a donation can be changed here: its donor, also once it is reportable, or that it is
  // not to be reported.
  const notes = s.event.General && writableWorkspace(), noted = (id, space) => (notes ? donorLinkOf(space, id) : undefined);
  const change = (id, space, ...acts) =>
    '<div class="entry-actions" data-donor="' + esc(id) + '" data-donor-space="' + esc(space) + '">' +
    acts.map(([act, title]) => '<button type="button" class="secondary" ' + act + ">" + title + "</button>").join("") + "</div>";
  // An income counts by its description alone, which may be wrong: it can be left out here too.
  const changes = (id, space) => [noted(id, space)?.Data.Contact && ['data-donor-details aria-haspopup="dialog"', "Change donor"], notes && income(id, space) && ['data-donor-withhold aria-haspopup="dialog"', "Not to be reported"]].filter(Boolean);
  const changeable = data.Spenden.some(({ Vorgang, ArbeitsbereichID }) => changes(Vorgang, ArbeitsbereichID).length);
  content +=
    "<p>" +
    esc(data.Spenden.length + " reportable donations · " + eur(data.SummeCent) + " · " + data.Ausgeschlossen.length + " excluded") +
    "</p>" +
    (data.Spenden.length
      ? '<div class="list"><table><caption>Reportable donations</caption><thead><tr><th>Date</th><th>Donation</th><th>First name</th><th>Last name</th><th>Date of birth</th><th class="num">Amount</th>' + (changeable ? '<th aria-label="Actions"></th>' : "") + "</tr></thead><tbody>" +
        data.Spenden.map(
          ({ Vorgang, ArbeitsbereichID, Datum, BetragCent, Person }) =>
            "<tr><td>" + dat(Datum) + "</td><td>" + named(Vorgang, ArbeitsbereichID, Datum, BetragCent) + "</td><td>" + own(Person.Vorname) + "</td><td>" +
            own(Person.Nachname) + "</td><td>" + dat(Person.Geburtsdatum) + '</td><td class="num">' + eur(BetragCent) + "</td>" +
            (changeable ? "<td>" + change(Vorgang, ArbeitsbereichID, ...changes(Vorgang, ArbeitsbereichID)) + "</td>" : "") +
            "</tr>",
        ).join("") +
        "</tbody></table></div>"
      : "") +
    (excluded.length
      ? '<div class="list"><table><caption>Excluded donations</caption><thead><tr><th>Date</th><th>Donation</th><th>Reason</th><th aria-label="Actions"></th></tr></thead><tbody>' +
        excluded.map(({ Vorgang, Grund, ArbeitsbereichID, Kontakt }) => {
          const r = booking(Vorgang, ArbeitsbereichID), other = r ? null : detail(Vorgang, ArbeitsbereichID);
          // What the donor's details lack, where the reason is the donor.
          const lacking = Grund !== "Personendaten unvollständig oder ungültig"
            ? ""
            : (r ? !r.Data.Contact : other?.OhneKontakt ?? !Kontakt)
              ? "No contact is linked to the donation"
              : "The contact lacks first name, last name or a date of birth before the donation";
          const withheld = Grund === "Nicht zu melden", note = detail(Vorgang, ArbeitsbereichID)?.Vermerk;
          const elsewhere = other && !withheld ? (other.Abgeschlossen ? "Correct it in its fiscal year, which is closed" : "Correct it in its own workspace") : "";
          return (
            "<tr><td>" + dat(r?.Data.Date || other?.Datum) + "</td><td>" + named(Vorgang, ArbeitsbereichID) + "</td><td>" + esc(financialLabel(Grund)) +
            (lacking ? "<br><small>" + esc(lacking) + "</small>" : "") + (elsewhere ? "<br><small>" + esc(elsewhere) + "</small>" : "") + (withheld && note ? "<br><small>" + own(note) + "</small>" : "") + "</td><td>" +
            (withheld
              ? noted(Vorgang, ArbeitsbereichID) ? change(Vorgang, ArbeitsbereichID, ["data-donor-report", "Report after all"]) : ""
              : r && editableKinds().includes(r.Kind)
                ? '<div class="entry-actions"><button class="secondary" data-edit="' + esc(r.ID) + '">Correct</button></div>'
                : "") +
            "</td></tr>"
          );
        }).join("") +
        "</tbody></table></div>"
      : "");
  const latest = review.history.at(-1);
  if (latest)
    content +=
      "<ol>" +
      review.history
        .map(
          (h) =>
            "<li>" +
            esc(
              when(h.at) + " · " + verbatim(h.actor) + " · " + financialLabel(h.status) + " · " + verbatim(h.evidence) +
                (h.file ? " · " + verbatim(h.file) : ""),
            ) +
            "</li>",
        )
        .join("") +
      "</ol>";
  const next = {
    Geprüft: ["Exportiert", "Korrektur"],
    Exportiert: ["Übermittelt", "Korrektur"],
    Übermittelt: ["Bestätigt", "Korrektur"],
    Bestätigt: ["Korrektur"],
  };
  const options =
    latest && latest.status !== "Korrektur" ? next[latest.status] : ["Geprüft"];
  // A transmission names the file uploaded to FinanzOnline, the newest of the
  // run first; recorded again, it can name another one, until a protocol of
  // the run is read.
  const ofRun = latest ? (donorReview.files || []).filter((f) => f.report === latest.id) : [];
  const runFiles = ofRun.filter((f) => !f.read).reverse();
  if (latest?.status === "Übermittelt" && runFiles.length && !ofRun.some((f) => f.read)) options.unshift("Übermittelt");
  // A transmission or confirmation still records what happened to a file
  // the cashbook released before it closed.
  const shown = s.closed ? options.filter((v) => v === "Übermittelt" || v === "Bestätigt") : options;
  if (shown.length)
    content += popupForm(
      "donorDecision",
      "Add review note",
      select(
        "step",
        "Decision",
        shown.map((v) => [v, financialLabel(v)]),
      ) +
        (shown.includes("Übermittelt")
          ? // Chosen each time: the newest file is not always the one uploaded.
            select("file", "File uploaded to FinanzOnline", [
              ["", "Select the file uploaded"],
              ...runFiles.map((f) => [f.ref, when(f.at) + " · " + f.ref.slice(0, 8)]),
              ["none", "None: the federation's sheet or another way"],
            ], latest?.status === "Übermittelt" ? latest.file || "none" : "")
          : "") +
        field("reason", "Review note or external evidence", "text", true),
      "Record decision",
    );
  const released = review.history.filter((h) => h.status === "Exportiert");
  if (released.length)
    content += form(
      "donorDownload",
      select(
        "report",
        "Saved export",
        released.map((h) => [h.id, when(h.at) + " · " + h.id.slice(0, 8)]),
      ),
      "Download verified file",
    );
  return content + taxOfficeTools(review, released);
}
// The files for the tax office, in the general cashbook's review, which holds
// the donations of every workspace: the register lookup for donors without an
// identifier and the reading of its result, and from an approved export the
// federation's sheet or the file for FinanzOnline.
function taxOfficeTools(review, released) {
  const data = review.preview.daten;
  if (!s.event.General || data.Format !== "BONFIRE-Spendenpruefung/2") return "";
  // Counted as the files total them: by identifier first, by contact without one.
  const donors = new Set(data.Spenden.map((l) => (l.Person.VBPK ? "vbpk:" + l.Person.VBPK : l.Kontakt))).size;
  const without = new Set(data.Spenden.filter((l) => !l.Person.VBPK).map((l) => l.Kontakt)).size;
  const profile = rows().find((r) => r.Kind === "organization")?.Data.Fields || {};
  // A run whose latest step is the approval comes first, the newest of them
  // chosen: only such a run gives a file for FinanzOnline. The others stay
  // for the federation's sheet.
  const latest = new Map(review.history.map((h) => [h.id, h.status]));
  const current = (h) => latest.get(h.id) === "Exportiert";
  const choices = [...released].reverse().sort((a, b) => current(b) - current(a));
  return (
    '<h3>Tax office</h3><p>' + esc(donors + " donors") + " · " + esc(without + " without identifier") + "</p>" +
    (without && !s.closed
      ? form("registerLookup",
          field("contact", "Contact person and phone for the register", "text", true) +
          field("email", "Email for notices from the register", "email", true) +
          field("vkz", "Administrative code of the brigade (VKZ)", "text", true, profile.vkz || ""),
          "Download register lookup file")
      : "") +
    (s.closed ? "" : form("registerResult", label("Result of the register lookup (CSV or ZIP)", '<input type="file" name="file" accept=".csv,.zip" required>'), "Read identifiers")) +
    (released.length
      ? form("taxFile",
          select("report", "Approved export", choices.map((h) => [h.id, when(h.at) + " · " + h.id.slice(0, 8)])) +
          select("format", "File", [["sheet", "Federation sheet (Excel)"], ["xml", "File for FinanzOnline (XML)"]]),
          "Download file for the tax office")
      : "") +
    // A protocol may arrive after the cashbook was closed; it is read even so.
    (released.length
      ? form("taxProtocol", label("Protocol of FinanzOnline (XML)", '<input type="file" name="file" accept=".xml" required>'), "Read protocol")
      : "")
  );
}
// The tax office forms run here, before the page's own form handling.
async function taxOfficeAction(form) {
  if (donorReview?.device !== s.device || !s.donorAccess) throw Error("Reload review status.");
  const { period, preview } = donorReview, values = Object.fromEntries(new FormData(form));
  if (form.id === "registerLookup") {
    const { registerLookup } = await import("./tax-office.js"), file = registerLookup(preview.daten.Spenden, { ...values, period });
    download(new Blob([file.text], { type: "text/csv;charset=utf-8" }), file.name);
    confirmDone("Register lookup file for " + file.count + " donors downloaded. Upload it to the register's batch service.");
    return;
  }
  if (form.id === "registerResult") {
    checkSize(values.file, 16);
    const { readRegisterResult } = await import("./tax-office.js"), keys = readRegisterResult(new Uint8Array(await values.file.arrayBuffer()));
    // The server takes at most 10,000 at once; a batch stored stays stored.
    let stored = 0, changed = 0, failed = true, stale = false, error = null;
    try {
      for (let at = 0; at < keys.length; at += 10000) {
        const part = await donorRequest({ Action: "vbPK", Keys: keys.slice(at, at + 10000) });
        stored += part.stored;
        changed += part.changed;
      }
      failed = false;
    } catch (err) {
      // A batch stored before this one stays stored: the error says so.
      if (stored) err.message += " Before that, " + stored + " contacts received an identifier: read the same result again for the rest.";
      error = err;
      throw err;
    } finally {
      // The contacts that received one have a new revision, also when a later
      // batch failed or its answer was lost; the lookup then asks only for
      // those still without one. The batch's own error stays what is shown.
      if (stored || failed) await sync().catch(() => (stale = true));
      donorReview.preview = await donorRequest({ Action: "Vorschau", Period: period }).catch(() => donorReview.preview);
      show();
      // Only while still signed in: a sign-in that ended has nothing to refresh.
      if (error && stale && s) error.refresh = true;
    }
    confirmDone(keys.length + " identifiers read; " + stored + " contacts received one." +
      (changed ? " " + changed + " contacts whose name or date of birth changed since the lookup received none: look them up again." : ""));
    // Shown after the redraw and the confirmation, which would clear it.
    // With a way to try again: a contact edited before then would meet a
    // revision conflict.
    if (stale) {
      notice.textContent = "The identifiers were stored, but the contacts on this page could not be refreshed. Refresh the server records before editing a contact.";
      notice.insertAdjacentHTML("beforeend", " " + button("sync", "Refresh entries", true));
    }
    return;
  }
  if (form.id === "taxProtocol") {
    checkSize(values.file, 8);
    const result = await donorRequest({ Action: "Protokoll", File: await values.file.text() });
    // With a protocol read, the run's transmission is settled.
    donorReview.files = await donorRequest({ Action: "Dateien", Period: period }).catch(() => donorReview.files);
    show();
    confirmDone(result.Info === "NOK"
      ? "FinanzOnline rejected the file. The next file compares the current totals with those it last accepted."
      : result.Abgewiesen
        ? "Protocol read: " + result.Abgewiesen + " records were rejected. The next file compares the current totals with those last accepted." +
          (result.AndereReferenz ? " " + result.AndereReferenz + " of them FinanzOnline holds under another reference: where two contacts are one person, merge them and start a correction run." : "")
        : "Protocol read: FinanzOnline accepted every record.");
    return;
  }
  if (values.format === "sheet") {
    const file = await donorRequest({ Action: "Datei", Period: period, Report: values.report });
    const saved = JSON.parse(file.datei);
    // An export approved before donors were named by contact cannot be totalled per donor.
    if (saved.Format !== "BONFIRE-Spendenpruefung/2") throw Error("This export was approved before the files for the tax office existed. Approve a new review run.");
    const { federationSheet } = await import("./tax-office.js");
    download(new Blob([federationSheet(saved.Spenden)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
      "Spenden-" + period + ".xlsx");
    return;
  }
  const file = await donorRequest({ Action: "FinanzOnline", Period: period, Report: values.report });
  download(new Blob([file.datei], { type: "application/xml" }), "Spenden-" + period + "-" + file.MessageRefId + ".xml");
  // The new file can be named when the transmission is recorded.
  donorReview.files = await donorRequest({ Action: "Dateien", Period: period }).catch(() => donorReview.files);
  show();
  // An approved export keeps the data it was approved with.
  confirmDone("File for FinanzOnline built: " + file.E + " new, " + file.A + " changed, " + file.S + " cancelled; " + file.OhneKennzeichen + " donors still without identifier." +
    (file.OhneKennzeichen ? " Identifiers read in later go into a new review run, once its export is approved." : "") +
    (file.GleicherSpender ? " Two contacts with the same name and date of birth carry different identifiers: if they are one person, FinanzOnline rejects one record; merge the contacts and start a correction run." : ""));
}
article.addEventListener("submit", (event) => {
  const form = event.target, takesOver = form.id === "donor-takeover";
  if (!takesOver && !["registerLookup", "registerResult", "taxFile", "taxProtocol"].includes(form.id)) return;
  event.preventDefault();
  event.stopPropagation();
  action(() => (takesOver ? takeOverDonors : taxOfficeAction)(form));
});
// What was corrected among the donors read from the texts stays while the page is drawn anew.
for (const type of ["input", "change"])
  article.addEventListener(type, ({ target }) => {
    const list = target.closest("#donor-takeover");
    if (list && donorReview) donorReview.typed = new Map([...(donorReview.typed || []), ...donorCheck.typedIn(list)]);
  });
function exchange() {
  const periods = rows().filter((r) => r.Kind === "period");
  return (
    panel(
      "Reporting period",
      select("reportPeriod", "Date range", [
        [
          "",
          offlineEnabled
            ? "Complete local copy"
            : "Selected workspace",
        ],
        ...periods.map((r) => [r.ID, periodText(r)]),
      ]) +
        '<div class="actions">' +
        button("csv", "Export journal as CSV") +
        button("xlsx", "Export journal as Excel") +
        button("evidence", "Download review package") +
        (s.donorAccess
          ? field(
              "donorPeriod",
              "Donation reporting period",
              "text",
              true,
              String(new Date().getFullYear()),
            ) + button("donors", "Download donation list")
          : "") +
        "</div>",
    ) +
    donationPanel() +
    (writableWorkspace()
      ? panel(
          "Import preview",
          form(
            "preview",
            select("sourceRole", "Source role", [
              ["Journal", "BONFIRE-Journal"],
              ["D1", "Historical closing statement · D1"],
              ["D8", "Prepared follow-up template · D8"],
            ]) +
              field(
                "year",
                "Year shown in the historical source (XLSX)",
                "number",
                false,
              ) +
              label(
                "File (CSV or XLSX)",
                '<input type="file" name="file" accept=".xlsx,.csv" required>',
              ),
            "Review file",
          ) +
            (comparesBank() ? '<p class="muted">A bank statement is compared with the cashbook on a page of its own.</p><div class="actions">' + route("Kontoauszug", "Compare bank statement", "secondary", "Landmark") + "</div>" : "") +
            (imported.length ? importReview() : ""),
        )
      : "")
  );
}
// The rows of a reviewed file: what is still to review, what is no booking,
// what was imported or deliberately skipped. Keys stay those of the preview.
let importView = { sheet: "", status: "review" },
  importReport = "";
const importTarget = (r) => "import:" + r.source + ":" + (r.key || r.row);
const skipTarget = (r) => "skip:" + r.source + ":" + (r.key || r.row);
const importPlace = (r) => (r.sheet ? r.sheet + "!" + r.cell : "Row " + r.row);
function importState(r, have) {
  if (have.has(importTarget(r))) return "imported";
  if (have.has(skipTarget(r))) return "skipped";
  return r.noBooking ? "none" : r.blocked ? "check" : "review";
}
// Rows that need no decision beyond the shared review note.
const bulkImportable = (r, state) =>
  importRole !== "D8" && state === "review" && !r.formula && !!r.date && r.amount != null &&
  ["income", "expense"].includes(r.kind) && (importRole !== "Journal" || r.status === "Ready for review");
// The cashbook sheet of a workbook, or the one with the most rows to review.
function defaultImportSheet(list) {
  const sheets = [...new Set(list.map((r) => r.sheet).filter(Boolean))];
  const named = sheets.find((name) => /journal|kassabuch|kassenbuch|buchungen/i.test(name));
  if (named || !sheets.length) return named || "";
  const open = (name) => list.filter((r) => r.sheet === name && !r.blocked).length;
  return sheets.reduce((best, name) => (open(name) > open(best) ? name : best), sheets[0]);
}
function importReview() {
  const have = new Set(rows().map((r) => r.ID)),
    states = imported.map((r) => importState(r, have)),
    sheets = [...new Set(imported.map((r) => r.sheet).filter(Boolean))],
    count = (state) => states.filter((v) => v === state).length;
  const shown = imported
    .map((r, i) => [r, i, states[i]])
    .filter(([r, , state]) =>
      (!importView.sheet || r.sheet === importView.sheet) &&
      (importView.status === "all" || state === importView.status));
  const skipped = new Map(rows().filter((r) => r.Kind === "source-question" && r.ID.startsWith("skip:")).map((r) => [r.ID, r.Data.Note]));
  const stateText = (r, state) =>
    state === "imported"
      ? "Imported"
      : state === "skipped"
        ? "Skipped deliberately: " + verbatim(skipped.get(skipTarget(r)) || "")
        : r.status;
  const original = (r) =>
    r.cached != null
      ? verbatim(r.raw) + " · Cache " + (r.cached || "missing") +
        (r.calculatedCent != null ? " · Recalculated " + eur(r.calculatedCent) : "") +
        (r.differenceCent ? " · Difference " + eur(r.differenceCent) : "")
      : r.raw != null ? verbatim(r.raw) : r.amount == null ? "Pending" : String(r.amount);
  const open = imported.map((r, i) => [r, i]).filter(([, i]) => !["imported", "skipped"].includes(states[i]));
  return (
    '<p role="status">' + esc(imported.length + " source rows · " + count("review") + " to review · " +
      count("imported") + " imported · " + count("skipped") + " skipped · " +
      count("none") + " no booking") + "</p>" +
    (importReport ? '<p class="import-report" role="status">' + esc(importReport) + "</p>" : "") +
    '<div class="import-filters">' +
    (sheets.length
      ? select("importSheet", "Sheet", [["", "All sheets"], ...sheets.map((name) => [name, verbatim(name)])], importView.sheet)
      : "") +
    select("importStatus", "Status", [
      ["review", "To review"],
      ["none", "No booking"],
      ["check", "Needs checking"],
      ["imported", "Imported"],
      ["skipped", "Skipped"],
      ["all", "All rows"],
    ], importView.status) +
    "</div>" +
    '<form id="importBulk"><div class="list"><table><tr><th>Import</th><th>Sheet / row</th><th>Date</th><th>Date source</th><th>Original</th><th>Description</th><th>Type</th><th>Amount</th><th>Review status</th></tr>' +
    shown
      .map(([r, i, state]) =>
        "<tr><td>" +
        (bulkImportable(r, state)
          ? '<input type="checkbox" name="pick" value="' + i + '" aria-label="' + esc(importPlace(r)) + '">'
          : "") +
        "</td>" +
        [
          r.sheet ? verbatim(r.sheet + "!" + r.cell) : r.row,
          r.date ? dat(r.date) : "Pending",
          r.yearOrigin || "Source date",
          original(r),
          verbatim(r.label),
          r.noBooking ? "No booking" : types[r.kind] || "Allocation pending",
          eur(r.amount),
          stateText(r, state),
        ].map((v) => "<td>" + esc(v) + "</td>").join("") +
        "</tr>")
      .join("") +
    "</table></div>" +
    (shown.some(([r, , state]) => bulkImportable(r, state))
      ? '<div class="form">' +
        (s.event.Accounts ? field("account", "Account", "text", true) : "") +
        field("reason", "Review note for the ticked rows", "text", true) +
        '</div><div class="actions"><button type="button" class="secondary" data-act="pickImportRows">Tick all rows shown</button><button>Import ticked rows</button></div>'
      : '<p>No row shown can be imported together. Review rows one by one below.</p>') +
    "</form>" +
    '<div class="actions">' +
    popupForm(
      "importRow",
      "Review import row",
      select("ix", "Individually reviewed row", [
        ["", "Select a source row"],
        ...open.map(([r, i]) => [i, (r.sheet ? verbatim(r.sheet + "!" + r.cell) : r.row) + " · " + verbatim(r.label)]),
      ]) +
        select("kind", "Booking type", [
          ["", "Select a booking type"],
          ["income", "Income"],
          ["expense", "Expense"],
        ]) +
        field("date", "Verified booking date", "date", true) +
        field("account", "Account") +
        field("reason", "Review note / decision", "text", true) +
        '<label><input type="checkbox" name="formulaChecked"> I checked the formula and import its stored value</label>',
      "Import reviewed row",
    ) +
    popupForm(
      "importSkip",
      "Skip a row deliberately",
      select("ix", "Row not to import", [
        ["", "Select a source row"],
        ...open.map(([r, i]) => [i, (r.sheet ? verbatim(r.sheet + "!" + r.cell) : r.row) + " · " + verbatim(r.label)]),
      ]) + field("reason", "Why it is not imported", "text", true),
      "Record as skipped",
    ) +
    "</div>"
  );
}
function reportRows(entries = rows(), selected = chosenPeriod) {
  const period = entries.find((r) => r.ID === selected && r.Kind === "period");
  if (selected && !period) throw Error("The selected reporting period is unavailable. Select it again.");
  return entries.filter(
    (r) =>
      !period ||
      (r.Data.Date >= period.Data.Date && r.Data.Date <= period.Data.To),
  );
}
// The choice on the Documents page survives a re-render; another workspace starts fresh.
let documentChoice = { event: "", doc: "invoice", values: {}, confirming: false },
  // The request whose original the preview found incomplete, and why.
  originalBlocked = null,
  templateChoice = "",
  proofRevision = 0,
  // The language the preview was last drawn in.
  proofLanguage = "",
  draftTimer = 0;
function chosenDocument() {
  if (documentChoice.event !== s.event.ID)
    documentChoice = { event: s.event.ID, doc: "invoice", values: {}, confirming: false };
  return documentChoice;
}
const canManageTemplates = () => writableWorkspace();
// Donor details are released to Admin and Write accounts only, and a numbered
// donation document needs them.
const canUseDonorData = () => s.donorAccess || keepsBooks(s.role);
const approvedTemplate = (reference) =>
  (s.pinnedTemplates || s.entries).find(
    (r) => r.Kind === "template" && r.Data.Reference === reference,
  );
const paperName = (snap) =>
  ({ "210x297": "A4", "148x105": "A6", "297x210": "A4 landscape" })[
    snap.width + "x" + snap.height
  ] || "Letter";
// A booking as a person recognises it: who, what and how much.
function bookingCaption(r, find = (id) => rows().find((row) => row.ID === id)) {
  const bill = r.Kind === "payment" ? find(r.Data.Reference) : r;
  const who = find(bill?.Data.Contact || r.Data.Contact)?.Data.Label;
  return [verbatim(who), verbatim(r.Data.Label), eur(r.Data.Amount)]
    .filter(Boolean)
    .join(" · ");
}
function documentSelect(name, title, options, wide = false) {
  const stored = chosenDocument().values[name];
  const selected = options.some(([value]) => value === stored)
    ? stored
    : options[0]?.[0];
  return (
    "<label" +
    (wide ? ' class="wide"' : "") +
    ">" +
    esc(title) +
    '<select name="' +
    name +
    '">' +
    options
      .map(
        ([value, text, mine]) =>
          "<option" +
          wording(mine) +
          (value === selected ? " selected" : "") +
          ' value="' +
          esc(value) +
          '">' +
          esc(text) +
          "</option>",
      )
      .join("") +
    "</select></label>"
  );
}
// The day an invoice or receipt is dated, by default its booking's date. It
// cannot lie before the latest issued original, so numbers and dates rise
// together, nor in the future.
// As on the server: the booking's day, never ahead of today and not before
// the latest original up to today.
function documentDateField(booking) {
  const day = today(),
    values = chosenDocument().values,
    latest = rows()
      .filter((r) => r.Kind === "original" && /^\d{4}-\d{2}-\d{2}$/.test(r.Data.Date || "") && r.Data.Date <= day)
      .reduce((max, r) => (r.Data.Date > max ? r.Data.Date : max), ""),
    stored = values.issueDateFor === booking?.ID ? values.issueDate : "",
    past = /^\d{4}-\d{2}-\d{2}$/.test(booking?.Data.Date || "") && booking.Data.Date <= day ? booking.Data.Date : "",
    booked = past || day,
    fallback = latest && booked < latest ? latest : booked,
    // Not before the booking it confirms, nor before the latest original.
    least = past > latest ? past : latest,
    // A day the person chose stays; the field's limits and the server say if it does not fit.
    value = stored || fallback;
  values.issueDate = value;
  values.issueDateFor = booking?.ID || "";
  return (
    '<label>' +
    "Document date" +
    '<input type="date" name="issueDate" value="' +
    esc(value) +
    '"' +
    (least ? ' min="' + esc(least) + '"' : "") +
    ' max="' +
    esc(today()) +
    '" required></label>'
  );
}
// Only the details the chosen document needs.
function documentFields(kind) {
  const list = rows(),
    values = chosenDocument().values;
  const of = (...kinds) =>
    list.filter((r) => kinds.includes(r.Kind) && !r.Data.Retired);
  const note = (text) => '<p class="muted wide">' + text + "</p>";
  // Where a document lacks its booking, a button leads to where it is entered.
  const book = s.event.General ? "Journal" : "Zahlungen";
  const missing = (text, target, k, label) =>
    '<div class="wide doc-missing"><p class="muted">' + text + "</p>" +
    (writableWorkspace() && (!k || recordKinds(target, true).includes(k))
      ? '<button type="button" class="secondary" data-act="docRecord" data-quick-page="' + esc(target) + '" data-quick-kind="' + esc(k) + '">' + label + "</button>"
      : "") +
    "</div>";
  // Bookings are listed by who and what, in the order a person looks them up.
  const byID = new Map(list.map((r) => [r.ID, r]));
  const captioned = (records) =>
    records
      .map((r) => [r.ID, bookingCaption(r, (id) => byID.get(id))])
      .sort((a, b) => a[1].localeCompare(b[1], "de"));
  const whole = s.event.General ? "Whole cashbook" : "Whole event";
  const priceVersion = (s.priceHistory || []).length
    ? documentSelect("priceVersion", "Prices", [
        ["", "Current approved prices"],
        ...[...new Map(s.priceHistory.map((p) => [p.Version, p])).values()]
          .reverse()
          .map((p) => [String(p.Version), "As of " + p.Version + " · " + dat(p.At)]),
      ])
    : "";
  if (kind.id === "asking") return askingFields(note);
  if (kind.id === "invoice") {
    const claims = of("sponsorship");
    if (!claims.length)
      return missing("No sponsorship is recorded in this workspace yet.", book, "sponsorship", "Record sponsorship");
    const options = captioned(claims),
      chosen = options.some(([id]) => id === values.sponsorship)
        ? values.sponsorship
        : options[0][0];
    if (severalOffered(list)) {
      options.unshift([severalInvoices, "Several sponsors at once"]);
      // Where several wait for their invoice the page opens on them.
      if (values.sponsorship === severalInvoices || (chosen !== values.sponsorship && invoicesDue(list, false).length > 1))
        return severalFields(list, options, note);
      values.sponsorship = chosen;
    }
    const cash = cashPayments(list, chosen);
    // A sponsorship that says how its money comes opens on that: on its
    // receipt when received in cash, on the transfer invoice when a transfer
    // follows. One that says nothing keeps the way chosen here.
    if (values.methodFor !== chosen) {
      values.methodFor = chosen;
      const settlement = byID.get(chosen)?.Data.Fields?.settlement;
      if (settlement === "cash" || settlement === "transfer") values.method = settlement;
    }
    const paidIn =
        values.method === "cash"
          ? cash.find((r) => r.ID === values.cashPayment) || cash[0]
          : byID.get(chosen);
    return (
      documentSelect("sponsorship", "Sponsorship", options, true) +
      documentSelect("method", "Payment method", [
        ["transfer", "Bank transfer"],
        ["cash", "Payment received"],
      ]) +
      (values.method !== "cash"
        ? ""
        : cash.length > 1
          ? documentSelect(
              "cashPayment",
              "Payment",
              cash.map((r) => [r.ID, dat(r.Data.Date) + " · " + eur(r.Data.Amount)]),
            )
          : cash.length
            ? ""
            : note("No payment is recorded for this sponsorship yet.")) +
      (paidIn ? documentDateField(paidIn) : "")
    );
  }
  // A reminder is for an invoice that was issued and is not paid in full.
  if (kind.id === "reminder") {
    const open = remindableClaims(list);
    if (!open.length) return note("No issued sponsorship invoice is open.");
    // The summary names the sponsorship the select shows: the stored one, or
    // else the first in its sorted list.
    const options = captioned(open.map((c) => c.claim)),
      shown = options.some(([id]) => id === values.sponsorship) ? values.sponsorship : options[0][0],
      chosen = open.find((c) => c.claim.ID === shown) || open[0];
    return (
      documentSelect("sponsorship", "Sponsorship", options, true) +
      note(
        esc([
          "Invoice No. " + chosen.invoice.number,
          dat(chosen.invoice.date),
          "Still open",
          eur(chosen.outstanding),
          ...(chosen.reminder ? ["Last reminder", dat(chosen.reminder.date)] : []),
        ].join(" · ")),
      )
    );
  }
  if (kind.id === "receipt") {
    const gifts = of("donation");
    if (!gifts.length) return missing("No donation is recorded in this workspace yet.", book, "donation", "Record donation");
    const options = captioned(gifts),
      gift = byID.get(options.some(([id]) => id === values.donation) ? values.donation : options[0][0]);
    // An issued original keeps its form; otherwise a donor with an address
    // gets the A4 letter and others the LFK form, unless chosen otherwise.
    if (values.receiptFormFor !== gift.ID) {
      delete values.receiptForm;
      values.receiptFormFor = gift.ID;
    }
    const forms = [
      ["letter", "A4 letter"],
      ["lfk", "LFK form A6"],
    ];
    return (
      documentSelect("donation", "Donation", options, true) +
      documentSelect("receiptForm", "Receipt form", receiptForm(rows(), gift.ID) === "letter" ? forms : forms.reverse()) +
      documentDateField(gift)
    );
  }
  if (kind.id === "letter") {
    const gifts = thanksFor(list).filter((r) => r.Data.Contact),
      picked = [values.recipients || []].flat();
    return gifts.length
      ? '<fieldset class="doc-checks wide"><legend>Recipients</legend>' +
          captioned(gifts)
            .map(
              ([id, caption]) =>
                '<label><input type="checkbox" name="recipients" value="' +
                esc(id) +
                '"' +
                (picked.includes(id) ? " checked" : "") +
                ">" +
                esc(caption) +
                "</label>",
            )
            .join("") +
          "</fieldset>"
      : of("donation").length
        ? missing("No donation with a linked contact is recorded yet. Correct a donation on the Donations page and choose its donor.", "Spenden", "", "Open donations")
        : missing("No donation with a linked contact is recorded yet.", book, "donation", "Record donation");
  }
  if (kind.id === "drinks" || kind.id === "food")
    return priceVersion || note("The current approved prices are used.");
  if (kind.id === "guests") {
    if (!chosenDocument().paperChosen)
      values.paper =
        approvedTemplate(profileID(5))?.Data.Fields?.paper === "Letter" ? "Letter" : "A4";
    return (
      priceVersion +
      documentSelect("guestCopies", "Copies per sheet", [
        ["1", "Full page"],
        ["2", "Two copies"],
      ]) +
      documentSelect("paper", "Paper size", [
        ["A4", "A4"],
        ["Letter", "Letter"],
      ])
    );
  }
  if (kind.id === "folder")
    return (
      '<fieldset class="doc-checks doc-sheets wide"><legend class="visually-hidden">Sheets</legend>' +
      folderSheets(list)
        .map(
          ({ id, name, lacks }) =>
            '<label><input type="checkbox" name="sheets" value="' + id + '"' +
            (lacks ? " disabled" : values.leftOut?.includes(id) ? "" : " checked") +
            "><span>" + name + '</span><small data-sheet="' + id + '">' + (lacks || pageCount(chosenDocument().pages?.[id])) + "</small></label>",
        )
        .join("") +
      "</fieldset>"
    );
  if (kind.id === "count")
    return documentSelect(
      "count",
      "Count or plan",
      [
        ["", "Blank count sheet"],
        ...of("count", "plan").map((r) => [
          r.ID,
          [
            describedText(r),
            verbatim(list.find((w) => w.ID === r.Data.Wallet)?.Data.Label),
            dat(r.Data.Date),
          ]
            .filter(Boolean)
            .join(" · "),
        ]),
      ],
      true,
    );
  if (kind.id === "statement") {
    const bars = of("bar");
    return bars.length
      ? documentSelect("bar", "Scope", [
          ["", whole],
          ...bars.map((r) => [r.ID, "Only " + verbatim(r.Data.Label)]),
        ])
      : note("The statement covers the whole event.");
  }
  const periods = of("period");
  return periods.length
    ? documentSelect("period", "Period", [
        ["", whole],
        ...periods.map((r) => [
          r.ID,
          verbatim(r.Data.Label) + " · " + dat(r.Data.Date) + " – " + dat(r.Data.To),
        ]),
      ])
    : note("The document covers the whole workspace.");
}
// Last year's sponsors, for the letters that ask them again. They stand in last
// year's workspaces, so the server is asked, once per visit of the page.
async function fillAsked() {
  const choice = chosenDocument();
  if (choice.doc !== "asking" || (choice.asked && choice.asked.who === onlineUser)) return;
  const asked = (choice.asked = { who: onlineUser, out: null, failed: false });
  try {
    asked.out = await api("events/renewals?event=" + encodeURIComponent(choice.event));
  } catch {
    asked.failed = true;
  }
  if (documentChoice.asked !== asked || !article.querySelector("#documents")) return;
  paintDocumentForm();
  refreshProof();
}
// An event asks for itself; in the cashbook one of this year's can be named.
const occasions = () => events.filter((e) => !e.General && !e.Closed && e.Ends >= today());
function asking() {
  const { asked, values } = chosenDocument();
  return {
    sponsors: asked?.out ? sponsorsToAsk(renewalList(asked.out, rows(), s.event, s.assignments), rows()) : [],
    occasion: s.event.General ? occasions().find((e) => e.ID === values.occasion) || null : s.event,
  };
}
function askingFields(note) {
  const { asked, values } = chosenDocument(), context = asking(), { sponsors, occasion } = context;
  if (asked?.failed) return note("Last year's sponsors could not be loaded.") + '<div class="wide"><button type="button" class="secondary" data-run="ask">Try again</button></div>';
  if (!asked?.out) return note("Loading…");
  if (!sponsors.length)
    return note(
      !asked.out.from
        ? s.event.General ? "No cashbook of an earlier year is kept here." : "Last year's event was not found. It is the one this event was copied from, or the one of the same name in the fiscal year before."
        : asked.out.sponsors.some((x) => x.Here) ? "All of last year's sponsors have been taken over already." : "No sponsors were recorded last year.",
    );
  values.until ??= replyDay(today(), occasion?.Starts);
  return (
    askFields(asked.out.from, sponsors, documentRequest("asking", values, rows(), context).recipients) + '<div class="doc-pair wide">' +
    (s.event.General && occasions().length ? documentSelect("occasion", "For the event", [["", "None in particular"], ...occasions().map((e) => [e.ID, e.Name, true])]) : "") +
    '<label>Reply by<input type="date" name="until" value="' + esc(values.until) + '" min="' + esc(today()) + '"></label></div>'
  );
}
// Several invoices in one run are offered where more than one is due, and
// while the page shows what the last run issued.
const severalOffered = (list) =>
  !offlineEnabled && writableWorkspace() && (!!chosenDocument().done || [false, true].some((cash) => invoicesDue(list, cash).length > 1));
function severalFields(list, options, note) {
  const values = chosenDocument().values;
  values.sponsorship = severalInvoices;
  if (values.methodFor !== severalInvoices) {
    values.methodFor = severalInvoices;
    values.method = invoicesDue(list, false).length ? "transfer" : "cash";
  }
  const cash = values.method === "cash", due = invoicesDue(list, cash);
  return (
    documentSelect("sponsorship", "Sponsorship", options, true) +
    (due.length
      ? runFields(due, documentRequest("invoice", values, list).subjects, (r) => described(r) + (cash ? " · " + dat(r.Data.Date) : ""))
      : note(cash ? "No payment is waiting for its invoice." : "No sponsorship is waiting for its invoice.")) +
    '<div class="doc-pair wide">' + documentSelect("method", "Payment method", [["transfer", "Bank transfer"], ["cash", "Payment received"]]) +
    // One day for all of them: today, unless another is chosen.
    (due.length ? documentDateField({ ID: severalInvoices, Data: {} }) : "") + "</div>"
  );
}
// What the form shows becomes the export request, so a preselected entry counts like a chosen one.
function documentRequestOf(form) {
  const choice = chosenDocument(),
    data = new FormData(form);
  for (const name of new Set(
    [...form.querySelectorAll("#doc-fields [name]")].map((el) => el.name),
  ))
    // Of the folder's sheets those left out are kept, so one that has nothing
    // to show yet comes along once it has.
    if (name === "sheets") choice.values.leftOut = [...form.querySelectorAll('[name="sheets"]:enabled:not(:checked)')].map((el) => el.value);
    else if (name === "invoices" || name === "asked") {
      // Those of the other payment method keep their ticks.
      const asks = name === "asked", kept = asks ? "unasked" : "unticked", before = asks ? unaskedToday(choice.values.unasked, rows()) : choice.values.unticked || [];
      const boxes = [...form.querySelectorAll('[name="' + name + '"]:enabled')], listed = new Set(boxes.map((el) => el.value));
      choice.values[kept] = [...before.filter((id) => !listed.has(id)), ...boxes.filter((el) => !el.checked).map((el) => el.value)];
    }
    else choice.values[name] = name === "recipients" ? data.getAll(name) : data.get(name);
  return documentRequest(choice.doc, choice.values, rows(), asking());
}
// What an original is made from: the booking, the claim it pays, their contact,
// the organization and the template. The question to issue it holds for these
// as they were shown.
function originalSources({ subjects, ...request }) {
  if (subjects) return subjects.map((subject) => originalSources({ ...request, subject })).join(" ");
  const find = (id) => rows().find((r) => r.ID === id);
  const booking = find(request.subject),
    bill = booking?.Kind === "payment" ? find(booking.Data.Reference) : booking;
  // An invoice states what has been paid, so the claim's payments count as well.
  const payments = rows()
    .filter((r) => r.Kind === "payment" && bill && r.Data.Reference === bill.ID)
    .sort((a, b) => (a.ID < b.ID ? -1 : 1));
  return [
    booking,
    bill,
    find(bill?.Data.Contact || booking?.Data.Contact),
    find("organization"),
    approvedTemplate(profileID(request.profile)),
    ...payments,
  ]
    .map((r) => (r ? r.ID + "@" + (r.Version || r.Revision) : ""))
    .concat(interfaceLanguage())
    .join(" ");
}
function documentActions(kind, request) {
  if (request.subjects) return severalActions(request);
  if (request.asked) return asking().sponsors.length ? askActions(request.asked.length, s.event.General ? "Journal" : "Zahlungen") : "";
  const choice = chosenDocument(),
    several = kind.id === "letter" && request.recipients.length > 1,
    ready =
      kind.id === "letter"
        ? request.recipients.length > 0
        : kind.id === "folder"
          ? request.sheets.length > 0
          : !kind.original || !!request.subject;
  const save = (format, text, secondary = true) =>
    '<button type="button" data-act="docDownload" data-format="' +
    format +
    '"' +
    (secondary ? ' class="secondary"' : "") +
    (ready ? "" : " disabled") +
    ">" +
    text +
    "</button>";
  if (kind.id === "folder") {
    const pages = request.sheets.reduce((n, id) => n + (choice.pages?.[id] || 0), 0);
    return '<div class="actions">' + save("PDF", !pages ? "Download PDF" : pages === 1 ? "Download PDF (1 page)" : "Download PDF (" + pages + " pages)", false) + "</div>";
  }
  if (several)
    return (
      '<div class="actions">' +
      save("ZIP", request.recipients.length + " letters as ZIP", false) +
      "</div>"
    );
  const issued = kind.original && request.subject ? originalStanding(request.subject, request.profile) : null;
  if (issued)
    return (
      '<div class="doc-issued"><p>Original no. ' +
      issued.number +
      " was issued on " +
      dat(issued.date) +
      ' and is archived.</p><div class="actions">' +
      originalButtons(issued) +
      "</div>" +
      sendingOf(issued) +
      "</div>"
    );
  if (!kind.original || !writableWorkspace())
    return (
      '<div class="actions">' +
      save("PDF", "Download PDF", false) +
      save("DOCX", "Download Word") +
      "</div>"
    );
  // Only Admin and Write reach this point, and both may use the donor's details.
  const numbers = availableNumbers(s);
  if (choice.confirming && ready && numbers) {
    const subject = rows().find((r) => r.ID === request.subject);
    return (
      '<div class="doc-confirm" role="group" aria-label="Issue original"><p><strong>Issue original no. ' +
      s.nextNumber +
      "?</strong></p><p>" +
      esc(kind.name + " · " + bookingCaption(subject)) +
      '</p><div class="actions"><button type="button" data-act="docIssue" data-number="' +
      s.nextNumber +
      '" data-sources="' +
      esc(originalSources(request)) +
      '">Yes, issue</button>' +
      button("docCancel", "Cancel", true) +
      "</div></div>"
    );
  }
  return (
    '<div class="actions"><button type="button" data-act="docConfirm"' +
    (ready && numbers ? "" : " disabled") +
    ">Issue original</button>" +
    save("PDF", "Draft as PDF") +
    save("DOCX", "Draft as Word") +
    '</div><p class="doc-hint">' +
    (numbers
      ? "The original receives receipt number " +
        s.nextNumber +
        " and is archived. After that it can only be corrected."
      : "No receipt numbers are available, so no original can be issued.") +
    "</p>"
  );
}
function severalActions(request) {
  const { confirming, done } = chosenDocument();
  return runActions(invoicesDue(rows(), request.profile === 1), request.subjects, {
    next: s.nextNumber, left: availableNumbers(s), asking: confirming, sources: originalSources(request), done,
  });
}
// Whose document an invoice is, as the list of a run names it.
function invoiceRecipient(subject) {
  const byID = new Map(rows().map((r) => [r.ID, r])), booking = byID.get(subject), claim = booking?.Kind === "payment" ? byID.get(booking.Data.Reference) : booking;
  return byID.get(claim?.Data.Contact || booking?.Data.Contact)?.Data.Label || claim?.Data.Label || "";
}
// Of several, what went wrong is said with whose it is. What the organization's
// profile lacks concerns them all.
const invoiceError = (subject, err) =>
  documentFix(err.message)?.[0] === "Verwaltung" ? err : Error(verbatim(invoiceRecipient(subject)) + " · " + err.message, { cause: err });
// An original needs more than its draft. Of several, each is checked before
// the first is issued.
function checkOriginals(snapshot, { subjects, ...request }) {
  if (!subjects) return void snapshot(request.profile, s, rows(), { ...request, number: s.nextNumber });
  // Their one day lies within the limits of its field.
  const day = article.querySelector('#documents [name="issueDate"]')?.validity;
  if (day?.rangeOverflow) throw Error("The document date cannot be in the future.");
  if (day?.rangeUnderflow) throw Error("The document date cannot be earlier than the latest issued original.");
  if (!request.date) throw Error("Enter the document date as a calendar day.");
  for (const [i, subject] of subjects.entries())
    try {
      const booked = rows().find((r) => r.ID === subject).Data.Date || "";
      if (booked <= today() && request.date < booked) throw Error("The document date cannot be earlier than its booking.");
      snapshot(request.profile, s, rows(), { ...request, subject, number: s.nextNumber + i });
    } catch (err) {
      throw invoiceError(subject, err);
    }
}
// Whether an address fits its window shows only once a letter is drawn. Of
// several, each is drawn before they are asked for. Where others are ticked or
// another day is chosen meanwhile, those are asked for with a click of their own.
async function originalsFit(button, request) {
  const { subjects, ...one } = request;
  if (!subjects) return true;
  const form = article.querySelector("#documents"), asked = JSON.stringify(request);
  const still = () => form.isConnected && JSON.stringify(documentRequestOf(form)) === asked;
  button.disabled = true;
  button.textContent = "Checking…";
  const { snapshot, render: renderDocument } = await import("./export.js");
  for (const [i, subject] of subjects.entries())
    try {
      if (!still()) return false;
      await renderDocument(snapshot(one.profile, s, rows(), { ...one, subject, number: s.nextNumber + i }));
    } catch (err) {
      if (still()) {
        showTicks(form);
        blockOriginal(request, invoiceError(subject, err));
      }
      return false;
    }
  return still();
}
// Another account may have issued one meanwhile; the page then shows it.
function refuseIssued(request) {
  const issued = (request.subjects || [request.subject]).find((subject) => originalStanding(subject, request.profile));
  if (!issued) return;
  const err = Error("An original has been issued for this booking in the meantime.");
  show();
  focusDocumentAction();
  throw request.subjects ? invoiceError(issued, err) : err;
}
// Issues the invoices ticked, one after the other. An original is final once it
// has its number, so all are checked first, and the run ends at the first one
// that fails. Those issued come as one PDF; the others stay ticked.
let runEnds = false;
async function issueSeveral(request) {
  const { snapshot } = await import("./export.js");
  checkOriginals(snapshot, request);
  const choice = chosenDocument(), count = request.subjects.length, items = [];
  // All in the language they were checked in, whatever is chosen meanwhile.
  const wanted = { ...request, language: interfaceLanguage() };
  let failure = null;
  runEnds = false;
  for (const part of article.querySelectorAll("#documents > :not(#doc-actions)")) part.inert = true;
  for (const [i, subject] of request.subjects.entries()) {
    if (runEnds || failure) break;
    showRun(article.querySelector("#doc-actions"), i + 1, count, invoiceRecipient(subject));
    const number = s.nextNumber;
    try {
      items.push(await issueOriginal(request.profile, { ...wanted, subject }));
    } catch (err) {
      if (err.signedOut || err.status === 401) throw err;
      // Where the answer was lost the records say whether it was issued.
      await sync().catch(() => {});
      const issued = originalStanding(subject, request.profile);
      if (issued?.number === number) items.push(issued.row);
      else failure = invoiceError(subject, err);
    }
  }
  choice.done = { items: items.map((r) => ({ subject: r.Data.Reference, number: r.Data.Number })), failed: items.length < count };
  if (items.length) await saveSeveral(items).catch((err) => { failure ??= err; });
  if (failure) throw failure;
}
// Issued originals as one PDF to print.
async function saveSeveral(originals) {
  const { joinedOriginals } = await import("./export.js"), numbers = originals.map((r) => r.Data.Number);
  const pdf = await joinedOriginals(await Promise.all(originals.map(async (r) => (await issuedFile(r, "PDF")).arrayBuffer())));
  if (originals.length === 1) return download(pdf, documentFile(originals[0].Data.Label, originals[0].Data.Reference, originals[0].Data.Date, numbers[0], "pdf"));
  download(pdf, fileName([translatedIn(interfaceLanguage(), "Invoices"), s.event.Name, Math.min(...numbers) + "-" + Math.max(...numbers)], "pdf"));
}
article.addEventListener("click", (e) => {
  const b = e.target.closest?.("[data-run], [data-turn], [data-run-contact]"), form = article.querySelector("#documents");
  if (!b || !form || (busy && b.dataset.run !== "stop")) return;
  const choice = chosenDocument(), { run, turn, runContact } = b.dataset;
  if (run === "stop") {
    // The second click of a double click on the button before is no stop.
    if (e.detail > 1) return;
    runEnds = true;
    b.disabled = true;
    b.textContent = "Stopping after this one …";
  } else if (run === "ask") {
    choice.asked = null;
    paintDocumentForm();
  } else if (run === "ticks") {
    const boxes = [...form.querySelectorAll('.doc-run [type="checkbox"]:enabled')], ticked = !boxes.some((box) => box.checked);
    for (const box of boxes) box.checked = ticked;
    choice.confirming = false;
    showTicks(form);
    refreshProof();
  } else if (run === "again")
    action(async () => {
      // One corrected since is handed out as it is in force.
      const originals = choice.done.items.map(({ subject }) => currentOriginal(rows(), subject).row);
      await notePrints(originals);
      await saveSeveral(originals);
    });
  else if (turn) {
    const { subjects, recipients, subject } = documentRequestOf(form), list = subjects || recipients;
    choice.values.shown = list[(list.indexOf(subject) + Number(turn) + list.length) % list.length];
    refreshProof();
  } else if (runContact)
    action(async () => {
      page = "Kontakte";
      filter = "";
      chosenContact = runContact;
      show();
      article.focus();
    });
});
// How many invoices or letters are ticked, and what follows from it.
function showTicks(form) {
  const request = documentRequestOf(form), count = form.querySelector("#run-count");
  if (count) {
    count.textContent = request.asked ? askCount(asking().sponsors, request.recipients) : runCount(invoicesDue(rows(), request.profile === 1), request.subjects);
    const all = form.querySelector('[data-run="ticks"]');
    if (all) all.textContent = (request.subjects || request.recipients).length ? "None" : "All";
  }
  form.querySelector("#doc-actions").innerHTML = documentActions(documentKind(chosenDocument().doc), request);
}
// Saving and correcting an issued original, in the list and next to the form.
function originalButtons(item) {
  const key = esc(item.row.ID),
    allowed = ![2, 12].includes(item.profile) || canUseDonorData(),
    file = (format, text) =>
      '<button type="button" class="secondary" data-file="' +
      key +
      '" data-format="' +
      format +
      '"' +
      (allowed ? "" : " disabled") +
      ">" +
      text +
      "</button>";
  return (
    file("PDF", "PDF") +
    file("DOCX", "Word") +
    // Saves the PDF like the PDF button, then opens the mail program.
    (allowed
      ? '<button type="button" class="secondary" data-file="' + key + '" data-format="PDF" data-mail="">Prepare email</button>'
      : "") +
    // Of the rounds of a reminder only the latest is corrected.
    (allowed && writableWorkspace() && item.replacedBy === null && !item.overtaken && [0, 1, 2, 11, 12, 13].includes(item.profile)
      ? '<button type="button" class="secondary" data-act="docCorrect" data-original="' +
        key +
        '">Correct</button>'
      : "")
  );
}
// An issued original as the records hold it now: read again, they may hold
// its details only then.
const issuedOriginal = (id) => issuedOriginals(rows()).find((entry) => entry.row.ID === id);
// Opens the mail program with an issued original's recipient, subject and a
// short text filled in, once its PDF is saved; the cashier attaches the file
// and sends it. Nothing leaves the server for this.
function mailOriginal(item) {
  const byID = new Map(rows().map((r) => [r.ID, r]));
  const subject = byID.get(item.subject);
  const bill = subject?.Kind === "payment" ? byID.get(subject.Data.Reference) : subject;
  const contact = byID.get(bill?.Data.Contact || subject?.Data.Contact);
  // The address belongs to the recipient the document names (mailRecipient).
  const { address, unrecorded, changed: renamed } = mailRecipient(item, contact);
  const sender = rows().find((r) => r.Kind === "organization")?.Data.Label || "";
  const lang = interfaceLanguage();
  const title = translatedIn(lang, item.name) + " " + translatedIn(lang, "No.") + " " + item.number;
  const body = translatedIn(lang, "Good day,") + "\n\n" +
    translatedIn(lang, "Please find attached " + translatedIn(lang, item.name) + " no. " + item.number + " of " + dat(item.date) + ".") +
    "\n\n" + translatedIn(lang, "Kind regards") + (sender ? "\n" + sender : "");
  const link = document.createElement("a");
  // Mail programs read the address with its "@" as typed.
  link.href = "mailto:" + encodeURIComponent(address).replaceAll("%40", "@") + "?subject=" + encodeURIComponent(title) + "&body=" + encodeURIComponent(body);
  link.click();
  const next = address ? "The PDF is saved; attach it to the email that opened."
    : renamed && unrecorded ? "The PDF is saved. This document does not record its recipient: enter the recipient in the email that opened."
    : renamed ? "The PDF is saved. The contact's name or address changed since this document was issued: enter the recipient in the email that opened."
    : "The PDF is saved. The contact has no email address: enter the recipient in the email that opened.";
  confirmDone(next);
  return next;
}
// How an original reached its recipient, in the lists and next to the form.
const sendingOf = (item, notes = sendingNotes(rows())) =>
  offlineEnabled || !item ? "" : sendingState(item, notes, { closed: s.closed, writable: writableWorkspace() });
// Notes that originals went out: one of them, or several at once. said: what
// is left to do for the email just prepared, which is asked about.
function openSending(trigger, items, said = "") {
  if (!items.length) throw Error("This original is no longer available.");
  const one = items.length === 1 ? items[0] : null, note = one && noteOf(one, sendingNotes(rows()));
  const place = trigger.closest("#doc-actions") ? "#doc-actions " : trigger.closest(".originals") ? ".originals " : "";
  openEditor(trigger, said ? "Was the email sent?" : "Record sending",
    (said ? "<p>" + esc(said) + "</p>" : "") +
      form("sending", sendingFields(items, note, said ? "email" : "", today()), note ? "Save" : "Record sending",
        (note ? '<button type="button" class="secondary" data-sending-remove>Remove record</button>' : "") + button("cancel", said ? "Not yet" : "Cancel", true)));
  const f = entryDialog.querySelector("#sending"), opened = sendingNotes(rows());
  bindTicks(f);
  const save = (given) => action(async () => {
    const ticked = new FormData(f).getAll("original"), chosen = one ? items : items.filter((item) => ticked.includes(item.row.ID));
    if (!chosen.length) throw Error("Tick at least one document.");
    // The notes as they stand now: another account may have made some of them
    // meanwhile, and a save whose answer was lost may have arrived.
    await sync();
    const notes = sendingNotes(rows()), { open, taken } = stillToNote(chosen, opened, notes, given);
    if (open.length) await queueBatch(open.map((item) => sendingEntry(item, notes, given)));
    show();
    // The keyboard continues at the note, in the place it was made from.
    if (one) entryTrigger = article.querySelector(place + '[data-sending="' + CSS.escape(one.row.ID) + '"]');
    closeEditor();
    const left = taken.length && "Changed meanwhile and left as it is: no. " + taken.map((item) => item.number).join(", ") + ".";
    confirmDone([taken.length < chosen.length && (given.way ? "The sending is recorded." : "The record of the sending is removed."), left].filter(Boolean).join(" "));
  });
  f.addEventListener("submit", (event) => {
    event.preventDefault();
    event.stopPropagation();
    const given = new FormData(f);
    save({ way: String(given.get("way")), date: String(given.get("date")), text: String(given.get("note")).trim() });
  });
  f.querySelector("[data-sending-remove]")?.addEventListener("click", () => save({ date: today() }));
}
// Those not sent yet which the search leaves in the list, or all where it shows none.
function openUnsent(trigger) {
  const notes = sendingNotes(rows()), waiting = issuedOriginals(rows()).filter((item) => unsent(item, notes));
  const seen = new Set([...article.querySelectorAll(".originals tr:not([hidden]) [data-sending]")].map((b) => b.dataset.sending));
  const shown = waiting.filter((item) => seen.has(item.row.ID));
  openSending(trigger, shown.length ? shown : waiting);
}
// Hands out the file of an issued original, for an email as well.
async function handOut(b) {
  const id = b.dataset.file, ext = b.dataset.format, mail = b.dataset.mail !== undefined, item = issuedOriginal(id);
  // A donation original is only delivered with the reporting data unlocked.
  let reread = item && [2, 12].includes(item.profile) && !fileAvailable(item.row.Data) && (await unlockDonorData());
  // After a request the server did not confirm, such as a print entry whose
  // answer was lost, the records are read again before the next one.
  if (!reread && !offlineEnabled && unconfirmedWrites.has(s.event.ID)) {
    await sync();
    reread = true;
  }
  try {
    const next = await reprint(rows().find((r) => r.ID === id), ext, mail && issuedOriginal(id));
    // Whether it went out only the person knows, once back from the mail program.
    if (next && !offlineEnabled && writableWorkspace() && unsent(issuedOriginal(id), sendingNotes(rows()))) openSending(b, [issuedOriginal(id)], next);
  } finally {
    if (reread) {
      // The list and the preview now show what the records read from the server say.
      const place = b.closest("#doc-actions") ? "#doc-actions" : ".originals";
      show();
      const again = article.querySelector(place + ' [data-file="' + CSS.escape(id) + '"][data-format="' + ext + '"]' + (mail ? "[data-mail]" : ""));
      if (entryDialog.open) entryTrigger = again;
      else again?.focus();
    }
  }
}
// After the page was drawn anew, the keyboard continues at the first action of the document.
const focusDocumentAction = () =>
  article.querySelector("#doc-actions button:not([disabled])")?.focus();
// A document that cannot be made keeps its buttons, disabled, with the reason
// beside them and a way to where it is put right.
function documentFix(message) {
  if (/price/i.test(message)) return s.event.General ? null : ["Preise", "Open prices"];
  if (/cash donation|cash payment|payment is recorded|related transaction|corresponding payment/i.test(message))
    return [s.event.General ? "Journal" : "Zahlungen", s.event.General ? "Open cashbook" : "Open payments"];
  if (/recipient|donor/i.test(message)) return ["Kontakte", "Open contacts"];
  // The approved print background is uploaded with the receipt template.
  if (/print background/i.test(message)) return canManageTemplates() ? ["Vorlagen", "Manage templates"] : null;
  if (/organization|account details|legal text|receipt text|fire brigade/i.test(message))
    return ["Verwaltung", "Open organization profile"];
  if (/cash count|change float/i.test(message)) return s.event.General ? null : ["Geldtaschen", "Open wallets"];
  return null;
}
function blockDocumentActions(message, acts, reason = message) {
  const actions = article.querySelector("#doc-actions");
  if (!actions || !message) return;
  for (const act of acts)
    for (const b of actions.querySelectorAll('[data-act="' + act + '"]')) b.disabled = true;
  actions.querySelector(".doc-blocked")?.remove();
  const fix = documentFix(reason);
  actions.insertAdjacentHTML(
    "beforeend",
    '<p class="doc-blocked">' + esc(message) + (fix ? " " + route(fix[0], fix[1]) : "") + "</p>",
  );
}
// What was found missing for an original still holds when its buttons are drawn again.
function blockOriginal(request, err) {
  originalBlocked = { request: JSON.stringify(request), message: err.message, reason: (err.cause || err).message };
  blockDocumentActions(err.message, ["docConfirm", "docIssue"], originalBlocked.reason);
}
// A document that can be made but lacks something worth knowing says so
// beside its buttons, with a way to where it is added, and blocks nothing.
function noteDocument(message) {
  const actions = article.querySelector("#doc-actions");
  if (!actions || actions.querySelector(".doc-blocked, .doc-note")) return;
  const fix = documentFix(message);
  actions.insertAdjacentHTML(
    "beforeend",
    '<p class="doc-note">' + esc(message) + (fix ? " " + route(fix[0], fix[1]) : "") + "</p>",
  );
}
function paintDocumentForm(focus = "") {
  const form = article.querySelector("#documents");
  if (!form) return;
  const kind = documentKind(chosenDocument().doc);
  form.querySelector("#doc-fields").innerHTML = documentFields(kind);
  const request = documentRequestOf(form);
  form.querySelector("#doc-actions").innerHTML = documentActions(kind, request);
  if (originalBlocked?.request === JSON.stringify(request))
    blockDocumentActions(originalBlocked.message, ["docConfirm", "docIssue"], originalBlocked.reason);
  if (focus) form.querySelector(focus)?.focus();
  void fillAsked();
}
// A template is shown with sample bookings, so the preview has a recipient, an
// amount and prices even in a workspace that has none yet.
function templateSnapshot(snapshot, index, source = s) {
  let list = rows();
  if (index in sampleSubject) list = [...list, ...sampleRows(today())];
  // The drinks and the food cards print one category each, the guest list all of them.
  const category = { 3: "Getränk", 4: "Essen" }[index];
  if (
    index >= 3 &&
    index <= 5 &&
    !list.some(
      (r) =>
        r.Kind === "price" &&
        r.Data.Status === "Freigegeben" &&
        (!category || r.Data.Category === category),
    )
  )
    list = [...list, ...samplePrices(today())];
  return snapshot(index, source, list, {
    version: "draft",
    subject: sampleSubject[index] || "",
    number: null,
    ...(index === 14 ? { asked: sampleAsked(today()), until: replyDay(today()), occasion: s.event.General ? null : s.event } : {}),
  });
}
// Shows the document as it would be created now. What prevents a preview is
// said in its place instead of raising an error on the page.
async function refreshProof() {
  const revision = ++proofRevision;
  proofLanguage = interfaceLanguage();
  const host = article.querySelector("#proof-sheet"),
    status = article.querySelector("#proof-status"),
    note = article.querySelector("#proof-note");
  if (!host) return;
  const editor = article.querySelector("#template"),
    form = article.querySelector("#documents");
  const tell = (text) => {
    host.replaceChildren();
    host.removeAttribute("aria-busy");
    status.textContent = "";
    note.textContent = text;
    note.hidden = false;
  };
  try {
    const { snapshot, render: renderDocument } = await import("./export.js");
    if (revision !== proofRevision) return;
    let snap, name, issued, profile;
    if (editor) {
      const index = profiles.findIndex((_, i) => profileID(i) === templateChoice);
      profile = index;
      name = profiles[index];
      // The sheet of the settings before stays in place, dimmed, while someone types.
      host.setAttribute("aria-busy", "true");
      status.textContent = "Loading…";
      note.hidden = true;
      snap = templateSnapshot(snapshot, index);
    } else {
      const kind = documentKind(chosenDocument().doc),
        request = documentRequestOf(form);
      profile = request.profile;
      originalBlocked = null;
      const several = request.subjects || request.recipients || [], turn = article.querySelector("#proof-turn");
      turn.hidden = several.length < 2;
      turn.querySelector("span").textContent = several.indexOf(request.subject) + 1 + " of " + several.length;
      if (request.recipients && !request.recipients.length)
        return tell(request.asked && !asking().sponsors.length ? "Nothing to preview yet." : "Choose at least one recipient.");
      if (kind.id === "folder" && !request.sheets.length)
        return tell("Choose at least one sheet.");
      if (kind.original && !request.subject)
        return tell("Nothing to preview yet.");
      // The sheet of the choice before is not shown next to the new choice.
      host.setAttribute("aria-busy", "true");
      status.textContent = "Loading…";
      note.hidden = true;
      article.querySelector("#doc-actions .doc-note")?.remove();
      if (kind.id === "folder") {
        await showFolder(request, host, status, () => revision === proofRevision && host.isConnected);
        return;
      }
      issued = kind.original ? originalStanding(request.subject, request.profile) : null;
      // The booking may have changed since its original was issued: the
      // archived document is shown, as the buttons next to it hand it out.
      if (issued && !fileAvailable(issued.row.Data))
        return tell("The archived original is not shown while reporting data is locked.");
      name = issued ? issued.name : kind.name;
      if (!issued) {
        try {
          snap = snapshot(request.profile, s, rows(), { ...request, number: null });
        } catch (err) {
          blockDocumentActions(err.message, ["docDownload", "docConfirm"]);
          throw err;
        }
        // An original needs more than its draft: say so before Issue is pressed.
        // A donor's details are unlocked by Issue itself, so they are checked then.
        if (kind.original && writableWorkspace() && availableNumbers(s) &&
            (s.donorAccess || ![2, 12].includes(request.profile)))
          try {
            checkOriginals(snapshot, request);
          } catch (err) {
            blockOriginal(request, err);
          }
        // An invoice without the approved invoice text carries no tax note.
        if ([0, 1].includes(request.profile) && !rows().find((r) => r.Kind === "organization")?.Data.Fields?.legal)
          noteDocument("No approved invoice text is stored in the organization profile, so this invoice carries no tax note.");
      }
    }
    // The A6 receipt on an uploaded LFK form is shown as its PDF, which the
    // Word file cannot carry: an issued one as archived.
    const onForm = profile === 2 && (!!issued || !!snap.lfk);
    const made = !issued ? await renderDocument(snap) : onForm ? { pdf: await issuedFile(issued.row, "PDF") } : { docx: await issuedFile(issued.row, "DOCX") };
    if (revision !== proofRevision || !host.isConnected) return;
    const sheet = document.createElement("div");
    host.replaceChildren(sheet);
    await showProof(sheet, made, onForm);
    if (revision !== proofRevision || !sheet.isConnected) return;
    host.removeAttribute("aria-busy");
    note.hidden = true;
    status.textContent = issued
      ? name + " · No. " + issued.number + " · Archived original"
      : name +
        " · " +
        paperName(snap) +
        " · " +
        (editor && s.drafts?.[templateChoice]
          ? "Draft"
          : snap.templateVersion
            ? "Template version " + snap.templateVersion
            : "Standard template");
  } catch (err) {
    if (revision === proofRevision && host.isConnected)
      tell(err.message || "Could not load the print preview.");
  }
}
const pageCount = (n) => (!n ? "" : n === 1 ? "1 page" : n + " pages");
// The event folder as it is printed now.
async function makeFolder(sheets) {
  const { eventFolder } = await import("./export.js");
  return eventFolder({
    event: s.event.Name,
    organization: rows().find((r) => r.Kind === "organization")?.Data.Label,
    starts: s.event.Starts,
    ends: s.event.Ends,
    rows: rows(),
    release: pageRelease.split(" · ")[0],
  }, sheets, interfaceLanguage());
}
// Shows its pages, and beside each sheet how many it has.
async function showFolder(request, host, status, wanted) {
  const language = interfaceLanguage(), made = await makeFolder(request.sheets);
  const { displayPages } = await import("./pdf-preview.js");
  if (!wanted()) return;
  chosenDocument().pages = made.pages;
  for (const said of article.querySelectorAll("#doc-fields [data-sheet]"))
    if (made.pages[said.dataset.sheet]) said.textContent = pageCount(made.pages[said.dataset.sheet]);
  article.querySelector("#doc-actions").innerHTML = documentActions(documentKind("folder"), request);
  const sheet = document.createElement("div");
  host.replaceChildren(sheet);
  await displayPages(sheet, made.pdf, (text) => translatedIn(language, text), (n, count) => {
    if (!wanted()) return;
    host.removeAttribute("aria-busy");
    status.textContent = "Event folder · A4 · Page " + n + " of " + count;
  });
}
function previewPanel(hint) {
  return (
    '<section class="proof"><div class="doc-preview-head"><h2>Preview</h2><span id="proof-status"></span></div>' +
    '<div id="proof-turn" hidden><button type="button" class="secondary icon-button" data-turn="-1" aria-label="Previous document" title="Previous document">' + icon("ChevronLeft") +
    '</button><span role="status"></span><button type="button" class="secondary icon-button" data-turn="1" aria-label="Next document" title="Next document">' + icon("ChevronRight") + '</button></div><div role="status"><p id="proof-note" class="muted" hidden></p></div><div id="proof-sheet" translate="no"></div><p class="doc-hint">' +
    hint +
    "</p></section>"
  );
}
// Creates what the Documents page or a booking's dialog asks for: a draft, a
// numbered original, a corrected original or a set of letters.
async function exportDocument(vals, workspace = "") {
  const { snapshot, render: renderDocument } = await import("./export.js");
  if (workspace && workspace !== s.event.ID)
    throw Error("The selected workspace has changed.");
  if (vals.sheets) {
    const { pdf } = await makeFolder(vals.sheets);
    download(pdf, fileName([translatedIn(interfaceLanguage(), "Event folder"), s.event.Name, today()], "pdf"));
    return;
  }
  if (vals.subjects) return issueSeveral(vals);
  // All letters in one file to print, or to go on writing in Word.
  if (vals.asked) {
    const { requestLetters } = await import("./export.js"), ext = vals.format === "DOCX" ? "docx" : "pdf";
    const made = await requestLetters(vals.recipients.map((subject) => snapshot(vals.profile, s, rows(), { ...vals, subject })));
    const whose = vals.asked.length === 1 ? vals.asked[0].name : vals.occasion?.Name || s.event.Name;
    download(made[ext], fileName([translatedIn(interfaceLanguage(), "Ask sponsors"), whose, today()], ext));
    return;
  }
  if (vals.recipients?.length > 1) {
    const files = {};
    for (const subject of vals.recipients) {
      const snap = snapshot(6, s, rows(), { subject });
      const { pdf, docx } = await renderDocument(snap);
      // Named for the recipient; the same contact twice keeps both letters.
      let name = documentFile(snap.title, subject, snap.date, null, "").slice(0, -1);
      if (files[name + ".pdf"]) name += "_" + subject.slice(0, 8);
      files[name + ".pdf"] = new Uint8Array(await pdf.arrayBuffer());
      files[name + ".docx"] = new Uint8Array(await docx.arrayBuffer());
    }
    download(
      new Blob([zipSync(files)], { type: "application/zip" }),
      fileName([translatedIn(interfaceLanguage(), "Thank-you letters")], "zip"),
    );
    return;
  }
  const i = Number(vals.profile),
    original = ["Original", "Korrektur"].includes(vals.format);
  let previous, round = "";
  if (original) {
    canWrite();
    if ([2, 12].includes(i) && !s.donorAccess)
      throw Error(
        offlineEnabled
          ? "Numbered donation receipts require a prepared receipt profile."
          : s.event.General
            ? "Unlock reporting data under Donations first."
            : "Unlock donation reporting data under Payments and costs first.",
      );
    if (vals.version === "draft")
      throw Error("Originals require an approved version.");
    if (![0, 1, 2, 11, 12, 13].includes(i) || !vals.subject)
      throw Error(
        "Select an invoice or donation with a linked transaction before issuing an original.",
      );
    // A reminder sent again is a round of its own; a correction stays in
    // the round of the reminder it corrects.
    round = i === 13 && vals.format !== "Korrektur" ? reminderRound(vals.subject) : "";
    const old = rows().find((r) => r.ID === originalKey(vals.subject, i, round));
    if (vals.format === "Korrektur") {
      // The original in force is the one no correction replaced, whatever its number.
      const inForce = currentOriginal(rows(), vals.subject, seriesForProfile(i));
      if (!old || !inForce || (vals.revisionReason || "").trim().length < 3)
        throw Error(
          "Select an issued original and enter a reason for the correction.",
        );
      previous = inForce.number;
      round = inForce.row.Data.Fields?.round || "";
    }
    if (old && !previous) {
      await reprint(old, "PDF");
      return;
    }
    // Online anyone who keeps the books issues it, from their own numbers; an
    // offline device prints before it syncs, so only for its own bookings.
    if ((offlineEnabled && rows().find((r) => r.ID === vals.subject)?.Device !== s.device) || availableNumbers(s) === 0)
      throw Error("Issuing permission or reserved numbers are missing.");
    if (!offlineEnabled) {
      const row = await issueOriginal(i, vals, previous, round), { Label, Date: date, Number: number } = row.Data;
      // It is issued even if its file does not arrive, so nothing here is to be repeated.
      const file = await issuedFile(row, "PDF").catch((error) => {
        if (error.signedOut) throw error;
      });
      if (file) download(file, documentFile(Label, vals.subject, date, number, "pdf"));
      else confirmNext = "The document is issued as no. " + number + ", but its file did not arrive. Save it once the connection is back.";
      return;
    }
  }
  const snap = snapshot(i, s, rows(), {
    ...vals,
    number: original ? s.nextNumber : null,
  });
  if (previous) {
    snap.previousNumber = previous;
    snap.revisionReason = vals.revisionReason;
    const correction = replacementNote(snap.tables?.letterhead, previous, vals.revisionReason, snap.language);
    if (snap.tables) snap.tables.after.push(correction);
    else snap.lines.push(correction);
  }
  const blobs = await renderDocument(snap);
  if (original) {
    const next = structuredClone(s);
    const digest = async (b) =>
      Array.from(
        new Uint8Array(
          await crypto.subtle.digest("SHA-256", await b.arrayBuffer()),
        ),
        (n) => n.toString(16).padStart(2, "0"),
      ).join("");
    snap.archive = {
      device: s.device,
      user: s.user,
      issuedAt: new Date().toISOString(),
      renderBuild: __BONFIRE_RENDER_BUILD__,
      fontPreset: snap.font,
      pdfSHA256: await digest(blobs.pdf),
      docxSHA256: await digest(blobs.docx),
      appAssets: offlineEnabled
        ? (await caches.keys()).filter((k) => k.startsWith("bonfire-"))
        : [],
      sourceRevision: rows().find((r) => r.ID === vals.subject)?.Revision,
    };
    const d = {
      Label: snap.title,
      Date: snap.date,
      Reference: vals.subject,
      Fields: previous
        ? { previous: String(previous), reason: vals.revisionReason }
        : {},
      Number: next.nextNumber++,
      PDF: await b64(blobs.pdf),
      DOCX: await b64(blobs.docx),
      Note: JSON.stringify(snap),
    };
    if (seriesForProfile(i)) d.Fields.series = seriesForProfile(i);
    if (round) d.Fields.round = round;
    next.ops.push({
      LocalTime: new Date().toISOString(),
      ID: crypto.randomUUID(),
      Seq: ++next.seq,
      Target: originalKey(vals.subject, i, round) + (previous ? ":after:" + previous : ""),
      Base: 0,
      Kind: "original",
      Data: d,
    });
    await commit(next);
  }
  const ext = vals.format === "DOCX" ? "docx" : "pdf";
  download(blobs[ext], documentFile(snap.title, vals.subject, snap.date, snap.number, ext));
}
// Issues one original online: the server makes the document and archives it
// under the next number.
async function issueOriginal(i, vals, previous = null, round = "") {
  const fields = previous ? { previous: String(previous), reason: vals.revisionReason } : {};
  if (seriesForProfile(i)) fields.series = seriesForProfile(i);
  if (round) fields.round = round;
  const target = originalKey(vals.subject, i, round) + (previous ? ":after:" + previous : "");
  await commit({
    ...s,
    ops: [{
      ID: crypto.randomUUID(), Target: target, Kind: "original",
      Data: {
        Label: "Issue original", Date: vals.date || today(), Number: s.nextNumber,
        Reference: vals.subject, Fields: fields,
        Note: JSON.stringify({
          profile: profileID(i), language: vals.language || interfaceLanguage(), date: vals.date || "",
          organization: rows().find((r) => r.ID === "organization")?.Version || "",
        }),
      },
    }],
  });
  const issued = rows().find((r) => r.ID === target);
  if (!issued || !fileAvailable(issued.Data)) throw Error("The issued original could not be loaded.");
  return issued;
}
// An original's key: its booking, its series beside the invoice or receipt,
// and for a reminder sent again its round.
const originalKey = (subject, profile, round = "") =>
  "original:" + subject + (seriesForProfile(profile) ? ":" + seriesForProfile(profile) : "") + (round ? ":" + round : "");
// The original a document request stands under, shown and handed out in place
// of a new one: none for a payment reminder whose days have passed, as the
// overview lists it again and the next round is issued.
function originalStanding(subject, profile) {
  const issued = currentOriginal(rows(), subject, seriesForProfile(profile));
  return issued && seriesForProfile(profile) === "reminder" && remindAgain(issued, today()) ? null : issued;
}
// A payment reminder sent again, once the one before has had its days, is
// the next round; "" while the reminder in force still stands, or for the first.
function reminderRound(subject) {
  const inForce = currentOriginal(rows(), subject, "reminder");
  if (!inForce || !remindAgain(inForce, today())) return "";
  const sent = rows().filter((r) => r.Kind === "original" && r.Data.Reference === subject && r.Data.Fields?.series === "reminder" && !r.Data.Fields?.previous);
  return String(sent.length + 1);
}
// Reporting data stays locked until an Admin or Write account asks for it; a
// donation receipt needs it for the donor's details.
async function unlockDonorData() {
  if (offlineEnabled || s.donorAccess || !keepsBooks(s.role)) return false;
  donorAccess = true;
  try {
    await sync();
  } catch (err) {
    donorAccess = false;
    throw err;
  }
  return true;
}
// Before an original is issued or corrected the page reads the server's
// current records, so the number and the original in force are checked against
// what others did in the meantime. A donation document unlocks reporting data
// with the same request; the answer says whether it did, since the document
// then states more than was shown.
async function refreshForOriginal(profile) {
  if ([2, 12].includes(profile) && (await unlockDonorData())) return true;
  await sync();
  return false;
}
// A new claim received in cash is saved with its payment, as one request.
function cashSponsorshipPayment(d, wallet, claim) {
  if (s.event.Accounts && !d.Account) throw Error("Select an account.");
  if (!s.event.General && !s.event.Accounts && !wallet)
    throw Error(choices(["wallet"]).some(([id]) => id) ? "Select the wallet that received the cash." : "Record a wallet for this event first, or choose Bank transfer to follow.");
  if (d.Fields.pledge === "Zurückgezogen") throw Error("A withdrawn pledge receives no payment.");
  if (d.Fields.pledge === "Offen") d.Fields.pledge = "Zugesagt";
  return ["payment", {
    Date: d.Date,
    Label: d.Label,
    Amount: d.Amount,
    Method: "Bar",
    Reference: claim,
    ...(d.Contact ? { Contact: d.Contact } : {}),
    ...(wallet ? { Wallet: wallet } : {}),
    ...(d.Account ? { Account: d.Account } : {}),
    Fields: {},
  }];
}
// The invoice a new sponsorship goes on to, once it is saved: paid in cash,
// the invoice that confirms the payment; by transfer, the one that asks for it.
let invoiceAfterSave = null;
function sponsorshipInvoice(claim, paidInCash, d) {
  if (!writableWorkspace()) return null;
  const cash = paidInCash ? rows().find((r) => r.Kind === "payment" && r.Data.Reference === claim) : null;
  if (cash) return { subject: cash.ID, profile: 1 };
  return d.Fields?.settlement === "transfer" ? { subject: claim, profile: 0 } : null;
}
// A document's print preview: its Word file, or for the A6 receipt on an
// uploaded LFK form its PDF, which alone carries the form.
async function showProof(host, made, onForm) {
  if (!onForm) return displayProof(host, made.docx);
  const { displayPdf } = await import("./pdf-preview.js");
  return displayPdf(host, made.pdf);
}
// The file behind each button that shares it: a phone lets a page share only
// right after the press, so it is fetched while the dialog opens.
const toShare = new WeakMap();
async function openRecordDocument(trigger, subject, profile) {
  const id = subject || trigger.dataset.recordDocument;
  let row = rows().find((r) => r.ID === id);
  if (row.Kind === "donation" && !s.donorAccess) {
    donorAccess = true;
    try {
      await sync();
    } catch (err) {
      donorAccess = false;
      throw err;
    }
    row = rows().find((r) => r.ID === id);
  }
  // A donation's receipt takes the form the Documents page would choose: the
  // form of its issued original, the A4 letter for a donor with an address,
  // otherwise the A6 receipt on the LFK form.
  const i =
    profile ??
    (row.Kind === "donation"
      ? receiptForm(rows(), id) === "letter" ? 12 : 2
      : { sponsorship: 0, payment: 11 }[row.Kind]);
  const existing = currentOriginal(rows(), id, seriesForProfile(i))?.row;
  if (existing) {
    const key = esc(existing.ID);
    openEditor(
      trigger,
      describedText(existing) + " · No. " + existing.Data.Number,
      '<div class="actions">' +
        ["PDF", "DOCX"]
          .map(
            (ext) =>
              '<button type="button" data-file="' +
              key +
              '" data-format="' +
              ext +
              '">' +
              "Save " + ext + "</button>",
          )
          .join("") +
        (navigator.canShare?.({
          files: [new File([""], "Receipt.pdf", { type: "application/pdf" })],
        })
          ? '<button type="button" data-share-original="' +
            key +
            '">Share PDF</button>'
          : "") +
        "</div>",
    );
    const share = entryDialog.querySelector("[data-share-original]");
    if (share) toShare.set(share, issuedFile(existing, "PDF").catch(() => null));
    return;
  }
  const { snapshot, render: renderDocument } = await import("./export.js");
  const hidden = (name, value) =>
    '<input type="hidden" name="' +
    name +
    '" value="' +
    esc(String(value)) +
    '">';
  const name = writes[row.Kind];
  const about = (r) =>
    described(r) + " · " + esc(dat(r.Data.Date)) + " · <strong>" + eur(r.Data.Amount) + "</strong>";
  const content = "<p data-issue-booking>" + about(row) + "</p>";
  const inputs =
    hidden("subject", id) +
    hidden("profile", i) +
    hidden("version", "active") +
    hidden("format", writableWorkspace() ? "Original" : "PDF") +
    (i === 12 && !writableWorkspace() ? refs("recipient", "Recipient", ["contact"]) : "") +
    '<div class="document-preview" data-receipt-preview translate="no"></div>' +
    (writableWorkspace() ? "<p data-issue-number><strong></strong></p>" : "");
  openEditor(
    trigger,
    name,
    content +
      form(
        "export",
        inputs,
        writableWorkspace() ? "Issue original" : "Save PDF preview",
      ),
  );
  const f = entryDialog.querySelector("form");
  f.dataset.event = s.event.ID;
  if (f.elements.recipient) f.elements.recipient.value = row.Data.Contact || "";
  const preview = () => {
    const vals = Object.fromEntries(new FormData(f)),
      snap = snapshot(i, s, rows(), vals);
    f.querySelector("[data-receipt-preview]").textContent = [
      ...(snap.tables?.address || []).map(verbatim),
      verbatim(snap.tables?.intro || snap.title),
    ].join(" · ");
  };
  f.addEventListener("change", preview);
  const proof = document.createElement("button");
  proof.type = "button";
  proof.textContent = "Print preview";
  const host = document.createElement("div");
  f.querySelector("[data-receipt-preview]").after(proof, host);
  // A draft can be saved before the original is issued, as on the Documents page.
  if (writableWorkspace()) {
    const draft = document.createElement("button");
    draft.type = "button";
    draft.className = "secondary";
    draft.textContent = "Draft as PDF";
    proof.after(draft);
    draft.onclick = () =>
      action(() => exportDocument({ ...Object.fromEntries(new FormData(f)), format: "PDF" }, s.event.ID));
  }
  proof.onclick = () =>
    action(async () => {
      const snap = snapshot(i, s, rows(), Object.fromEntries(new FormData(f)));
      host.replaceChildren();
      await showProof(host, await renderDocument(snap), !!snap.lfk);
    });
  f.addEventListener("change", () => host.replaceChildren());
  // The dialog asks for the number and the records it shows. Its form keeps
  // both, so they are checked against the server's before the original is issued.
  f.showRequest = () => {
    if (writableWorkspace()) {
      f.dataset.number = s.nextNumber;
      f.dataset.sources = originalSources({ subject: id, profile: i });
      const question = f.querySelector("[data-issue-number]");
      question.hidden = !availableNumbers(s);
      question.firstChild.textContent = "Issue original no. " + s.nextNumber + "?";
    }
    const current = rows().find((r) => r.ID === id);
    if (current) entryDialog.querySelector("[data-issue-booking]").innerHTML = about(current);
    host.replaceChildren();
    preview();
  };
  f.showRequest();
}
async function libraryDialog(trigger) {
  const list = await api("template-library");
  const builtin = profiles.map((label, i) => ({
    id: "standard-" + i,
    label,
    profile: profileID(i),
    revision: 0,
    source: "BONFIRE",
  }));
  // The editor offers the versions of the template it shows.
  const releases = [...list, ...builtin].filter((t) => t.profile === templateChoice),
    opts = releases.map((t) => [
      String(t.id),
      // The built-in layouts carry interface names; an uploaded layout is named by its author.
      (String(t.id).startsWith("standard-") ? t.source : verbatim(t.source)) +
        " · " +
        (String(t.id).startsWith("standard-") ? t.label : verbatim(t.label)) +
        " · " +
        (t.revision ? "Version " + t.revision : "Standard"),
    ]);
  const content =
    select("release", "Template version", opts) +
    "<p>Destination · " +
    named(s.event) +
    '</p><p>The version is kept as a draft until it is approved.</p><div class="actions"><button type="button" data-preview-release>Print preview</button></div><div data-library-proof translate="no"></div>';
  openEditor(
    trigger,
    "Template library",
    form("library", content, "Use template"),
  );
  const f = entryDialog.querySelector("form");
  const source = async () => {
    const t = releases.find((v) => String(v.id) === f.elements.release.value);
    const v = t.revision
      ? await api("template-library?id=" + encodeURIComponent(t.id))
      : { Reference: t.profile, Label: t.label, Fields: {} };
    return {
      ...v,
      Date: today(),
      Fields: {
        ...v.Fields,
        sourceRelease: String(t.id),
        sourceVersion: t.source + " · " + (t.revision || "Standard"),
      },
    };
  };
  f.librarySource = source;
  f.dataset.event = s.event.ID;
  f.querySelector("[data-preview-release]").onclick = () =>
    action(async () => {
      const { snapshot, render: renderDocument } = await import("./export.js");
      const v = await source(),
        i = profiles.findIndex((_, i) => profileID(i) === v.Reference);
      const snap = templateSnapshot(snapshot, i, { ...s, drafts: { [v.Reference]: v } });
      const host = f.querySelector("[data-library-proof]");
      host.replaceChildren();
      await showProof(host, await renderDocument(snap), !!snap.lfk);
    });
}
// The list is searched as it reads on the page, in the language shown.
function searchOriginals() {
  const field = article.querySelector("#original-search");
  if (!field) return;
  const query = field.value.trim().toLocaleLowerCase("de");
  let shown = 0;
  for (const row of article.querySelectorAll(".originals tbody tr")) {
    // Not its buttons, which every line has.
    const line = row.cloneNode(true);
    line.querySelectorAll("button").forEach((button) => button.remove());
    const text = [...line.cells].map((cell) => cell.textContent).join(" ");
    row.hidden = (!!query && !text.toLocaleLowerCase("de").includes(query)) || (!!chosenDocument().unsent && !row.hasAttribute("data-unsent"));
    if (!row.hidden) shown++;
  }
  article.querySelector("#original-none").hidden = shown > 0;
  // The keyboard does not stay in a row that was hidden now.
  if (document.activeElement?.closest(".originals tr[hidden]")) (chosenDocument().unsent ? article.querySelector('[data-act="unsentOnly"]') : field).focus();
}
function originalsPanel() {
  const list = issuedOriginals(rows()),
    numbers = availableNumbers(s),
    notes = sendingNotes(rows()),
    waiting = new Set(offlineEnabled || s.closed ? [] : list.filter((item) => unsent(item, notes)));
  if (!waiting.size) chosenDocument().unsent = false;
  return (
    '<section class="doc-archive"><div class="doc-archive-head"><h2>Issued originals</h2>' +
    (list.length
      ? '<input type="search" id="original-search" autocomplete="off" aria-label="Search originals" placeholder="Search number, recipient or document" value="' +
        esc(chosenDocument().search || "") +
        '">'
      : "") +
    "</div>" +
    (waiting.size
      ? '<div class="presets" role="group" aria-label="Quick filters"><button type="button" class="preset" data-act="unsentOnly" aria-pressed="' + !!chosenDocument().unsent + '">Not sent yet (' + waiting.size + ")</button>" +
        (waiting.size > 1 && writableWorkspace() ? '<button type="button" class="text-button" data-act="sendingSeveral" aria-haspopup="dialog">Record several at once …</button>' : "") + "</div>"
      : "") +
    (list.length
      ? '<div class="list originals"><table><thead><tr><th scope="col" class="num">No.</th><th scope="col">Date</th><th scope="col">Document</th><th scope="col">Recipient</th><th scope="col" class="num">Amount</th>' +
        (offlineEnabled ? "" : '<th scope="col">Sending</th>') + '<th aria-label="Actions"></th></tr></thead><tbody>' +
        list
          .map(
            (item) =>
              "<tr" + (waiting.has(item) ? " data-unsent" : "") + '><td class="num">' +
              item.number +
              "</td><td>" +
              dat(item.date) +
              "</td><td>" +
              item.name +
              (item.previous
                ? ' <span class="st">Correction of no. ' + item.previous + "</span>"
                : "") +
              (item.replacedBy
                ? ' <span class="st warn">Replaced by no. ' + item.replacedBy + "</span>"
                : "") +
              (item.reason ? "<small>" + own(item.reason) + "</small>" : "") +
              "</td><td>" +
              (item.recipient ? own(item.recipient) : "—") +
              '</td><td class="num">' +
              (item.amount == null ? "" : eur(item.amount)) +
              "</td>" + (offlineEnabled ? "" : "<td>" + sendingOf(item, notes) + "</td>") + '<td><div class="entry-actions">' +
              originalButtons(item) +
              "</div></td></tr>",
          )
          .join("") +
        '</tbody></table><p class="muted" id="original-none" hidden>No original found.</p></div>'
      : '<p class="muted">No original has been issued yet.</p>') +
    '<p class="doc-hint">' +
    (numbers
      ? "Next receipt number: " + s.nextNumber + " · " + numbers + " numbers available"
      : "No receipt numbers are available.") +
    "</p>" +
    // Why another workspace counts from another thousand.
    '<p class="doc-hint">Each workspace and each device sign-in receives a block of its own thousand numbers, so no receipt number is issued twice.</p>' +
    "</section>"
  );
}
// Price cards and lists belong to an event; the cashbook has no prices to print.
// The general cashbook has no prices, no wallets to count and no event to
// settle: those documents belong to events.
// Last year's sponsors are asked by those who keep the books, with a connection.
const offeredDocument = (k) =>
  !(s.event.General && (k.group === "Prices" || ["folder", "count", "statement"].includes(k.id))) &&
  (k.id !== "asking" || (!offlineEnabled && writableWorkspace()));
function docs() {
  if (!offeredDocument(documentKind(chosenDocument().doc))) chosenDocument().doc = "invoice";
  const kind = documentKind(chosenDocument().doc);
  return (
    '<div class="document-studio"><section class="doc-create"><h2>Create document</h2><form id="documents"><p class="doc-step" id="doc-step-1"><span aria-hidden="true">1</span>What would you like to create?</p><div role="radiogroup" aria-labelledby="doc-step-1">' +
    documentGroups
      .filter((group) => documentKinds.some((k) => k.group === group && offeredDocument(k)))
      .map(
        (group) =>
          '<fieldset class="doc-group"><legend>' +
          group +
          '</legend><div class="doc-tiles">' +
          documentKinds
            .filter((k) => k.group === group && offeredDocument(k))
            .map(
              (k) =>
                '<label class="doc-tile"><input type="radio" name="doc" value="' +
                k.id +
                '"' +
                (k.id === kind.id ? " checked" : "") +
                "><strong>" +
                k.name +
                "</strong><small>" +
                k.hint +
                "</small></label>",
            )
            .join("") +
          "</div></fieldset>",
      )
      .join("") +
    '</div><p class="doc-step"><span aria-hidden="true">2</span>Details</p><div class="form" id="doc-fields"></div><div id="doc-actions" aria-live="polite"></div></form>' +
    (rows().some((r) => r.Kind === "organization" && r.Data.Label)
      ? ""
      : '<p class="doc-hint">No organization is recorded yet. Until then documents name “Fire brigade” as the sender.</p>') +
    "</section>" +
    previewPanel("The preview follows every choice.") +
    "</div>" +
    originalsPanel()
  );
}
function templateChip(reference) {
  const state = templateState(reference, s);
  return state.draft
    ? '<span class="st warn">Draft open</span>'
    : state.revision
      ? '<span class="st ok">Customized · Version ' + state.revision + "</span>"
      : '<span class="st">Standard</span>';
}
// One template at a time: the list on the left, its settings and a preview on the right.
// The built-in heading is shown in the interface language and saved as the
// built-in one while it is left as it is, so documents still print it in
// their own language; a heading of one's own stays as written.
const builtInHeading = (index) => letterTitles[index] || profiles[index];
const shownHeading = (index, label) =>
  label && label !== builtInHeading(index) ? label : translatedIn(interfaceLanguage(), builtInHeading(index));
function templatesPage() {
  let index = profiles.findIndex((_, i) => profileID(i) === templateChoice);
  if (index < 0) {
    index = 0;
    templateChoice = profileID(0);
  }
  const reference = templateChoice,
    state = templateState(reference, s),
    cfg = state.values,
    approved = approvedTemplate(reference);
  const value = (key, fallback = "") => cfg.Fields?.[key] || fallback;
  const upload = (name, title, status, text, accept) =>
    '<div class="doc-upload wide"><span>' +
    title +
    "<small>" +
    status +
    '</small></span><label class="file-button">' +
    text +
    '<input type="file" name="' +
    name +
    '" accept="' +
    accept +
    '"></label></div>';
  const changed = state.draft && cfg.File !== (approved?.Data.File || "");
  const letter = index in letterTitles;
  const [text, last] =
    index === 14 ? ["Text between the thanks and the reply date (empty: the standard one)", "Signatures, separated by commas (empty: Kommandant, Kassier)"]
      : letter ? ["Opening sentence (empty: the standard one)", "Closing line (empty: the organization's)"]
        : ["Text", "Footer"];
  return (
    pageHead(
      "Templates",
      namedText(s.event) + " · Appearance and wording of the documents.",
      route("Dokumente", "Back to documents", "secondary", "ArrowLeft"),
    ) +
    '<div class="doc-templates"><section><h2>All templates</h2><ul class="doc-template-list">' +
    templateGroups
      .map(
        ([group, members]) =>
          '<li class="group">' +
          group +
          "</li>" +
          members
            .map(
              (i) =>
                '<li><button type="button" class="secondary" data-template="' +
                profileID(i) +
                '"' +
                (profileID(i) === reference ? ' aria-current="true"' : "") +
                "><span>" +
                profiles[i] +
                "</span>" +
                templateChip(profileID(i)) +
                "</button></li>",
            )
            .join(""),
      )
      .join("") +
    '</ul></section><section class="doc-editor"><div class="doc-editor-head"><h2>' +
    profiles[index] +
    "</h2>" +
    templateChip(reference) +
    '</div><div class="doc-editor-grid"><div><form id="template" data-reference="' +
    reference +
    '"><div class="form">' +
    // A draft shows its heading as it was saved, so an emptied one stays to be filled in.
    field(
      "Label",
      "Heading",
      "text",
      true,
      s.drafts?.[reference] && !cfg.Label ? "" : shownHeading(index, cfg.Label),
    ) +
    // The letters are set in Calibri as in the originals, unless another face is chosen.
    select(
      "font",
      "Font",
      [
        ...(letter || [3, 4, 5].includes(index) ? [["carlito", "Calibri"]] : []),
        ["helvetica", "Sans Serif"],
        ["times", "Serif"],
        ["courier", "Monospace"],
      ],
      value("font", letter || [3, 4, 5].includes(index) ? "carlito" : "helvetica"),
    ) +
    // The parser drops one line break after the tag; this one goes instead of the wording's own.
    '<label class="wide">' +
    text +
    '<textarea name="Note" rows="3">\n' +
    esc(cfg.Note || "") +
    '</textarea></label><label class="file-button text-import wide">Take the text from a Word file<input type="file" name="textFile" accept=".docx"></label>' +
    (index === 3 || index === 4
      ? field("header", "Card heading", "text", false, value("header")) +
        field("copies", "Cards per sheet", "number", false, value("copies", index === 3 ? "3" : "7")) +
        field("firstColumn", "First column width in mm (40–75)", "number", false, value("firstColumn", "60"))
      : "") +
    (index === 5
      ? select(
          "paper",
          "Default paper size",
          [
            ["A4", "A4"],
            ["Letter", "Letter"],
          ],
          value("paper", "A4"),
        )
      : "") +
    (index === 6
      ? upload(
          "wordFile",
          "Own Word layout",
          changed
            ? "A new Word layout is in the draft."
            : cfg.File
              ? "A Word layout is in use."
              : "No layout uploaded. The standard layout applies.",
          "Choose Word file",
          ".docx",
        )
      : "") +
    // A document with the logo takes the organization's, or one of its own.
    (logoProfiles.includes(index)
      ? upload(
          "logoFile",
          "Logo",
          changed
            ? cfg.File
              ? "A new logo is in the draft."
              : "With this draft the organization's logo applies again."
            : cfg.File
              ? "This template has its own logo."
              : "The organization's logo applies.",
          cfg.File ? "Replace PNG" : "Choose PNG",
          "image/png",
        ) + (cfg.File ? '<div class="wide">' + button("templateLogoReset", "Use the organization's logo", true) + "</div>" : "")
      : "") +
    (index === 2
      ? upload(
          "lfkFile",
          "LFK form as print background",
          changed
            ? "A new form is in the draft."
            : cfg.File
              ? "A form is stored."
              : "No form uploaded. An original needs it.",
          cfg.File ? "Replace PDF" : "Choose PDF",
          ".pdf",
        )
      : "") +
    field("footer", last, "text", false, value("footer")) +
    // A letter keeps the margins of its originals.
    (letter ? "" : field("margin", "Page margin in mm", "number", true, value("margin", "15"))) +
    '</div></form><div class="actions">' +
    button("templateApprove", "Approve") +
    button("library", "Take from library", true) +
    (state.draft ? button("templateDiscard", "Discard draft", true) : "") +
    '</div><p class="doc-hint">Changes apply only after approval. Until then the previous version stays in use. A draft stays on this page until it is approved or discarded, or the page is closed.</p></div>' +
    previewPanel("Preview with sample data.") +
    "</div></section></div>"
  );
}
// What the editor shows is kept as the template's draft, so the preview and a
// later approval work on the same values.
async function saveTemplateDraft(form, file) {
  clearTimeout(draftTimer);
  if (!form?.isConnected) return;
  const reference = form.dataset.reference,
    vals = Object.fromEntries(new FormData(form)),
    before = s.drafts?.[reference],
    approved = approvedTemplate(reference);
  const fields = { ...(before?.Fields || approved?.Data.Fields) };
  for (const key of ["font", "footer", "margin", "header", "copies", "firstColumn", "paper"])
    if (typeof vals[key] === "string") fields[key] = vals[key];
  await commit({
    ...s,
    drafts: {
      ...s.drafts,
      [reference]: {
        Reference: reference,
        Label: (() => {
          const index = profiles.findIndex((_, i) => profileID(i) === reference);
          return index >= 0 && vals.Label === shownHeading(index, "") ? builtInHeading(index) : vals.Label;
        })(),
        Note: vals.Note,
        File: file ?? (before ? before.File : approved?.Data.File || ""),
        baseRevision: before?.baseRevision ?? approved?.Revision ?? 0,
        Fields: fields,
      },
    },
  });
  // The page is not redrawn while someone types; only the marks that depend on the draft change.
  for (const chip of article.querySelectorAll(
    '.doc-editor-head .st, [data-template="' + CSS.escape(reference) + '"] .st',
  ))
    chip.outerHTML = templateChip(reference);
  if (!article.querySelector('[data-act="templateDiscard"]'))
    article
      .querySelector('.doc-editor [data-act="library"]')
      ?.insertAdjacentHTML("afterend", button("templateDiscard", "Discard draft", true));
}
function keepTemplateDraft(form) {
  saveTemplateDraft(form)
    .then(refreshProof)
    .catch((err) => {
      notice.textContent = err.message;
    });
}
async function useTemplateFile(input) {
  const file = input.files[0],
    form = input.form;
  if (!file) return;
  try {
    if (input.name === "textFile") {
      form.elements.Note.value = await importTemplate(file);
      await saveTemplateDraft(form);
      return;
    }
    let encoded;
    if (input.name === "logoFile") {
      if (file.type !== "image/png" || file.size > 300000) throw Error("Choose a PNG logo of up to 300 kB.");
      encoded = await b64(file);
    } else if (input.name === "wordFile") {
      checkSize(file, 2);
      const verified = mergeWord(new Uint8Array(await file.arrayBuffer()));
      const supported = [...contracts[6].required, ...contracts[6].optional];
      for (const token of verified.tokens)
        if (!supported.includes(token))
          throw Error("The donation letter does not provide field " + token);
      encoded = await b64(new Blob([verified.bytes]));
    } else {
      const { background } = await import("./export.js");
      encoded = await b64(await background(file));
    }
    await saveTemplateDraft(form, encoded);
  } finally {
    input.value = "";
  }
}
async function approveTemplate() {
  const form = article.querySelector("#template");
  if (!form.reportValidity()) return false;
  canWrite();
  await saveTemplateDraft(form);
  // What is typed while the server answers would be neither approved nor kept.
  form.inert = true;
  try {
    await sync();
    if (!keepsBooks(s.role)) throw Error("Write access is required.");
    const reference = form.dataset.reference,
      target = "template:" + reference,
      draft = s.drafts[reference],
      version = {
        File: draft.File || "",
        Label: draft.Label,
        Reference: reference,
        Note: draft.Note,
        Fields: draft.Fields,
      };
    // Originals set a letter's heading beside its number, so a heading that
    // cannot share that line is not approved. The approved version stays.
    const index = profiles.findIndex((_, i) => profileID(i) === reference);
    if (index in letterTitles && index !== 14) {
      const { letterHeadingFits } = await import("./export.js");
      if (!(await letterHeadingFits(index, version, s.paperLimit ?? s.limit ?? 9999999)))
        throw letterErrors.heading();
    }
    // An approval the server stored, but whose answer was lost, is not approved
    // a second time. The server lists a version's settings in its own order.
    const stored = s.entries.find((r) => r.ID === target),
      settings = (fields) =>
        JSON.stringify(Object.entries(fields || {}).filter(([, value]) => value !== "").sort());
    const holds = (candidate) =>
      stored?.Revision > draft.baseRevision &&
      !!candidate &&
      ["File", "Label", "Note"].every((key) => (stored.Data[key] || "") === (candidate[key] || "")) &&
      settings(stored.Data.Fields) === settings(candidate.Fields);
    const key = draftsKey(s.event.ID) + "\n" + reference;
    if (!holds(version)) {
      // A draft changed after an approval that was stored but not answered
      // continues from that version instead of disputing it. The draft takes
      // that version as its base at once, so a write that fails next starts from it as well.
      // Only the revision that approval produced counts: versions approved by
      // others in between stay a dispute.
      if (stored?.Revision === draft.baseRevision + 1 && holds(sentVersions.get(key)))
        await commit({
          ...s,
          drafts: { ...s.drafts, [reference]: { ...draft, baseRevision: stored.Revision } },
        });
      sentVersions.set(key, version);
      await queue(
        "template",
        { ...version, Date: today() },
        target,
        s.drafts[reference].baseRevision,
      );
      await sync();
      if (s.conflicts.some((c) => c.Target === target))
        throw Error(
          "The new template version is disputed. The local draft was retained.",
        );
    }
    sentVersions.delete(key);
    const released = s.entries.find((r) => r.ID === target);
    if (released) {
      const next = structuredClone(s);
      next.pinnedTemplates = [
        ...(next.pinnedTemplates || []).filter((r) => r.ID !== target),
        released,
      ];
      delete next.drafts[reference];
      await commit(next);
    }
  } finally {
    form.inert = false;
  }
}
let years = [],
  allSpaces = [],
  selectedYear = "";
const legacyGroup = "unassigned";
const fiscalYear = () => years.find((y) => y.ID === selectedYear);
// A change of assignments in a closed fiscal year alters a closed result; the
// dialog says so before, the audit trail marks it after.
const closedYearWarning = () =>
  fiscalYear()?.Closed
    ? '<p class="note warn" role="note">This fiscal year is closed. The change alters the result of a closed event and is marked in the audit trail.</p>'
    : "";
const defaultDay = (scope) =>
  !scope || (today() >= scope.Starts && today() <= scope.Ends)
    ? today()
    : scope.Starts;
function yearFields(y = {}) {
  return (
    field("Name", "Name", "text", true, y.Name) +
    field("Starts", "Start date", "date", true, y.Starts) +
    field("Ends", "End date", "date", true, y.Ends)
  );
}
// A new fiscal year starts the day after the latest one ends and lasts a
// year; its name follows from the dates, as 2027 or 2027/28.
function nextYearDefaults() {
  const shift = (day, years, days) => {
    const d = new Date(day + "T00:00:00Z");
    d.setUTCFullYear(d.getUTCFullYear() + years);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  };
  const latest = years.filter((y) => y.ID !== legacyGroup).map((y) => y.Ends).sort().at(-1);
  const Starts = latest ? shift(latest, 0, 1) : today().slice(0, 4) + "-01-01";
  const Ends = shift(Starts, 1, -1);
  const Name = Starts.slice(5) === "01-01" && Ends.slice(5) === "12-31" ? Starts.slice(0, 4) : Starts.slice(0, 4) + "/" + Ends.slice(2, 4);
  return { Name, Starts, Ends };
}
function yearForm() {
  return popupForm(
    "fiscal-year",
    "Create fiscal year",
    yearFields(nextYearDefaults()) +
      '<p class="muted">A fiscal year that starts the day after the previous one ends keeps its general cashbook as before: with or without account assignment, and with the same treasury accounts.</p>',
    "Save fiscal year",
    true,
  );
}
function yearSetup() {
  const old = allSpaces.filter((e) => !e.Year);
  return (
    pageHead(
      "Fiscal years",
      "Choose the fiscal year for your cashbook.",
      keepsBooks(onlineUser.role) ? yearForm() : "",
    ) +
    (years.length
      ? panel(
          "Open fiscal year",
          years
            .map(
              (y) =>
                '<div class="fiscal-year-row"><button type="button" class="secondary" data-year="' +
                esc(y.ID) +
                '">' +
                own(y.Name) +
                "</button><span>" +
                dat(y.Starts) +
                " – " +
                dat(y.Ends) +
                "</span>" +
                // A closed year says so and leads to its closing statement.
                (y.Closed
                  ? '<span class="st ok">Closed</span><button type="button" class="secondary" data-year="' +
                    esc(y.ID) +
                    '" data-year-page="Perioden">Closing statement</button>'
                  : "") +
                (keepsBooks(onlineUser.role) && !y.Closed
                  ? '<button type="button" class="secondary" data-year-edit="' +
                    esc(y.ID) +
                    '" aria-haspopup="dialog" aria-label="Edit fiscal year ' +
                    esc(verbatim(y.Name)) +
                    '">Edit</button>'
                  : "") +
                "</div>",
            )
            .join(""),
        )
      : "") +
    (!keepsBooks(onlineUser.role) && !years.length
      ? "<p>You have no assigned workspaces in a fiscal year yet.</p>"
      : "") +
    (keepsBooks(onlineUser.role) && !years.length
      ? panel(
          "First steps",
          "<ol class=\"setup-steps\"><li>Create the fiscal year with the button above.</li>" +
            "<li>Enter the organization profile under Administration: name, address and bank details for documents.</li>" +
            "<li>Create the treasury accounts with their opening balances.</li>" +
            "<li>Record the opening balance of the cashbook on the overview.</li>" +
            "<li>Add sponsors and donors under Contacts.</li></ol>",
        )
      : "") +
    (old.length
      ? panel(
          "Existing workspaces",
          '<div class="actions"><button type="button" class="secondary" data-year="unassigned">Open unassigned workspaces</button>' +
            (keepsBooks(onlineUser.role) && years.length
              ? popupForm(
                  "assign-year",
                  "Assign fiscal year",
                  select(
                    "Event",
                    "Workspace",
                    old.map((e) => [e.ID, namedText(e)]),
                  ) +
                    select(
                      "Year",
                      "Fiscal year",
                      years.map((y) => [y.ID, verbatim(y.Name)]),
                    ),
                  "Assign fiscal year",
                )
              : "") +
            "</div>",
        )
      : "")
  );
}
function eventFields(name, starts, ends) {
  return (
    field("Name", "Event name", "text", true, name) +
    field("Starts", "Start date", "date", true, starts) +
    field("Ends", "End date", "date", true, ends)
  );
}
function eventForm() {
  const year = fiscalYear(),
    day = defaultDay(year);
  return popupForm(
    "event",
    "Create event",
    (year?.Closed
      ? "<p>This fiscal year is closed. The event is added closed: it takes no bookings of its own, and cashbook bookings can be assigned to it.</p>"
      : "") +
      eventFields("", day, day) +
      select("Accounts", "Account assignment", [
        ["", "Off"],
        ["ja", "On"],
      ]),
    "Save event",
    true,
  );
}
// The cashbook bookings assigned to an event, with the cashbook they are in.
async function assignedBookings(id) {
  const found = [];
  for (let page = 0; ; page++) {
    const out = await api("events/bookings?" + new URLSearchParams({ event: id, page: String(page) }));
    found.push(...out.bookings.filter((b) => b.Event === id));
    if (!out.more) return { ledger: out.ledger, bookings: found };
  }
}
async function openEventCleanup(trigger, workspace, message = "") {
  const inventory = (id) =>
    api("events/entries?event=" + encodeURIComponent(id));
  const items = await inventory(workspace.ID);
  const assigned = workspace.Year && keepsBooks(onlineUser.role) ? await assignedBookings(workspace.ID) : { ledger: "", bookings: [] };
  const cancel = button("cancel", "Cancel", true);
  const targets = events.filter(
    (e) =>
      workspace.Year &&
      e.Year === workspace.Year &&
      e.ID !== workspace.ID &&
      !e.Closed,
  );
  const choices = items.map((i) => [
    i.ID,
    [
      types[i.Kind] || i.Kind,
      verbatim(i.Label),
      dat(i.Date),
      i.Amount == null ? "" : eur(i.Amount),
    ]
      .filter(Boolean)
      .join(" · "),
    "lead",
  ]);
  const fields = items.length
    ? select("Target", "Entry", choices) +
      select("Destination", "Action or destination", [
        ["", "Choose an option"],
        ["remove", "Remove entry or reverse booking"],
        ...targets.map((e) => [e.ID, "Move to " + namedText(e)]),
      ]) +
      '<div class="form cleanup-mapping" hidden></div>' +
      field("Reason", "Reason", "text", true) +
      '<p class="muted cleanup-along"></p>'
    : "";
  const description = items.length
    ? items.length +
      (items.length === 1 ? " entry is" : " entries are") +
      " still assigned. Select an entry to move or remove."
    : assigned.bookings.length
      ? "Cashbook bookings are assigned to this event."
      : "This event is empty. Delete it from the fiscal year?";
  // Everything can also go at once, with one reason: the entries are removed,
  // the cashbook bookings stay in the cashbook and only lose the assignment.
  const approved = items.filter((i) => i.Approved), papers = items.reduce((n, i) => n + i.Receipts.length, 0);
  const clearAll =
    items.length || assigned.bookings.length
      ? '<section class="event-clear"><h3>Remove everything and delete</h3><p>' +
        esc(items.length + (items.length === 1 ? " entry is removed." : " entries are removed.")) +
        "</p>" +
        (papers ? "<p>" + (papers === 1 ? "1 receipt goes with its booking." : papers + " receipts go with their bookings.") + "</p>" : "") +
        (assigned.bookings.length
          ? "<p>" +
            esc(
              assigned.bookings.length +
                (assigned.bookings.length === 1
                  ? " cashbook booking loses its assignment and stays in the cashbook."
                  : " cashbook bookings lose their assignment and stay in the cashbook."),
            ) +
            "</p>"
          : "") +
        (approved.length
          ? '<p class="entry-error">Approved prices stay linked to their price version. Set them back to Draft with Edit on the Prices page, then delete the event.</p><ul>' +
            approved.map((i) => "<li>" + own(i.Label) + "</li>").join("") +
            "</ul>"
          : '<form id="event-clear">' +
            field("Reason", "Reason for removing all entries", "text", true) +
            '<div class="actions"><button>Remove all and delete</button></div></form>') +
        "</section>"
      : "";
  openEditor(
    trigger,
    namedText(workspace),
    (message ? '<p role="status">' + esc(message) + "</p>" : "") +
      "<p>" +
      esc(description) +
      "</p>" +
      form(
        "event-cleanup",
        fields,
        items.length ? "Choose an action" : "Delete event",
        cancel,
      ) +
      clearAll,
  );
  const confirmEventDelete = () => confirmStep("Delete this event?",
    "<p><strong>" + named(workspace) + "</strong></p><p>Deleting cannot be undone.</p>", "Delete event");
  const deleteEvent = async () => {
    await api("events/delete", { Event: workspace.ID });
    allSpaces = await api("events");
    await selectFiscalWorkspace(
      selectedYear,
      preferredEvent === workspace.ID ? "" : preferredEvent,
    );
    page = "Veranstaltungsliste";
    show();
    closeEditor();
    confirmDone(namedText(workspace) + " was deleted.");
  };
  entryDialog.querySelector("#event-clear")?.addEventListener("submit", (event) => {
    event.preventDefault();
    event.stopPropagation();
    action(async () => {
      const alert = entryDialog.querySelector(".entry-error");
      alert.replaceChildren();
      const reason = String(new FormData(event.target).get("Reason") || "").trim();
      if (reason.length < 3) throw Error("Enter a reason.");
      // Nothing is removed from an event that could not be deleted afterwards.
      const { blocker } = await api("events/delete", { Event: workspace.ID, Check: true });
      if (blocker) throw Error(blocker);
      if (!(await confirmStep("Remove all entries and delete this event?",
        "<p><strong>" + named(workspace) + "</strong></p>" +
          "<p>Every entry is removed and the event is deleted. This cannot be undone. The reason is recorded in the audit trail.</p>",
        "Remove all and delete"))) return;
      const current = workspace.Year ? await assignedBookings(workspace.ID) : { ledger: "", bookings: [] };
      for (let i = 0; i < current.bookings.length; i += 500)
        await api("events/bookings", {
          Request: crypto.randomUUID(),
          Ledger: current.ledger,
          Event: "",
          Reason: reason,
          Entries: current.bookings.slice(i, i + 500).map((b) => ({ ID: b.ID, SourceRevision: b.SourceRevision, Revision: b.Revision })),
        });
      // An entry another one refers to goes in a later round, after that one.
      let left = await inventory(workspace.ID),
        refused = "";
      for (let progress = true; left.length && progress; left = await inventory(workspace.ID)) {
        progress = false;
        for (const item of left) {
          try {
            await api("events/entries", {
              Event: workspace.ID,
              Target: item.ID,
              Revision: item.Revision,
              Action: "remove",
              Destination: "",
              Reason: reason,
              Request: crypto.randomUUID(),
              ...goingAlong(item.Receipts),
            });
            progress = true;
          } catch (err) {
            if (err.signedOut) throw err;
            refused = err.message;
            // Only an entry the server refused waits for the next round. A
            // server that fails ends the removal, and what is left is shown.
            if (!(err.status < 500)) {
              progress = false;
              break;
            }
          }
        }
      }
      if (left.length) {
        if (preferredEvent === workspace.ID) await sync();
        show();
        await openEventCleanup(trigger, workspace, refused || "Some entries could not be removed.");
        return;
      }
      await deleteEvent();
    });
  });
  const editor = entryDialog.querySelector("form");
  const submitButton = editor.querySelector("button:not([type=button])");
  const mapping = editor.querySelector(".cleanup-mapping");
  // Sent once more after a lost answer, it is the same request.
  let sent = null;
  let selection = 0;
  if (items.length) {
    submitButton.disabled = true;
    editor.addEventListener("input", () => {
      sent = null;
    });
    editor.addEventListener("change", async (event) => {
      if (!["Target", "Destination"].includes(event.target.name)) return;
      const serial = ++selection;
      const item = items.find((i) => i.ID === editor.elements.Target.value);
      const destinationSelect = editor.elements.Destination;
      for (const option of destinationSelect.options) {
        option.disabled =
          !!option.value &&
          !(option.value === "remove" ? item.Removable : item.Movable);
      }
      if (destinationSelect.selectedOptions[0]?.disabled)
        destinationSelect.value = "";
      const destination = destinationSelect.value;
      const removing = destination === "remove";
      const target = targets.find((e) => e.ID === destination);
      submitButton.disabled = true;
      submitButton.textContent = removing
        ? "Remove entry"
        : target
          ? "Move entry"
          : "Choose an action";
      mapping.replaceChildren();
      mapping.hidden = true;
      const alert = entryDialog.querySelector(".entry-error");
      alert.textContent = "";
      editor.querySelector(".cleanup-along").textContent = moving(item.Receipts.length).along;
      if (!item.Removable && !item.Movable) {
        alert.textContent =
          "This entry belongs to a protected transaction.";
        return;
      }
      if (!destination) return;
      if (target) {
        const required = moveRequirements(item.Kind, item, target);
        if (required.length) {
          try {
            const rows = await inventory(destination);
            if (!editor.isConnected || serial !== selection) return;
            mapping.innerHTML = moveMappingFields(required, rows);
            mapping.hidden = false;
            for (const input of mapping.querySelectorAll("select"))
              input.required = true;
          } catch (err) {
            if (editor.isConnected && serial === selection)
              alert.textContent = err.message;
            return;
          }
        }
      }
      submitButton.disabled = false;
    });
    editor.elements.Target.dispatchEvent(
      new Event("change", { bubbles: true }),
    );
  }
  editor.addEventListener("submit", (event) => {
    event.preventDefault();
    event.stopPropagation();
    action(async () => {
      const alert = entryDialog.querySelector(".entry-error");
      alert.replaceChildren();
      if (!items.length) {
        if (await confirmEventDelete()) await deleteEvent();
        return;
      }
      const values = Object.fromEntries(new FormData(editor));
      const item = items.find((i) => i.ID === values.Target);
      const removing = values.Destination === "remove";
      if (!values.Destination) throw Error("Select an action or a destination.");
      if (removing && !(await confirmStep("Remove this entry?",
        "<p><strong><span>" + esc(types[item.Kind] || item.Kind) + "</span> · " + own(item.Label) + "</strong>" +
          (item.Amount == null ? "" : " · " + esc(eur(item.Amount))) + (item.Date ? " · " + esc(dat(item.Date)) : "") + "</p>" +
          "<p>" + (returnable(item.Kind)
            ? "You can enter the booking again later under “Deleted bookings”. The reason is recorded in the audit trail."
            : "Removing cannot be undone. The reason is recorded in the audit trail.") + "</p>" +
          (item.Receipts.length ? "<p>" + deletion(item.Receipts.length).kept + "</p>" : ""),
        "Remove entry"))) return;
      sent ??= {
        ...values,
        Event: workspace.ID,
        Revision: item.Revision,
        Action: removing ? "remove" : "move",
        Destination: removing ? "" : values.Destination,
        Request: crypto.randomUUID(),
        ...goingAlong(item.Receipts),
      };
      await api("events/entries", sent);
      if ([workspace.ID, values.Destination].includes(preferredEvent)) {
        await sync();
        show();
      } else if (page === "Veranstaltungsliste") show();
      await openEventCleanup(
        trigger,
        workspace,
        verbatim(item.Label) + (removing ? " was removed." : " was moved."),
      );
    });
  });
}
// The fiscal year that follows a closed one, where its closing balance is
// carried forward.
function followingYear(year) {
  if (!year?.Ends) return null;
  return years.filter((y) => y.Starts > year.Ends).sort((a, b) => a.Starts.localeCompare(b.Starts))[0] || null;
}
function carryOffer() {
  const next = s.event.General && s.yearClosed ? followingYear(fiscalYear()) : null;
  if (!next || next.Closed) return "";
  return (
    '<p class="note" role="note">' +
    esc("The closing balance can now be carried forward as the opening balance of " + verbatim(next.Name) + ".") +
    '</p><div class="actions"><button type="button" data-year="' + esc(next.ID) + '" data-year-page="Übersicht" data-open-opening="1">Carry forward into the next year</button></div>'
  );
}
// An event's takings count in the general cashbook once handed over to it; an
// event outside a fiscal year has no cashbook to take them.
// While a handover is not read back, the page offers none from what it last read.
const handoverOffers = (entries) => (s.event.Year && !s.handoverUnread ? handoverTargets(entries) : []);
const handoverButton = (wallet, linked) => '<button type="button" class="strong" data-handover="' + esc(wallet || "settlement-total") + '" aria-haspopup="dialog">' +
  (linked ? "Adjust the handover to the cashbook" : "Hand over to the cashbook") + "</button>";
// The next count whose takings the cashbook does not hold yet; the others follow.
// On the closing page a single one is also handed over and closed in one step;
// with account assignment each account's balance is recorded there first.
function handoverNotice(closing = false) {
  const offers = handoverOffers(rows()), [next] = offers;
  if (next === undefined) return "";
  return handoverButton(next, cashSettlement(rows(), next).linked > 0) + (!closing || offers.length > 1 || s.event.Accounts ? "" :
    '<button type="button" class="strong" data-handover="' + esc(next || "settlement-total") + '" data-then-close="1" aria-haspopup="dialog">Hand over and close</button>');
}
const closingNoteField = () =>
  // The hint sits under the note it explains.
  label("Closing note (optional)", '<textarea name="closingNote" rows="3" maxlength="500"></textarea><small>Printed in the closing report, for example what was agreed with the auditors.</small>');
async function reloadYearLists() {
  [years, allSpaces] = await Promise.all([api("years"), api("events")]);
  events = allSpaces.filter((e) => (e.Year || legacyGroup) === selectedYear);
}
function closingControls() {
  if (offlineEnabled || !keepsBooks(s.role)) return "";
  const year = s.event.General && !!s.event.Year;
  if (!year && s.yearClosed) return "";
  const name = year ? verbatim(fiscalYear().Name) : namedText(s.event);
  const closed = year ? s.yearClosed : s.closed;
  // Each wording is spelled out so that it can be translated as a whole.
  const title = closed
    ? year
      ? "Reopen fiscal year"
      : s.event.General
        ? "Reopen cashbook"
        : "Reopen event"
    : year
      ? "Close fiscal year"
      : s.event.General
        ? "Close cashbook"
        : "Close event";
  const description = closed
    ? year
      ? "The general cashbook will be unlocked. Closed events can then be reopened individually."
      : "Reopening allows bookings and corrections again."
    : year
      ? "Close all events first. Confirming checks the general cashbook and locks the fiscal year for editing."
      : "The balances and settlement will be checked. Closing makes the workspace read-only.";
  return (
    (year && closed ? carryOffer() : "") +
    (!closed && !s.event.General ? handoverNotice(true) : "") +
    (year
      ? '<button type="button" class="secondary" data-act="yearBalances">Account reconciliation</button>'
      : "") +
    popupForm(
      "scope-closure",
      title,
      "<p>" +
        esc(name) +
        " · " +
        esc(description) +
        "</p>" +
        (!closed && !s.event.General && handoverOffers(rows()).length
          ? "<p>The counted takings are not yet in the general cashbook. Hand them over before closing, so the cashbook shows them.</p>"
          : "") +
        (closed
          ? field("reason", "Reason for reopening", "text", true)
          : // A cashbook closed before its year keeps the note it has.
            unpaidBillsNote(rows()) + receiptsNote() + (s.closed ? "" : closingNoteField())) +
        '<input type="hidden" name="workspace" value="' +
        esc(s.event.ID) +
        '">' +
        '<input type="hidden" name="action" value="' +
        (closed
          ? year
            ? "year-reopen"
            : "reopen"
          : year
            ? "Geschäftsjahr abschließen"
            : "Abschluss") +
        '">',
      title,
      !closed && page === "Perioden",
    ) +
    (year && !closed && s.closed
      ? popupForm(
          "reopen",
          "Reopen cashbook",
          field("reason", "Reason for reopening", "text", true),
          "Reopen cashbook",
        )
      : "")
  );
}
// The caller passes the closing state it has just loaded, whether the event
// has the result of its settlement sheet and whether cashbook bookings are
// assigned to it: the event list its own row, the event page its workspace's
// refresh. The other may be older.
function eventAdminButtons(event, closed, sheet, assigned) {
  if (!keepsBooks(onlineUser?.role) || event.General) return "";
  const listed = events.find((e) => e.ID === event.ID) || event;
  // An event closed since the list was loaded has its closing record. One an
  // administrator added to a closed fiscal year has none; the administrator
  // can still delete it, once the result of its settlement sheet is removed.
  // No event is deleted while cashbook bookings are assigned to it.
  const documented = listed.Documented || (closed && !listed.Closed);
  const removable = !assigned && (!closed || (!documented && !sheet && onlineUser.role === "Admin"));
  return (
    (closed
      ? ""
      : '<button type="button" class="secondary" aria-haspopup="dialog" data-event-edit="' +
        esc(event.ID) +
        '">Edit</button>') +
    (removable
      ? '<button type="button" class="secondary" aria-haspopup="dialog" data-event-cleanup="' +
        esc(event.ID) +
        '">Delete event …</button>'
      : "")
  );
}
// Assignments of cashbook bookings change in an open fiscal year by its
// bookkeepers, in a closed one only by an administrator.
function mayAssign() {
  return (
    !offlineEnabled &&
    !!s?.assignmentLedger &&
    !s.event.General &&
    !s.documented &&
    keepsBooks(s.role) &&
    (!fiscalYear()?.Closed || s.role === "Admin")
  );
}
// The result of a settlement sheet is recorded and changed by an administrator.
// The server says whether the event can take one; one recorded can always be
// changed or removed.
function mayRecordSheet() {
  return (
    !offlineEnabled &&
    !!s?.assignmentLedger &&
    !s.event.General &&
    s.role === "Admin" &&
    (!!s.documented || s.sheetAllowed)
  );
}
function eventListRow(e) {
  const book = !e.Closed && keepsBooks(onlineUser.role);
  const date = dat(e.Starts) + (e.Ends === e.Starts ? "" : " – " + dat(e.Ends));
  const result = e.ReceiptsCents - e.PaidCents - e.OutstandingCents;
  const resultClass = result < 0 ? "deficit" : result > 0 ? "surplus" : "";
  return (
    '<li class="event-row"><div class="event-info"><button type="button" class="event-name" data-space="' +
    esc(e.ID) +
    '">' +
    named(e) +
    '</button><span class="event-date">' +
    icon("CalendarDays") +
    date +
    '</span></div><span class="event-status' +
    (e.Closed ? " is-closed" : "") +
    '">' +
    (e.Closed ? "Closed" : "Open for bookings") +
    '</span><div class="event-figures"><dl>' +
    "<div><dt>Income</dt><dd>" +
    eur(e.ReceiptsCents) +
    "</dd></div>" +
    "<div><dt>Expenses</dt><dd>" +
    eur(e.PaidCents) +
    "</dd></div>" +
    '<div><dt>Net result</dt><dd class="' +
    resultClass +
    '">' +
    eur(result) +
    "</dd></div></dl>" +
    (e.OutstandingCents
      ? "<small>Unreimbursed expenses: " + eur(e.OutstandingCents) + "</small>"
      : "") +
    (e.SheetResult ? "<small>According to the settlement sheet</small>" : "") +
    '</div><div class="event-actions">' +
    (book
      ? '<button type="button" data-book-event="' +
        esc(e.ID) +
        '" aria-haspopup="dialog">' +
        icon("Plus") +
        "Record event transaction</button>"
      : "") +
    eventAdminButtons(e, e.Closed, !!e.SheetResult, !!e.Assigned) +
    "</div></li>"
  );
}
async function showEventsOfYear() {
  const year = selectedYear;
  article.innerHTML =
    pageHead(
      "Events",
      fiscalYear()
        ? "Fiscal year " + verbatim(fiscalYear().Name)
        : "Existing workspaces",
      fiscalYear() && keepsBooks(onlineUser.role) && (!fiscalYear().Closed || onlineUser.role === "Admin")
        ? eventForm()
        : "",
    ) +
    '<div class="event-list-host" aria-busy="true">Loading events…</div>';
  const host = article.querySelector(".event-list-host");
  try {
    const spaces = await api(
      "events?overview=1&year=" +
        encodeURIComponent(year === legacyGroup ? "" : year),
    );
    if (!host.isConnected) return;
    events = spaces;
    allSpaces = allSpaces
      .filter((e) => (e.Year || legacyGroup) !== year)
      .concat(spaces);
    const list = spaces.filter((e) => !e.General);
    host.innerHTML = list.length
      ? '<ul class="event-list" aria-label="Events in this fiscal year">' +
        list.map(eventListRow).join("") +
        "</ul>"
      : "<p>There are no events in this fiscal year yet.</p>";
  } catch (err) {
    if (host.isConnected) host.textContent = err.message;
  } finally {
    host.removeAttribute("aria-busy");
  }
}
function defaultLedger(spaces) {
  const ledgers = spaces.filter((e) => e.General);
  return ledgers.length === 1 ? ledgers[0] : null;
}
function workspaceLabel() {
  const label = s.event.General
    ? namedText(s.event)
    : "Event · " + namedText(s.event);
  return (
    label +
    " · " +
    (fiscalYear()
      ? "Fiscal year " + verbatim(fiscalYear().Name)
      : "No fiscal year assigned")
  );
}
function isOnlineEventPage() {
  return (
    !offlineEnabled &&
    s &&
    !s.event.General &&
    onlineEventTabs.some(([key]) => key === page)
  );
}
async function selectFiscalWorkspace(yearID, eventID) {
  const spaces = yearID
    ? allSpaces.filter((e) =>
        yearID === legacyGroup ? !e.Year : e.Year === yearID,
      )
    : [];
  const chosen = eventID
    ? spaces.find((e) => e.ID === eventID)
    : defaultLedger(spaces);
  if (eventID && !chosen)
    throw Error("This workspace is unavailable in the selected fiscal year.");
  const turn = endedSignIns, hadNone = logged && !s;
  const out = chosen ? await workspaceRequest(chosen.ID, {}) : null;
  // An answer for a sign-in that has ended opens nothing for the next one.
  if (turn !== endedSignIns) throw signInEnded();
  // An entry just closed belongs to the workspace left.
  dropDiscarded();
  bookingReturn = null;
  lastBookingRow = "";
  selectedYear = yearID;
  events = spaces;
  preferredEvent = chosen?.ID || "";
  setDraftsAside();
  // A question to issue that was left unanswered does not wait for the return.
  documentChoice.confirming = false;
  s = out ? onlineSnapshot(out, { drafts: keptDrafts.get(draftsKey(chosen.ID)) }) : null;
  edit = null;
  filter = "";
  journalFilters = {};
  overviewPeriod = "";
  chosenPeriod = "";
  auditRows = [];
  donorReview = null;
  conflictFiles = null;
  globalRows = [];
  imported = [];
  importFile = null;
  importView = { sheet: "", status: "review" };
  syncDetail = "";
  try {
    sessionStorage.setItem("bonfire-selection-" + onlineUser.user, JSON.stringify([selectedYear]));
  } catch {
    // The current workspace also works when browser storage is disabled.
  }
  // A receipt that waited for a general cashbook to open takes this one, and a
  // shortcut the first workspace chosen: after the action under way, or at once.
  const receiptGoes = receiptAwaitsCashbook && s?.event.General;
  if (!offlineEnabled && (receiptGoes || (hadNone && s && shortcutWanted()))) {
    if (receiptGoes) receiptAwaitsCashbook = false;
    offerSharedReceipt();
  }
}
function onlineAdmin() {
  return (
    (offlineEnabled && onlineUser?.role === "Admin"
      ? panel(
          "Create event",
          popupForm(
            "event",
            "Create event",
            select("General", "Workspace", [
              ["", "Event"],
              ["ja", "General cashbook outside an event"],
            ]) +
              field("Name", "Workspace name", "text", true) +
              field("Starts", "Start", "date", true, today()) +
              field("Ends", "End", "date", true, today()) +
              select("Accounts", "Account allocation", [
                ["", "Off"],
                ["ja", "On"],
              ]),
            "Save event",
          ),
        ) +
        panel(
          "Assign user",
          popupForm(
            "user",
            "Create user",
            field("Name", "Email address or username", "text", true) +
              field("Password", "Initial password", "password", true) +
              select("Role", "Role", [
                ["Write", "Write"],
                ["Read", "Read"],
              ]) +
              select(
                "Event",
                "Event",
                events.map((e) => [e.ID, e.Name, !appNamed(e)]),
              ),
            "Create user",
          ),
        ) +
        panel(
          "Change access",
          popupForm(
            "access",
            "Change access",
            field("Name", "Existing user", "text", true) +
              select(
                "Event",
                "Event",
                events.map((e) => [e.ID, e.Name, !appNamed(e)]),
              ) +
              select("Action", "Access", [
                ["grant", "Assign"],
                ["revoke", "Revoke"],
              ]) +
              field("Reason", "Reason", "text", true),
            "Save assignment",
          ),
        )
      : "") +
    panel(
      "Personal account",
      button("accountSecurity", "Open account and security", true),
    )
  );
}
// What the server asks for after the right password (web/second-step.js), and the way chosen to confirm it.
let loginStep = null,
  loginWay = "passkey",
  loginIdentity = "",
  // On a phone set up for a finger, the password is asked for only when it is wanted (web/finger.js).
  passwordWanted = false,
  profileHelp = false;
const loginWays = () => stepWays(loginStep, supportsPasskeys());
function confirmLoginBy(way) {
  loginWay = way;
  show();
  (article.querySelector("[name=otp], [data-act=confirmLogin]") || article).focus();
}
// A sign-in that waited too long starts again with the password.
function restartLogin() {
  loginStep = null;
  askPassword();
}
function askPassword() {
  passwordWanted = true;
  loginIdentity ||= keptFinger().login;
  show();
  article.querySelector(loginIdentity ? "[name=pass]" : "[name=user]")?.focus();
}
// A passkey signs in by itself, or confirms the password just given.
async function signInWithPasskey(token = auth) {
  let here = false;
  const result = await usePasskey((path, body) =>
    path.endsWith("/finish")
      ? signInTurn((signal) => api(path, body, token, signal), (answer) => !answer.passwordChange)
      : api(path, body, token),
  null, () => (here = true));
  await signedIn(result);
  if (here && byTouch()) void fingerKnown();
  show();
}
// Whoever signed in with the finger of this phone is named on its sign-in page from now on.
async function fingerKnown() {
  try {
    keepFinger({ login: (await api("account/security")).login, asked: true });
  } catch {
    // The next time, then.
  }
}
// The sign-in page of a phone that is set up. A passkey the server no longer knows leads back to the password.
async function signInByFinger() {
  try {
    await signInWithPasskey();
  } catch (error) {
    if (keptFinger().login && [401, 403].includes(error.status)) {
      askPassword();
      if (error.status === 401) keepFinger({ login: "", asked: false });
    }
    throw error;
  }
}
// After a sign-in with the password a phone that could ask for a finger offers it, until its owner says yes or no.
let fingerOffer = null;
async function offerFinger() {
  const turn = endedSignIns, { login, asked } = keptFinger();
  if (login || asked || !byTouch() || !supportsPasskeys() || onlineUser?.step) return;
  try {
    if (!(await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable())) return;
    const [keys, account] = await Promise.all([api("account/passkeys"), api("account/security")]);
    if (turn !== endedSignIns || !keys.available || keys.origin !== location.origin) return;
    fingerOffer = { code: account.mfa, login: account.login, name: account.sessions.find((one) => one.current)?.agent || "BONFIRE" };
    paintChecks();
  } catch {
    // Nothing is missing without it.
  }
}
function answerFinger(change) {
  keepFinger({ ...change, asked: true });
  fingerOffer = null;
  paintChecks();
}
function setUpFinger(trigger) {
  const { code, login, name } = fingerOffer;
  openEditor(trigger, "Sign in with finger or face", fingerForm(code));
  entryDialog.querySelector("#finger").addEventListener("submit", (event) => {
    event.preventDefault();
    event.stopPropagation();
    const given = new FormData(event.target), turn = endedSignIns;
    action(async () => {
      let codes;
      try {
        ({ codes } = await usePasskey(api, { Name: name, Password: given.get("password"), Code: String(given.get("code") || "").trim() }, undefined, true));
      } catch (error) {
        if (!error.there) throw error;
      }
      // The sign-in may have ended meanwhile: what came of it is not for whoever holds the phone now.
      if (turn !== endedSignIns) return;
      const done = "Done. Next time one tap is enough on this phone.";
      answerFinger({ login });
      if (!codes) {
        closeEditor();
        return noticeAnswered(done);
      }
      // Whoever has used up the recovery codes of their authenticator app gets new ones with it.
      openEditor(trigger, "Save recovery codes", "<p>" + done + "</p>" + codeList(codes) + '<div class="actions">' + button("cancel", "Saved, close") + "</div>");
      entryDialog.querySelector(".actions button").focus();
    });
  });
}
// What a confirmed sign-in opens: the page, or first a new password. Should the start fail, the step stays: tried again,
// the server refuses it and leads back to the password.
async function signedIn({ passwordChange }) {
  if (passwordChange) passwordTicket = passwordChange;
  else await finishRecordSignIn();
  loginStep = null;
  passwordWanted = false;
  // Whoever left it unanswered was the one who signed in before.
  fingerOffer = null;
}
const confirmLogin = () =>
  signInWithPasskey("Bonfire-Challenge " + loginStep.challenge).catch((error) => {
    if (error.status === 410) restartLogin();
    throw error;
  });
// While the server restarts or cannot be reached, a sign-in form would ask for
// a password that helps nothing. The page says so instead, tries again by
// itself while it is visible, and goes on at the same address, with the entry
// this tab had open. Only a refusal of the server leads to the sign-in form.
const startPauses = [2000, 5000, 15000];
let startWaiting = false,
  startTries = 0,
  startTimer = 0,
  startRun = null;
function startSession() {
  clearTimeout(startTimer);
  startRun ||= resumeSession().finally(() => {
    startRun = null;
  });
  return startRun;
}
async function resumeSession() {
  const again = startWaiting,
    stop = (startStop = new AbortController());
  try {
    // An entry this tab had open before a reload is offered again; beside a
    // pending sign-out only one that a sign-in failing on the way has kept.
    if (!offlineEnabled && !suspendedRecord && (!signOutPending() || entryKeptOnSignOut())) suspendedRecord = storedDraft();
    // A pending sign-out never resumes the session, so the sign-in shows at
    // once and the sign-out is finished alongside.
    const identity = signOutPending() ? null : await api("workplace");
    // Another tab may have signed out while this one waited for the answer.
    if (signOutPending()) void finishSignOut();
    else {
      await onlineStart(identity);
      stop.signal.throwIfAborted();
      offerResume("<p>This tab had an entry open before the page was reloaded. Resume to check the server and review your draft.</p>");
      void lookForArrival();
      sendLeftReceipts();
    }
    startWaiting = false;
  } catch (error) {
    // What was read before the failure opens no page, and what is still on its
    // way must not reach a sign-in made after it.
    s = onlineUser = null;
    logged = false;
    stop.abort();
    // Stopped, as the sign-in form was asked for meanwhile.
    if (again && !startWaiting) return;
    startWaiting = !offlineEnabled && !signOutPending() && error.status !== 401 && error.status !== 403;
    if (startWaiting) {
      startTimer = setTimeout(() => {
        if (!document.hidden) void startSession();
      }, startPauses[Math.min(startTries++, startPauses.length - 1)]);
      // The card stays as it is, so the keyboard keeps its place in it.
      if (again) return;
    }
  } finally {
    startStop = null;
  }
  show();
}
function startAgain() {
  if (startWaiting && !document.hidden) void startSession();
}
document.addEventListener("visibilitychange", startAgain);
window.addEventListener("online", startAgain);
// Not waited for, so the sign-in form can be chosen meanwhile.
function tryStart() {
  const told = article.querySelector("[role=status]");
  told.textContent = "Trying again…";
  void startSession().then(() => {
    told.textContent = "Still no answer.";
  });
}
// An attempt under way ends first: later it would open the page behind the
// form, or undo the sign-in made with it.
async function signInInstead() {
  clearTimeout(startTimer);
  startWaiting = false;
  startStop?.abort();
  await startRun;
  show();
  article.querySelector("[name=user], [data-act=passkeyLogin]")?.focus();
}
// What helps when nobody knows the password any more. It opens by itself once
// a sign-in was refused.
const forgottenPassword =
  '<details class="forgotten"><summary>Forgotten your password?</summary>' +
  "<p>Another administrator can reset it under Administration, Users. If there is none, a single command does it, in the container “backup” on the server:</p>" +
  "<code>/app/bonfire operator-account reset …</code></details>";
const signedOutHere = () => !signedOutNote ? "" :
  '<div class="session-warning signed-out-note" role="alert"><p>Your sign-in has ended.</p>' +
  (signedOutNote.kept ? "<p>Your open entry is kept. After you sign in, you can resume it.</p>" : "") +
  "</div>";
function authSurface() {
  const brand = document.querySelector("#sidebar header").outerHTML;
  let title, content, secondary;
  if (startWaiting) {
    title = "BONFIRE is not answering";
    content =
      "<p>The server may be restarting, or this device has no connection. This page keeps trying and then opens where you were.</p>" +
      (suspendedRecord ? "<p>Your open entry is kept.</p>" : "") +
      '<p role="status"></p>' +
      button("retryStart", "Try again now");
    secondary = button("startSignIn", "Go to sign-in", true);
  } else if (profileHelp) {
    title = "Offline profiles and backups";
    content = profileTools();
    secondary = button("backLogin", "Back", true);
  } else if (saved) {
    title = "Unlock device";
    content = form(
      "unlock",
      label(
        "Local password",
        '<input type="password" name="pass" autocomplete="current-password" required>',
      ),
      "Unlock",
    );
    secondary =
      button("recover", "Save device backup", true) +
      button("profileHelp", "Other offline profiles", true);
  } else if (loginStep) {
    ({ title, content, secondary } = stepCard(loginWay, loginWays(), loginIdentity));
  } else if (!passwordWanted && byTouch() && supportsPasskeys() && keptFinger().login) {
    ({ title, content } = fingerCard(keptFinger().login));
    content = signedOutHere() + content;
  } else {
    title = "Sign in";
    content = signedOutHere() + form(
      "login",
      label(
        "Email or username",
        '<input name="user" type="text" inputmode="email" autocomplete="username" autocapitalize="none" spellcheck="false" value="' +
          esc(loginIdentity) +
          '" required>',
      ) +
        label(
          "Password",
          '<input name="pass" type="password" autocomplete="current-password" required>',
        ),
      "Sign in",
    );
    secondary =
      (supportsPasskeys()
        ? button("passkeyLogin", "Sign in with a passkey", true)
        : "") +
      (offlineEnabled
        ? button("profileHelp", "Offline profiles and backups", true)
        : "") +
      forgottenPassword;
  }
  return (
    '<div class="auth-card">' +
    brand +
    '<div class="auth-body"><h1>' +
    title +
    "</h1>" +
    content +
    "</div>" +
    (secondary ? '<footer class="actions">' + secondary + "</footer>" : "") +
    "</div>"
  );
}
let overviewPeriod = "";
let onlineUser = null,
  onlineData = null,
  preferredEvent = "",
  destination = "Übersicht";
const pageDescriptions = {
  Journal: "Payments, receipts and corrections.",
  Kontakte: "People and companies for sponsorship and donations.",
  Spenden: "Donation receipts and reporting data in the selected workspace.",
  Dokumente: "Create documents and find issued originals.",
  Berichte: "To read, print and pass on.",
  Perioden: "Reporting dates, observed balances and approval.",
  Verwaltung: "Manage the organization, fiscal years and access permissions.",
};
// figure: what stands beside the title instead of a description.
function pageHead(title, description = "", action = "", figure = "") {
  return (
    '<div class="page-head"><div' + (figure ? ' class="with-figure"' : "") + ">" +
    heading(title) +
    (figure || (description ? "<p>" + esc(description) + "</p>" : "")) +
    "</div>" +
    action +
    "</div>"
  );
}
async function onlineStart(user) {
  onlineUser = user;
  booksRead = Date.now();
  signedOutNote = null;
  if (!offlineEnabled) {
    [years, allSpaces] = await Promise.all([api("years"), api("events")]);
    let lastYear;
    try {
      const preference = JSON.parse(sessionStorage.getItem("bonfire-selection-" + user.user));
      if (Array.isArray(preference)) [lastYear] = preference;
    } catch {
      // Fall back to the current fiscal year if the preference is unavailable.
    }
    const yearID =
      years.find((y) => y.ID === lastYear)?.ID ||
      (lastYear === legacyGroup && allSpaces.some((e) => !e.Year)
        ? legacyGroup
        : years.find((y) => y.Starts <= today() && y.Ends >= today())?.ID ||
          years[0]?.ID ||
          "");
    // A reload or a link opens the page it names, where this account may. Its
    // workspace is the only one read: each brings all its entries. A fiscal
    // year without a single cashbook is named without a workspace. Where the
    // address changes meanwhile, as by a bookmark, the page it names then opens.
    let named, requested, reached;
    do {
      named = location.hash;
      requested = requestedPlace();
      const knownYear = requested && (requested.year === legacyGroup ? allSpaces.some((e) => !e.Year) : years.some((y) => y.ID === requested.year));
      const elsewhere = !!requested && !!(requested.space || (knownYear && requested.year !== yearID));
      let opened = false;
      if (elsewhere)
        try {
          await selectFiscalWorkspace(requested.year, requested.space);
          opened = true;
        } catch (error) {
          // The workspace is gone or not this account's: the default one opens.
          // A start that got no answer is tried again and ends up here.
          if (startStop && noAnswer(error)) throw error;
        }
      if (!opened) await selectFiscalWorkspace(yearID);
      reached = !!requested && opened === elsewhere;
    } while (location.hash !== named);
    logged = true;
    if (reached) {
      page = destination = requested.page;
      restoreList(requested.list);
    }
    // Asked last, and not waited for: a refusal shows the sign-in form, which
    // must not stand there while the start goes on. One without an answer is
    // asked again by itself.
    watchSession().catch(() => {});
    void askNews();
    return;
  }
  events = await api("events");
  const day = today(),
    distance = (e) =>
      day < e.Starts
        ? Date.parse(e.Starts) - Date.parse(day)
        : day > e.Ends
          ? Date.parse(day) - Date.parse(e.Ends)
          : 0;
  const chosen =
    events.find((e) => e.ID === preferredEvent) ||
    [...events].sort(
      (a, b) =>
        Number(a.Closed) - Number(b.Closed) ||
        distance(a) - distance(b) ||
        a.Name.localeCompare(b.Name),
    )[0];
  onlineData = chosen
    ? await api("workplace?event=" + encodeURIComponent(chosen.ID))
    : null;
  preferredEvent = chosen?.ID || "";
  logged = true;
}
function paintRelease() {
  const line = document.querySelector("#release");
  if (!line) return;
  line.hidden = !logged || offlineEnabled;
  line.textContent = serverRelease ? "Release " + serverRelease : "Local build";
  document.querySelector("#release-check").hidden = !logged || offlineEnabled || serverRelease === pageRelease;
}
document.querySelector("#release-check").addEventListener("click", (event) => {
  if (event.target.closest("button")) location.reload();
});
// An administrator sees on the overview when a backup or restore test failed,
// scheduled or not, is overdue by more than the 15 minutes the alert rules
// allow, or when a job, also a restore, ended with a note; and when the audit log
// was altered. The status is read again after five minutes at the earliest.
const backupTargets = { local: "Local volume", s3: "S3 storage", probe: "Restore test" };
let backupProblems = [],
  auditLog = {},
  backupRead = 0,
  backupReading = false,
  backupTimer = 0;
function backupFindings(answer) {
  return backupNotices(answer).concat(Object.entries(backupTargets).flatMap(([target, name]) => {
    const state = backupState(answer, target);
    const label = target === "probe" && failedTests(answer).join() === "s3" ? "Restore test from S3 storage" : name;
    if (state === "failed")
      return [label + " · " + (answer[target].retryAt ? "The last run failed. BONFIRE tries again by itself." : "The last run failed.")];
    if (state === "warning") return [label + " · The last run ended with a note."];
    if (state !== "overdue") return [];
    const hours = Math.floor(answer[target].overdue / 3600);
    return [
      label +
        " · " +
        (hours < 1
          ? "Overdue for less than an hour."
          : hours < 48
            ? "Overdue for " + hours + " hours."
            : "Overdue for " + Math.floor(hours / 24) + " days."),
    ];
  }));
}
// Every account hears for 14 days of a password reset at the server, whatever
// its role: it takes no administrator in BONFIRE, so others have to notice one
// that nobody asked for.
function paintResets(shown) {
  const box = document.querySelector("#reset-check"),
    resets = (shown && onlineUser?.resets) || [];
  box.hidden = !resets.length;
  box.querySelector("ul").replaceChildren(
    ...resets.map(({ Account, At }) => Object.assign(document.createElement("li"), { textContent: verbatim(Account) + " · " + clockTime(At) })),
  );
}
// The overview also reminds an account of the second step it still has to set up.
function paintStep(shown) {
  const box = document.querySelector("#step-check"), step = shown && onlineUser?.step;
  box.hidden = !step;
  box.querySelector("p").textContent = step ? stepNotice(step) : "";
  document.querySelector("#finger-check").hidden = !(shown && fingerOffer);
}
// Refused attempts to sign in to this account (sign-in-attempts.js) are told of until the person knows them, or the account has a
// new password. What is told is noted, as a later one is not known by confirming it.
let attemptsTold = null, accountStart = "";
function paintAttempts(shown) {
  const box = document.querySelector("#attempt-check"), told = (shown && onlineUser?.attempts) || null;
  if (JSON.stringify(told) === JSON.stringify(attemptsTold)) return;
  attemptsTold = told;
  box.hidden = !told;
  if (!told) return;
  const { title, text, password } = attemptsNotice(told), said = (tag, textContent) => Object.assign(document.createElement(tag), { textContent });
  box.firstElementChild.replaceChildren(said("strong", title), ...text.map((line) => said("p", line)));
  box.querySelector("button").textContent = password ? "Change password" : "Check passkeys";
}
function helpAccount() {
  accountStart = attemptsNotice(attemptsTold).password ? "password" : "";
  page = "Konto und Sicherheit";
  show();
}
// What answered a notice above the page is said in its place, and stays in sight there.
function noticeAnswered(text) {
  article.focus({ preventScroll: true });
  confirmDone(text);
  confirmation.scrollIntoView({ block: "nearest" });
}
async function knowAttempts() {
  const turn = endedSignIns, { Until } = attemptsTold;
  await api("account/sign-ins", { Until });
  // Whoever signed in meanwhile has attempts of their own, and a later one is not known yet.
  if (turn !== endedSignIns) return;
  if (onlineUser.attempts?.Until === Until) onlineUser.attempts = null;
  paintChecks();
  noticeAnswered("Noted. The attempts stay listed under “Account and security”.");
}
// What the last check of the books found (book-check-text.js) stands below the heading, on the overview, an event's and the
// fiscal years'. The page may be drawn only after the frame around it. One that stands there already stays, and with it the
// focus on its button.
let alarmDrawn = "";
function paintBooksAlarm() {
  const there = article.querySelector("#books-alarm"), head = article.querySelector(".page-head");
  const alarm = head && logged && !offlineEnabled && ["Übersicht", "Veranstaltungen", "Geschäftsjahre"].includes(page)
    ? booksAlarm(onlineUser?.books, onlineUser?.role === "Admin") : "";
  if (there && alarm === alarmDrawn) return;
  there?.remove();
  head?.insertAdjacentHTML("afterend", alarm);
  alarmDrawn = alarm;
}
// The state of the books as the server said last, and how often it was asked: an answer overtaken by a later one is dropped.
let booksAsked = 0, booksRead = 0, stepAsked = 0;
function takeBooks(books) {
  booksAsked++;
  booksRead = Date.now();
  if (!onlineUser || JSON.stringify(onlineUser.books) === JSON.stringify(books)) return;
  onlineUser.books = books;
  paintBooksAlarm();
}
async function readBooks() {
  const user = onlineUser, step = user?.step, attempts = user?.attempts, asked = ++booksAsked, last = ++stepAsked, answer = user && (await api("workplace").catch(() => null));
  if (!answer || user !== onlineUser) return;
  // Whether a second step is missing was found out anew meanwhile, as by setting one up: then that is the later answer.
  if (last === stepAsked && user.step === step) user.step = answer.step;
  if (last === stepAsked && user.attempts === attempts) user.attempts = answer.attempts;
  if (asked === booksAsked) takeBooks(answer.books);
}
let bookChecks;
// Every figure before and now. There an administrator accepts them, or has them checked again.
async function openBookFigures(b) {
  bookChecks ??= await onDemand("book-checks");
  const answer = await api("book-checks");
  openEditor(b, "All figures compared", bookChecks.figuresView(answer, onlineUser.role === "Admin"));
  entryDialog.classList.add("wide-dialog");
  // What differs is read first: a phone's keyboard would hide it.
  entryDialog.querySelector(".entry-close").focus();
  const f = entryDialog.querySelector("#book-decision");
  f?.addEventListener("submit", (event) => {
    event.preventDefault();
    event.stopPropagation();
    action(async () => {
      const { check, reason, password, code } = Object.fromEntries(new FormData(f));
      await api("book-checks/decide", { ID: Number(check), Reason: reason.trim(), CurrentPassword: password, Code: code.trim() });
      takeBooks(null);
      closeEditor();
      show();
      confirmDone("The figures are accepted. Everybody can work again.");
    });
  });
}
// Checked by hand, the figures are shown only where one still differs.
async function checkBooksAgain(b) {
  const opened = entryDialog.contains(b) ? entryTrigger : b, books = await api("book-checks", {});
  takeBooks(books);
  if (books) return openBookFigures(opened);
  if (entryDialog.open) closeEditor();
  show();
  confirmDone("Checked: every figure is as it was, and all years add up.");
}
function paintChecks() {
  queueMicrotask(paintBooksAlarm);
  const box = document.querySelector("#backup-check"),
    log = document.querySelector("#log-check");
  const online = logged && !offlineEnabled, start = online && ["Übersicht", "Geschäftsjahre"].includes(page);
  const admin = onlineUser?.role === "Admin", watched = start && admin;
  paintResets(start);
  paintAttempts(start);
  paintStep(start);
  if (!logged) {
    backupProblems = [];
    auditLog = {};
    backupRead = 0;
  }
  const noted = auditLogNotice(auditLog);
  log.hidden = !watched || !noted;
  log.classList.toggle("altered", Boolean(auditLog.broken || auditLog.altered));
  log.querySelector("p").textContent = noted;
  box.hidden = !watched || !backupProblems.length;
  box.querySelector("ul").replaceChildren(
    ...backupProblems.map((text) => Object.assign(document.createElement("li"), { textContent: text })),
  );
  // An event's overview tells the state of the books as well.
  if (!start && !(online && page === "Veranstaltungen") || backupReading || Date.now() - backupRead < 5 * 60 * 1000) return;
  backupReading = true;
  if (admin) box.setAttribute("aria-busy", "true");
  const backups = admin ? api("admin/backup?files=none") : null;
  Promise.all([
    backups?.then(backupFindings, (error) =>
      error.status === 401 || error.status === 403 ? [] : ["The backup service does not answer."]) || [],
    // Without an answer the last one stands; also for the seals, which the backup service knows.
    backups ? Promise.all([api("admin/audit/integrity").then(({ checks }) => auditLogState(checks), () => auditLog), backups.then(({ logSeals }) => logSeals, () => auditLog)])
      .then(([log, seals]) => ({ ...log, altered: seals?.altered || "" })) : {},
    // Every account hears when a difference holds the books, and when it is settled. Signing in has just told it.
    Date.now() - booksRead < 60 * 1000 ? null : readBooks(),
  ])
    .then((answers) => {
      [backupProblems, auditLog] = answers;
    })
    .finally(() => {
      backupRead = Date.now();
      backupReading = false;
      if (admin) box.setAttribute("aria-busy", "false");
      paintChecks();
      // While such a page stays open, the status is read again when the five
      // minutes are over; paintChecks ends the round on another page.
      clearTimeout(backupTimer);
      backupTimer = setTimeout(paintChecks, 5 * 60 * 1000 + 1000);
    });
}
// Language and colors are chosen in the bar at the top; on a phone in the menu, which there is once someone is signed in.
const look = [document.querySelector("#language-mode"), document.querySelector("#theme-mode")];
function placeLook() {
  const home = document.querySelector(phoneScreen.matches && !document.querySelector("#tabbar").hidden ? "#look" : ".topbar");
  if (look[0].parentElement !== home) home.append(...look);
}
phoneScreen.addEventListener("change", placeLook);
let serverReachable = null;
let healthRequest = 0;
function paintConnection() {
  const online = navigator.onLine && serverReachable;
  const status = !navigator.onLine
    ? "Offline"
    : serverReachable === null
      ? "Checking connection"
      : online
        ? "Server online"
        : "Server unavailable";
  const network = document.querySelector("#connection");
  // The narrowest phones show the wording only when there is something to act on.
  network.classList.toggle("steady", online || (navigator.onLine && serverReachable === null));
  network.innerHTML =
    icon(online ? "Laptop" : "WifiOff") +
    '<span class="connection-state">' +
    esc(status) +
    "</span>" +
    (s && offlineEnabled
      ? '<span class="connection-queue">' + s.ops.length + " pending</span>"
      : "");
}
async function checkConnection() {
  const request = ++healthRequest;
  if (document.hidden) return;
  let available = false;
  if (navigator.onLine) {
    try {
      const response = await fetch("/health", {
        cache: "no-store",
        signal: AbortSignal.timeout(4500),
      });
      available = response.ok && (await response.json()) === "bereit";
    } catch {
      /* An unreachable server leaves the local profile usable. */
    }
  }
  if (request === healthRequest) {
    serverReachable = available;
    paintConnection();
    // An entry whose save got no answer is looked up as soon as there is one.
    if (available && awaitsServer && !busy && recordAttempt && s && entryOpen(s.event.ID) && unconfirmedWrites.has(s.event.ID)) {
      const soon = Date.now() - awaitsServer < resendWithin;
      void action(() => checkRecordSave(false, soon));
    }
  }
}
function shell() {
  const active = !!s || logged,
    who = s || onlineUser;
  const expanded =
    document.querySelector("#admin-navigation")?.open ||
    sectionOf(page) === "Verwaltung";
  const current =
    isOnlineEventPage() || (page === "Vorlagen" && s && !s.event.General)
      ? "Veranstaltungen"
      : page;
  const bar = document.querySelector("#tabbar");
  bar.hidden = !active;
  document.querySelector("#tab-pages").innerHTML = active
    ? quickNavigation(current, quickRecordChoices().length > 0, sidebarAddress)
    : "";
  // "More" shows where the page is when none of the quick pages holds it.
  document
    .querySelector("#menu-toggle")
    .classList.toggle("tab-elsewhere", active && !quickPages.includes(sectionOf(current)));
  nav.innerHTML = navigation(
    current,
    who?.user,
    who?.role,
    active,
    logged && !offlineEnabled,
    expanded,
    logged,
    sidebarAddress,
  );
  const org = s
    ? rows().find((r) => r.Kind === "organization")?.Data
    : onlineData?.organization;
  // The trail to the page; the bar of a phone has room for its last step only.
  const trail = [
    org?.Label ? verbatim(org.Label) : "Fire Brigade Finance",
    ...(active
      ? page === "Einrichtung"
        ? ["Prepare device"]
        : canOpenConsole(page, who?.role)
          ? ["Administration", titleOf(page)]
          : page === "Vorlagen"
            ? ["Documents", "Templates"]
            : [titleOf(page)]
      : [saved ? "Unlock" : "Sign-in"]),
  ];
  document.querySelector("#crumb").innerHTML =
    '<span class="trail">' + trail.slice(0, -1).map((step) => "<span>" + esc(step) + "</span>   /   ").join("") + "</span><span>" + esc(trail.at(-1)) + "</span>";
  const search = document.querySelector("#bar-search");
  search.hidden = !(active && logged && !offlineEnabled);
  search.innerHTML ||= icon("Search");
  placeLook();
  // The mark beside the page's name is the page's icon from the navigation;
  // the organization's logo belongs to its documents.
  document.querySelector("#station").innerHTML = icon(active ? pageIcon(current) : "Landmark");
  const picker = document.querySelector("#workspace-picker");
  picker.innerHTML =
    logged && !s && events.length
      ? select(
          "workspace",
          "Workspace",
          events.map((e) => [e.ID, e.Name, !appNamed(e)]),
        )
      : "";
  if (!offlineEnabled && logged) {
    picker.textContent =
      s &&
      ![
        "Veranstaltungsliste",
        "Geschäftsjahre",
        "Konto und Sicherheit",
      ].includes(page) &&
      !canOpenConsole(page, who?.role)
        ? workspaceLabel()
        : "";
  }
  document.querySelector("#sidebar-year").innerHTML =
    logged && !offlineEnabled
      ? fiscalPicker(
          years,
          selectedYear,
          allSpaces.some((e) => !e.Year),
        )
      : "";
  if (picker.querySelector("[name=workspace]"))
    picker.querySelector("[name=workspace]").value = preferredEvent;
  paintConnection();
  paintRelease();
  paintChecks();
  document.querySelector("#menu-toggle").innerHTML = moreLabel();
  document.querySelector("#content").dataset.module = sectionOf(page);
  // The tab names the page and the fiscal year: screen readers announce the
  // change, and history, tabs and bookmarks tell the pages apart.
  const yearName = logged && !offlineEnabled ? years.find((y) => y.ID === selectedYear)?.Name : "";
  document.title = [
    active ? (page === "Einrichtung" ? "Prepare device" : titleOf(page)) : saved ? "Unlock" : "Sign-in",
    yearName ? verbatim(yearName) : "",
    "BONFIRE",
  ]
    .filter(Boolean)
    .join(" · ");
}
// Each page of the administration: the script it comes with, and what draws it there.
const adminViews = {
  "Konto und Sicherheit": ["account-security", "mountAccountSecurity"],
  Benutzer: ["admin-users", "mountUsers"],
  Backup: ["admin-backup", "mountBackup"],
  "Audit-Log": ["admin-audit", "mountAudit"],
  Systemstatus: ["admin-audit", "mountStatus"],
  Erscheinungsbild: ["admin-appearance", "mountAppearance"],
};
let adminSearch = "",
  passwordTicket = "";
let accountCatalog,
  balanceItems = [];
let catalogWallets = [];

function openCatalogEditor(trigger) {
  const wallet = catalogWallets.find((item) => item.ID === trigger.dataset.catalogEdit);
  openEditor(trigger, wallet ? "Edit reusable wallet" : "Create reusable wallet",
    form("catalog-wallet",
      field("Name", "Wallet name", "text", true, wallet?.Name) +
      field("DefaultBar", "Usual bar (optional)", "text", false, wallet?.DefaultBar) +
      field("Note", "Note (optional)", "text", false, wallet?.Note) +
      floatFields(wallet) + (wallet ? select("Active", "Status",
        [["true", "Active"], ["false", "Retired"]], String(wallet.Active)) : ""),
      "Save wallet", button("cancel", "Cancel", true)));
  const editor = entryDialog.querySelector("form");
  if (wallet) {
    editor.dataset.id = wallet.ID;
    editor.dataset.revision = wallet.Revision;
  }
  updateFloatInput(editor);
}

async function openWalletPicker(trigger) {
  const event = s.event;
  const { wallets } = await api("wallet-catalog?event=" + encodeURIComponent(event.ID));
  const selectable = wallets.some((wallet) => wallet.Active && !wallet.Used);
  const fields = walletPicker(wallets) + '<div class="catalog-confirm"></div>';
  openEditor(trigger, "Add from wallet list",
    '<p class="booking-target">Event <strong>' + named(event) + '</strong></p>' +
    (selectable ? form("assign-wallets", fields, "Add selected wallets", button("cancel", "Cancel", true))
      : fields + '<div class="actions">' + route("Wallet list", "Open wallet list") + button("cancel", "Close", true) + "</div>"));
  if (selectable) entryDialog.querySelector("form").dataset.event = event.ID;
}
async function openBalances(trigger) {
  balanceItems = await api(
    "year-balances?year=" + encodeURIComponent(selectedYear),
  );
  openEditor(
    trigger,
    "Account reconciliation · " + verbatim(fiscalYear().Name),
    balanceTable(balanceItems, s.yearClosed),
  );
  // Eight columns of figures need more room than a form.
  entryDialog.classList.add("wide-dialog");
}
// What the form of one account's balances asks the server for.
function countRequest(f, { Action, Opening, Actual }) {
  const carry = Action === "carry";
  return {
    Year: selectedYear,
    ID: f.dataset.master,
    Action: carry ? Action : "count",
    Unlink: Action === "unlink",
    Revision: Number(f.dataset.revision),
    Opening: carry ? Number(f.dataset.prior) : Opening ? typedCents(Opening) : null,
    Actual: Actual ? typedCents(Actual) : null,
  };
}
function openBalanceForm(b) {
  const [title, build] = b.dataset.act === "recordAllBalances"
    ? ["Record all balances", allBalancesForm]
    : ["Take over prior-year balances", priorBalancesForm];
  openEditor(b, title + " · " + verbatim(fiscalYear().Name), build(balanceItems));
  entryDialog.classList.add("wide-dialog");
}
// The ticked accounts take their prior-year closing balance, one after the other.
async function takePriorBalances(f, vals) {
  const chosen = balanceItems.filter((b) => vals["take:" + b.ID]);
  // With every balance taken over, a retry only loads the figures again.
  if (!chosen.length && !f.dataset.taken) throw Error("Select at least one account.");
  for (const b of chosen) {
    await api("fire-accounts", { Year: selectedYear, ID: b.ID, Action: "carry", Revision: b.Revision, Opening: b.PriorActual });
    // Taken over: a retry after a later account failed skips this one.
    f.elements["take:" + b.ID].checked = false;
    f.dataset.taken = "true";
  }
  await openBalances(null);
  return false;
}
let closingReturn = null;
// The closing checklist loads the workspace again once for these records.
let closingReload = "";
// Each page of a workspace has its own entry in the browser's history and its
// own address, such as #Journal/<fiscal year>/<workspace>, so Back returns to
// the previous page and a reload opens the same one. A booking list brings its
// filters, as in ...?kind=bill; its search stays in the history entry, which
// serves the account that left it there.
let restoringPlace = false;
// The contacts page brings the contact shown, by its number.
const placeOf = () => ({ page, year: selectedYear || "", space: s?.event.ID || "",
  list: isBookingList() ? listQuery(listInForce()) : page === "Kontakte" && chosenContact ? "?contact=" + chosenContact : "", user: onlineUser?.user || "" });
const samePlace = (a, b) => a?.page === b.page && a.year === b.year && a.space === b.space;
const contactIn = (list) => /^\??contact=([0-9a-f-]{36})$/.exec(list || "")?.[1] || "";
const addressList = ({ page, list }) => (page !== "Kontakte" ? addressQuery(list) : contactIn(list) && "?contact=" + contactIn(list));
const listOf = (place) => (place.user === onlineUser?.user ? place.list : addressList(place)) || "";
function restoreList(list) {
  ({ search: filter, filters: journalFilters } = queriedList(isBookingList() ? list : ""));
  chosenContact = page === "Kontakte" ? contactIn(list) : "";
}
// The address names a page in German, as the navigation does; the one page
// with an English key gets its German name there.
const fragmentNames = { "Wallet list": "Geldtaschenliste" };
const fragmentPages = Object.fromEntries(Object.entries(fragmentNames).map(([key, name]) => [name, key]));
const hashOf = (place) =>
  "#" + [fragmentNames[place.page] || place.page, place.year, place.space].map(encodeURIComponent).join("/") + addressList(place);
// The page an entry of the navigation opens: online, Events in the sidebar
// and the quick navigation opens the list of events.
const pageTarget = (requested, sidebar) =>
  !offlineEnabled && sidebar && requested === "Veranstaltungen" ? "Veranstaltungsliste" : requested;
// Whether opening the page leaves an event for the general cashbook of its
// fiscal year, as the sidebar and the cashbook and event list always do.
const leavesEvent = (target, sidebar) =>
  !offlineEnabled && logged && !!s && !s.event.General && (sidebar || target === "Journal" || target === "Veranstaltungsliste");
// The event left that way, if there is one.
async function leaveEvent(target, sidebar) {
  if (!leavesEvent(target, sidebar)) return null;
  const left = s.event;
  donorAccess = false;
  await selectFiscalWorkspace(selectedYear);
  return left;
}
// A page of the general cashbook reached from an event says that the event was
// left, so its donations or documents are not looked for here.
function tellLeft(event, target) {
  if (event && target !== "Veranstaltungsliste" && s?.event.General)
    confirmDone("This page belongs to the general cashbook. The event " + verbatim(event.Name) + " is still under Events.");
}
// Opens a page from its start, as the navigation does.
async function visitPage(requested, sidebar) {
  const target = pageTarget(requested, sidebar), left = await leaveEvent(target, sidebar);
  rememberBookingList();
  page = target;
  filter = "";
  journalFilters = {};
  edit = null;
  show();
  window.scrollTo(0, 0);
  article.focus({ preventScroll: true });
  tellLeft(left, target);
}
// The address of a navigation entry: where a plain click on it leads, so the
// same entry opened in a new tab or from a bookmark shows the same page.
// Offline and before sign-in pages have no address.
function entryAddress(requested, sidebar) {
  if (offlineEnabled || !logged) return "";
  const target = pageTarget(requested, sidebar);
  if (!knownPage(target)) return "";
  const space = leavesEvent(target, sidebar) ? defaultLedger(events)?.ID || "" : s?.event.ID || "";
  return hashOf({ page: target, year: selectedYear || "", space });
}
const sidebarAddress = (p) => entryAddress(p, true);
const sectionAddress = (p) => entryAddress(p, false);
// The offline capture screens and the device's own buttons, shown only when
// offline entry is on. offline.js reads this page's state through these
// getters.
const { profileTools, onlineView, deviceAction } = offlineScreens({
  panel, form, select, field, button, label, pageHead, pageDescriptions, onlineAdmin, onOverview, sectionAddress, commit, sync,
  get s() { return s; },
  get page() { return page; },
  get onlineData() { return onlineData; },
  get onlineUser() { return onlineUser; },
  get overviewPeriod() { return overviewPeriod; },
  get events() { return events; },
  get saved() { return saved; },
  get profilesLocal() { return profilesLocal; },
});
// A page the navigation leads to and this account may open.
const knownPage = (p) =>
  typeof p === "string" &&
  p !== "Einrichtung" &&
  (p === "Konto und Sicherheit" || modules.some(([key]) => key === sectionOf(p))) &&
  (!consolePages.some(([key]) => key === p) || canOpenConsole(p, onlineUser?.role));
function rememberPlace() {
  if (offlineEnabled || !logged || restoringPlace) return;
  const place = placeOf(), current = history.state;
  if (!samePlace(current, place)) return history.pushState(place, "", hashOf(place));
  // Another filter is no other page: Back leaves the list.
  if ((current.list || "") !== place.list || current.user !== place.user) history.replaceState(place, "", hashOf(place));
}
function requestedPlace() {
  const [path, ...query] = location.hash.slice(1).split("?");
  const parts = path.split("/").map((part) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return "";
    }
  });
  const [named, year = "", space = ""] = parts;
  const requested = fragmentPages[named] || named;
  if (!knownPage(requested) || (space && !/^[0-9a-f-]{36}$/.test(space))) return null;
  const place = { page: requested, year, space };
  // A reload finds the search with this page's entry in the history.
  return { ...place, list: samePlace(history.state, place) ? listOf(history.state) : addressList({ ...place, list: query.join("?") }) };
}
// Two parts of an overview say what the fiscal year's events are: the cashbook
// chart's event results, which need each event's figures, and the money still in
// open events. Only the events list for the overview carries both. The page shows
// what is known and asks for the current list each time it is drawn, as a booking
// in an event or an event recorded or closed elsewhere changes it; it then fills
// in those parts alone, so focus and scrolling stay where they are. Either may be
// missing: an event's overview and a reporting period have none.
// Only the latest answer is used.
let eventFiguresAsked = 0;
async function fillEventResults() {
  const host = article.querySelector(".trend-results"), money = article.querySelector("#open-events");
  const year = selectedYear;
  if ((!host && !money) || !year) return;
  const asked = ++eventFiguresAsked;
  host?.setAttribute("aria-busy", "true");
  try {
    const spaces = await api("events?overview=1&year=" + encodeURIComponent(year === legacyGroup ? "" : year));
    // An answer for a page no longer shown changes nothing: the events may
    // have changed meanwhile, as when one was deleted.
    if (asked !== eventFiguresAsked || year !== selectedYear || !(host || money).isConnected) return;
    events = spaces;
    allSpaces = allSpaces.filter((e) => (e.Year || legacyGroup) !== year).concat(spaces);
    if (money) {
      money.innerHTML = (money.matches(".held-line") ? heldLine : openEventsMoney)(spaces);
      money.hidden = !money.innerHTML;
      const waiting = article.querySelector("#cash-waiting");
      if (waiting) waiting.textContent = waitingNote(heldByEvents(spaces));
    }
    if (!host) return;
    host.innerHTML = trendEvents(spaces);
    // Results without a monthly chart stand alone, hidden while there are none.
    const alone = host.closest(".trend-alone");
    if (alone instanceof HTMLElement) alone.hidden = !host.innerHTML;
  } catch {
    // The page stands with the events it knew; the events page lists them.
  } finally {
    host?.removeAttribute("aria-busy");
  }
}
// Last year's event beside the event's statement on the closing page: asked
// for once each time the page is opened, and kept for the sign-in that asked,
// since another account may not be allowed to see it.
// Last year's sponsors, under the entries of the cashbook or of an event's
// payments and costs. Asked once per visit of the page and kept for its
// redraws, per sign-in, with the ones ticked so far.
let renewals = null;
async function fillRenewals() {
  const host = article.querySelector("#renewals");
  // Asked again on the next visit, so receivables added meanwhile show.
  if (!host) return void (renewals = null);
  const event = s.event.ID, who = onlineUser;
  if (renewals?.event !== event || renewals.who !== who) {
    // A request answers only for the state it started; another may have replaced it.
    const mine = { event, who, out: null, ticked: new Set() };
    renewals = mine;
    try {
      mine.out = await api("events/renewals?event=" + encodeURIComponent(event));
    } catch {
      if (renewals === mine) renewals = null;
      return;
    }
  }
  if (renewals?.out && s?.event.ID === event) showRenewals();
}
// The list with its head button, which leads to it while someone is left to
// ask. Closed by hand, the list stays closed on this device and needs none.
const renewalsKey = () => "bonfire-renewals:" + s.event.ID;
const renewalsNow = () => renewalList(renewals.out, rows(), s.event, s.assignments);
function showRenewals() {
  const place = article.querySelector("#renewals"), list = renewalsNow();
  if (!place || !list.length) return;
  let folded = false;
  try {
    folded = localStorage.getItem(renewalsKey()) === "closed";
  } catch {
    /* Without storage the list opens again on the next visit. */
  }
  place.outerHTML = renewalPanel(renewals.out.from, list, renewals.ticked, folded);
  const section = article.querySelector("#renewals"), rowsOf = section.querySelector("details"), left = list.filter((x) => !x.renewed);
  article.querySelector('[data-act="showRenewals"]')?.remove();
  if (left.length && !folded)
    article.querySelector(".page-head")?.insertAdjacentHTML("beforeend", button("showRenewals", "Last year's sponsors (" + left.length + ")", true));
  rowsOf.querySelector("summary").addEventListener("click", () => {
    try {
      // The click is about to close an open list, and the other way round.
      if (rowsOf.open) localStorage.setItem(renewalsKey(), "closed");
      else localStorage.removeItem(renewalsKey());
    } catch {
      /* As above. */
    }
  });
  const choose = section.querySelector('[data-act="renewSelected"]');
  const count = () => {
    if (!choose) return;
    for (const box of section.querySelectorAll("[data-renew]")) renewals.ticked[box.checked ? "add" : "delete"](box.dataset.renew);
    const chosen = left.filter((x) => renewals.ticked.has(x.sponsor.ID)).length;
    choose.disabled = !chosen;
    choose.textContent = "Create selected receivables" + (chosen ? " (" + chosen + ")" : "");
  };
  section.addEventListener("change", count);
  count();
}
// Selected sponsors get their receivables together: one date, each amount to change.
function openRenewals(trigger) {
  canWrite();
  const chosen = renewalsNow().filter((x) => !x.renewed && renewals.ticked.has(x.sponsor.ID)).map((x) => x.sponsor);
  if (!chosen.length) throw Error("Select the sponsors first.");
  // More would take several requests, of which only the first may arrive.
  if (chosen.length > batchSize) throw Error("Select at most 255 sponsors at once.");
  openEditor(trigger, "Create receivables",
    '<p class="booking-target">Booking destination <strong>' + esc(workspaceLabel()) + "</strong></p>" +
      form("renew-sponsors", renewalFields(chosen, field("Date", "Date", "date", true, bookingDate(s.event, "sponsorship"))),
        chosen.length === 1 ? "Create 1 receivable" : "Create " + chosen.length + " receivables", button("cancel", "Cancel", true)));
  const f = entryDialog.querySelector("form");
  // Each keeps its reference, so a second try cannot enter it twice.
  Object.assign(f, { event: s.event.ID, chosen, targets: chosen.map(() => crypto.randomUUID()) });
  f.addEventListener("input", () => showRenewalTotal(f, chosen.length));
  showRenewalTotal(f, chosen.length);
}
async function saveRenewals(f) {
  canWrite();
  if (f.event !== s.event.ID || !renewals) throw Error("The selected workspace has changed.");
  const list = renewedReceivables(f, f.chosen, s.event, events);
  await stillToRenew(f.chosen);
  await queueBatch(list.map((data, i) => ["sponsorship", data, f.targets[i]]));
  renewals.ticked.clear();
  return list.length;
}
// Right before it saves, each form the list opens asks for the list once more
// and saves only what is still open there: not what was renewed, withdrawn or
// deleted meanwhile. Nothing is checked after that, so of two who save in the
// same moment both succeed, and the cashbook shows both.
async function stillToRenew(chosen) {
  const event = s.event.ID, out = await api("events/renewals?event=" + encodeURIComponent(event));
  await sync();
  if (renewals?.event === event) renewals.out = out;
  const open = new Set(renewalList(out, rows(), s.event, s.assignments).filter((x) => !x.renewed).map((x) => x.sponsor.ID));
  const lost = chosen.find((x) => !open.has(x.ID));
  if (!lost) return;
  // The page behind the form shows what came in meanwhile.
  show();
  throw Error(verbatim(lost.ContactLabel || lost.Label) + " is no longer open in the list of last year's sponsors. Close this form and check the list.");
}
let previousStatement = null, previousAsked = 0;
async function fillPreviousEvent() {
  if (page !== "Perioden" || !s || s.event.General || offlineEnabled) {
    previousStatement = null;
    return;
  }
  const event = s.event.ID, who = onlineUser;
  if (previousStatement?.event === event && previousStatement.who === who) return;
  const asked = ++previousAsked;
  previousStatement = { event, who, last: null };
  try {
    const out = await api("events/previous?event=" + encodeURIComponent(event));
    if (asked !== previousAsked) return;
    // An answer for a page left meanwhile is dropped, and the next visit asks again.
    if (s?.event.ID !== event || page !== "Perioden" || onlineUser !== who) {
      previousStatement = null;
      return;
    }
    if (!out.event) return;
    previousStatement.last = { name: out.event.Name, yearName: out.yearName, rows: [...out.entries, ...eventResultRows(out)] };
    const host = article.querySelector("#event-statement");
    if (!host) return;
    const open = [...host.querySelectorAll("details")].map((d) => d.open);
    host.outerHTML = festivalPanel([...rows(), ...eventResultRows(s)], previousStatement.last);
    article.querySelectorAll("#event-statement details").forEach((d, i) => (d.open = !!open[i]));
  } catch {
    // The statement stands without last year's figures.
    if (asked === previousAsked) previousStatement = null;
  }
}
// Draws the page anew for something that happened behind it. Not under the hands of someone at a field or in a menu: the
// next page has it anyway. The focus and what the page says stay.
function showBehind() {
  const at = document.activeElement, inside = article.contains(at) && at !== article, name = (node) => JSON.stringify(node.dataset);
  if (busy || (inside && at.matches("input, select, textarea")) || article.querySelector("details.menu[open]")) return;
  const said = [notice.innerHTML, confirmation.textContent];
  show();
  [notice.innerHTML, confirmation.textContent] = said;
  if (inside) ([...article.querySelectorAll(at.tagName)].find((node) => name(node) === name(at)) || article).focus({ preventScroll: true });
}
// A page of the administration and the bank statement's come with a script of their own. Where that does not arrive, the
// page says so and tries again when asked to.
async function showScripted(host, script, mount) {
  const heading = "<h1>" + titleOf(page) + "</h1>";
  host.innerHTML = heading + "<p>Loading…</p>";
  try {
    const view = await onDemand(script).catch((err) => {
      host.innerHTML = heading + '<p role="alert">' + esc(err.message) + '</p><button type="button" class="secondary">Retry</button>';
      host.querySelector("button").onclick = () => {
        article.focus({ preventScroll: true });
        showScripted(host, script, mount);
      };
    });
    if (!view || !host.isConnected) return;
    host.replaceChildren();
    await mount(view);
  } catch (err) {
    if (host.isConnected) notice.textContent = err.message || "This page could not be loaded.";
  }
}
function showAdminView(host, opened, search) {
  const [script, mount] = adminViews[opened], start = accountStart;
  accountStart = "";
  return showScripted(host, script, (view) => view[mount](host, { api, identity: onlineUser, search, start, leave: wantedPage && leaveForWanted, linksChanged: (allowed) => s && Object.assign(s, { receiptLinks: allowed, receiptRequests: [] }) }));
}
function leaveForWanted() {
  page = wantedPage;
  show();
}
function show() {
  if (page !== "Konto und Sicherheit") wantedPage = "";
  // A redraw replaces the template editor, so typing that waits to become a draft is dropped.
  clearTimeout(draftTimer);
  // Last year's figures are asked for again on the next visit of the closing
  // page, also when a page drawn meanwhile returned before asking.
  if (page !== "Perioden") previousStatement = null;
  // Online an event's sponsors stand under its payments and costs, and the
  // cashbook's among its entries; an address kept from before leads there.
  if (page === "Sponsoring" && !offlineEnabled && s) page = s.event.General ? "Journal" : "Zahlungen";
  // The offline device's page shows online what the audit log shows.
  if (page === "Gerät & Sync" && !offlineEnabled) page = "Prüfprotokoll";
  if (page !== "Kontakte") forgetContact();
  // Templates belong to a workspace an Admin or Write account can still change.
  if (page === "Vorlagen" && !(s && canManageTemplates())) page = "Dokumente";
  // The reports are those of a fiscal year's general cashbook, for who keeps the books.
  if (page === "Berichte" && s && !(s.event.General && fiscalYear() && seesReports(s.role))) page = "Perioden";
  // A bank statement is compared with a cashbook that takes bookings.
  if (page !== "Kontoauszug") bankLeft = true;
  else if (s && !comparesBank()) page = s.event.General ? "Journal" : "Zahlungen";
  rememberPlace();
  document.body.classList.toggle("auth-screen", !s && !logged);
  // A session that ends while More is open must not leave its overlay above sign-in.
  if (!s && !logged) closeMenu();
  notice.textContent = "";
  confirmation.textContent = confirmNext;
  confirmNext = "";
  state.textContent = "";
  shell();
  if (passwordTicket) {
    article.innerHTML = '<div class="auth-card admin-console"></div>';
    mountPasswordChange(article.firstElementChild, passwordTicket, () => {
      passwordTicket = "";
      show();
    });
    return;
  }
  if (logged && page === "Konto und Sicherheit") {
    article.innerHTML = '<div class="admin-console personal-security"></div>';
    showAdminView(article.firstElementChild, page);
    return;
  }
  if (
    !offlineEnabled &&
    logged &&
    page === "Feuerwehrkonten" &&
    canOpenConsole(page, onlineUser.role)
  ) {
    const host = document.createElement("div");
    article.replaceChildren(host);
    Promise.all([api("fire-accounts"), api("events")])
      .then(([catalog, spaces]) => {
        if (!host.isConnected) return;
        accountCatalog = catalog;
        allSpaces = spaces;
        host.innerHTML = fireDirectory(catalog, spaces, years);
      })
      .catch((e) => {
        if (host.isConnected) host.textContent = e.message;
      });
    return;
  }
  if (!offlineEnabled && logged && page === "Wallet list" && canOpenConsole(page, onlineUser.role)) {
    const host = document.createElement("div");
    article.replaceChildren(host);
    api("wallet-catalog").then(({ wallets }) => {
      if (!host.isConnected) return;
      catalogWallets = wallets;
      host.innerHTML = walletDirectory(wallets, keepsBooks(onlineUser.role));
      // Focus that a saved wallet left on the page goes back to "Create
      // wallet", so the next one follows without a click.
      if (document.activeElement === article) host.querySelector('[data-catalog-edit="new"]')?.focus({ preventScroll: true });
    }).catch((err) => { if (host.isConnected) host.textContent = err.message; });
    return;
  }
  // The page may come from the address, so only an administration view of
  // its own is called.
  if (!offlineEnabled && logged && canOpenConsole(page, onlineUser.role) && Object.hasOwn(adminViews, page)) {
    article.innerHTML = '<div class="admin-console" aria-live="polite"></div>';
    showAdminView(article.firstElementChild, page, adminSearch);
    adminSearch = "";
    return;
  }
  if (!offlineEnabled && logged && !s && page === "Verwaltung") {
    article.innerHTML = pageHead("Organisation") + onlineAdmin();
    return;
  }
  if (!offlineEnabled && logged) {
    if (page === "Geschäftsjahre" || !selectedYear) {
      article.innerHTML = yearSetup();
      return;
    }
    if (
      page === "Veranstaltungsliste" ||
      (page === "Veranstaltungen" && !isOnlineEventPage()) ||
      (!s && page === "Übersicht")
    ) {
      showEventsOfYear();
      return;
    }
    if (!s) {
      const ledgers = events.filter((e) => e.General);
      article.innerHTML =
        pageHead(
          titleOf(page),
          ledgers.length
            ? "Select a cashbook."
            : "No general cashbook is available for this workspace.",
        ) +
        ledgers
          .map(
            (e) =>
              '<button type="button" class="secondary" data-space="' +
              esc(e.ID) +
              '" data-year-page="' +
              esc(page) +
              '">' +
              named(e) +
              "</button>",
          )
          .join(" ") +
        route("Veranstaltungsliste", "Open events");
      return;
    }
  }
  if (!s) {
    article.innerHTML = logged ? onlineView() : authSurface();
    const selector = article.querySelector("#prepare [name=event]");
    if (
      selector &&
      [...selector.options].some((o) => o.value === preferredEvent)
    )
      selector.value = preferredEvent;
    return;
  }
  state.textContent =
    namedText(s.event) +
    "   /   " +
    (s.closed
      ? "Closed"
      : s.sealed
        ? "Recording complete"
        : s.ending
          ? "Recording still open"
          : "Local working copy") +
    (s.synced
      ? " · Last sync " + clockTime(s.synced, true)
      : " · First sync pending") +
    (s.conflicts.length ? " · " + s.conflicts.length + " Cases to resolve" : "") +
    "   ·   " +
    s.ops.length +
    " pending";
  if (!offlineEnabled)
    state.textContent = s.yearClosed
      ? "Fiscal year closed · Read only"
      : s.closed
        ? "Closed · Read only"
        : "";
  if (page === "Vorlagen") {
    article.innerHTML = templatesPage();
    refreshProof();
    return;
  }
  if (page === "Berichte") {
    article.innerHTML = pageHead(titleOf(page), pageDescriptions[page]) + reportsPage({ years, year: fiscalYear(), day: today(), events: events.some((e) => !e.General), donors: keepsBooks(s.role) }) + budgetSlot;
    void fillBudget();
    return;
  }
  if (page === "Kontoauszug") {
    article.innerHTML = '<div class="bank-page"></div>';
    showBankPage(article.firstElementChild);
    return;
  }
  const isEvent = isOnlineEventPage() || sectionOf(page) === "Veranstaltungen",
    compared = page === "Journal" ? bankLine() : "",
    isAdmin = sectionOf(page) === "Verwaltung";
  // An event has one result: assigned bookings or its settlement sheet's.
  const resultPanels =
    !offlineEnabled && page === "Veranstaltungen" && s.assignmentLedger
      ? s.documented
        ? sheetPanel(s.documented, mayRecordSheet())
        : assignedPanel(s.assigned, mayAssign()) +
          (s.sheetAllowed
            ? sheetPanel(null, mayRecordSheet())
            : // With assigned bookings, or once closed in BONFIRE, the event has its result already.
              keepsBooks(s.role) && !s.assigned?.length && !s.closed
              ? sheetUnavailable(s.sheetBlocker)
              : "")
      : "";
  // An event without wallets of its own lives on what is assigned to it, so
  // that comes first; a sheet result is all there is to show.
  const resultsFirst = !!resultPanels && (!!s.documented || !rows().some((r) => r.Kind === "wallet"));
  article.innerHTML =
    page === "Veranstaltungen" && shortPages()
      ? shortEvent(resultPanels) + eventButtons()
      : page === "Übersicht" && s.event.General && !shortPages()
      ? cashbookOverview({ ...s.event, Closed: s.closed }, rows(), {
          periodID: overviewPeriod, role: s.role, canAddOpening: editableKinds().includes("opening"), day: writableWorkspace() ? today() : "", events, checks: cashChecks(),
          due: donorsDueHere(), receipts: waitingTask(s.waitingReceipts, s.readReceipts), came: cameTask(cameReceipts().length), unsent: unsentReceipts(), asked: askedHere(), ...freeHere(), tasks: tasksHere(), news: newsPlace(),
        })
      : page === "Übersicht" || page === "Veranstaltungen"
      ? overview(
          { ...s.event, Closed: s.closed },
          // The event result counts the cashbook bookings assigned to it, or
          // the result of its settlement sheet.
          page === "Veranstaltungen" ? [...rows(), ...eventResultRows(s)] : rows(),
          s.pending ?? 0,
          s.conflicts.length,
          true,
          page === "Veranstaltungen",
          s.role,
          overviewPeriod,
          !offlineEnabled,
          editableKinds().includes("opening"),
          {
            lead: (page === "Übersicht" ? newsPlace() : "") + (resultsFirst ? resultPanels : ""),
            due: page === "Übersicht" && s.event.General ? '<div id="donors-due">' + donorsDueHere() + "</div>" : "",
            sheet: !offlineEnabled && page === "Veranstaltungen" && !!s.documented,
            address: sectionAddress,
            events: offlineEnabled ? [] : events,
            folds: shortOverview() ? unfolded : null,
            checks: cashChecks(),
            // On the general cashbook's overview and an event's.
            remindDay: !offlineEnabled && writableWorkspace() ? today() : "",
            receipts: waitingTask(s.waitingReceipts, s.readReceipts),
            came: cameTask(cameReceipts().length),
            unsent: unsentReceipts(),
            asked: askedHere(),
            ...freeHere(), tasks: tasksHere(),
          },
        ) +
        (!offlineEnabled && page === "Veranstaltungen" ? eventButtons() + (resultsFirst ? "" : resultPanels) : "")
      : pageHead(
          isEvent
            ? offlineEnabled
              ? namedText(s.event)
              : onlineEventTabs.find(([key]) => key === page)?.[1] ||
                namedText(s.event)
            : titleOf(page),
          isOnlineEventPage()
            ? namedText(s.event)
            : pageDescriptions[page] || namedText(s.event),
          page === "Dokumente"
            ? canManageTemplates()
              ? route("Vorlagen", "Manage templates", "secondary", "Settings2")
              : ""
            : page !== "Geldtaschen" && editableKinds().length
              ? // On a phone the quick navigation's button records a booking.
                button("focusEntry", entryLabel(page), page === "Perioden").replace('class=""', isBookingList() && quickRecordChoices().length ? 'class="in-quick-bar"' : 'class=""')
              : page === "Geldtaschen" && shortPages() ? refreshIcon : "",
          page === "Journal" && !offlineEnabled ? balanceHead(s.event, rows()) + (!compared && comparesBank() ? bankWay("text-button bank-first") : "") : "",
        ) +
        compared +
        (isEvent
          ? tabs(offlineEnabled ? eventTabs : onlineEventTabs, page, sectionAddress)
          : isAdmin
            ? tabs(
                offlineEnabled
                  ? adminTabs
                  : [
                      ["Verwaltung", "Organization"],
                      ["Prüfprotokoll", "Audit log"],
                      ["Datenaustausch", "Data exchange"],
                    ],
                page,
                sectionAddress,
              )
            : "") +
        (page === "Geldtaschen" && writableWorkspace() && !shortPages() ? walletActions() : "") +
        (page === "Datenaustausch"
          ? exchange()
          : page === "Dokumente"
            ? docs()
            : page === "Gerät & Sync" || page === "Prüfprotokoll"
              ? devicePage()
              : records()) +
        (page === "Perioden" && !offlineEnabled ? incidentPanel() : "") +
        (page === "Verwaltung"
          ? !offlineEnabled
            ? onlineAdmin()
            : panel(
                "Other workspaces",
                button("newProfile", "Open another workspace", true),
              )
          : "") +
        (page === "Spenden"
          ? donationPanel()
          : !offlineEnabled &&
              page === "Zahlungen" &&
              rows().some(isGift) &&
              keepsBooks(s.role)
            ? foldable("donor-data", "Donation reporting data", "<div>" + donorData() + "</div>", unfolded)
            : "") +
        (page === "Preise"
          ? // The documents open on the guest price list, not on the first document.
            route("Dokumente", "Print price list and cards", "secondary", "Files").replace("<button ", '<button data-doc="guests" ')
          : "");
  if (!offlineEnabled && (onOverview() || page === "Perioden"))
    (article.querySelector(".page-end") || article.querySelector(".page-head"))
      ?.insertAdjacentHTML("beforeend", closingControls());
  showCurrentTab();
  fillEventResults();
  fillPreviousEvent();
  void fillRenewals();
  void fillBudget();
  void fillDonorsDue();
  void fillRemoved();
  void fillContacts();
  if (page !== "Dokumente") documentChoice.asked = null;
  else {
    paintDocumentForm();
    refreshProof();
    // The list keeps its search. It is applied once the new rows read in the language shown.
    if (chosenDocument().search || chosenDocument().unsent) queueMicrotask(searchOriginals);
  }
  const periodSelect = article.querySelector("[name=reportPeriod]");
  if (periodSelect) periodSelect.value = chosenPeriod;
  const checks = article.querySelector("#closing-checks");
  if (closingReturn && s && closingReturn.user === s.user && closingReturn.year === selectedYear &&
      s.event.ID === closingReturn.destination && (page !== "Perioden" || s.event.ID !== closingReturn.workspace)) {
    article.querySelector(".page-head")?.insertAdjacentHTML("afterend",
      '<div class="actions"><button type="button" class="secondary" data-act="backToClosing">Back to closing checklist</button></div>');
  }
  if (checks && s.closed) {
    // A closed workspace passed its checks when it was closed; it shows that
    // state instead of checks it no longer needs.
    checks.textContent = "Closed. The checks were passed when the workspace was closed.";
    const verdict = article.querySelector("#closing-verdict");
    if (verdict) {
      verdict.innerHTML = icon("CircleCheck") + "<div><strong>Closed</strong></div>";
      verdict.classList.add("ok");
      verdict.hidden = false;
    }
  } else if (checks) {
    const event = s.event;
    // The verdict speaks about the balances in the table above it, so it uses the same ones.
    const balance = closure(rows(), event.Accounts, s.closed, rows(), undefined, !event.General)["report.closing"];
    api("online?event=" + encodeURIComponent(event.ID), {ClosingPreview: true}).then(async issues => {
      if (!checks.isConnected) return;
      // The server checks the records as they are now and names the postings
      // after the observed balance it found, each with its revision. Where the
      // records loaded here name others, or other revisions of them, they are
      // loaded once more and the page is drawn again, so the list, the table
      // and the verdict speak about the same records.
      const named = issues.flatMap((issue) => issue.Postings || []).sort().join(" ");
      const listed = latePostings(rows(), event.Accounts).map((l) => l.row.ID + ":" + l.row.Revision).sort().join(" ");
      const reload = event.ID + " " + named + " " + rows().length;
      if (named !== listed && closingReload !== reload && issues.some((issue) => afterObserved.includes(issue.Message))) {
        closingReload = reload;
        const loaded = s;
        try {
          const fresh = onlineSnapshot(await workspaceRequest(event.ID, {}), loaded);
          // A workspace chosen or loaded meanwhile is not replaced by this answer.
          if (s === loaded && checks.isConnected) {
            s = fresh;
            show();
            return;
          }
        } catch {
          // Drawn from the records at hand.
        }
        if (!checks.isConnected) return;
      }
      checks.innerHTML = closingIssues(issues, event, events, s.role, latePostings(rows(), event.Accounts), writableWorkspace());
      const verdict = article.querySelector("#closing-verdict");
      if (verdict) {
        verdict.innerHTML = closingVerdict(issues, balance);
        verdict.classList.toggle("ok", !issues.length);
        verdict.hidden = false;
      }
      if (closingReturn?.restore && closingReturn.workspace === event.ID) {
        const target = [...checks.querySelectorAll("[data-closing-issue]")].find(el => el.dataset.closingIssue === closingReturn.issue);
        (target || article.querySelector("#closing-title"))?.focus();
        closingReturn = null;
      }
    }).catch(err => {
      if (checks.isConnected) checks.textContent = "Checks unavailable. " + err.message;
    });
  }
}

// On a phone the tabs are one row, which opens at the page's own; the German wording has settled a frame later.
function showCurrentTab() {
  const row = article.querySelector(".tabs"), current = row?.querySelector('[aria-current="page"]');
  if (current) requestAnimationFrame(() => (row.scrollLeft = current.offsetLeft - row.offsetLeft - (row.clientWidth - current.offsetWidth) / 2));
}
// A field's value, or the button of a choice that has it, also of one with a
// single button, whose own value stays what it is.
function setField(form, name, value) {
  const field = form.elements.namedItem(name);
  if (field?.type === "radio") field.checked = field.value === value;
  else if (field) field.value = value;
}
function fillRecord(f, from = edit) {
  for (const [k, v] of Object.entries(from.Data)) {
    setField(f, k, v ?? "");
    if (k === "Amount" && f.elements.amount)
      f.elements.amount.value =
        v == null
          ? ""
          : Math.floor(v / 100) + "," + String(v % 100).padStart(2, "0");
    if (k === "Lines" && f.elements.positions)
      f.elements.positions.value = (v || [])
        .map(
          (l) =>
            l.QuantityMilli / 1000 +
            " | " +
            l.Description +
            " | " +
            amountInput(l.UnitCents),
        )
        .join("\n");
    if (k === "Allocations")
      for (const [src, n] of Object.entries(v || {})) {
        if (f.elements["alloc_" + src])
          f.elements["alloc_" + src].value = amountInput(n);
      }
    if (k === "Fields")
      for (const [name, value] of Object.entries(v || {})) {
        if (f.elements["field_" + name])
          f.elements["field_" + name].value = name === "iban" ? groupedIBAN(value) : value;
      }
    if (k === "Pieces")
      for (const [coin, n] of Object.entries(v || {}))
        if (f.elements["coin" + coin]) f.elements["coin" + coin].value = n;
  }
  if (f?.elements.Note) f.elements.Note.value = "";
  // An advance sale's unit price is kept in cents among its fields.
  const unitCents = Number(from.Data.Fields?.unitCents);
  if (f.elements.unitSale && Number.isSafeInteger(unitCents) && unitCents > 0) f.elements.unitSale.value = amountInput(unitCents);
  // A price that settled a unit discrepancy shows how it was settled.
  if (from.Kind === "price" && ["field_unitA", "field_unitB", "field_unitReason"].some((n) => f.elements[n]?.value))
    f.querySelector("details.record-extra")?.setAttribute("open", "");
  if (f.elements.withPieces) {
    f.elements.withPieces.checked = !!from.Data.Pieces;
    updateBookingPieces(f);
  } else if (f.querySelector("#count-total")) showPieces(f);
  // A donation taken over keeps its donor: the contact it named, or none.
  if (f.elements.donorMode) {
    f.elements.donorMode.value = from.Data.Status === "Anonym" ? "anonymous" : f.elements.Contact?.value ? "contact" : "person";
    updateChoices(f);
  }
}
// A new sponsorship receivable as last year's was. Its key is "renewal:" and
// the receivable of last year.
function renewalSource(key) {
  const sponsor = renewals?.out?.sponsors.find((x) => "renewal:" + x.ID === key);
  if (!sponsor) throw Error("This entry is no longer available.");
  const Data = renewedReceivable(sponsor, s.event, events);
  return { Kind: "sponsorship", Data, fields: Object.keys(Data.Fields) };
}
// A booking used as a new one: its text, amount, method, category, contact,
// account and positions, under the date the new form suggests, without its
// receipt, original, import source or event shares.
const repeatableKinds = ["income", "expense", "donation", "sponsorship", "fee", "outlay"];
const copiedData = ["Label", "Amount", "Method", "Category", "Contact", "Account", "Lines"];
// A fee keeps its card provider: the provider's balance is the one it adds to.
const copiedFields = ["issuer", "payer", "claimType", "provider"];
function fillCopy(f, source) {
  const pick = (data, names) => Object.fromEntries(Object.entries(data || {}).filter(([name]) => names.includes(name)));
  fillRecord(f, { ...source, Data: { ...pick(source.Data, copiedData), Fields: pick(source.Data.Fields, source.fields || copiedFields) } });
  // Line items set the amount, so they are in view.
  if (source.Data.Lines?.length) f.querySelector("details.line-items")?.setAttribute("open", "");
  // An event's form has no contact field: a contact still in use goes along
  // unseen. The form keeps it also where the field shows it, for a type change.
  f.dataset.copied = "true";
  carryContact(f, source.Data.Contact);
}
// The contact a copied booking carries now: the one its contact field shows,
// cleared too, or else the one it carries unseen; null for a form that is no copy.
// A contact field set aside by a choice, such as a donor named as a person,
// carries none.
function carriedContact(f) {
  if (!f.dataset.copied) return null;
  const field = f.elements.namedItem("Contact");
  if (field) return field.disabled ? "" : field.value;
  return f.dataset.copiedContact || "";
}
// A rebuilt form of a copy stays one, and carries its contact on: into its
// contact field, or unseen.
function carryContact(f, contact) {
  if (contact == null) return;
  f.dataset.copied = "true";
  if (!contact || !rows().some((r) => r.Kind === "contact" && r.ID === contact && !r.Data.Retired)) return;
  f.dataset.copiedContact = contact;
  const field = f.elements.namedItem("Contact");
  if (field instanceof HTMLSelectElement && [...field.options].some((o) => !o.disabled && o.value === contact)) field.value = contact;
}
let backgroundSync;
// A click that arrives while a save is still running, such as the next
// "Add booking" right after saving, runs once the save is done.
let afterBusy = null;
// After a refused save the keyboard stays in the dialog: on the field the
// message names, or on the message itself, which is read out as an alert.
const errorFields = [
  [/\bamount\b|\bcents\b/i, "amount"],
  [/\bunit\b/i, "Unit"],
  [/\breceivable|\bclaim\b/i, "Reference"],
  [/\bwallet\b|cash account/i, "Wallet"],
  [/\baccount\b/i, "Account"],
  [/\bcontact\b|\bdonor\b|\bsponsor\b/i, "Contact"],
  [/\breason\b/i, "Note"],
  [/\bdate\b|\bday\b|fiscal year|period/i, "Date"],
  [/payment method/i, "Method"],
  [/\bdescription\b|\blabel\b|\bname\b/i, "Label"],
];
// The server names the field of a refusal; the request's JSON name is the
// input's, except for the amount. A message the browser raised itself is
// matched by its words, as before.
const fieldInputs = { Amount: "amount" };
function usableInput(form, name) {
  let input = form.elements.namedItem(name);
  if (input instanceof RadioNodeList) input = [...input].find((i) => i.checked) || input[0];
  // One in a part folded away is brought into view.
  if (input instanceof HTMLElement && !input.disabled) input.closest("details:not([open])")?.setAttribute("open", "");
  return input instanceof HTMLElement && input.type !== "hidden" && !input.disabled && input.offsetParent !== null
    ? input
    : null;
}
function clearFieldError(form) {
  for (const input of form.querySelectorAll('[aria-describedby~="entry-error"]')) markWrong(input, "entry-error", false);
}
function focusFieldInError(message, field = "") {
  const form = entryDialog.querySelector("form");
  if (!form) return;
  clearFieldError(form);
  let input = field ? usableInput(form, fieldInputs[field] || field) : refusedAmount(form, message);
  for (const [pattern, name] of errorFields) {
    if (input) break;
    if (pattern.test(message)) input = usableInput(form, name);
  }
  if (input) {
    // The field says it is wrong and points at the message, which stays in the dialog.
    markWrong(input, "entry-error", true);
    input.focus();
    return;
  }
  const alert = entryDialog.querySelector(".entry-error");
  alert.tabIndex = -1;
  alert.focus();
}
// Changing the marked field takes the mark away.
document.addEventListener("input", (event) => {
  if (event.target.getAttribute?.("aria-invalid") === "true" && entryDialog.contains(event.target))
    clearFieldError(event.target.form || entryDialog);
});
async function action(fn, waitIfBusy = false) {
  if (backgroundSync) await backgroundSync;
  if (busy) {
    if (waitIfBusy) afterBusy = fn;
    return;
  }
  busy = true;
  const turn = endedSignIns;
  article.setAttribute("aria-busy", "true");
  try {
    await fn();
  } catch (e) {
    // A sign-in that ended has said so in its own dialog.
    if (e.signedOut) return;
    const message = e.message || "Operation failed.";
    if (entryDialog.open) {
      const alert = entryDialog.querySelector(".entry-error");
      alert.textContent = message;
      // Any entry dialog whose save went unconfirmed offers to read the
      // server records again, which also lifts the guard against a resend.
      if (entryDialog.open && s && unconfirmedWrites.has(s.event.ID))
        alert.insertAdjacentHTML(
          "beforeend",
          button("sync", "Refresh entries", true),
        );
      else if (e.status === 409 && edit && message !== "This entry belongs to a closed period." && entryDialog.querySelector("#record")) {
        entryDialog.querySelector("#record button:not([type=button])").disabled = true;
        alert.insertAdjacentHTML("beforeend", button("reviewLatestRecord", "Compare current entry", true));
      }
      alert.scrollIntoView({ block: "nearest" });
      focusFieldInError(message, e.field);
    } else {
      notice.textContent = message;
      // Records stored before the failure that this page could not read again.
      if (e.refresh) notice.insertAdjacentHTML("beforeend", " " + button("sync", "Refresh entries", true));
    }
  } finally {
    article.setAttribute("aria-busy", "false");
    busy = false;
    const next = afterBusy;
    afterBusy = null;
    // A save that failed keeps its dialog and message open; the waiting click is dropped.
    // So is one that waited for a sign-in that has ended: what it pointed at is gone.
    if (next && !entryDialog.open && turn === endedSignIns) action(next);
  }
}
// A corrected document keeps the file the server has of it unless another one
// is chosen: naming the stored checksum and size, if there are any, says so.
const keepsFile = (row) => !offlineEnabled && row?.Kind === "attachment" && fileAvailable(row.Data);
async function fileOf(form, picked, full) {
  if (picked.length || !keepsFile(edit)) return documentOf(form, picked, full);
  // Asked once: the draft came back without the file chosen in place of the stored one.
  if (form.dataset.filesGone && !form.dataset.receiptAsked) {
    form.dataset.receiptAsked = "true";
    throw Object.assign(Error("The file you chose is missing. Choose it again, or save once more to keep the stored one."), { field: "file" });
  }
  const { Filename = "", Fields: { sha256, size } = {} } = edit.Data;
  return { Filename, Fields: sha256 ? { sha256, size } : {} };
}
// The chosen files as the one document that is stored, checked as the server
// checks it.
async function documentOf(form, picked, full) {
  // Asked once: the draft came back without the other pages.
  if (form.dataset.filesGone === "pages" && !form.dataset.pagesAsked) {
    form.dataset.pagesAsked = "true";
    throw Error("The other pages of this document are missing. Add them again, or save once more to keep this page alone.");
  }
  const { file, change } = picked.length ? await fitDocument(picked, full) : { file: null, change: "" };
  if (change === "unreadable") throw Error("This photo cannot be read. Take it again or choose another file.");
  photoReduced = change;
  if (!file?.size || file.size > attachmentLimit) throw Error("Maximum file size is 4 MiB.");
  const signature = [...new Uint8Array(await file.slice(0, 8).arrayBuffer())];
  if (
    ![
      [37, 80, 68, 70, 45],
      [255, 216, 255],
      [137, 80, 78, 71, 13, 10, 26, 10],
    ].some((m) => m.every((n, i) => signature[i] === n))
  )
    throw Error("Select a PDF, JPEG or PNG file.");
  if (!attachmentNameFits(file.name)) throw Error("The file name is too long (255 characters at most).");
  return { Filename: file.name, File: await b64(file), Fields: { sha256: await fileDigest(file), size: String(file.size) } };
}
// The server refuses a repayment of more than is open without saying which
// advance it means; the form does.
function checkRepayment(d) {
  for (const { advance, open } of openAdvances(rows(), edit)) {
    const amount = d.Allocations ? d.Allocations[advance.ID] : d.Reference === advance.ID ? d.Amount : 0;
    if (amount > open)
      throw Object.assign(
        Error("The repayment is larger than what is still open of the advance: " + describedText(advance) + " · open " + eur(open)),
        { field: d.Allocations ? "alloc_" + advance.ID : "Amount" },
      );
  }
}
async function submit(f) {
  const vals = Object.fromEntries(new FormData(f));
  const id = f.id;
  // These two forms only hold choices; their buttons act on their own.
  if (id === "documents" || id === "template") return;
  if (id === "catalog-wallet") {
    await api("wallet-catalog", {
      Action: f.dataset.id ? "edit" : "create", ID: f.dataset.id || "",
      Revision: Number(f.dataset.revision || 0), Name: vals.Name.trim(),
      DefaultBar: vals.DefaultBar.trim(), Note: vals.Note.trim(),
      Active: vals.Active !== "false", ...suggestedFloat(f),
    });
  }
  if (id === "bulk-wallets") {
    canWrite();
    if (offlineEnabled || s.event.General || page !== "Geldtaschen" || s.event.ID !== f.dataset.event)
      throw Error("Reopen this dialog in the original event.");
    const close = await submitWalletBatch(f, api, async () => {
      await sync();
      return rows();
    });
    if (close === false) return false;
    show();
    return;
  }
  if (id === "assign-wallets") {
    canWrite();
    if (s.event.ID !== f.dataset.event || s.event.General) throw Error("Reopen the event wallet list.");
    const IDs = new FormData(f).getAll("wallet");
    if (!IDs.length) throw Error("Choose at least one wallet.");
    const selection = JSON.stringify(IDs);
    const result = await api("wallet-catalog", { Action: "assign", Event: f.dataset.event, IDs,
      ConfirmOverlap: selection === f.dataset.overlapSelection && !!f.elements.confirmOverlap?.checked });
    if (result.overlaps?.length) {
      f.dataset.overlapSelection = selection;
      f.querySelector(".catalog-confirm").innerHTML = '<label><input type="checkbox" name="confirmOverlap"> Add these wallets despite the date overlap</label>';
      throw Error("Already allocated to another event on these dates: " + result.overlaps.map((w) => verbatim(w.Name)).join(", ") + ".");
    }
    await sync();
  }
  if (id === "fire-master" || id === "fire-link" || id === "fire-count") {
    const body = { ...vals };
    if (id === "fire-master") {
      body.Active = vals.Active !== "false";
      body.Revision = Number(f.dataset.revision || 0);
      body.ID = f.dataset.master;
      body.Action = body.ID ? "edit" : vals.Year ? "create-in-year" : "create";
      if (vals.Amount && body.Action === "create")
        throw Error("Select the fiscal year of the opening balance, or leave the amount empty.");
      body.Opening = body.Action === "create-in-year" && vals.Amount ? typedCents(vals.Amount) : null;
      delete body.Amount;
    }
    if (id === "fire-link") {
      body.Action = "link";
      body.ID = f.dataset.master;
    }
    if (id === "fire-count") Object.assign(body, countRequest(f, vals));
    await api("fire-accounts", body);
    // The reconciliation stays open with the new figures.
    if (id === "fire-count") {
      await openBalances(null);
      return false;
    }
  }
  if (id === "fire-counts") {
    // Only the accounts whose figures changed are saved, one after the other.
    const items = new Map(balanceItems.map((b) => [b.ID, b]));
    for (const row of f.querySelectorAll("tr[data-account]")) {
      const b = items.get(row.dataset.account);
      if (!b) throw Error("Reopen the account reconciliation.");
      const opening = vals["opening:" + b.ID].trim(), actual = vals["actual:" + b.ID].trim();
      const Opening = opening ? typedCents(opening) : null, Actual = actual ? typedCents(actual) : null;
      if (Opening === (b.Opening ?? null) && Actual === (b.Actual ?? null)) continue;
      await api("fire-accounts", { Year: selectedYear, ID: b.ID, Action: "count", Revision: Number(row.dataset.revision), Opening, Actual });
      // Saved, one version on: a retry after a later account failed skips
      // this one, or sends its next change at the version now stored.
      const revision = Number(row.dataset.revision) + 1;
      row.dataset.revision = String(revision);
      Object.assign(b, { Opening, Actual, Revision: revision });
    }
    await openBalances(null);
    return false;
  }
  if (id === "prior-balances") return takePriorBalances(f, vals);
  if (id === "event-bookings" || id === "event-unassign") {
    if (f.dataset.event !== s.event.ID || !mayAssign()) throw Error("Reopen the event.");
    const reason = (vals.reason || "").trim();
    if (reason.length < 3) throw Error("Enter a reason.");
    let entries;
    if (id === "event-bookings") {
      entries = [...f.selected.values()].map((p) => p.target);
      if (!entries.length) throw Error("Tick the bookings that belong to this event.");
    } else {
      const booking = s.assigned.find((x) => x.ID === f.dataset.entry);
      if (!booking) throw Error("Refresh the workspace.");
      entries = [{ ID: booking.ID, SourceRevision: booking.SourceRevision, Revision: booking.Revision }];
    }
    await api("events/bookings", {
      Request: f.request,
      Ledger: id === "event-bookings" ? f.dataset.ledger : s.assignmentLedger,
      Event: id === "event-bookings" ? s.event.ID : "",
      Reason: reason,
      Entries: entries,
    });
    await sync();
  }
  if (id === "event-sheet" || id === "event-sheet-remove") {
    if (f.dataset.event !== s.event.ID || !mayRecordSheet()) throw Error("Reopen the event.");
    const reason = (vals.reason || "").trim();
    if (reason.length < 3) throw Error("Enter a reason.");
    const body = { Request: f.request, Event: s.event.ID, Revision: Number(f.dataset.revision), Reason: reason };
    if (id === "event-sheet") {
      const source = (vals.source || "").trim();
      if (!source) throw Error("Enter the settlement sheet the figures come from.");
      Object.assign(body, { Receipts: typedCents(vals.receipts), Costs: typedCents(vals.costs), Source: source });
    }
    await api("events/result", body);
    await sync();
  }
  if (id === "event-handover") await handOver(f, vals);
  if (id === "renew-sponsors") {
    const created = await saveRenewals(f);
    show();
    confirmDone(created === 1 ? "1 receivable created." : created + " receivables created.");
    return;
  }
  if (id === "wallet-receipt") {
    canWrite();
    if(f.dataset.event!==s.event.ID)throw Error("Reopen the event.");
    const receipt=f.receipts.find(i=>i.ID===vals.receipt), amount=typedCents(vals.allocation);
    if(!receipt)throw Error("Select the actual cashbook receipt.");
    if(amount==null || amount<0 || amount>receipt.Available)throw Error("Check the amount available on this receipt.");
    const body={Event:s.event.ID,Wallet:f.dataset.wallet,Receipt:receipt.ID,Amount:amount,SourceRevision:receipt.SourceRevision,
      Revision:receipt.Revision,PostRevision:f.settlement.posted?.Revision || 0,Counted:f.settlement.countedCash,Reason:vals.linkReason,
      CorrectPosted:!!f.elements.CorrectPosted?.checked};
    await api("events/wallet-links",{...body,Request:f.request});
    await sync();
  }
  if (id === "settle-all") {
    canWrite();
    if (f.dataset.event !== s.event.ID) throw Error("Reopen the event.");
    const ready = unpostedSettlements(rows());
    if (JSON.stringify(ready.map(({ wallet, end, amount }) => [wallet.ID, end.Data.Date, amount])) !== f.dataset.plan)
      throw Error("The counts changed. Review the settlement again.");
    await queueBatch(ready.map(({ wallet, state, end, amount }) => [
      "income",
      {
        Label: settlementLabel(wallet.Data.Label),
        Date: end.Data.Date,
        Account: wallet.ID,
        Wallet: wallet.ID,
        Bar: wallet.Data.Bar || "",
        Amount: amount,
        Method: "Bar",
        Reference: "wallet-settlement",
        Note: "",
      },
      state.target,
    ]));
  }
  if (id === "pooled-settlement") {
    canWrite();
    if (f.dataset.event !== s.event.ID) throw Error("Reopen the event.");
    const id=f.dataset.wallet, wallet=rows().find(r=>r.ID===id);
    const state=cashSettlement(rows(),id);
    const end=rows().find(r=>r.Kind==="count" && r.Data.Phase==="Ende" && (r.Data.Wallet||"")===id);
    const amount=state.countedCash-state.linked;
    if(!end || state.countedCash==null || amount<0 || amount!==Number(f.dataset.amount))throw Error("The count changed. Review settlement again.");
    const account=id || vals.Account || "";
    if(s.event.Accounts && !account)throw Error("Select a posting account.");
    await queue("income",{Label:wallet?settlementLabel(wallet.Data.Label):"Cash settlement for all wallets",
      Date:state.posted?.Data.Date || end.Data.Date,Account:account,Wallet:id,Bar:wallet?.Data.Bar || "",
      Amount:amount,Method:"Bar",Reference:id?"wallet-settlement":"wallet-settlement-total",Note:vals.reason || ""},
      state.target,state.posted?.Revision || 0);
  }
  if (id === "conflictFile") {
    const out = await api(
      "manage",
      { Action: "conflict-file", Target: vals.operation },
      bearer(),
    );
    download(
      from64(
        out[vals.format],
        vals.format === "pdf"
          ? "application/pdf"
          : "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ),
      "Conflicting-version-" +
        out.number +
        "-" +
        vals.operation +
        "." +
        vals.format,
    );
  }
  if (id === "donorLoad") await loadDonorReview(vals.period.trim());
  if (id === "donorDecision" || id === "donorDownload") {
    if (donorReview?.device !== s.device || !s.donorAccess)
      throw Error("Reload review status.");
    const { period, preview, report, history } = donorReview;
    if (id === "donorDecision") {
      if (vals.step === "Übermittelt" && !vals.file) throw Error("Select the file uploaded to FinanzOnline, or None.");
      const file = vals.step === "Übermittelt" && vals.file !== "none" ? vals.file : "";
      const key = JSON.stringify([
        period,
        report,
        history.at(-1)?.id,
        vals.step,
        vals.reason,
        file,
      ]);
      if (donorReview.pending?.key !== key)
        donorReview.pending = { key, id: crypto.randomUUID() };
      // A decision the server recorded is not sent again when only the
      // refresh after it failed: the same form retries the refresh.
      if (donorReview.recorded !== key) {
        await donorRequest({
          Action: vals.step,
          Period: period,
          Report: vals.step === "Geprüft" ? report : history.at(-1)?.id,
          Digest: preview.sha256,
          Reason: vals.reason,
          Request: donorReview.pending.id,
          MessageRef: file,
        });
        donorReview.recorded = key;
        // The overview asks again what the report still lacks.
        donorsDue.books = null;
        donorsAsked++;
      }
      // Both lists are taken together: the history names the decision, so
      // one taken alone would let a retry send it again.
      const [newHistory, newFiles] = await Promise.all([
        donorRequest({ Action: "Verlauf", Period: period }),
        donorRequest({ Action: "Dateien", Period: period }),
      ]);
      donorReview.pending = null;
      donorReview.history = newHistory;
      donorReview.files = newFiles;
      // Recorded and shown: the next decision is a new one.
      donorReview.report = crypto.randomUUID();
    } else {
      const file = await donorRequest({
        Action: "Datei",
        Period: period,
        Report: vals.report,
      });
      const bytes = new TextEncoder().encode(file.datei);
      const digest = Array.from(
        new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
        (v) => v.toString(16).padStart(2, "0"),
      ).join("");
      if (digest !== file.sha256)
        throw Error("Export file checksum mismatch.");
      download(
        new Blob([bytes], { type: "application/json" }),
        "Donation-export-" + vals.report + ".json",
      );
    }
  }
  if (id === "login" || id === "loginFactor") {
    const headers = { "X-Bonfire-Login": "staged" };
    if (id === "login") {
      loginIdentity = vals.user.trim();
      const bytes = new TextEncoder().encode(loginIdentity + ":" + vals.pass);
      headers.Authorization = "Basic " + btoa(String.fromCharCode(...bytes));
    } else {
      headers.Authorization = "Bonfire-Challenge " + loginStep.challenge;
      headers["X-Bonfire-OTP"] = vals.otp.trim();
    }
    const res = await signInTurn(
      (signal) => reach("/api/login", { method: "POST", headers, signal }),
      async (answer) => {
        if (!answer.ok) return false;
        const result = await answerOf(answer.clone());
        return !result.challenge && !result.passwordChange;
      },
    );
    if (!res.ok) {
      if (res.status === 410) restartLogin();
      else if (id === "loginFactor") f.elements.otp.select();
      else if ([401, 403].includes(res.status)) article.querySelector(".forgotten").open = true;
      throw Error(await refusal(res));
    }
    const result = await answerOf(res);
    if (result.challenge) {
      loginStep = result;
      return confirmLoginBy(loginWays()[0] || "passkey");
    }
    await signedIn(result);
    if (passwordTicket) return show();
    void offerFinger();
  }

  if (id === "fiscal-year" || id === "assign-year") {
    const created = await api(
      id === "fiscal-year" ? "years" : "years/assign",
      vals,
    );
    [years, allSpaces] = await Promise.all([api("years"), api("events")]);
    donorAccess = false;
    await selectFiscalWorkspace(
      id === "fiscal-year" ? created.ID : vals.Year,
      vals.Event,
    );
    page = s && !s.event.General ? "Veranstaltungen" : "Übersicht";
  }
  if (id === "event-edit" || id === "year-edit") {
    const previous = Object.fromEntries(
      Object.keys(vals).map((key) => [
        key,
        f.elements.namedItem(key).defaultValue,
      ]),
    );
    const yearEdit = id === "year-edit";
    await api(yearEdit ? "years/edit" : "events/edit", {
      ...(yearEdit ? { Year: f.dataset.year } : { Event: f.dataset.event }),
      Previous: previous,
      Updated: vals,
    });
    if (yearEdit) {
      [years, allSpaces] = await Promise.all([api("years"), api("events")]);
    } else if (s?.event.ID === f.dataset.event) await sync();
  }
  if (id === "event") {
    const created = await api("events", {
      ...vals,
      Accounts: !!vals.Accounts,
      General: !!vals.General,
      ...(!offlineEnabled ? { Year: selectedYear } : {}),
    });
    if (offlineEnabled) {
      preferredEvent = created.ID;
      await onlineStart(onlineUser);
      page = "Einrichtung";
    } else {
      allSpaces = await api("events");
      await selectFiscalWorkspace(selectedYear, created.ID);
      page = "Veranstaltungen";
    }
  }
  if (id === "access") {
    await api("access", vals);
  }
  if (id === "prepare") {
    if (vals.pass.length < 10) throw Error("Local password is too short.");
    if (!sw) throw Error("A service worker and a secure context are required.");
    await sw;
    await navigator.storage.persist?.();
    const p = await api("prepare", {
      Event: vals.event,
      Name: vals.name,
      Donor: !!vals.donor,
      DigitalCount: Number(vals.digitalCount),
    });
    const next = {
      ...p,
      nextNumber: p.first,
      seq: 0,
      last: 0,
      entries: [],
      conflicts: [],
      ops: [],
    };
    await createVault(vals.pass, next);
    s = next;
    page = destination === "Einrichtung" ? "Übersicht" : destination;
    logged = false;
    onlineUser = null;
    onlineData = null;
    events = [];
    saved = true;
    auth = "";
    await api("logout", {});
    await sync();
  }
  if (id === "unlock") {
    s = await unlock(vals.pass);
    page = destination;
    setTimeout(tryAutoSync, 500);
  }
  if (id === "recoverProfile") {
    const restored = await recoverReadOnly(vals.file, vals.pass);
    await createVault(vals.pass, restored);
    s = restored;
    saved = true;
  }
  if (id === "renew") {
    const credentials =
      "Basic " +
      btoa(
        String.fromCharCode(
          ...new TextEncoder().encode(s.user + ":" + vals.password),
        ),
      );
    if (!s.nextToken) await commit({ ...s, nextToken: crypto.randomUUID() });
    const res = await reach("/api/renew", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: credentials,
        "X-Bonfire-OTP": vals.otp,
      },
      body: JSON.stringify({
        Device: s.device,
        Proof: s.token,
        Next: s.nextToken,
      }),
    });
    if (!res.ok) throw Error(await refusal(res));
    await commit({
      ...s,
      expires: await answerOf(res),
      token: s.nextToken,
      nextToken: null,
    });
    await sync();
  }
  if (id === "periodAction") {
    await api(
      "manage",
      { Action: vals.action, Target: vals.id, Reason: vals.reason },
      bearer(),
    );
    await sync();
  }
  if (["incident", "incomplete", "returnDevice"].includes(id)) {
    await api(
      "manage",
      {
        Action: id === "returnDevice" ? "return" : id,
        Target: vals.device,
        Reason: vals.reason,
      },
      bearer(),
    );
    await sync();
  }
  if (id === "carry") {
    const period = rows().find((r) => r.ID === vals.period);
    if (!period) throw Error("Select a destination period.");
    const prior = await api(
      "manage",
      { Action: "prior", Target: period.Data.Date },
      bearer(),
    );
    for (const [account, amount] of Object.entries(prior.Actuals)) {
      // The period may hold this balance already: entered by hand, or carried
      // when its closing still named another account, or none. An opening that
      // stands for another account of this closing stays with it, and no ID is
      // used again: the opening it belonged to may have been removed.
      const own = await countID("opening", period.ID, account);
      const openings = rows().filter((r) => r.Kind === "opening"), there = openings.filter((r) => r.Data.Date === period.Data.Date);
      const here = (r) => !s.event.Accounts || (r.Data.Account || "") === account;
      const old = openings.find((r) => r.ID === own && here(r)) || there.find(here) ||
        there.find((r) => (r.Data.Fields?.previous || !r.Data.Account) && !Object.hasOwn(prior.Actuals, r.Data.Account || ""));
      const target = old?.ID || crypto.randomUUID();
      if (
        old && here(old) &&
        old.Data.Fields?.previous === prior.ID &&
        old.Data.Amount === amount
      )
        continue;
      if (old && !old.Data.Fields?.previous)
        throw Error("Resolve the existing manual opening balance first.");
      if (old && vals.reason.trim().length < 5)
        throw Error("Enter a reason for replacing the previous carry-forward.");
      await queue(
        "opening",
        {
          Label: "Carry-forward from closing balance " + prior.End,
          Date: period.Data.Date,
          Amount: amount,
          Account: account,
          Fields: { previous: prior.ID },
          Note: old ? vals.reason : "",
        },
        target,
        old?.Revision || 0,
      );
    }
  }
  if (id === "year-carry") {
    if (entryDialog.dataset.recordWorkspace !== s?.event.ID)
      throw Error("Reopen the workspace.");
    const accountMap = Object.fromEntries(
      Object.entries(vals)
        .filter(([k]) => k.startsWith("account:"))
        .map(([k, v]) => [k.slice(8), v]),
    );
    await api("manage", {
      Action: "year-carry",
      Target: vals.source,
      Stamp: vals.stamp,
      AccountMap: accountMap,
      Documented: Object.keys(vals)
        .filter((k) => k.startsWith("documented:"))
        .map((k) => k.slice(11)),
    });
    await sync();
  }
  if (id === "globalPeriod") {
    globalRows = await api(
      "manage",
      { Action: vals.scope, Target: vals.start, Reason: vals.end },
      bearer(),
    );
  }
  if (id === "copy") {
    const copied = await api(
      "manage",
      {
        Action: "copy",
        Target: vals.name,
        Start: vals.start,
        End: vals.end,
        Year: vals.year || "",
        CopyKinds: Object.keys(vals)
          .filter((k) => k.startsWith("copy_"))
          .map((k) => k.slice(5)),
      },
      bearer(),
    );
    if (!offlineEnabled) {
      allSpaces = await api("events");
      const target = allSpaces.find((e) => e.ID === copied);
      if (target) {
        await selectFiscalWorkspace(target.Year, target.ID);
        page = "Veranstaltungen";
      }
    }
    syncDetail = "Event copy created.";
  }
  if (id === "reopen") {
    await api("manage", { Action: "reopen", Reason: vals.reason }, bearer());
    await sync();
  }
  if (id === "scope-closure") {
    if (vals.workspace !== s.event.ID)
      throw Error("Reopen the workspace.");
    if (["reopen", "year-reopen"].includes(vals.action)) {
      await api(
        "manage",
        { Action: vals.action, Reason: vals.reason },
        bearer(),
      );
      await sync();
    } else {
      const note = (vals.closingNote || "").trim();
      await sync({ Action: vals.action, ...(note ? { ClosingNote: note } : {}) });
    }
    await reloadYearLists();
  }
  if (id === "handover") {
    const wallet = rows().find((r) => r.ID === vals.wallet),
      target = "handover:" + vals.wallet,
      prev = rows().find((r) => r.ID === target);
    if (!wallet) throw Error("Select wallet.");
    if (
      vals.status === "Angeboten" &&
      (vals.to === s.device || prev?.Data.Status === "Angeboten")
    )
      throw Error(
        "Select another receiving device and confirm any pending handover first.",
      );
    if (
      vals.status === "Bestätigt" &&
      (vals.to !== s.device ||
        prev?.Data.To !== s.device ||
        prev.Data.Status !== "Angeboten")
    )
      throw Error("No matching handover to this device.");
    await queue(
      "handover",
      {
        Date: today(),
        Label: wallet.Data.Label,
        Wallet: vals.wallet,
        To: vals.to,
        Status: vals.status,
        Note: "Handover " + financialLabel(vals.status),
      },
      target,
      prev?.Revision || 0,
    );
  }
  if (id === "preview") {
    const result = vals.sourceRole === "Journal"
      ? await preview(vals.file, rows())
      : await (await import("./historical.js")).historyPreview(vals.file, vals.sourceRole, vals.year);
    imported = result;
    importFile = vals.file;
    importRole = vals.sourceRole;
    importView = { sheet: defaultImportSheet(result), status: "review" };
    importReport = "";
  }
  if (id === "dispatch") {
    const target = "dispatch:" + vals.original,
      existing = rows().find((r) => r.ID === target);
    if (
      !keepsBooks(s.role) ||
      vals.evidence.trim().length < 3 ||
      (!existing && vals.delivery === "Vermerk aufgehoben")
    )
      throw Error("Enter a valid handover status and supporting evidence.");
    const original = rows().find(
      (r) => r.ID === vals.original && r.Kind === "original",
    );
    if (!original) throw Error("Select an issued receipt.");
    await queue(
      "dispatch",
      {
        Date: today(),
        Label: "Receipt " + original.Data.Number,
        Reference: original.ID,
        Status: vals.delivery,
        Note: vals.evidence,
      },
      target,
      existing?.Revision || 0,
    );
  }
  if (id === "importRow") {
    if (!keepsBooks(s.role)) throw Error("Write access is required.");
    if (vals.ix === "" || !["income", "expense"].includes(vals.kind))
      throw Error("Select a source row and verify its booking type.");
    const r = imported[Number(vals.ix)];
    if (!r || r.blocked || r.amount == null || importRole === "D8")
      throw Error("This source row is blocked from posting.");
    if (r.formula && vals.formulaChecked !== "on")
      throw Error("Check the formula and its stored value, then tick the confirmation.");
    if (s.event.Accounts && !vals.account)
      throw Error("Account allocation required.");
    if (importState(r, new Set(rows().map((x) => x.ID))) === "imported") throw Error("This source item was already imported.");
    await importRows([{ r, kind: vals.kind, date: vals.date }], vals.account, vals.reason);
  }
  if (id === "importBulk") {
    if (!keepsBooks(s.role)) throw Error("Write access is required.");
    const have = new Set(rows().map((x) => x.ID));
    const picked = new FormData(f).getAll("pick").map((ix) => imported[Number(ix)])
      .filter((r) => r && bulkImportable(r, importState(r, have)));
    if (!picked.length) throw Error("Tick the rows to import.");
    if (s.event.Accounts && !vals.account) throw Error("Account allocation required.");
    await importRows(picked.map((r) => ({ r, kind: r.kind, date: r.date })), vals.account, vals.reason);
  }
  if (id === "importSkip") {
    if (!keepsBooks(s.role)) throw Error("Write access is required.");
    const r = imported[Number(vals.ix)];
    if (vals.ix === "" || !r) throw Error("Select the row that is not imported.");
    if (vals.reason.trim().length < 3) throw Error("Enter why the row is not imported.");
    const have = new Set(rows().map((x) => x.ID));
    if (["imported", "skipped"].includes(importState(r, have)))
      throw Error("This row was already imported or skipped.");
    // A resolved source question records the decision with its reason; it is
    // part of the review package and does not hold up closing.
    await queue(
      "source-question",
      {
        Label: clipText("Not imported: " + importPlace(r) + " · " + r.label, 200),
        Date: today(),
        Reference: (importPlace(r) + " · " + importFile.name).slice(0, 500),
        Status: "Resolved",
        Note: vals.reason.trim(),
        Fields: {
          sourceFile: r.source,
          sheet: r.sheet || "Journal",
          cell: r.cell || String(r.row),
        },
      },
      skipTarget(r),
    );
    importReport = "Recorded as skipped: " + verbatim(importPlace(r)) + ".";
  }
  if (id === "filter") {
    if (vals.from && vals.until && vals.from > vals.until)
      throw Error("Check the date range.");
    const cents = (typed) => (typed?.trim() ? String(typedCents(typed)) : ""), min = cents(vals.min), max = cents(vals.max);
    if (min && max && Number(min) > Number(max)) throw Error("Check the amounts: the first is higher than the second.");
    filter = vals.filter;
    if (isBookingList()) {
      journalFilters = knownFilters({ ...vals, min, max });
      lastBookingRow = "";
    }
  }
  if (id === "record") {
    if (
      !offlineEnabled &&
      (!s ||
        entryDialog.dataset.recordWorkspace !== s.event.ID ||
        (page === "Journal" && !s.event.General) ||
        (page === "Zahlungen" && s.event.General))
    )
      throw Error(
        "The booking destination changed. Close this form and reopen it in the intended workspace.",
      );
    // An unconfirmed save kept without its file goes out again as it was sent,
    // with that file: a late first request is then the same save.
    const picked = [...(f.elements.file?.files || [])];
    const sent = recordAttempt?.Trimmed && recordAttempt.Ops.find((o) => o.Data?.File === "" && o.Data?.Fields?.sha256);
    if (sent) {
      const same = picked.length ? await photoSent(picked, sent.Data.Fields.sha256) : null;
      if (!same) throw Error("Choose the file this entry was sent with. To record another one, discard this entry first.");
      photoReduced = same.change;
      const original = { ...recordAttempt }, File = await b64(same.file);
      delete original.Trimmed;
      recordAttempt = { ...original, Ops: original.Ops.map((o) => (o === sent ? { ...o, Data: { ...o.Data, File } } : o)) };
      await checkRecordSave(true);
      return false;
    }
    const d = { ...vals };
    delete d.fullPhoto;
    // A new contact's account comes first: the payment only repeats it.
    const contacts = newContact(f, d);
    if (d.field_iban) d.field_iban = checkedIBAN("field_iban", d.field_iban);
    if (kind === "donation" && "donorMode" in vals) donorMode(d);
    if (quickLabelKinds.has(kind) && !offlineEnabled && !String(d.Label ?? "").trim()) d.Label = defaultLabel(kind, d);
    if (kind === "contact" && "contactType" in d) contactName(d);
    if (kind === "cashback") d.Account = d.Wallet;
    if (kind === "contact") {
      const address = [
        vals.field_street?.trim(),
        [vals.field_zip?.trim(), vals.field_town?.trim()]
          .filter(Boolean)
          .join(" "),
      ].filter(Boolean);
      if (address.length) d.Address = address.join("\n");
    }
    // An invoice chosen in a form without a contact field brings its supplier,
    // none when it has none: the earlier invoice's goes with it.
    const billChanged = !!vals.field_bill && vals.field_bill !== (edit?.Data.Fields?.bill || "");
    if (contacts.length) {
      /* newContact() has named the contact */
    } else if (!("Contact" in vals) && (f.dataset.billContact || billChanged)) d.Contact = f.dataset.billContact || undefined;
    // A donor chosen as a person or no one names no contact, whatever the
    // booking named before.
    else if ("donorMode" in vals) {
      /* donorMode() has set the contact */
    } else if (edit?.Data.Contact && !("Contact" in vals))
      d.Contact = edit.Data.Contact;
    else if (!edit && !("Contact" in vals) && f.dataset.copiedContact) d.Contact = f.dataset.copiedContact;
    if (kind === "supply") {
      const wallet = rows().find(
        (r) => r.Kind === "wallet" && r.ID === d.Wallet,
      );
      if (!wallet) throw Error("Select a receiving wallet.");
      if (d.sourceWallet) {
        if (d.sourceWallet === wallet.ID)
          throw Error("Select two different wallets.");
        d.Account = d.sourceWallet;
      }
      delete d.sourceWallet;
      d.To = wallet.ID;
    }
    if (kind === "skim" || kind === "return") d.Account = d.Wallet;
    delete d.amount;
    delete d.file;
    if (
      kind === "contact" &&
      !edit &&
      rows().some(
        (r) =>
          r.Kind === "contact" &&
          r.Data.Label.trim().toLocaleLowerCase("de") ===
            d.Label.trim().toLocaleLowerCase("de"),
      ) &&
      !d.field_distinct?.trim()
    )
      throw Error(
        "A contact with this name exists. Select it or enter a distinguishing detail for the new person or company.",
      );
    if (monetary.has(kind) && kind !== "supply") bookedAmount(kind, d, vals.amount);
    // A booking like one already recorded asks once: saving the same values
    // again records it all the same.
    if (!edit && duplicateKinds.has(kind)) {
      const twin = likelyDuplicates(rows(), { Kind: kind, Data: d })[0];
      const key = JSON.stringify([kind, d.Amount, d.Date, d.Label, d.Contact || ""]);
      if (twin && f.dataset.duplicateAsked === key) duplicateConfirmed = key;
      if (twin && f.dataset.duplicateAsked !== key && duplicateConfirmed !== key) {
        f.dataset.duplicateAsked = key;
        throw Error(
          "This looks like a booking already recorded: “" + verbatim(twin.Data.Label) + "” on " + dat(twin.Data.Date) +
            " with the same amount. Check it, or save again to record this one too.",
        );
      }
    }
    if (kind === "organization") {
      if (vals.logo?.size) {
        if (vals.logo.type !== "image/png" || vals.logo.size > 300000)
          throw Error("Choose a PNG logo of up to 300 kB.");
        d.File = await b64(vals.logo);
      } else d.File = edit?.Data.File || "";
      delete d.logo;
    }
    const waiting = receiptInHand();
    if (kind === "attachment") {
      const { Fields, ...file } = waiting ? asItsBooking(d.Reference) : await fileOf(f, picked, !!vals.fullPhoto);
      Object.assign(d, file, { Fields: { ...d.Fields, ...Fields } });
    }
    if (d.positions) {
      d.Lines = positions(d.positions);
      if (d.Lines.reduce((sum, l) => sum + lineCents(l), 0) !== d.Amount)
        throw Error("Line items must add up to the total.");
    }
    delete d.positions;
    if (kind === "presale") {
      const qty = Number(d.field_saleQuantity),
        unit = typedCents(d.unitSale);
      if (
        !Number.isSafeInteger(qty) ||
        qty < 1 ||
        qty > 1000000 ||
        qty * unit !== d.Amount
      )
        throw Error(
          "Advance ticket quantity times unit price must match the proceeds.",
        );
      d.field_unitCents = String(unit);
      delete d.unitSale;
    }
    for (const k of Object.keys(d)) {
      if (k.startsWith("alloc_")) {
        if (d[k]) (d.Allocations ??= {})[k.slice(6)] = typedCents(d[k]);
        delete d[k];
      }
      if (k.startsWith("field_")) {
        (d.Fields ??= {})[k.slice(6)] = d[k];
        delete d[k];
      }
    }
    let target = kind === "organization" ? "organization" : kind === "attachment" && waiting ? waiting.ID : edit?.ID;
    if (!edit && kind === "opening" && onOverview())
      target = await countID(
        "opening",
        d.Date,
        s.event.Accounts ? d.Account : "",
      );
    if (kind === "paper") {
      d.Number = Number(d.Number);
      target = "paper:" + d.Number;
      if (
        !Number.isInteger(d.Number) ||
        d.Number < s.first ||
        d.Number > (s.paperLimit ?? s.limit) ||
        rows().some((r) => r.ID === target)
      )
        throw Error(
          "The paper receipt number is outside the reserved range or is already registered.",
        );
      if (
        d.Status === "Verworfen"
          ? d.Reference || (d.Note || "").trim().length < 3
          : rows().find((r) => r.ID === d.Reference)?.Data.Method !== "Bar"
      )
        throw Error("Select the cash payment or explain why the number was voided.");
    }
    if (kind === "price" && d.Status === "Freigegeben" && priceIssue(d)) throw Error(priceIssue(d));
    if (kind === "cashback" && !d.Fields?.provider?.trim())
      throw Error("Specify the terminal.");
    if (kind === "count" && d.Status === "Bestätigt")
      d.Fields = {
        ...d.Fields,
        confirmedBy: s.user,
        confirmedAt: new Date().toISOString(),
      };
    if (["plan", "count", "reserve", "supply"].includes(kind)) {
      if (d.Fields?.countMode === "amount") d.Amount = typedCents(vals.amount);
      else {
        d.Pieces = {};
        for (const n of denom) {
          d.Pieces[n] = Number(d["coin" + n]);
          delete d["coin" + n];
        }
        d.Amount = totalPieces(d.Pieces);
      }
    }
    if (["plan", "count", "reserve"].includes(kind)) {
      const pooled = kind === "count" && d.Fields?.countScope === "all";
      if (kind !== "reserve" && !pooled && !d.Wallet)
        throw Error("Select a wallet.");
      if (pooled) d.Wallet = "";
      if (
        kind === "count" &&
        d.Phase !== "Zwischenstand" &&
        overlapsCountScope(rows(), pooled, d.Phase)
      )
        throw Error(
          "A pooled count would overlap with individual counts. Use the existing counting method.",
        );
      let phaseKey = d.Phase;
      if (kind === "count" && d.Phase === "Zwischenstand") {
        const observation = edit
          ? edit.Data.Fields?.observation
          : crypto.randomUUID();
        if (observation) {
          d.Fields = { ...d.Fields, observation };
          phaseKey += "|" + observation;
        }
      }
      target =
        kind === "reserve"
          ? "coinreserve"
          : await countID(kind, d.Wallet, phaseKey);
      if (!edit && rows().some((r) => r.ID === target))
        throw Error(
          "A count already exists for this phase. Edit the existing entry.",
        );
      if (edit && target !== edit.ID)
        throw Error(
          "The correction must use the same wallet and count phase.",
        );
    }
    if (["supply", "skim", "return"].includes(kind)) {
      const wallet = rows().find((r) => r.ID === d.Wallet);
      if (!wallet) throw Error("Select a wallet.");
    }
    if (["transfer", "payout", "skim", "supply", "return"].includes(kind)) {
      // An empty side is named by its label, as the form shows it.
      const named = (name) => f.elements[name]?.closest("label")?.firstChild?.textContent?.trim();
      if (!d.Account && named("Account")) throw Error('Fill in "' + verbatim(named("Account")) + '".');
      if (!d.To && named("To")) throw Error('Fill in "' + verbatim(named("To")) + '".');
      if (!d.Account || !d.To || d.Account === d.To)
        throw Error("Select different source and destination accounts.");
    }
    if (
      s.event.Accounts &&
      [
        "income",
        "expense",
        "reimbursement",
        "fee",
        "card",
        "payout",
        "donation",
        "payment",
        "presale",
      ].includes(kind) &&
      !d.Account
    )
      throw Error("Select an account.");
    if (kind === "period" && (!d.To || d.Date > d.To))
      throw Error("Check the end date.");
    if (d.Allocations) {
      if (
        d.Reference ||
        Object.values(d.Allocations).reduce((a, n) => a + n, 0) !== d.Amount
      )
        throw Error(
          "Select either one reference or a complete allocation across entries.",
        );
    }
    if (
      ["payment", "reimbursement", "attachment"].includes(kind) &&
      !d.Reference &&
      !d.Allocations
    )
      throw Error("Select the associated transaction.");
    if (kind === "reimbursement") checkRepayment(d);
    // A new claim received in cash is saved together with its payment.
    const settled = [];
    if (kind === "sponsorship") {
      const wallet = d.payWallet || "";
      delete d.payWallet;
      if (!d.Fields?.renews) delete d.Fields?.renews;
      const settlement = d.Fields?.settlement || "";
      if (edit && settlement === "cash" && edit.Data.Fields?.settlement !== "cash")
        throw Error("Record the cash of an existing sponsorship with Record payment.");
      // A new claim's identity is chosen here: its invoice follows the save.
      if (!edit) target ??= crypto.randomUUID();
      if (!edit && settlement === "cash") settled.push(cashSponsorshipPayment(d, wallet, target));
    }
    let corrected = d;
    if (isImportedBooking(edit)) {
      const fields = { ...edit.Data.Fields };
      for (const [name, value] of Object.entries(d.Fields || {})) {
        if (value || Object.hasOwn(fields, name)) fields[name] = value;
      }
      corrected = { ...edit.Data, ...d, Reference: edit.Data.Reference, Fields: fields };
      // An amount typed without denominations leaves the earlier count behind.
      if (!d.Pieces && fields.countMode === "pieces" && pieceKinds.has(kind)) {
        delete corrected.Pieces;
        delete fields.countMode;
      }
      delete corrected.PostingOrder;
      delete corrected.BalanceOrder;
    }
    if (!edit && d.Fields?.renews) await stillToRenew([{ ID: d.Fields.renews, Label: d.Label }]);
    // Its receipt belongs to the booking just entered, whose identity is chosen here.
    const further = [...settled];
    // Asked once: the draft came back without its receipt.
    if (kind !== "attachment" && f.elements.file && !picked.length && f.dataset.filesGone && !f.dataset.receiptAsked) {
      f.dataset.receiptAsked = "true";
      throw Object.assign(Error("The receipt of this booking is missing. Choose it again, or save once more to enter the booking without it."), { field: "file" });
    }
    // And once more where the type chosen since takes none.
    if (kind !== "attachment" && !f.elements.file && (f.heldFiles?.length || f.dataset.filesGone) && !f.dataset.receiptAsked) {
      f.dataset.receiptAsked = "true";
      throw Error("This type of transaction takes no receipt. Save once more to enter it without the one chosen; it can be added as a supporting document afterwards.");
    }
    if (kind !== "attachment" && (picked.length || waiting)) {
      const file = waiting ? {} : await documentOf(f, picked, !!vals.fullPhoto);
      target ??= crypto.randomUUID();
      further.push(["attachment", { Label: corrected.Label, Date: corrected.Date, Reference: target, ...file }, waiting?.ID]);
    }
    await queue(kind, corrected, target, edit?.Revision || 0, further, [...contacts, ...(kind === "donation" ? donorContact(corrected) : [])]);
    if (kind === "sponsorship" && !edit) invoiceAfterSave = sponsorshipInvoice(target, settled.length > 0, corrected);
    // Opening balances, counts and the like have their own days.
    if (!edit && nextKinds.has(kind)) rememberBooking(vals);
    edit = null;
  }
  if (id === "library") {
    canWrite();
    if (f.dataset.event !== s.event.ID)
      throw Error("The selected workspace has changed.");
    const v = await f.librarySource();
    // The library version replaces what was being edited and, like any other
    // change, is in use only once it is approved.
    await commit({
      ...s,
      drafts: {
        ...s.drafts,
        [v.Reference]: {
          Reference: v.Reference,
          Label: v.Label,
          Note: v.Note || "",
          File: v.File || "",
          baseRevision:
            s.drafts?.[v.Reference]?.baseRevision ?? approvedTemplate(v.Reference)?.Revision ?? 0,
          Fields: v.Fields,
        },
      },
    });
  }
  if (id.startsWith("resolve-")) {
    const c = s.conflicts.find((c) => c.ID === id.slice(8));
    await sync({
      Resolve: c.ID,
      Account: vals.account || "",
      Destination: vals.destination || "",
      Choice: vals.choice,
      Reason: vals.reason,
      Last: s.entries.find((r) => r.ID === c.Target)?.Revision || 0,
    });
  }
  if (id === "export") {
    if (vals.format === "Original") {
      // A booking's dialog issues like the Documents page: for the number and
      // the records that were shown, read from the server once more.
      if (f.dataset.event !== s.event.ID) throw Error("The selected workspace has changed.");
      const request = { subject: vals.subject, profile: Number(vals.profile) };
      const unlocked = await refreshForOriginal(request.profile);
      if (originalStanding(request.subject, request.profile)) {
        const issuedElsewhere = "An original has been issued for this booking in the meantime.";
        show();
        // The dialog turns into the one of the archived original, as opening it again would show it.
        const trigger = article.querySelector(
          '[data-record-document="' + CSS.escape(request.subject) + '"]',
        );
        if (!trigger) throw Error(issuedElsewhere);
        await openRecordDocument(trigger);
        entryDialog.querySelector(".entry-error").textContent = issuedElsewhere;
        entryDialog.querySelector("[data-file]")?.focus();
        return false;
      }
      // A workspace closed in the meantime issues nothing, so its number is not asked about again.
      canWrite();
      const renumbered = String(s.nextNumber) !== f.dataset.number;
      if (renumbered || unlocked || originalSources(request) !== f.dataset.sources) {
        f.showRequest();
        throw Error(
          renumbered
            ? "The receipt number has changed. Check the number and confirm again."
            : "The details of this document have changed. Check them and confirm again.",
        );
      }
    }
    await exportDocument(vals, f.dataset.event);
  }
  show();
}
document.addEventListener("change", (e) => {
  if (e.target.name === "importSheet" || e.target.name === "importStatus") {
    importView = { ...importView, [e.target.name === "importSheet" ? "sheet" : "status"]: e.target.value };
    show();
    article.querySelector('[name="' + e.target.name + '"]')?.focus();
  }
  if (e.target.form?.id === "importRow" && e.target.name === "ix") {
    const row = e.target.value === "" ? null : imported[Number(e.target.value)];
    e.target.form.elements.kind.value = ["income", "expense"].includes(row?.kind) ? row.kind : "";
    e.target.form.elements.date.value = row?.date || "";
  }
  if (e.target.form?.id === "assign-wallets" && e.target.name === "wallet") {
    delete e.target.form.dataset.overlapSelection;
    e.target.form.querySelector(".catalog-confirm").replaceChildren();
  }
  if (e.target.form?.id === "copy" && e.target.name === "year") {
    const y = years.find((y) => y.ID === e.target.value);
    if (y) {
      e.target.form.elements.start.value = y.Starts;
      e.target.form.elements.end.value = y.Starts;
    }
  }
});
document.addEventListener("submit", (e) => {
  if (e.target.closest(".admin-console")) return;
  e.preventDefault();
  action(async () => {
    const inEditor = entryDialog.contains(e.target);
    if (inEditor) entryDialog.querySelector(".entry-error").replaceChildren();
    const saveButton = (inEditor && e.target.id === "record" && e.submitter) || null;
    const label = saveButton ? sourceText(saveButton) : "";
    if (saveButton) {
      lockRecordForm(e.target, true);
      saveButton.textContent = "Saving…";
      entryDialog.querySelector(".entry-status").textContent = "Saving…";
    }
    const again = saveButton?.dataset.next && !edit, run = saveButton && receiptRun;
    const { Phase, field_countScope: scope, Wallet, Date: day, Status, field_countMode } = e.target.elements;
    const counted = saveButton && !edit && Phase?.value === "Ende" && scope?.value === "wallet" &&
      { wallet: Wallet.value, Date: day.value, Status: Status.value, field_countMode: field_countMode.value };
    // Set while the entry's photo is reduced; a retry after an uncertain save keeps it.
    if (e.target.id === "record") photoReduced = "";
    savedAfterAll = false;
    try {
      const close = await submit(e.target);
      // Only the entry whose save reduced the photo reports it.
      const change = e.target.id === "record" && close !== false ? photoReduced : "";
      if (inEditor && close !== false) closeEditor();
      // An entry whose answer was lost says that it is saved, and only once.
      const found = savedAfterAll && close !== false;
      if (change || found)
        confirmDone([
          found && "Saved. The connection was gone for a moment; BONFIRE checked that the entry is stored once.",
          !change ? "" : change === "joined"
            ? "Saved. The photos were stored as one PDF; that PDF is the one archived."
            : change === "reduced"
              ? "Saved. The photo was reduced; the reduced picture is the one archived."
              : "Saved. The picture was stored as a JPEG; that picture is the one archived.",
        ].filter(Boolean).join(" · "));
      const invoice = invoiceAfterSave;
      invoiceAfterSave = null;
      if (invoice && close !== false && rows().some((r) => r.ID === invoice.subject)) {
        const trigger = article.querySelector('[data-record-document="' + CSS.escape(invoice.subject) + '"]') || article.querySelector('[data-act="focusEntry"]') || document.body;
        await openRecordDocument(trigger, invoice.subject, invoice.profile);
      } else if (counted && close !== false) {
        followClosingCount(counted, again);
      } else if (again && close !== false) {
        const add = article.querySelector('[data-act="focusEntry"]');
        if (add) openRecord(add);
      } else if (run && close !== false) nextReceipt(run);
    } finally {
      if (saveButton?.isConnected) {
        keepDraft();
        saveButton.textContent = label;
        // An unconfirmed save stays locked, except one waiting for its file.
        lockRecordForm(e.target, unconfirmedWrites.has(entryDialog.dataset.recordWorkspace) && !recordAttempt?.Trimmed);
        const status = entryDialog.querySelector(".entry-status");
        if (status && sourceText(status) === "Saving…") status.textContent = "";
      }
    }
  });
});
function overlapsCountScope(entries, pooled, phase) {
  return entries.some(
    (r) =>
      r.Kind === "count" &&
      r.Data.Phase !== "Zwischenstand" &&
      (r.Data.Fields?.countScope === "all") !== pooled &&
      (r.Data.Phase === phase || (pooled ? phase : r.Data.Phase) === "Anfang"),
  );
}
// A named donation needs its donor: a contact chosen, or a person's first
// name, last name and date of birth. A person already in the directory with
// the same name and date of birth is linked; otherwise a contact is created
// with the donation. Without donor access the dates of birth of the
// directory are not readable here, so a new contact is created.
function donorContact(d) {
  const given = String(d.donorGiven || "").trim(), family = String(d.donorFamily || "").trim(), birth = String(d.donorBirth || "").trim();
  delete d.donorGiven;
  delete d.donorFamily;
  delete d.donorBirth;
  if (offlineEnabled || d.Contact) return [];
  if (d.Status === "Anonym") {
    if (given || family || birth) throw Error("An anonymous donation names no donor. Clear the donor's details or choose Named.");
    return [];
  }
  if (!given || !family || !birth) throw Error("Enter the donor's first name, last name and date of birth, or choose a contact for a company.");
  if (birth > (d.Date || today())) throw Error("The date of birth lies after the donation.");
  const { id, add } = personContact({ given, family, birth }, d.Date || today(), rows().filter((r) => r.Kind === "contact"));
  d.Contact = id;
  return add;
}
// The contact of a person named with a date of birth, among those given: the one it is, or a new one to save before the
// donation of that day.
function personContact({ given, family, birth }, day, contacts) {
  const same = (a, b) => String(a || "").trim().toLocaleLowerCase("de") === b.toLocaleLowerCase("de");
  const known = s.donorAccess && contacts.find((r) => !r.Data.Retired && same(r.Data.Fields?.given, given) && same(r.Data.Fields?.family, family) && r.Data.Fields?.birth === birth);
  if (known) return { id: known.ID, add: [] };
  const id = crypto.randomUUID(), label = given + " " + family, fields = { given, family, birth };
  // A namesake in the directory is told apart by the donation, never by the
  // date of birth, which not everyone may read.
  if (contacts.some((r) => same(r.Data.Label, label)))
    fields.distinct = translatedIn(interfaceLanguage(), "Donation of {}").replace("{}", dat(day));
  return { id, add: [["contact", { Label: label, Date: day, Fields: fields }, id]] };
}
function fillFromClaim(form) {
  const f = form.elements, list = rows();
  const claim = list.find((r) => r.ID === f.Reference.value && r.Kind === "sponsorship");
  const advance = openAdvances(list).find((a) => a.advance.ID === f.Reference.value);
  // A field the previously chosen receivable filled takes the new one's
  // value, empty when it has none; one the user typed or cleared (null) stays.
  const filled = JSON.parse(form.dataset.claimFilled || "{}");
  const now = Object.fromEntries(Object.entries(filled).filter(([, v]) => v === null));
  const set = (input, value) => {
    if (!input || filled[input.name] === null || (input.value && input.value !== filled[input.name])) return;
    input.value = value;
    if (value) now[input.name] = value;
  };
  const contact = claim?.Data.Contact && f.Contact && [...f.Contact.options].some((o) => o.value === claim.Data.Contact) ? claim.Data.Contact : "";
  set(f.Contact, contact);
  const open = claim ? claim.Data.Amount - paidOn(list, claim.ID) : advance?.open || 0;
  // Counted notes and coins decide the amount while they are entered.
  if (!f.withPieces?.checked) set(f.amount, open > 0 ? amountInput(open) : "");
  form.dataset.claimFilled = JSON.stringify(now);
}
// A choice shows the fields of the way chosen; the others are hidden and
// left out of the entry.
// A new person is named by first and last name; a contact being corrected
// keeps the name as written.
function contactName(d) {
  const person = d.contactType === "person";
  delete d.contactType;
  if (!person || String(d.Label ?? "").trim()) return;
  d.Label = [d.field_given, d.field_family].map((v) => String(v ?? "").trim()).filter(Boolean).join(" ");
  if (!d.Label) throw Error("Enter a first or last name.");
}
function updateChoices(form) {
  for (const box of form.querySelectorAll("[data-choice-of]")) {
    const choice = form.elements.namedItem(box.dataset.choiceOf);
    if (!choice) continue;
    const off = box.dataset.choice !== choice.value;
    box.hidden = off;
    for (const input of box.querySelectorAll("input, select, textarea")) input.disabled = off;
  }
  updateNewContact(form);
}
// What the donor choice means for the donation: its type and the contact or
// the person's details.
function donorMode(d) {
  const mode = d.donorMode;
  delete d.donorMode;
  d.Status = mode === "anonymous" ? "Anonym" : "Offen";
  if (mode !== "contact") d.Contact = "";
  else if (!d.Contact) throw Error("Choose the donor from the contacts.");
  if (mode !== "person") d.donorGiven = d.donorFamily = d.donorBirth = "";
}
// The bookings whose cash can be entered by denominations.
// Bookings whose description is optional and filled in when left empty.
const quickLabelKinds = new Set(["donation", "sponsorship", "payment", "presale"]);
// The description a booking says when none was written: its type, a claim's
// kind, or the description of the claim a payment pays.
function defaultLabel(kind, d) {
  if (kind === "payment") {
    const claim = rows().find((r) => r.ID === d.Reference && r.Kind === "sponsorship");
    if (claim?.Data.Label) return claim.Data.Label;
  }
  const text = kind === "sponsorship" ? (d.field_claimType === "invoice" ? "Outgoing invoice" : "Sponsoring") : types[kind];
  return translatedIn(interfaceLanguage(), text);
}
const pieceKinds = new Set(["income", "expense", "donation", "payment", "refund", "deposit", "deposit-return", "presale"]);
// A form that shows coins to count keeps the screen on, whatever it is for and
// whether they are there from the start or once chosen.
function followCounting(form) {
  const box = form.querySelector(".count-pieces");
  countingIn(form, !!box && !box.closest("[hidden]"));
}
// With denominations the amount follows the count and is not typed.
function updateBookingPieces(form) {
  const on = !!form.elements.withPieces?.checked;
  const box = form.querySelector(".booking-pieces");
  if (!box) return;
  box.hidden = !on;
  for (const input of box.querySelectorAll(".pieces input")) input.disabled = !on;
  followCounting(form);
  // An amount worked out from other fields stays so without denominations.
  const computed = form.elements.amount.dataset.computed === "sale";
  form.elements.amount.readOnly = on || computed;
  if (on) {
    const total = showPieces(form);
    form.elements.amount.value = total == null ? "" : amountInput(total);
  } else if (computed) saleProceeds(form);
  showTransfer(form);
}
// An advance sale's proceeds: the tickets times their price, empty until both are given.
function saleProceeds(form) {
  const f = form.elements;
  let value = "";
  try {
    const qty = Number(f.field_saleQuantity.value);
    if (Number.isSafeInteger(qty) && qty > 0 && f.unitSale.value.trim()) value = amountInput(qty * typedCents(f.unitSale.value));
  } catch {
    value = "";
  }
  f.amount.value = value;
}
// A booking's amount as typed, or as counted by denominations: then it keeps
// them; one entered as an amount has none.
function bookedAmount(kind, d, typed) {
  d.Amount = typedCents(typed);
  if (!pieceKinds.has(kind)) return;
  if (d.withPieces) {
    if (d.Method && d.Method !== "Bar") throw Error("Denominations belong to a cash count or a cash booking.");
    d.Pieces = Object.fromEntries(denom.map((n) => [n, Number(d["coin" + n] || 0)]));
    d.Amount = totalPieces(d.Pieces);
    if (!d.Amount) throw Error("Enter the denominations counted.");
    d.Fields = { ...d.Fields, countMode: "pieces" };
  } else if (d.Fields?.countMode === "pieces") {
    d.Fields = { ...d.Fields };
    delete d.Fields.countMode;
  }
  for (const n of denom) delete d["coin" + n];
  delete d.withPieces;
}
function updateCountOptions(form) {
  const e = form.elements;
  const pooled = e.field_countScope?.value === "all";
  const manual = e.field_countMode.value === "amount";
  e.Wallet.closest("label").hidden = e.Wallet.disabled = pooled;
  const next = form.querySelector('[data-next="wallet"]');
  if (next) next.hidden = pooled;
  if (!edit && e.Phase?.value === "Ende")
    entryDialog.querySelector("#entry-title").textContent = pooled ? "Count closing balance" : countTitle(rows(), e.Wallet.value);
  const hint = form.querySelector(".catalog-hint");
  if (hint) {
    const fields = rows().find((r) => r.Kind === "wallet" && r.ID === e.Wallet.value)?.Data.Fields;
    hint.textContent = pooled ? "" : openingFloatHint(fields);
    hint.hidden = !hint.textContent;
  }
  e.amount.closest("label").hidden = e.amount.disabled = !manual;
  e.amount.required = manual;
  form.querySelector(".count-pieces").hidden = manual;
  for (const input of form.querySelectorAll(".pieces input"))
    input.disabled = manual;
  followCounting(form);
}
function updateChangeSource(form) {
  const account = form.elements.Account;
  account.closest("label").hidden = account.disabled = !!form.elements.sourceWallet.value;
}
document.addEventListener("change", (e) => {
  if (e.target.name === "withPieces") updateBookingPieces(e.target.form);
  if (e.target.name && e.target.form?.querySelector('[data-choice-of="' + CSS.escape(e.target.name) + '"]')) updateChoices(e.target.form);
  // A payment's claim names the sponsor and what is still open on it, a
  // repayment's advance what is still open of it.
  if (e.target.name === "Reference" && e.target.form?.id === "record" && ["payment", "reimbursement"].includes(kind) && !edit) {
    fillFromClaim(e.target.form);
    keepDraft();
  }
  if (e.target.name === "sourceWallet") updateChangeSource(e.target.form);
  if (e.target.form?.elements.field_countMode && e.target.matches('[name="Wallet"],[name="field_countMode"],[name="field_countScope"]'))
    updateCountOptions(e.target.form);
});
document.addEventListener("input", (e) => {
  if (e.target.closest(".admin-console")) return;
  if (e.target.matches("#catalog-wallet .pieces input")) updateFloatInput(e.target.form);
  if (e.target.matches("#record .pieces input")) {
    showPieces(e.target.form);
    if (e.target.form.elements.withPieces) updateBookingPieces(e.target.form);
  }
  if (e.target.id === "original-search") {
    chosenDocument().search = e.target.value;
    searchOriginals();
    return;
  }
  if (e.target.form?.id === "template" && e.target.type !== "file") {
    // The draft and its preview follow once typing pauses.
    const form = e.target.form;
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => keepTemplateDraft(form), 400);
  }
  // An advance sale's proceeds follow its tickets and price as they are typed.
  const sale = e.target.form?.elements.amount;
  if (["field_saleQuantity", "unitSale"].includes(e.target.name) && sale?.dataset.computed === "sale" && !e.target.form.elements.withPieces?.checked) {
    saleProceeds(e.target.form);
    // The draft keeps the proceeds as shown.
    keepDraft();
    return;
  }
  if (!e.target.matches("[data-contact-filter]")) return;
  const query = e.target.value.trim().toLocaleLowerCase("de"),
    select = e.target.form?.elements[e.target.dataset.contactFilter || "Contact"];
  if (!select) return;
  for (const option of select.options)
    option.hidden =
      !!option.value && !option.text.toLocaleLowerCase("de").includes(query);
  // A search that leaves a single entry chooses it.
  const left = [...select.options].filter((option) => option.value && !option.hidden);
  if (select.name === "Contact") nameNewContact(e.target.form);
  if (query && left.length === 1) {
    const changed = select.value !== left[0].value;
    select.value = left[0].value;
    // Chosen by the user, as a pick from the list would be, even the one shown already.
    select.dispatchEvent(new Event("input", { bubbles: true }));
    if (changed) select.dispatchEvent(new Event("change", { bubbles: true }));
  }
});
document.addEventListener("change", (e) => {
  if (e.target.closest(".admin-console")) return;
  if (e.target.name === "overview-period") {
    overviewPeriod = e.target.value;
    show();
    return;
  }
  if (e.target.form?.id === "documents") {
    const choice = chosenDocument();
    choice.confirming = false;
    if (e.target.name === "doc") choice.doc = e.target.value;
    else documentRequestOf(e.target.form);
    if (e.target.name === "paper") choice.paperChosen = true;
    // The day to answer by follows the event until it is chosen by hand.
    if (e.target.name === "until") choice.untilChosen = true;
    if (e.target.name === "occasion" && !choice.untilChosen) delete choice.values.until;
    if (["doc", "sponsorship"].includes(e.target.name)) delete choice.done;
    // Of several documents the one just ticked is shown.
    if (["invoices", "recipients", "asked"].includes(e.target.name) && e.target.checked) choice.values.shown = e.target.value;
    // A choice of document, booking or payment method changes which details
    // are asked, and the form and date a booking starts from.
    if (["doc", "sponsorship", "method", "donation", "cashPayment", "occasion"].includes(e.target.name))
      paintDocumentForm(
        e.target.name === "doc"
          ? '[name="doc"]:checked'
          : '[name="' + e.target.name + '"]',
      );
    else showTicks(e.target.form);
    refreshProof();
    return;
  }
  if (e.target.form?.id === "template" && e.target.type === "file") {
    const input = e.target;
    action(async () => {
      await useTemplateFile(input);
      show();
    });
    return;
  }
  // Leaving a field keeps what was typed, before a click on another button is handled.
  if (e.target.form?.id === "template") {
    keepTemplateDraft(e.target.form);
    return;
  }
  if (e.target.name === "reportPeriod") {
    chosenPeriod = e.target.value;
    if (page === "Perioden") show();
  }
  if (e.target.name === "type") {
    if (!entryDialog.open || edit) return;
    const previous = entryDialog.querySelector("#record");
    const values = new FormData(previous);
    kind = e.target.value;
    countingIn(previous, false);
    previous.outerHTML = recordForm();
    const current = entryDialog.querySelector("#record");
    // A shared receipt belongs to a supporting document: another type leaves
    // it held, and it opens again once this entry is closed.
    // Any other file chosen goes along to a type that takes one.
    const chosen = entryDialog.dataset.sharedReceipt ? [] : entryFiles(previous);
    // So does a new contact, through a type without contacts too, until an
    // existing one is chosen or the donor is not to be a contact.
    const goes = recordValues(previous);
    if (previous.querySelector("[name=Contact]:enabled")?.value || previous.elements.newContact?.disabled) goes.delete("newContact");
    hold(current, goes);
    for (const [name, value] of "holdsAll" in previous.dataset ? previous.heldValues : travelling(goes)) values.set(name, value === true ? "on" : value);
    if (kind !== "attachment") delete entryDialog.dataset.sharedReceipt;
    // A copied booking's contact goes along, as its form shows it or unseen.
    carryContact(current, carriedContact(previous));
    if (current.elements.field_countMode) updateCountOptions(current);
    const restored = new Set();
    for (const input of current.elements) {
      // A receivable chosen for its payment is chosen for its document as well.
      if (input.closest(".pick-row")) input.checked = input.value === values.get(input.name);
      if (!input.name || !values.has(input.name) || input.name === "type" ||
          ["hidden", "file", "password", "radio"].includes(input.type)) continue;
      // An entry chosen from a list is no reference to read: its ID stays out of a text field.
      if (input.name === "Reference" && input.type === "text" && rows().some((r) => r.ID === values.get("Reference"))) continue;
      if (input.type === "checkbox") {
        input.checked = values.getAll(input.name).includes(input.value);
        continue;
      }
      const value = values.get(input.name);
      if (input.name === "Date" && value === previous.elements.Date?.defaultValue && !previous.dataset.dayTyped && value !== previous.fromCode?.day) continue;
      // A wording the previous type filled in itself, such as an opening
      // balance's description, belongs to that type and stays behind. The
      // button of a booking to choose, where there is only one, is none.
      const before = previous.elements.namedItem(input.name);
      if (input.name !== "Date" && before instanceof HTMLInputElement && before.type !== "radio" && before.defaultValue && before.value === before.defaultValue) continue;
      if (typeof value !== "string") continue;
      if (input instanceof HTMLSelectElement &&
          ![...input.options].some((option) => !option.disabled && option.value === value)) continue;
      input.value = value;
      restored.add(input.name);
    }
    if (chosen.length && current.elements.file) putFiles(current.elements.file, chosen);
    // A type without a file field holds the files for the next that has one.
    else current.heldFiles = chosen;
    current.fromCode = previous.fromCode;
    current.fromInvoice = previous.fromInvoice;
    showFromCode(current);
    // A receipt still missing is asked for in the new type too.
    if (previous.dataset.filesGone) current.dataset.filesGone = previous.dataset.filesGone;
    updateNewContact(current);
    suggestDefaults(current, restored);
    // Denominations taken over keep counting the amount.
    if (current.elements.withPieces) updateBookingPieces(current);
    // A donation that takes over a contact, a new one too, names it as its donor; otherwise
    // the donor choice made before stays.
    if (current.elements.donorMode) {
      const before = values.get("donorMode");
      current.elements.donorMode.value = current.elements.Contact?.value || current.elements.newContact?.checked ? "contact" : typeof before === "string" ? before : "person";
      updateChoices(current);
    }
    // The invoice still chosen keeps its supplier and what it filled in.
    if (restored.has("field_bill") && current.elements.field_bill.value === previous.elements.field_bill?.value) {
      if (previous.dataset.billContact && !current.elements.namedItem("Contact")) current.dataset.billContact = previous.dataset.billContact;
      if (previous.dataset.billFilled) current.dataset.billFilled = previous.dataset.billFilled;
    }
    // What a receivable filled in stays its own while the field, where this type has it, still holds it.
    if (previous.dataset.claimFilled)
      current.dataset.claimFilled = JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(previous.dataset.claimFilled)).map(([name, value]) => {
        const field = current.elements.namedItem(name);
        return [name, value !== null && (!field || field.value === value) ? value : null];
      })));
    for (const mark of ["methodChosen", "dayTyped", "amountTyped"]) if (previous.dataset[mark]) current.dataset[mark] = "true";
    bindLineEditor(current);
    showPicked(current);
    showTransfer(current);
    // The carry-forward choice belongs to the form it was made for.
    entryDialog.querySelectorAll(".opening-method, .opening-carry").forEach((n) => n.remove());
    if (kind === "opening") prepareOpening(current);
    e.target.focus();
    entryDialog.querySelector(".entry-error").replaceChildren();
    // The stored draft follows the new type.
    keepDraft();
    // A waiting receipt is looked at as an invoice once its booking is one.
    if (kind === "bill" && receiptRun) void receiptRun.files.take(receiptInHand()).then(({ file }) => kind === "bill" && readReceipt(current, [file]), () => {});
  }
});
document.addEventListener("click", (e) => {
  const disclosure = document.querySelector("#fiscal-switch[open]");
  if (disclosure && !disclosure.contains(e.target)) disclosure.open = false;
  // A tap beside the open sidebar closes it and does nothing else.
  if (
    document.body.classList.contains("menu-open") &&
    document.querySelector("#menu-toggle").getClientRects().length &&
    !e.target.closest("#sidebar, #tabbar, dialog")
  ) {
    closeMenu();
    return;
  }
  const b = e.target.closest("button, a[data-page]") || e.target.closest(".opens tbody tr")?.querySelector("button");
  const pageLink = b instanceof HTMLAnchorElement;
  if (pageLink) {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey)
      return;
    e.preventDefault();
  }
  if (
    !b ||
    (b.form &&
      b.type === "submit" &&
      !b.dataset.page &&
      !b.dataset.edit &&
      !b.dataset.file)
  )
    return;
  // A click on Record during a save waits for it; other clicks are dropped.
  if (busy && !["focusEntry", "quickRecord"].includes(b.dataset.act)) return;
  if (b.dataset.act === "globalSearch") {
    closeMenu();
    openGlobalSearch(b);
    return;
  }
  if (b.dataset.act === "shortcuts") {
    openShortcuts(entryDialog.contains(b) ? entryTrigger : b);
    return;
  }
  if (b.dataset.hit) {
    const hit = searchHits[Number(b.dataset.hit)];
    if (hit) openSearchHit(hit);
    return;
  }
  if (b.dataset.clearFilter || b.dataset.preset || b.dataset.kept) return changeFilters(b);
  if (b.dataset.act === "keepFilter") return openKeepFilter(b);
  if (b.dataset.act === "keptFilters") return openKeptFilters(b);
  if (["journalSort", "journalOrder"].includes(b.dataset.act)) {
    const by = b.dataset.column;
    journalSort = by ? pressed(journalSort, by) : turned(journalSort);
    redrawList();
    article.querySelector(by ? '[data-column="' + by + '"]' : ".list-actions .menu > summary")?.focus();
    return;
  }
  if (b.dataset.act === "filterBox") {
    const box = article.querySelector("#filter-box");
    box.hidden = !box.hidden;
    b.setAttribute("aria-expanded", String(!box.hidden));
    return;
  }
  if (b.dataset.act === "bookBalance") {
    openEditor(b, "Book balance", '<p class="muted">Entire workspace, independent of search and filters</p><div class="stock">' + balanceFigures(s.event, rows()) + '</div><div class="actions">' + button("cancel", "Close", true) + "</div>");
    entryDialog.querySelector(".entry-close").focus();
    return;
  }
  if (b.dataset.act === "moreEntries") {
    const shown = journalShown.count;
    journalShown.count += journalWindow;
    redrawList();
    // Reading goes on at the first entry added, or at the button for the next
    // ones; without either, such as a paper receipt for a Read account in the
    // last window, the entry's row takes the focus itself.
    const added = article.querySelectorAll(".entry-list.journal tbody tr")[shown];
    const target = added?.querySelector("button, a") || article.querySelector('[data-act="moreEntries"]') || added;
    if (target && target === added) added.tabIndex = -1;
    target?.focus();
    return;
  }
  if (b.dataset.decision) {
    action(() => toggleDecision(b, api));
    return;
  }
  if (b.dataset.returnBooking) {
    action(async () => {
      let back;
      try {
        back = await enterAgain(b.dataset.returnBooking);
      } catch (error) {
        // Somebody else may have entered it again meanwhile.
        void fillRemoved();
        throw error;
      }
      // Its details open over the list, for a look at what came back.
      showBooking(back);
      confirmDone("The booking is back.");
    });
    return;
  }
  if (b.dataset.act === "backToClosing" && closingReturn?.user === s?.user && closingReturn.year === selectedYear) {
    const origin = closingReturn;
    action(async () => {
      await selectFiscalWorkspace(origin.year, origin.workspace);
      if (s?.event.ID !== origin.workspace) throw Error("This workspace is no longer available.");
      chosenPeriod = origin.period;
      page = "Perioden";
      origin.restore = !origin.audit;
      show();
      if (!origin.audit) return;
      closingReturn = null;
      article.querySelector("#cash-audit")?.focus();
    });
    return;
  }
  const issue = b.closest("[data-closing-issue]");
  if (issue && (b.dataset.page || b.dataset.space)) {
    closingReturn = {workspace: s.event.ID, destination: b.dataset.space || s.event.ID, year: selectedYear,
      user: s.user, period: chosenPeriod, issue: issue.dataset.closingIssue};
  }
  if (b.dataset.masterEdit || b.dataset.masterLink) {
    const id = b.dataset.masterEdit || b.dataset.masterLink;
    const master = accountCatalog.accounts.find((a) => a.ID === id);
    if (b.dataset.masterLink) {
      const spaces = allSpaces.filter(
        (e) =>
          !e.Closed && e.Year && !years.find((y) => y.ID === e.Year)?.Closed,
      );
      if (!spaces.length) {
        notice.textContent = "No workspace is open.";
        return;
      }
      openEditor(
        b,
        "Link treasury account · " + verbatim(master.Name),
        form(
          "fire-link",
          select(
            "Event",
            "Workspace",
            spaces.map((e) => [
              e.ID,
              (years.find((y) => y.ID === e.Year)?.Name || "") + " · " + e.Name,
              !appNamed(e),
            ]),
          ) + select("Local", "Local account", []),
          "Assign",
          button("cancel", "Cancel", true),
        ),
      );
      const f = entryDialog.querySelector("form");
      f.dataset.master = id;
      const refresh = () => {
        f.elements.Local.innerHTML =
          option("", "Create workspace account") +
          accountCatalog.locals
            .filter((l) => l.Event === f.elements.Event.value && !l.Master)
            .map((l) => option(l.ID, l.Name, true))
            .join("");
      };
      f.elements.Event.onchange = refresh;
      refresh();
    } else {
      // A new account is set up in one step: named, kept in the general
      // cashbook of a fiscal year and given its opening balance there.
      const open = years.filter((y) => !y.Closed && y.ID !== legacyGroup);
      openEditor(
        b,
        master ? "Edit bank account or cash box" : "Create bank account or cash box",
        form(
          "fire-master",
          field("Name", "Account name", "text", true, master?.Name || "") +
            (master
              ? select("Active", "Status", [
                  ["true", "Active"],
                  ["false", "Inactive"],
                ])
              : select("Year", "Fiscal year", [
                  ...open.map((y) => [y.ID, y.Name, true]),
                  ["", "Not in a fiscal year yet"],
                ]) +
                amountField("Amount", "Opening balance in EUR (optional)") +
                '<p class="hint">The account is kept in the general cashbook of the fiscal year, with its opening balance there. An event uses it through "Use in workspace".</p>'),
          "Save",
          button("cancel", "Cancel", true),
        ),
      );
      const f = entryDialog.querySelector("form");
      f.dataset.master = master?.ID || "";
      f.dataset.revision = master?.Revision || 0;
      if (!master && open.some((y) => y.ID === selectedYear)) f.elements.Year.value = selectedYear;
      if (master) f.elements.Active.value = String(master.Active);
    }
    return;
  }
  if (b.dataset.priorClosing) return usePriorClosing(b);
  if (b.dataset.balanceLines || b.dataset.yearCount) {
    const v = balanceItems.find(
      (x) => x.ID === (b.dataset.balanceLines || b.dataset.yearCount),
    );
    if (!v) return;
    if (b.dataset.balanceLines) {
      openEditor(
        b,
        verbatim(v.Name),
        balanceLines(v, allSpaces) +
          '<button type="button" data-act="yearBalances">Back to account reconciliation</button>',
      );
      return;
    }
    const val = (n) => (n == null ? "" : amountInput(n));
    openEditor(
      b,
      "Fiscal year balances · " + verbatim(v.Name),
      form(
        "fire-count",
        select("Action", "Opening balance", [
          ["count", "Manual"],
          ...(v.PriorActual != null
            ? [["carry", "Carry forward prior balance · " + eur(v.PriorActual)]]
            : []),
          ...(v.OpeningStale ? [["unlink", "Manual, unlinked from the prior-year closing"]] : []),
        ]) +
          amountField("Opening", "Opening balance in EUR", false, val(v.Opening)) +
          amountField("Actual", "Observed balance or bank statement balance in EUR", false, val(v.Actual)),
        "Save balances",
      ),
    );
    const f = entryDialog.querySelector("form");
    f.dataset.master = v.ID;
    f.dataset.revision = v.Revision;
    f.dataset.prior = v.PriorActual ?? "";
    f.elements.Action.onchange = () => {
      f.elements.Opening.disabled = f.elements.Action.value === "carry";
    };
    return;
  }
  if (tapPiece(b)) return;
  if (
    b.dataset.adminRoute &&
    logged &&
    canOpenConsole(b.dataset.adminRoute, onlineUser.role)
  ) {
    adminSearch = b.dataset.adminSearch || "";
    page = b.dataset.adminRoute;
    show();
    return;
  }
  if (b.closest(".admin-console")) return;
  if (b.dataset.openForm) {
    openEditor(b, sourceText(b), b.nextElementSibling.innerHTML);
    return;
  }
  if (b.dataset.act === "sourceQuestion") {
    kind = "source-question";
    openRecord(b);
    return;
  }
  if (b.hasAttribute("data-fiscal")) {
    action(async () => {
      donorAccess = false;
      await selectFiscalWorkspace(b.dataset.fiscal, "");
      page = selectedYear ? "Übersicht" : "Geschäftsjahre";
      const mobile = document.body.classList.contains("menu-open");
      document.body.classList.remove("menu-open");
      document
        .querySelector("#menu-toggle")
        .setAttribute("aria-expanded", "false");
      show();
      document
        .querySelector(mobile ? "#menu-toggle" : "#fiscal-switch summary")
        ?.focus();
    });
    return;
  }
  if (b.dataset.yearDelete) {
    action(async () => {
      const id = b.dataset.yearDelete,
        name = years.find((y) => y.ID === id)?.Name || "";
      if (!(await confirmStep("Delete this fiscal year?",
        "<p><strong>" + own(name) + "</strong></p><p>Deleting cannot be undone. The deletion is recorded in the audit trail.</p>",
        "Delete fiscal year"))) return;
      await api("years/delete", { Year: id });
      [years, allSpaces] = await Promise.all([api("years"), api("events")]);
      // A deleted year's cashbook is no workspace to return to.
      const wasSelected = selectedYear === id;
      if (wasSelected) selectedYear = years[0]?.ID || "";
      await selectFiscalWorkspace(selectedYear, wasSelected ? "" : preferredEvent);
      show();
      closeEditor();
      confirmDone("Fiscal year " + verbatim(name) + " was deleted.");
    });
    return;
  }
  if (b.dataset.yearEdit) {
    action(async () => {
      years = await api("years");
      const y = years.find((item) => item.ID === b.dataset.yearEdit);
      if (!y || y.Closed) {
        show();
        throw Error("This fiscal year can no longer be edited.");
      }
      openEditor(
        b,
        "Edit fiscal year",
        form(
          "year-edit",
          yearFields(y),
          "Save changes",
          button("cancel", "Cancel", true),
        ) +
          // A year entered by mistake goes while it is empty.
          '<section class="event-clear"><h3>Delete fiscal year</h3><p>Only an empty fiscal year can be deleted: without events, bookings, counts, documents or closings. The deletion is recorded in the audit trail.</p><div class="actions"><button type="button" class="secondary" data-year-delete="' +
          esc(y.ID) +
          '">Delete fiscal year</button></div></section>',
      );
      entryDialog.querySelector("form").dataset.year = y.ID;
    });
    return;
  }
  if (b.dataset.eventEdit) {
    const id = b.dataset.eventEdit;
    const e =
      s?.event.ID === id && page === "Veranstaltungen"
        ? s.event
        : events.find((item) => item.ID === id);
    if (!e) return;
    openEditor(
      b,
      "Edit event",
      form(
        "event-edit",
        eventFields(e.Name, e.Starts, e.Ends),
        "Save changes",
        button("cancel", "Cancel", true),
      ),
    );
    const editor = entryDialog.querySelector("form");
    editor.dataset.event = id;
    const year = years.find((y) => y.ID === e.Year);
    if (year) {
      for (const input of editor.querySelectorAll("input[type=date]")) {
        input.min = year.Starts;
        input.max = year.Ends;
      }
    }
    return;
  }
  if (b.dataset.eventCleanup) {
    const workspace = events.find((e) => e.ID === b.dataset.eventCleanup);
    if (workspace) action(() => openEventCleanup(b, workspace));
    return;
  }
  if (b.dataset.year || b.dataset.space || b.dataset.bookEvent) {
    action(async () => {
      donorAccess = false;
      await selectFiscalWorkspace(
        b.dataset.year || selectedYear,
        b.dataset.space || b.dataset.bookEvent,
      );
      if (b.dataset.bookEvent) {
        page = "Zahlungen";
        show();
        if (s.event.General || !writableWorkspace())
          throw Error("Bookings are locked in this workspace.");
        kind = "income";
        openRecord(article.querySelector('[data-act="focusEntry"]'));
        return;
      }
      page = b.dataset.space
        ? s.event.General
          ? b.dataset.yearPage || "Journal"
          : "Veranstaltungen"
        : b.dataset.yearPage || "Übersicht";
      show();
      // After a year is closed, the next one opens with its opening balance.
      if (b.dataset.openOpening) setTimeout(() => article.querySelector(".opening-action")?.click(), 0);
    });
    return;
  }
  if (b.dataset.page) {
    if (entryDialog.contains(b)) closeEditor();
    if (!s && !logged) {
      destination = b.dataset.page;
      show();
      article.querySelector("input")?.focus();
      return;
    }
    if (b.dataset.page === "Einrichtung")
      destination = page === "Verwaltung" ? "Übersicht" : page;
    const requested = b.dataset.page;
    // The quick navigation holds pages of the sidebar and leads where it does.
    const sidebar = !!b.closest("#sidebar, #tabbar");
    // The bar is drawn anew with the page; focus goes to the page as from the home link.
    const toContent = pageLink || !!b.closest("#tabbar");
    const target = pageTarget(requested, sidebar);
    document.body.classList.remove("menu-open");
    document
      .querySelector("#menu-toggle")
      .setAttribute("aria-expanded", "false");
    action(async () => {
      const leftEvent = await leaveEvent(target, sidebar);
      // A button may name the document the documents page opens on.
      if (b.dataset.doc && s && target === "Dokumente") {
        chosenDocument().doc = b.dataset.doc;
        // An overdue invoice opens its reminder, or the sponsorship's transfer
        // invoice to be corrected, whatever method was chosen there before.
        if (b.dataset.sponsorship) Object.assign(chosenDocument().values, { sponsorship: b.dataset.sponsorship, method: "transfer", methodFor: b.dataset.sponsorship });
      }
      // Choosing the page already open starts it again from the top.
      const again = sidebar && target === page;
      rememberBookingList();
      page = target;
      // A step of the overview or a month of its chart names the filters the
      // booking list opens with, in place of those it was left with.
      const prior = bookingListStart(b, again);
      filter = prior?.filter || "";
      journalFilters = prior?.journalFilters || {};
      edit = null;
      show();
      if (prior) {
        window.scrollTo(0, prior.scroll);
        const row = prior.row && article.querySelector('[data-booking-detail="' + CSS.escape(prior.row) + '"]');
        (row || article).focus({preventScroll: true});
      } else if (again) {
        window.scrollTo(0, 0);
        if (toContent) article.focus({ preventScroll: true });
      } else if (toContent) article.focus();
      tellLeft(leftEvent, target);
    });
    return;
  }
  action(async () => {
    if (b.dataset.catalogEdit) {
      openCatalogEditor(b);
      return;
    }
    if (b.dataset.act === "pickImportRows") {
      const boxes = [...article.querySelectorAll('#importBulk [name="pick"]')];
      const all = boxes.every((box) => box.checked);
      for (const box of boxes) box.checked = !all;
      return;
    }
    if (b.dataset.act === "bulkWallets") {
      canWrite();
      if (offlineEnabled || s.event.General || page !== "Geldtaschen") return;
      const event = s.event, entries = rows();
      openEditor(b, "Bulk wallet entry",
        '<p class="booking-target">Event <strong>' + named(event) + '</strong></p>' +
        form("bulk-wallets", bulkWalletFields(event, entries, select, field),
          "Save wallet entries", button("cancel", "Cancel", true)));
      bindWalletBatch(entryDialog.querySelector("form"), event, entries, onlineUser.user);
      return;
    }
    if (b.dataset.act === "pickWallets") {
      await openWalletPicker(b);
      return;
    }
    if (b.dataset.recordDocument) {
      await openRecordDocument(b);
      return;
    }
    if (b.dataset.shareOriginal) {
      const row = rows().find((r) => r.ID === b.dataset.shareOriginal);
      const file = new File(
        [(await toShare.get(b)) || (await issuedFile(row, "PDF"))],
        documentFile(row.Data.Label, row.Data.Reference, row.Data.Date, row.Data.Number, "pdf"),
        { type: "application/pdf" },
      );
      if (!navigator.canShare?.({ files: [file] }))
        throw Error("Save the PDF and open it as an attachment.");
      try {
        await navigator.share({ files: [file], title: row.Data.Label });
      } catch (err) {
        if (err.name !== "AbortError") throw err;
      }
      return;
    }
    if (b.dataset.claimInvoice && page === "Zahlungen") {
      page = "Dokumente";
      Object.assign(chosenDocument(), {
        doc: "invoice",
        confirming: false,
        paperChosen: false,
        // A sponsorship received in cash opens on its receipt.
        values: { sponsorship: b.dataset.claimInvoice, method: "transfer" },
      });
      show();
      article.querySelector('#documents [name="doc"]:checked').focus();
      return;
    }
    if (b.dataset.walletAction) {
      openWalletStep(b);
      return;
    }
    if (b.dataset.payClaim) {
      openClaimPayment(b);
      return;
    }
    if (b.dataset.bookingDetail) {
      inspectBooking(b);
      return;
    }
    if (b.dataset.showBooking) return showBooking(b.dataset.showBooking);
    if (b.dataset.repeatBooking) {
      const source = rows().find((r) => r.ID === b.dataset.repeatBooking) || renewalSource(b.dataset.repeatBooking);
      // Focus goes back to the booking in the list, as the details close.
      if (source) openRecord(article.querySelector('[data-booking-detail="' + CSS.escape(source.ID) + '"]') || b, null, source);
      return;
    }
    if (b.dataset.attachTo) return openAttaching(b);
    if (b.dataset.edit) {
      const row = rows().find((r) => r.ID === b.dataset.edit);
      if (!row) throw Error("This entry is no longer available.");
      openRecord(b, row);
      return;
    }
    if (b.dataset.lifecycle) return changeLifecycle(b);
    if (b.dataset.mergeContact) return openContactMerge(b);
    if ("donorDetails" in b.dataset) return openDonorDetails(b);
    if ("donorWithhold" in b.dataset) return openDonorWithhold(b);
    if ("donorReport" in b.dataset) return reportAfterAll(b);
    if ("assignBookings" in b.dataset) {
      if (!mayAssign()) throw Error("Write access is required.");
      const eventID = s.event.ID,
        ledger = s.assignmentLedger;
      const fetchPage = (search, unassigned, page = 0) =>
        api("events/bookings?" + new URLSearchParams({ event: eventID, search, page, ...(unassigned ? { unassigned: 1 } : {}) }));
      const first = await fetchPage("", true);
      if (s.event.ID !== eventID) return;
      if (first.ledger !== ledger) throw Error("Refresh the workspace.");
      openEditor(
        b,
        "Assign cashbook bookings",
        // One sentence with the framed name, so the whole of it is translated.
        "<p>" +
          esc("Tick the income and expenses of the cashbook that belong to " + namedText(s.event) +
            ". They stay in the cashbook and count once, in this event's result. Counted wallet takings are linked under Wallets instead.") +
          "</p>" +
          closedYearWarning() +
          form(
            "event-bookings",
            assignmentFields() + field("reason", "Reason", "text", true),
            "Assign selected bookings",
            button("cancel", "Cancel", true),
          ),
      );
      const f = entryDialog.querySelector("form");
      f.dataset.event = eventID;
      f.dataset.ledger = ledger;
      bindAssignmentChoices(f, eventID, first, fetchPage);
      return;
    }
    if (b.dataset.unassignBooking) {
      if (!mayAssign()) throw Error("Write access is required.");
      const booking = s.assigned.find((x) => x.ID === b.dataset.unassignBooking);
      if (!booking) throw Error("Refresh the workspace.");
      const position = journalNumber(booking);
      openEditor(
        b,
        "Remove assignment",
        "<p>" +
          dat(booking.Date) +
          (position ? " · No. " + esc(position) : "") +
          " · " +
          (booking.Label ? own(booking.Label) : "Cashbook booking") +
          " · " +
          eur(booking.Amount) +
          "</p><p>The booking stays in the cashbook and no longer counts in this event's result.</p>" +
          closedYearWarning() +
          form("event-unassign", field("reason", "Reason", "text", true), "Remove assignment", button("cancel", "Cancel", true)),
      );
      const f = entryDialog.querySelector("form");
      f.dataset.event = s.event.ID;
      f.dataset.entry = booking.ID;
      f.request = crypto.randomUUID();
      f.addEventListener("input", () => (f.request = crypto.randomUUID()));
      return;
    }
    if ("sheetResult" in b.dataset || "sheetRemove" in b.dataset) {
      if (!mayRecordSheet()) throw Error("Only an administrator records the result of a settlement sheet.");
      const removing = "sheetRemove" in b.dataset,
        d = s.documented;
      if (removing && !d) throw Error("Refresh the workspace.");
      const val = (n) => (n == null ? "" : amountInput(n));
      openEditor(
        b,
        removing ? "Remove the result of the settlement sheet" : "Result according to the settlement sheet",
        removing
          ? "<p>" +
              own(d.Source) +
              " · Income " +
              eur(d.Receipts) +
              " · Expenses " +
              eur(d.Costs) +
              "</p><p>The event then has no result until bookings are assigned to it or a result is recorded again.</p>" +
              form("event-sheet-remove", field("reason", "Reason", "text", true), "Remove result", button("cancel", "Cancel", true))
          : "<p>The income and expenses its settlement sheet states become the result of this event. No cashbook booking can be assigned to it then.</p>" +
              form(
                "event-sheet",
                amountField("receipts", "Income in EUR", true, val(d?.Receipts)) +
                  amountField("costs", "Expenses in EUR", true, val(d?.Costs)) +
                  field("source", "Settlement sheet", "text", true, d?.Source || "") +
                  field("reason", "Reason", "text", true),
                "Save result",
                button("cancel", "Cancel", true),
              ),
      );
      const f = entryDialog.querySelector("form");
      f.dataset.event = s.event.ID;
      f.dataset.revision = s.documentedRevision;
      f.request = crypto.randomUUID();
      f.addEventListener("input", () => (f.request = crypto.randomUUID()));
      return;
    }
    if (b.dataset.handover) return openHandover(b);
    if (b.dataset.linkWallet || b.dataset.settle) {
      canWrite();
      const selected=b.dataset.linkWallet || b.dataset.settle, wallet=selected==="settlement-total" ? "" : selected;
      const state=cashSettlement(rows(),wallet);
      if(state.countedCash==null || (state.countedCash<0 && !(b.dataset.linkWallet && state.linked>0))) throw Error("Review the counts first.");
      const walletLabel=rows().find(r=>r.ID===wallet)?.Data.Label, walletName=walletLabel ? own(walletLabel) : "All wallets";
      const countStatus=state.closing?.Status==="Bestätigt" ? "Confirmed closing count" : "Closing count has not been confirmed";
      const context='<p>'+named(s.event)+' · '+walletName+' · '+countStatus+'</p><p>Counted takings '+eur(state.countedCash)+' · Linked '+eur(state.linked)+' · Posted '+eur(state.posting)+' · Remaining '+eur(state.remaining)+'</p>';
      if (b.dataset.linkWallet) {
        const eventID=s.event.ID;
        const fetchReceipts=(search,page=0)=>api("events/wallet-links?"+new URLSearchParams({event:eventID,wallet,search,page}));
        const receipts=await fetchReceipts("");
        if(s.event.ID!==eventID)return;
        openEditor(b,"Assign existing cashbook receipt",context+'<p>The receipt stays in the cashbook. Only the selected share is attributed to this event.</p>'+
          '<label>Find by description, date or reference<input type="search" data-receipt-search></label>'+
          form("wallet-receipt",allocationFields()+(state.posted?
          '<label><input type="checkbox" name="CorrectPosted"> Correct previously posted settlement income if this receipt covers it</label>':""),
          "Save allocation",button("cancel","Cancel",true)));
        const f=entryDialog.querySelector("form");
        f.dataset.event=eventID; f.dataset.wallet=wallet;
        f.settlement=state; f.receipts=receipts; f.request=crypto.randomUUID();
        const search=entryDialog.querySelector("[data-receipt-search]");
        bindReceiptChoices(f,search,receipts,fetchReceipts);
      } else {
        const amount=state.countedCash-state.linked;
        openEditor(b,"Review settlement posting",context+'<p>Use an existing cashbook receipt if these takings were already booked.</p>'+
          form("pooled-settlement",(!wallet && s.event.Accounts ? refs("Account","Posting account",["account"]) : "")+
             (state.posted ? field("reason","Reason for correction","text",true) : ""),
             (state.posted ? "Correct posted income to " : "Book new income of ")+eur(amount),button("cancel","Cancel",true)));
        const f=entryDialog.querySelector("form");
        f.dataset.event=s.event.ID; f.dataset.wallet=wallet; f.dataset.amount=String(amount);
        if(state.posted && f.elements.Account)f.elements.Account.value=state.posted.Data.Account;
      }
      return;
    }
    if (b.dataset.attachment) {
      const row = rows().find((r) => r.ID === b.dataset.attachment);
      if (!row || !fileAvailable(row.Data)) throw Error("File pending.");
      const v = row.Data;
      if (v.File) {
        const mime = evidenceMime(v.File);
        download(from64(v.File, mime), evidenceName(v.Filename, mime));
      } else {
        const file = await storedFile("/api/attachment?" + new URLSearchParams({ event: s.event.ID, file: row.ID, revision: row.Revision }));
        download(file, evidenceName(v.Filename, file.type));
      }
      return;
    }
    if (b.dataset.file) return handOut(b);
    if (b.dataset.sending) return openSending(b, issuedOriginals(rows()).filter((item) => item.row.ID === b.dataset.sending));
    if (b.dataset.template) {
      templateChoice = b.dataset.template;
      show();
      article.querySelector('[data-template][aria-current="true"]')?.focus();
      return;
    }
    switch (b.dataset.act) {
      case "library":
        await libraryDialog(b);
        return;
      case "removeWallet":
        canWrite();
        openWalletRemoval(b);
        return;
      case "showRenewals": {
        const list = article.querySelector("#renewals");
        list.querySelector("details").open = true;
        list.scrollIntoView({ block: "start" });
        list.querySelector("h2").focus({ preventScroll: true });
        return;
      }
      case "renewAll":
        article.querySelectorAll("#renewals [data-renew]").forEach((box, i) => (box.checked = i < batchSize));
        article.querySelector("#renewals").dispatchEvent(new Event("change"));
        return;
      case "renewSelected":
        openRenewals(b);
        return;
      case "settleAll": {
        canWrite();
        const ready = unpostedSettlements(rows());
        if (ready.length < 2) throw Error("Review the counts first.");
        const total = ready.reduce((n, item) => n + item.amount, 0);
        openEditor(b, "Post income of all counted wallets",
          "<p>" + named(s.event) + "</p><ul>" + ready.map(({ wallet, state, end, amount }) =>
            "<li>" + own(wallet.Data.Label) + " · " + esc(dat(end.Data.Date)) + " · " + esc(eur(amount)) +
            (state.closing?.Status === "Bestätigt" ? "" : " · " + esc("Closing count has not been confirmed")) + "</li>").join("") +
          "</ul><p>Use an existing cashbook receipt for a wallet whose takings were already booked.</p>" +
          form("settle-all", "", "Book new income of " + eur(total), button("cancel", "Cancel", true)));
        const f = entryDialog.querySelector("form");
        f.dataset.event = s.event.ID;
        f.dataset.plan = JSON.stringify(ready.map(({ wallet, end, amount }) => [wallet.ID, end.Data.Date, amount]));
        return;
      }
      case "yearBalances":
        await openBalances(b);
        return;
      case "approvePrices": {
        canWrite();
        const drafts = draftPrices(),
          ready = drafts.filter((r) => !priceIssue(r.Data));
        if (!ready.length) throw Error(priceIssue(drafts[0]?.Data || {}));
        openReasonEditor(
          b,
          "Approve draft prices",
          ready.length + " of " + drafts.length + " draft prices have unit and product range and are approved together." +
            (ready.length < drafts.length ? " · The others stay drafts until their unit, range and conflicting sources are settled." : ""),
          async (reason) => {
            // Each price is approved as with Edit: the same record, one version each.
            // A retry after a failure approves the rest at their current version.
            for (const { ID } of ready) {
              const r = rows().find((x) => x.ID === ID);
              if (!r || r.Data.Status === "Freigegeben") continue;
              await queue("price", { ...r.Data, Status: "Freigegeben", Note: reason }, r.ID, r.Revision);
            }
          },
        );
        return;
      }
      case "recordAllBalances":
      case "takePriorBalances":
        return openBalanceForm(b);
      case "checkDonors":
        return checkDonors();
      case "viewDonors":
        donorAccess = true;
        try {
          await sync();
        } catch (err) {
          donorAccess = false;
          throw err;
        }
        break;
      case "refreshWorkplace":
        await onlineStart(onlineUser);
        break;
      case "retryStart":
        return tryStart();
      case "startSignIn":
        return signInInstead();
      case "profileHelp":
      case "backLogin":
        profileHelp = b.dataset.act === "profileHelp";
        loginStep = null;
        show();
        (article.querySelector("[name=user], #unlock input") || article).focus();
        return;
      case "reconfirmActual":
        reconfirmActual(b);
        return;
      case "focusEntry":
        // The organization profile is one record: the button changes it.
        openRecord(
          b,
          page === "Verwaltung"
            ? rows().find((r) => r.Kind === "organization") || null
            : null,
        );
        return;
      case "quickRecord":
        closeMenu();
        openQuickRecord(b);
        return;
      case "quickKind":
        await quickRecord(b);
        return;
      // From the Documents page to where its missing booking is entered.
      case "docRecord":
        if (!writableWorkspace()) return;
        if (b.dataset.quickKind && !recordKinds(b.dataset.quickPage, true).includes(b.dataset.quickKind)) return;
        await quickRecord(b, true);
        return;
      case "docConfirm":
      case "docCancel": {
        const asking = b.dataset.act === "docConfirm";
        const requested = () => JSON.stringify(documentRequestOf(article.querySelector("#documents")));
        const pressedFor = requested();
        // A donation receipt states reporting data. It is unlocked before the
        // question, so the preview next to it shows the receipt as it is issued.
        if (
          asking &&
          [2, 12].includes(JSON.parse(pressedFor).profile) &&
          (await unlockDonorData())
        ) {
          // The question follows once the preview shows the unlocked receipt.
          show();
          await refreshProof();
          // A booking chosen in the meantime is not asked about without its own click.
          if (requested() !== pressedFor) return;
        }
        if (asking && !(await originalsFit(b, JSON.parse(pressedFor)))) return;
        chosenDocument().confirming = asking;
        paintDocumentForm(asking ? '[data-act="docIssue"]' : '[data-act="docConfirm"]');
        return;
      }
      case "docIssue":
      case "docDownload": {
        const form = article.querySelector("#documents"),
          request = documentRequestOf(form),
          original = b.dataset.act === "docIssue";
        chosenDocument().confirming = false;
        if (original) {
          const pressedFor = JSON.stringify(request);
          const unlocked = await refreshForOriginal(request.profile);
          refuseIssued(request);
          // A workspace closed in the meantime issues nothing; the page shows it as it is now.
          if (!writableWorkspace()) {
            show();
            focusDocumentAction();
            canWrite();
          }
          // The question comes again for the booking it was asked for, not for one
          // chosen in the meantime, and once the preview shows the booking as it is now.
          const askAgain = async (message) => {
            chosenDocument().confirming =
              JSON.stringify(documentRequestOf(article.querySelector("#documents"))) === pressedFor;
            show();
            await refreshProof();
            focusDocumentAction();
            throw Error(message);
          };
          // Another original took the number meanwhile.
          if (String(s.nextNumber) !== b.dataset.number)
            await askAgain("The receipt number has changed. Check the number and confirm again.");
          // The preview and the question showed the booking as it was before,
          // without its reporting data, or in another language than the one
          // now chosen, whether it was chosen before the question or after it.
          if (unlocked || originalSources(request) !== b.dataset.sources || proofLanguage !== interfaceLanguage())
            await askAgain("The details of this document have changed. Check them and confirm again.");
        }
        try {
          await exportDocument(
            { ...request, format: original ? "Original" : b.dataset.format },
            s.event.ID,
          );
        } catch (err) {
          // The organization profile was changed elsewhere after the question:
          // the page shows the changed one, to be checked and confirmed again.
          if (original && err?.message === "The details of this document have changed. Check them and confirm again.")
            await refreshForOriginal(request.profile);
          throw err;
        } finally {
          // An original changes the list and the next number; a draft changes nothing.
          if (original) {
            show();
            focusDocumentAction();
          }
        }
        return;
      }
      case "unsentOnly":
        chosenDocument().unsent = !chosenDocument().unsent;
        b.setAttribute("aria-pressed", String(chosenDocument().unsent));
        searchOriginals();
        return;
      case "sendingSeveral":
        return openUnsent(b);
      case "docCorrect": {
        const item = issuedOriginals(rows()).find(
          (entry) => entry.row.ID === b.dataset.original,
        );
        if (!item) throw Error("This original is no longer available.");
        const workspace = s.event.ID;
        openReasonEditor(
          b,
          "Correct original",
          item.name + " · No. " + item.number + (item.recipient ? " · " + verbatim(item.recipient) : ""),
          async (reason) => {
            await refreshForOriginal(item.profile);
            if (currentOriginal(rows(), item.subject, item.series)?.number !== item.number) {
              show();
              throw Error("This original has been replaced in the meantime. Check the list of originals.");
            }
            await exportDocument(
              {
                profile: item.profile,
                subject: item.subject,
                version: "active",
                format: "Korrektur",
                revisionReason: reason,
              },
              workspace,
            );
          },
        );
        return;
      }
      case "templateApprove":
        // A field the browser marked as invalid stays in place with its message.
        if ((await approveTemplate()) !== false) show();
        return;
      case "templateLogoReset":
        await saveTemplateDraft(article.querySelector("#template"), "");
        show();
        return;
      case "templateDiscard": {
        const drafts = { ...s.drafts };
        delete drafts[templateChoice];
        await commit({ ...s, drafts });
        show();
        return;
      }
      case "newProfile":
        location.href = "/?profil=" + crypto.randomUUID();
        return;
      case "accountSecurity":
        page = "Konto und Sicherheit";
        document.body.classList.remove("menu-open");
        document
          .querySelector("#menu-toggle")
          .setAttribute("aria-expanded", "false");
        show();
        return;
      case "lock":
        // Nothing of the workspace stays on screen while the sign-out runs,
        // also when the server does not answer. A kept mark is checked within
        // the turn: a sign-in in another tab before it has replaced both the
        // session and the mark, and is not ended. Where nothing can be kept,
        // the request goes out regardless, and a reload would resume the
        // session: until the server confirms, the page stays empty and tries
        // again only when asked to.
        if (logged) {
          if (!offlineEnabled && !(await receiptsLeave())) return;
          document.body.replaceChildren();
          closePDFs();
          const kept = keepSignOut();
          clearWalletBatches();
          if (!(await finishSignOut(!kept)) && !kept) {
            const note = document.createElement("p");
            note.textContent = "Signed out on this device. The server has not confirmed it yet; reloading this page would resume the session.";
            const retry = document.createElement("button");
            retry.type = "button";
            retry.textContent = "Retry";
            retry.addEventListener("click", async () => {
              retry.disabled = true;
              if (await finishSignOut(true)) location.reload();
              else retry.disabled = false;
            });
            document.body.append(note, retry);
            return;
          }
        }
        location.reload();
        return;
      case "csv":
        download(csv(reportRows()), "Journal.csv");
        return;
      case "xlsx":
        download(workbook(reportRows(), {
          definitions: rows().filter((r) => ["account", "wallet", "bar"].includes(r.Kind)),
          assignments: s.event.General ? s.assignments : undefined,
          numbering: rows(),
        }), "Journal.xlsx");
        return;
      case "evidence":
        download(await evidence(...(await reviewed(s.event.ID, chosenPeriod))), "Review-package.zip");
        return;
      case "donors":
        if (!s.donorAccess) throw Error("A reporting data profile is required.");
        download(
          new Blob(
            [
              JSON.stringify(
                donationReport(
                  rows(),
                  document.querySelector("[name=donorPeriod]").value.trim(),
                ),
                null,
                2,
              ),
            ],
            { type: "application/json" },
          ),
          "Donation-review-list.json",
        );
        return;
      case "conflictFiles":
        conflictFiles = {
          device: s.device,
          list: await api("manage", { Action: "conflict-originals" }, bearer()),
        };
        break;
      case "numbers": {
        const ranges = await api("manage", { Action: "numbers" }, bearer());
        auditRows = ranges.map((x) => ({
          at: "",
          username: x.name,
          action:
            (x.capacity === 0
              ? "No digital numbers"
              : x.first + "–" + x.last) +
            " · Paper P-" +
            x.first +
            "–P-" +
            x.paper_last +
            " · " +
            x.status +
            " · Digital: " +
            (x.used || []).join(", ") +
            " · Paper: " +
            (x.paper || []).join(", "),
        }));
        break;
      }
      case "journalHistory":
        auditRows = await api("manage", { Action: "journal", After: "0" }, bearer());
        break;
      case "nextJournalPage":
        auditRows = await api("manage", { Action: "journal", After: auditRows.at(-1).next }, bearer());
        break;
      case "readiness":
      case "seal":
      case "recover":
        if (!(await deviceAction(b.dataset.act))) return;
        break;
      case "audit":
        auditRows = await api("manage", { Action: "audit" }, bearer());
        break;
      case "accounts":
        await api(
          "manage",
          { Action: "accounts", Accounts: !s.event.Accounts },
          bearer(),
        );
        await sync();
        break;
      case "cancel":
        dismissEditor();
        return;
      case "keepRecord":
        entryDialog.querySelector(".discard-check")?.remove();
        // A locked form takes no focus; the way on is in the message.
        entryDialog.querySelector(entryDialog.querySelector("#record[inert]") ? ".entry-error button" : "#record :is(input:not([type=hidden]), select, textarea)")?.focus();
        return;
      case "staySignedIn":
        await watchSession(true);
        removeSessionWarning();
        return;
      case "resumeRecord":
        await resumeRecord();
        return;
      case "newsSeen":
        await readNews();
        return;
      case "bringBack":
        await bringBack();
        return;
      case "reviewLatestRecord":
        await reviewLatestRecord();
        return;
      case "retryRecord":
        await checkRecordSave(true);
        return;
      case "sync": {
        const uncertain = !offlineEnabled && unconfirmedWrites.has(s.event.ID);
        if (uncertain && recordAttempt && entryDialog.querySelector("#record")) {
          await checkRecordSave();
          return;
        }
        await sync();
        if (uncertain) return settleUncertainSave();
        break;
      }
      case "close":
        await sync({ Action: "Abschluss" });
        break;
      default:
        return;
    }
    show();
    // Only a click that opens a new entry waits for a running save.
  }, ["focusEntry", "quickRecord"].includes(b.dataset.act));
});
async function tryAutoSync() {
  if (
    !offlineEnabled ||
    !s ||
    s.recovery ||
    busy ||
    backgroundSync ||
    !navigator.onLine ||
    document.visibilityState !== "visible"
  )
    return;
  backgroundSync = (async () => {
    try {
      await sync();
      if (page === "Übersicht") show();
    } catch {
      state.textContent =
        namedText(s.event) + " · Local copy, server sync pending";
    }
  })();
  try {
    await backgroundSync;
  } finally {
    backgroundSync = null;
  }
}
window.addEventListener("online", tryAutoSync);
window.addEventListener("online", checkConnection);
window.addEventListener("offline", checkConnection);
document.addEventListener("visibilitychange", checkConnection);
setInterval(checkConnection, 30000);
void checkConnection();
if (offlineEnabled) {
  profilesLocal = await slots();
  saved = !!(await readVault());
}
if (saved) show();
else await startSession();

// On narrow screens the navigation opens below the bar, however many lines the bar takes.
const topbar = document.querySelector(".topbar");
if (topbar && "ResizeObserver" in window)
  new ResizeObserver(() =>
    document.documentElement.style.setProperty(
      "--bar-height",
      topbar.getBoundingClientRect().height + "px",
    ),
  ).observe(topbar);

// On phones the quick navigation sits at the bottom and the sidebar opens above
// it; the page keeps room for both.
const quickBar = document.querySelector("#tabbar");
if ("ResizeObserver" in window)
  new ResizeObserver(() =>
    document.documentElement.style.setProperty(
      "--tabbar-height",
      quickBar.getBoundingClientRect().height + "px",
    ),
  ).observe(quickBar);
function closeMenu() {
  document.body.classList.remove("menu-open");
  document.querySelector("#menu-toggle").setAttribute("aria-expanded", "false");
}

// Back closes an open dialog or the menu first and stays on the page; then it
// returns to the previous page. The entry the application was opened with lies
// below the first page, so Back from there leaves the application.
window.addEventListener("popstate", (event) => {
  // A dialog of the account, user or backup pages closes as Escape closes it.
  const other = [...document.querySelectorAll("dialog[open]")].filter((d) => d !== entryDialog).pop();
  if (other || entryDialog.open || document.body.classList.contains("menu-open")) {
    if (other) {
      if (other.dispatchEvent(new Event("cancel", { cancelable: true }))) other.close();
    } else if (entryDialog.open && !busy) {
      // Back asks before a typed entry is discarded, as Escape does.
      entryDialog.dispatchEvent(new Event("cancel", { cancelable: true }));
    }
    closeMenu();
    const place = placeOf();
    history.pushState(place, "", hashOf(place));
    return;
  }
  // An address typed or pasted in this tab changes only the fragment: it
  // brings no state, and the page it names is opened, in the fiscal year and
  // workspace it names, else in the current ones.
  let target = event.state;
  if (!target?.page && logged && !offlineEnabled) {
    const requested = requestedPlace();
    if (requested)
      target = {
        page: requested.page,
        year: requested.year || selectedYear || "",
        space: requested.space || (requested.year && requested.year !== selectedYear ? "" : s?.event.ID || ""),
        list: requested.list,
      };
  }
  if (!target?.page) {
    if (logged) history.back();
    return;
  }
  if (!logged || offlineEnabled || !knownPage(target.page)) return;
  restoringPlace = true;
  let restored = false;
  action(async () => {
    // The fiscal year is restored also where it has no workspace to name.
    if (target.space !== (s?.event.ID || "") || target.year !== selectedYear)
      await selectFiscalWorkspace(target.year, target.space);
    page = target.page;
    edit = null;
    restoreList(listOf(target));
    show();
    restored = true;
  }).finally(() => {
    restoringPlace = false;
    const place = placeOf();
    // Back while another action runs is not taken, as while a dialog is open:
    // the page stays and the entry below it still leads back.
    if (restored) history.replaceState(place, "", hashOf(place));
    else history.pushState(place, "", hashOf(place));
  });
});

// A link to a place on the page, such as the skip link, moves the focus there
// without a history entry, so the address keeps naming the page and Back keeps
// its meaning.
document.addEventListener("click", (event) => {
  const link = event.target.closest?.('a[href^="#"]');
  const place = link && document.getElementById(link.getAttribute("href").slice(1));
  if (!place) return;
  event.preventDefault();
  if (!place.hasAttribute("tabindex")) place.setAttribute("tabindex", "-1");
  place.focus();
  place.scrollIntoView({ block: "start" });
});

// The overview chart's line under the bars shows the month under the pointer;
// a click or a tap keeps a month there, and leaving the chart returns to it.
function showMonth(chart, index) {
  for (const month of chart.querySelectorAll(":scope > li")) month.classList.toggle("selected", month.dataset.month === String(index));
  for (const line of chart.parentElement.querySelectorAll(".trend-detail")) line.hidden = line.dataset.month !== String(index);
}
document.addEventListener("click", (event) => {
  const month = event.target.closest?.(".trend-months > li");
  if (!month) return;
  month.parentElement.dataset.pinned = month.dataset.month;
  month.parentElement.classList.add("pinned");
  showMonth(month.parentElement, month.dataset.month);
});
document.addEventListener("pointerover", (event) => {
  if (event.pointerType !== "mouse" && event.pointerType !== "pen") return;
  const month = event.target.closest?.(".trend-months > li");
  if (month) showMonth(month.parentElement, month.dataset.month);
});
document.addEventListener("pointerout", (event) => {
  const chart = event.target.closest?.(".trend-months");
  if (chart && !chart.contains(event.relatedTarget)) showMonth(chart, chart.dataset.pinned);
});

document.querySelector("#menu-toggle").addEventListener("click", () => {
  const open = document.body.classList.toggle("menu-open");
  document
    .querySelector("#menu-toggle")
    .setAttribute("aria-expanded", String(open));
  // The first entry that shows: on phones the sidebar leaves out what the quick navigation holds.
  if (open)
    [...document.querySelectorAll("#sidebar a[href], #sidebar summary, #sidebar button")]
      .find((control) => control.getClientRects().length)
      ?.focus();
});
// An approved price needs its unit and range: they are marked required as
// soon as the version is set to approved, not only when saving fails.
function markPriceApproval(form) {
  const unit = form?.elements.Unit, status = form?.elements.Status;
  if (!unit || !status || form.id !== "record" || kind !== "price") return;
  const approving = status.value === "Freigegeben";
  unit.required = approving;
  const caption = unit.closest("label"),
    marked = caption?.querySelector(":scope > .required-label");
  if (approving && !marked && caption?.firstChild?.nodeType === Node.TEXT_NODE) {
    const mark = document.createElement("span"),
      text = caption.firstChild;
    mark.className = "required-label";
    text.replaceWith(mark);
    mark.append(text);
  }
  if (!approving && marked) marked.replaceWith(...marked.childNodes);
}
document.addEventListener("change", (e) => {
  if (e.target.name === "field_bill" && e.target.form?.id === "record") {
    fillFromBill(e.target.form);
    // The draft keeps what the invoice filled in, not only its choice.
    keepDraft();
  }
  if (e.target.name === "Status" && e.target.form?.id === "record") markPriceApproval(e.target.form);
});
// A new event's end date follows its start date until the end is chosen.
document.addEventListener("input", (e) => {
  const f = e.target.form;
  if (f?.id !== "event" || !f.elements.Ends || !f.elements.Starts) return;
  if (e.target === f.elements.Ends) f.elements.Ends.dataset.edited = "1";
  else if (e.target === f.elements.Starts && !f.elements.Ends.dataset.edited && e.target.value) f.elements.Ends.value = e.target.value;
});
// One search across every workspace this account may open: bookings,
// contacts and original numbers, each with its fiscal year and workspace. A
// hit opens its workspace on the page that lists it.
let searchHits = [], searchSequence = 0;
// The pages and functions the search finds as well (page-search.js), and those found last.
let placeSearch = null, searchPlaces = [];
// The field a hit was found in, where its line does not show it.
const foundIn = {
  Category: (text) => "Category: " + text,
  Payer: (text) => "Payer: " + text,
  Issuer: (text) => "Invoice issuer: " + text,
  Contact: (text) => "Contact: " + text,
  Bar: (text) => "Bar: " + text,
  Reference: (text) => "Reference: " + text,
  Receipt: (text) => "Receipt number: " + text,
  Note: (text) => "Note: " + text,
  Group: (text) => "Group: " + text,
  Address: (text) => "Address: " + text,
};
function openGlobalSearch(trigger) {
  searchHits = [];
  openEditor(
    trigger,
    "Search everywhere",
    '<form id="global-search" role="search"><label>Bookings, contacts, pages and functions' +
      '<input type="search" name="query" autocomplete="off" maxlength="100" enterkeyhint="search" placeholder="' + searchExample + '"></label></form>' +
      '<div class="search-places"></div><p class="search-summary" aria-live="polite"></p><ul class="search-hits"></ul>' +
      '<div class="actions search-keys"><button type="button" class="secondary" data-act="shortcuts">Keyboard shortcuts</button></div>',
  );
  entryDialog.classList.add("search-dialog");
  const form = entryDialog.querySelector("#global-search");
  // Should it not arrive, the search finds what it always did.
  void onDemand("page-search").then((part) => {
    placeSearch = part;
    if (form.isConnected) showPlaces(form);
  }, () => {});
  entryDialog.querySelector(".search-places").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (b?.dataset.place) openPlace(searchPlaces[Number(b.dataset.place)]);
    if (b?.dataset.morePlaces == null) return;
    const rest = [...b.parentElement.querySelectorAll("li[hidden]")];
    for (const line of rest) line.hidden = false;
    b.remove();
    rest[0].querySelector("button").focus();
  });
  let timer = 0;
  form.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => runGlobalSearch(form), 300);
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    e.stopPropagation();
    clearTimeout(timer);
    runGlobalSearch(form);
  });
}
function searchHitItem(h, i) {
  const what =
    h.Kind === "contact" ? "Contact" : h.Kind === "original" ? "Original No. " + h.Number : types[h.Type] || "Booking";
  return (
    '<li><button type="button" class="search-hit" data-hit="' +
    i +
    '"><span class="hit-title">' +
    esc(verbatim(h.Label || "—")) +
    '</span><span class="hit-meta">' +
    [what, h.Date ? dat(h.Date) : "", h.Amount != null ? eur(h.Amount) : ""].filter(Boolean).map(esc).join(" · ") +
    "</span>" +
    (h.Found || []).map((f) => '<span class="hit-found">' + esc(foundIn[f.Field](verbatim(f.Text))) + "</span>").join("") +
    '<span class="hit-place">' +
    // The application names the general cashbook, so that name follows the language.
    [h.YearName && verbatim(h.YearName), h.EventName && namedText({ General: h.General, Name: h.EventName })]
      .filter(Boolean)
      .map(esc)
      .join(" · ") +
    "</span></button></li>"
  );
}
// The pages and functions this account may open from here.
const reachableNow = () => {
  const event = !!s && !s.event.General, keeps = keepsBooks(onlineUser?.role), books = !!s && keeps && !!fiscalYear(), ledger = defaultLedger(events);
  const open = books && !fiscalYear().Closed && !!ledger && !ledger.Closed;
  // From an event it is not known yet whether the cashbook has accounts to check; whether its year is the one that runs the years tell.
  const cash = open && (event ? underWay(ledger) : !!s.cash && canCheck(s.cash, cashState())), day = today();
  const begun = years.filter(({ Starts }) => Starts <= day).sort((a, b) => b.Starts.localeCompare(a.Starts));
  return {
    knows: knownPage, keeps, books, reports: !!s && seesReports(s.role) && !!fiscalYear(), audits: audits() && !!fiscalYear(), writes: !!s && canManageTemplates(),
    open, cash, running: open && (event ? begun[0]?.ID === selectedYear : !!s.earmarked), event, offers: (k) => !!s && offeredDocument(k),
  };
};
// Opens a page as its entry in the navigation does, and there what was looked for: a dialog with the page's own button,
// while one that acts at once is only brought into view.
function openPlace(place) {
  const selector = place.press || place.show;
  let looks = 80;
  // A page may still be reading what it shows. Once the person went on, nothing opens by itself.
  const reach = () => {
    if (page !== place.page || entryDialog.open) return;
    const all = [...article.querySelectorAll(selector)], b = all.find((one) => one.getClientRects().length) || all[0];
    if (busy || (!b && looks-- > 0)) return void setTimeout(reach, 100);
    if (!b) return void (notice.textContent = "This is not possible here at the moment.");
    if (place.press) return b.click();
    for (let box = b.closest("details:not([open])"); box; box = box.parentElement.closest("details:not([open])")) box.open = true;
    b.scrollIntoView({ block: "center" });
    b.focus();
  };
  action(async () => {
    closeEditor();
    if (place.doc && s) chosenDocument().doc = place.doc;
    // The cash is checked as it is today, not for a reporting period shown there.
    if (place.press && place.page === "Übersicht") overviewPeriod = "";
    await visitPage(place.page, !place.here);
    if (selector) setTimeout(reach);
  });
}
// The pages and functions that fit what is typed, without asking the server.
function showPlaces(form) {
  const found = placeSearch?.placesFor(form.elements.query.value.trim(), reachableNow());
  searchPlaces = found?.places || [];
  entryDialog.querySelector(".search-places").innerHTML = found ? placeSearch.placeList(found) : "";
}
async function runGlobalSearch(form) {
  // A search typed before its dialog was closed is dropped: the dialog may
  // hold another form by now.
  if (!form.isConnected) return;
  const query = form.elements.query.value.trim(),
    summary = entryDialog.querySelector(".search-summary"),
    list = entryDialog.querySelector(".search-hits"),
    sequence = ++searchSequence;
  searchHits = [];
  list.replaceChildren();
  showPlaces(form);
  if (!query) {
    summary.textContent = "";
    return;
  }
  if (query.length < 2 && !/^\d+$/.test(query)) {
    summary.textContent = "Enter at least two characters.";
    return;
  }
  summary.textContent = "Searching…";
  try {
    const out = await api("search", { Query: query });
    if (sequence !== searchSequence || !form.isConnected) return;
    searchHits = out.hits;
    list.innerHTML = out.hits.map(searchHitItem).join("");
    summary.textContent = out.hits.length
      ? out.hits.length + (out.hits.length === 1 ? " hit" : " hits") + (out.more ? " · Refine the search to see more." : "")
      : "No booking and no contact with “" + verbatim(query) + "”.";
  } catch (err) {
    if (sequence === searchSequence && form.isConnected) summary.textContent = err.message;
  }
}
// Opens a workspace found elsewhere, unless it is open already. booking: what
// it is opened for; entered meanwhile in another tab, it is not on this page
// yet, and the open workspace is read again.
async function enterWorkspace(space, year, booking = "") {
  const named = year || legacyGroup;
  // A workspace created since this page loaded its lists, or moved into
  // another fiscal year, as in another tab, is looked up again before it
  // is opened.
  const cached = allSpaces.find((e) => e.ID === space);
  if (space && (!cached || (cached.Year || "") !== (year || ""))) allSpaces = await api("events");
  if (year && !years.some((y) => y.ID === year)) years = await api("years");
  const missing = booking && space === s?.event.ID && !rows().some((r) => r.ID === booking);
  if (space && (space !== s?.event.ID || named !== selectedYear || missing)) await selectFiscalWorkspace(named, space);
}
function openSearchHit(h) {
  action(async () => {
    await enterWorkspace(h.Event, h.Year, h.Kind === "booking" ? h.ID : "");
    closeEditor();
    // The list opens narrowed to the hit, so its row is at hand.
    if (h.Kind === "booking") return showBooking(h.ID, h.Label);
    page = h.Kind === "contact" ? "Kontakte" : "Dokumente";
    edit = null;
    journalFilters = {};
    filter = "";
    if (h.Kind === "contact") chosenContact = h.ID;
    if (h.Kind === "original" && s) Object.assign(chosenDocument(), { search: String(h.Number), unsent: false });
    show();
    article.focus();
  });
}
// A booking found elsewhere opens over its workspace's list, where it can be
// corrected. search: what the list is narrowed to.
function showBooking(id, search = "") {
  page = s?.event.General ? "Journal" : "Zahlungen";
  edit = null;
  journalFilters = {};
  filter = search;
  // One beyond the entries the journal lists at first is drawn as well.
  journalReveal = id;
  show();
  journalReveal = "";
  // Opened here: a click would be ignored while an action runs.
  const row = article.querySelector('[data-booking-detail="' + CSS.escape(id) + '"]');
  if (row) inspectBooking(row);
  else article.focus();
}
// Shortcuts for desk work. Ctrl+K (⌘K on a Mac) searches every workspace.
// The single keys can be turned off: N records with the page's Record button,
// / goes to the page's search and ? lists the shortcuts. They act outside
// fields and dialogs only; a German keyboard reaches / and ? with Shift.
const shortcutsKey = "bonfire-shortcuts";
// The choice made on this page, which holds when storage is unavailable.
let singleKeysChoice = /** @type {boolean | null} */ (null);
function singleKeys() {
  if (singleKeysChoice != null) return singleKeysChoice;
  try {
    return localStorage.getItem(shortcutsKey) !== "off";
  } catch {
    return true;
  }
}
const pageSearch = () =>
  [...article.querySelectorAll('input[type="search"]')].find((field) => !field.disabled && field.offsetParent !== null);
// In a narrow window the quick navigation has the button.
const pageRecord = () =>
  [...article.querySelectorAll('[data-act="focusEntry"]'), ...document.querySelectorAll('#tabbar [data-act="quickRecord"]')]
    .find((b) => !b.disabled && b.getClientRects().length);
function markShortcuts() {
  const on = singleKeys();
  for (const el of document.querySelectorAll("#content [aria-keyshortcuts], #tabbar [aria-keyshortcuts]")) el.removeAttribute("aria-keyshortcuts");
  if (!on) return;
  pageRecord()?.setAttribute("aria-keyshortcuts", "N");
  pageSearch()?.setAttribute("aria-keyshortcuts", "/");
}
new MutationObserver(markShortcuts).observe(article, { childList: true });
function openShortcuts(trigger) {
  const key = (k, what) => "<dt><kbd>" + k + "</kbd></dt><dd>" + what + "</dd>";
  openEditor(
    trigger,
    "Keyboard shortcuts",
    '<dl class="shortcut-list">' +
      (logged && !offlineEnabled ? key("Ctrl K", "Search everywhere") : "") +
      key("N", "Record on this page") +
      key("/", "Search on this page") +
      key("?", "This overview") +
      "</dl>" +
      '<label><input type="checkbox" id="single-keys"' +
      (singleKeys() ? " checked" : "") +
      "> Single-key shortcuts N, / and ?</label>" +
      '<p class="muted">Keys act outside input fields and dialogs. Turn the single keys off if they get in the way of a screen reader or speech input.</p>',
  );
  entryDialog.querySelector("#single-keys").addEventListener("change", (e) => {
    singleKeysChoice = e.target.checked;
    try {
      localStorage.setItem(shortcutsKey, e.target.checked ? "on" : "off");
    } catch {
      // Without storage the choice lasts until the page is reloaded.
    }
    markShortcuts();
  });
}
function shortcut(e) {
  if (e.defaultPrevented || e.isComposing || e.repeat) return;
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
    if (!logged || offlineEnabled) return;
    const open = document.querySelector("dialog[open]");
    const searching = entryDialog.querySelector("#global-search");
    if (open && !(open === entryDialog && searching)) return;
    e.preventDefault();
    if (searching) searching.elements.query.focus();
    else {
      closeMenu();
      openGlobalSearch(document.activeElement);
    }
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey || !singleKeys() || !(logged || s) || busy) return;
  if (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
  if (document.querySelector("dialog[open]") || document.body.classList.contains("menu-open")) return;
  if (e.key === "n" || e.key === "N") {
    const record = pageRecord();
    if (!record) return;
    e.preventDefault();
    record.click();
  } else if (e.key === "/") {
    const field = pageSearch();
    if (!field) return;
    e.preventDefault();
    field.focus();
    field.select();
  } else if (e.key === "?") {
    e.preventDefault();
    openShortcuts(document.activeElement);
  }
}
document.addEventListener("keydown", shortcut);
document.addEventListener("keydown", (e) => {
  // In a count, Enter moves from one denomination to the next; on the last
  // it saves as usual.
  if (e.key === "Enter" && !e.shiftKey && e.target instanceof HTMLInputElement && /^coin\d+$/.test(e.target.name) && e.target.form) {
    const counts = [...e.target.form.elements].filter((i) => /^coin\d+$/.test(i.name) && !i.disabled && i.offsetParent !== null);
    const next = counts[counts.indexOf(e.target) + 1];
    if (next) {
      e.preventDefault();
      next.focus();
      next.select();
      return;
    }
  }
  const switcher = document.querySelector("#fiscal-switch[open]");
  if (e.key === "Escape" && switcher) {
    switcher.open = false;
    switcher.querySelector("summary").focus();
    return;
  }
  if (e.key === "Escape" && document.body.classList.contains("menu-open")) {
    document.body.classList.remove("menu-open");
    const btn = document.querySelector("#menu-toggle");
    btn.setAttribute("aria-expanded", "false");
    btn.focus();
  }
});
document.querySelector("#workspace-picker").addEventListener("change", (e) =>
  action(async () => {
    try {
      const fresh = await api(
        "workplace?event=" + encodeURIComponent(e.target.value),
      );
      overviewPeriod = "";
      onlineData = fresh;
      preferredEvent = fresh.event.ID;
      show();
    } catch (err) {
      e.target.value = preferredEvent;
      throw err;
    }
  }),
);
