// @ts-check
// The plan for a fiscal year, by the groups of the report for the general assembly (report-groups.js): written beside what
// each group came to the year before, and shown beside what was booked. Comes with that report's script; app.js opens it.
import { amountInput, esc, eur, interfaceLanguage, own, spokenDay, typedCents, verbatim } from "./shared.js";
import { isPlanned, plannedEnd, plannedGroups, reportsOf, sides } from "./assembly-figures.js";
import { groupName, groupsOf } from "./report-groups.js";

/**
 * @typedef {import("./assembly-figures.js").Side} Side
 * @typedef {import("./assembly-figures.js").YearBooks} YearBooks
 * @typedef {import("./assembly-figures.js").Report} Report
 * @typedef {import("./assembly-figures.js").Plan} Plan
 * @typedef {{ api: (path: string, body?: unknown) => Promise<any>, action: (run: () => unknown) => Promise<void>, dialog: HTMLDialogElement, show: (title: string, content: string) => void }} Page
 */

const titles = { in: "Income", out: "Expenses" };
// How the server refuses a plan saved over another one than the page knows (server/budget.go).
const changed = "The plan has been changed in the meantime. Open it again.";
/** A group by its name; a category that is one of its own has somebody's words. @param {Side} side @param {string} group */
export const groupTitle = (side, group) => (group.startsWith("=") ? own(groupName(side, group)) : esc(groupName(side, group)));
// What has no group stands last.
const last = (/** @type {{ group: string }} */ a, /** @type {{ group: string }} */ b) => Number(!a.group) - Number(!b.group);

/** What was planned beside what was booked, by group. @param {Plan} plan @param {Report} report @param {Side} side */
export function planLines(plan, report, side) {
  const planned = plannedGroups(plan, side), booked = new Map(report.groups[side].map(({ group, amount }) => [group, amount]));
  return [...new Set([...planned.keys(), ...booked.keys()])].map((group) => ({ group, plan: planned.get(group) || 0, actual: booked.get(group) || 0 }))
    .sort((a, b) => last(a, b) || b.plan - a.plan || b.actual - a.actual);
}
/**
 * The plan of a fiscal year beside its bookings.
 * @param {Plan} plan @param {YearBooks[]} years the year and those before it, the latest first
 */
export function planPanel(plan, years) {
  const [report, before] = reportsOf(years), { end } = plannedEnd(plan, report, before);
  const table = (/** @type {Side} */ side) => {
    const spent = side === "out", lines = planLines(plan, report, side);
    // Income beyond the plan leaves nothing to expect; an expense beyond it is missing elsewhere.
    const rest = (/** @type {{ plan: number, actual: number }} */ line) => (spent ? line.plan - line.actual : Math.max(0, line.plan - line.actual));
    const sum = (/** @type {(line: { plan: number, actual: number }) => number} */ of) => lines.reduce((n, line) => n + of(line), 0);
    const money = (/** @type {number} */ cents) => '<td class="num">' + (cents ? eur(cents) : "—") + "</td>";
    return "<h3>" + titles[side] + '</h3><div class="list"><table class="budget"><thead><tr><th scope="col">Group</th><th scope="col" class="num">Plan</th><th scope="col" class="num">Actual</th><th scope="col" class="num">' +
      (spent ? "Left" : "Still expected") + '</th><th scope="col" aria-label="Share of plan"></th></tr></thead><tbody>' + lines.map((line) => {
      const over = spent && line.actual > line.plan, share = line.plan ? Math.min(100, Math.round((Math.max(line.actual, 0) / line.plan) * 100)) : line.actual > 0 ? 100 : 0;
      return "<tr" + (over ? ' class="over-plan"' : "") + '><th scope="row">' + groupTitle(side, line.group) + "</th>" + money(line.plan) + money(line.actual) +
        '<td class="num">' + (rest(line) ? eur(rest(line)) : "—") + (over ? ' <span class="st warn">Over plan</span>' : "") +
        '</td><td><svg class="budget-bar" viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true"><rect class="budget-track" x="0" y="0" width="100" height="8"></rect><rect class="budget-used" x="0" y="0" width="' + share + '" height="8"></rect></svg></td></tr>';
    }).join("") + '</tbody><tfoot><tr><th scope="row">Total</th>' + money(sum((line) => line.plan)) + money(sum((line) => line.actual)) + money(sum(rest)) + "<td></td></tr></tfoot></table></div>";
  };
  return sides.filter((side) => planLines(plan, report, side).length).map(table).join("") +
    (end == null ? "" : '<p class="plan-end"><span>' + esc("Planned balance on " + verbatim(spokenDay(report.year.Ends, interfaceLanguage()))) + "</span> <b>" + eur(end) + "</b></p>");
}

/**
 * The form of a year's plan. Without a plan, each group begins with what it came to the year before.
 * @param {Plan} plan @param {YearBooks[]} years the year to plan and up to three before it, the latest first
 * @param {Page} page @param {(now: Plan | null, saved: boolean) => void} done now: the plan, where it is no longer the one given
 */
export function openPlan(plan, years, page, done) {
  // Each year's figures learn from the choices its own report learns from.
  const [report] = reportsOf(years.slice(0, 3)), before = years.length > 1 ? reportsOf(years.slice(1, 4))[0] : undefined;
  const name = verbatim(report.year.Name), earlier = before && verbatim(before.year.Name), suggested = !isPlanned(plan) && !!before?.bookings.length;
  let listed = 0;
  const field = (/** @type {Side} */ side, /** @type {string} */ group, /** @type {number | undefined} */ was, /** @type {number | undefined} */ cents) => {
    const id = "plan-group-" + ++listed;
    return '<tr data-plan-group="' + esc(group) + '"><th scope="row" id="' + id + '">' + groupTitle(side, group) + "</th>" + (before ? '<td class="num" data-label="' + esc(before.year.Name) + '">' + (was == null ? "—" : eur(was)) + "</td>" : "") +
      '<td><input data-amount inputmode="decimal" placeholder="0,00" aria-labelledby="' + id + " plan-" + side + '" value="' + (cents ? amountInput(cents) : "") + '"></td></tr>';
  };
  const rows = (/** @type {Side} */ side) => {
    const planned = plannedGroups(plan, side), was = new Map(before?.groups[side].map(({ group, amount }) => [group, amount]));
    return [...new Set([...was.keys(), ...planned.keys(), ...report.groups[side].map(({ group }) => group)])].map((group) => ({ group, was: was.get(group), cents: suggested ? Math.max(0, was.get(group) || 0) : planned.get(group) }))
      .sort((a, b) => last(a, b) || (b.was || 0) - (a.was || 0) || (b.cents || 0) - (a.cents || 0));
  };
  const table = (/** @type {Side} */ side) => {
    const groups = rows(side), more = groupsOf(side).filter(({ id }) => !groups.some(({ group }) => group === (id === "other" ? "" : id)));
    return "<h3>" + titles[side] + '</h3><table class="plan-lines" data-plan-side="' + side + '"><thead><tr><th scope="col">Group</th>' + (earlier ? '<th scope="col" class="num">' + esc(earlier) + "</th>" : "") +
      '<th scope="col" class="num" id="plan-' + side + '">' + esc("Planned for " + name) + "</th></tr></thead><tbody>" + groups.map(({ group, was, cents }) => field(side, group, was, cents)).join("") + "</tbody></table>" +
      (more.length ? '<select data-plan-more aria-label="Add a group"><option value="">Add a group…</option>' + more.map(({ id, name }) => '<option value="' + id + '">' + esc(name) + "</option>").join("") + "</select>" : "");
  };
  const unfinished = before && before.until < before.year.Ends;
  page.show("Plan for " + name, '<form id="budget-plan" novalidate><p class="muted">' +
    (suggested ? "<span>" + esc("The amounts of " + earlier + " are suggested. Change only what will be different in " + name + ".") + "</span>" : "<span>Write down what you expect for each group. What stays empty is not planned.</span>") +
    (unfinished ? " <span>" + esc(earlier + " is not over yet: its amounts go up to today.") + "</span>" : "") + "</p>" + sides.map(table).join("") +
    '<p class="plan-end"><span></span> <b></b></p><div class="actions"><button type="submit">Save plan</button><button type="button" class="secondary" data-plan-cancel>Cancel</button></div></form>');
  const form = /** @type {HTMLFormElement} */ (page.dialog.querySelector("#budget-plan")), total = /** @type {HTMLElement} */ (form.querySelector(".plan-end"));
  const typed = () => {
    const amounts = { in: /** @type {Record<string, number>} */ ({}), out: /** @type {Record<string, number>} */ ({}) };
    for (const input of /** @type {NodeListOf<HTMLInputElement>} */ (form.querySelectorAll("[data-plan-group] input"))) {
      const side = /** @type {Side} */ (input.closest("[data-plan-side]")?.getAttribute("data-plan-side")), cents = input.value.trim() ? typedCents(input.value) : 0;
      if (cents) amounts[side][input.closest("[data-plan-group]")?.getAttribute("data-plan-group") || ""] = cents;
    }
    return { ...plan, Income: amounts.in, Expenses: amounts.out, Grouped: true };
  };
  // What the year would end with, as the amounts stand.
  const tell = () => {
    let text = "—", known = true;
    try {
      const now = typed(), { start, end } = plannedEnd(now, report, before);
      known = start != null;
      text = eur(end ?? plannedEnd(now, { opening: 0 }, undefined).end ?? 0);
    } catch { /* The field says what is wrong with it. */ }
    /** @type {HTMLElement} */ (total.firstElementChild).textContent = known ? "Leaves at the end of the year" : "Income less expenses";
    /** @type {HTMLElement} */ (total.lastElementChild).textContent = text;
  };
  tell();
  form.addEventListener("input", tell);
  form.addEventListener("change", (event) => {
    tell();
    const more = /** @type {HTMLSelectElement} */ (event.target);
    if (!more.matches("[data-plan-more]") || !more.value) return;
    const lines = /** @type {HTMLTableElement} */ (more.previousElementSibling), side = /** @type {Side} */ (lines.dataset.planSide), body = lines.tBodies[0], group = more.value === "other" ? "" : more.value;
    const other = group && body.querySelector('[data-plan-group=""]');
    if (other) other.insertAdjacentHTML("beforebegin", field(side, group, undefined, undefined));
    else body.insertAdjacentHTML("beforeend", field(side, group, undefined, undefined));
    more.selectedOptions[0].remove();
    more.value = "";
    more.hidden = more.options.length < 2;
    /** @type {HTMLInputElement} */ (body.querySelector('[data-plan-group="' + group + '"] input')).focus();
  });
  // The plan as somebody else saved it meanwhile. Once the user has seen that, this form saves over it.
  let other = /** @type {Plan | null} */ (null);
  // Not while a save is on its way: once it is through, it goes back by itself.
  /** @type {HTMLElement} */ (form.querySelector("[data-plan-cancel]")).addEventListener("click", () => page.action(async () => done(other, false)));
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    event.stopPropagation();
    page.action(async () => {
      const { Year, Income, Expenses, Grouped } = typed();
      const { Revision } = await page.api("years/budget", { Year, Revision: (other || plan).Revision, Income, Expenses, Grouped }).catch(async (/** @type {any} */ error) => {
        // Not where it was refused for another reason, such as a year closed meanwhile.
        if (error.message !== changed) throw error;
        other = /** @type {Plan} */ (await page.api("years/budget?year=" + encodeURIComponent(Year)));
        throw Error("The plan was changed in the meantime. Your amounts are kept: Save plan replaces the current plan with them, Cancel keeps the current one.", { cause: error });
      });
      done({ Year, Revision, Income, Expenses, Grouped }, true);
    });
  });
}
