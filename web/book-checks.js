// Every figure of the books before and now, as the last check compared them, and an administrator's decision on a
// difference. Loaded when somebody opens it.
import { button, clockTime, differenceText, esc, field, figureName, figureValue, form, own, verbatim } from "./shared.js";

export const waits = (check) => check?.Outcome === "different" && !check.DecidedAt;
const stamp = (at, release) => esc(clockTime(at) + (release ? " · Release " + verbatim(release) : ""));
const shown = ["bookings", "receipts", "income", "expenses", "balance"];

// One line for each workspace. What differs is said above, and marked here.
function figuresTable({ Now = [] }, differences) {
  const differs = (id, figure) => differences.some((d) => d.ID === id && d.Figure === figure);
  return '<div class="book-figures"><div class="list card-list"><table><thead><tr><th>Workspace</th>' + shown.map((figure) => "<th>" + esc(figureName(figure)) + "</th>").join("") + "</tr></thead><tbody>" +
    Now.map((b) => '<tr><th scope="row">' + (b.General ? "General cashbook" : own(b.Name)) + (b.Year ? " · " + own(b.Year) : "") + "</th>" +
      shown.map((figure) => '<td data-label="' + esc(figureName(figure)) + '"' + (differs(b.ID, figure) ? ' class="differs"' : "") + ">" + esc(figureValue(figure, b.Figures[figure])) + "</td>").join("") + "</tr>").join("") +
    "</tbody></table></div></div>";
}

const decision = (check) =>
  "<p>Are the figures right as they are now? Say why, then everybody can work again.</p><p>Are they not? Leave it as it is: nothing is lost, and reading goes on. Once a check finds the former figures again, as after a corrected update or a restored backup, everybody can work again.</p>" +
  form("book-decision",
    '<input type="hidden" name="check" value="' + esc(check.ID) + '">' + field("reason", "Why the figures are right", "text", true) +
      '<label>Current password<input name="password" type="password" autocomplete="current-password" required></label>' +
      '<label>Authenticator or recovery code (if enabled)<input name="code" autocomplete="one-time-code"></label>',
    "Accept the figures", button("checkBooks", "Check again", true));

/** The dialog's content. While a difference waits for a decision it is about that one, else about the last update. */
export function figuresView({ Last, Update }, admin) {
  const open = waits(Last), check = open ? Last : Update;
  if (!check) return "<p>The books were not checked yet.</p>";
  const { Figures: figures, Differences: differences } = check;
  return '<dl class="book-times">' + (figures.Since ? "<dt>Before</dt><dd>" + stamp(figures.Since, figures.Release) + "</dd>" : "") + "<dt>Now</dt><dd>" + stamp(check.At, check.Release) + "</dd></dl>" +
    (check.Comparison === "first" ? "<p>This was the first check, so there was nothing to compare with.</p>"
      : check.Comparison === "entered" ? "<p>Something was entered right before this check, so nothing could be compared.</p>" : "") +
    (differences.length ? '<ul class="book-differences">' + differences.map((d) => "<li>" + differenceText(d) + "</li>").join("") + "</ul>"
      : check.Comparison === "compared" ? '<p class="book-same">All figures are the same as before.</p>' : "") +
    (!open && waits(check) ? "<p>A later check found the figures as they were before · " + esc(clockTime(Last.At)) + "</p>" : "") +
    (check.DecidedAt ? "<p>Accepted by " + own(check.DecidedBy) + " · " + esc(clockTime(check.DecidedAt)) + "</p>" : "") +
    (figures.Changed?.length ? "<p>This release calculates these figures in another way on purpose, so they were not compared.</p><p>" + esc(figures.Changed.map((figure) => figureName(figure)).join(" · ")) + "</p>" : "") +
    (open ? (admin ? decision(check) : "<p>An administrator decides whether the figures are right as they are now.</p>") : "") +
    (figures.Now?.length ? "<h3>All figures now</h3>" + figuresTable(figures, differences) : "");
}
