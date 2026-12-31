// @ts-check
// Last year's sponsors to ask again by letter, on the documents page: whom to
// tick and the buttons below. Who can be asked is decided in documents.js, the
// letter itself is set in request-letter.js.
import { eur } from "./domain.js";
import { esc, own } from "./workplace.js";

/** @typedef {{id: string, name: string, gifts: {Label: string, Cents: number}[], addressed: boolean, lacks: string}} Asked a
 *   sponsor of last year: what was paid, whether the contact has an address, and what keeps a letter from being written */

/** @param {Asked[]} sponsors @param {string[]} ticked */
export const askCount = (sponsors, ticked) => ticked.length + " of " + sponsors.length;

/**
 * The sponsors to tick. One who cannot be asked says why; one without an
 * address can, as many letters are handed over, but says so.
 * @param {string} from last year's event, or the cashbook's year @param {Asked[]} sponsors @param {string[]} ticked
 */
export function askFields(from, sponsors, ticked) {
  const line = (/** @type {Asked} */ { id, name, gifts, addressed, lacks }) => {
    // A row with a button of its own is no label for its box.
    const tag = lacks || !addressed ? "div" : "label", what = gifts.map((gift) => gift.Label).join(", ");
    const hint = lacks || (addressed ? "" : '<button type="button" class="text-button" data-run-contact="' + esc(id) + '">Address missing</button>');
    return (
      "<" + tag + ' class="assign-row"><input type="checkbox" name="asked" value="' + esc(id) + '"' + (tag === "div" ? ' aria-label="' + esc(name) + '"' : "") +
      (lacks ? " disabled" : ticked.includes(id) ? " checked" : "") + "><span><strong>" + own(name) + "</strong>" + (what ? '<span class="ask-what"> · ' + own(what) + "</span>" : "") +
      '</span><span class="num">' + (gifts.length ? esc(eur(gifts.reduce((sum, gift) => sum + gift.Cents, 0))) : "") + "</span>" + (hint ? "<small>" + hint + "</small>" : "") + "</" + tag + ">"
    );
  };
  return (
    '<fieldset class="doc-run wide"><legend class="visually-hidden">Sponsors to ask</legend><div class="doc-run-head"><span><strong>Sponsors</strong> · ' + own(from) +
    '</span><span id="run-count" role="status">' + esc(askCount(sponsors, ticked)) + "</span>" +
    (sponsors.every(({ lacks }) => lacks) ? "" : '<button type="button" class="secondary" data-run="ticks">' + (ticked.length ? "None" : "All") + "</button>") + "</div>" +
    '<div class="assign-list' + (sponsors.length > 15 ? " long" : "") + '">' + sponsors.map(line).join("") + "</div></fieldset>"
  );
}

/** @param {number} count how many are ticked @param {string} page where those who agree are taken over */
export const askActions = (count, page) => {
  const save = (/** @type {string} */ format, /** @type {string} */ text, second = "") =>
    '<button type="button"' + second + ' data-act="docDownload" data-format="' + format + '"' + (count ? "" : " disabled") + ">" + esc(text) + "</button>";
  return (
    '<div class="actions">' + save("PDF", count > 1 ? count + " letters as one PDF" : "Download PDF") + save("DOCX", "Download Word", ' class="secondary"') +
    '</div><p class="doc-hint">Take over the sponsors who agree, then issue their invoices in one run. <button type="button" class="text-button" data-page="' + esc(page) + '">Go to last year\'s sponsors</button></p>'
  );
};
