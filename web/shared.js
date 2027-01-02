// What the scripts loaded on demand (on-demand.js) take from the page. The build turns their "./shared.js" into the page's
// own script, which gives all of this on: so the texts, the language chosen and whatever else a module keeps exist once.
export { allFigures, differenceText, figureLabel, figureName, figureValue } from "./book-check-text.js";
export { amountInput, auditLogNotice, auditLogState, backupNotices, backupState, clockTime, eur, failedTests, financialLabel, laterDay, openBills, outgoing, signedEur, today, typedCents, types, undocumented } from "./domain.js";
export { fileAvailable } from "./evidence.js";
export { openingState } from "./balances.js";
export { onBank, signed } from "./bank-entry.js";
export { documentKinds } from "./documents.js";
export { partnerNames } from "./booking-filters.js";
export { flowOf, reportable } from "./booking-rows.js";
export { journalNumbers, packed, plainName } from "./exchange.js";
export { groupedIBAN } from "./iban.js";
export { appNamed, dat, described, describedText, documentMark, esc, foldable, icon, keepsBooks, named, namedText, own, taskBody } from "./workplace.js";
export { button, field, form, label, select } from "./forms.js";
export { addWordings, verbatim } from "./i18n.js";
export { interfaceLanguage, spokenDay, spokenSpan, translatedIn } from "./document-text.js";
export { answerOf, reach, refusal } from "./reach.js";
export { download } from "./files.js";
export { onDemand } from "./on-demand.js";
export { newsEdition } from "./news-edition.js";
export { decisionControl, toggleDecision } from "./decision.js";
export { accountField, checkPassword } from "./password-change.js";
export { pageRelease } from "./release.js";
export { codeList, supportsPasskeys, usePasskey } from "./personal-passkeys.js";
export { byTouch, forgetFinger, keepFinger } from "./finger.js";
export { attemptsNotice, dayAndTime } from "./sign-in-attempts.js";
export { stepNotice } from "./second-step.js";
export { sponsorshipStatus } from "./sponsorship.js";
export { default as qrcode } from "qrcode-generator";
