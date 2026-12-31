// How the pages name a figure of the books, and what they say while a check's difference waits for a decision.
import { eur } from "./domain.js";
import { button } from "./forms.js";
import { esc, own } from "./workplace.js";

const names = {
  bookings: "Bookings", receipts: "Supporting documents", documents: "Issued originals", opening: "Opening balance",
  income: "Income", expenses: "Expenses", balance: "Book balance", counted: "Actual balance", result: "Event result",
};
export const allFigures = Object.keys(names);
export const figureName = (figure, closed = false) => (figure === "balance" && closed ? "Closing" : names[figure] || "Figure");
export const figureValue = (figure, n) => (n == null ? "–" : ["bookings", "receipts", "documents"].includes(figure) ? String(n) : eur(n));
/** The figure of a workspace: "Closing 2026" for a cashbook, "Autumn fair · Income" for an event. */
export const figureLabel = ({ General, Closed, Name, Year }, figure) =>
  (General ? esc(figureName(figure, Closed)) + " " + own(Year || Name) : own(Name) + " · " + esc(figureName(figure)));

/** One difference as a sentence. */
export function differenceText(d) {
  if (d.Figure === "log") return esc("The audit log does not go on where it ended.");
  if (d.Figure === "missing" || d.Figure === "added")
    return "<b>" + own([d.Name, d.Year].filter(Boolean).join(" · ")) + "</b>: <span>" + (d.Figure === "added" ? "was not there before." : "is not there any more.") + "</span>";
  const before = figureValue(d.Figure, d.Before), now = figureValue(d.Figure, d.Now);
  return "<b>" + figureLabel(d, d.Figure) + "</b>: <span>" +
    esc(d.Against === "closing" ? "approved with " + before + ", now " + now + "."
      : d.Against === "again" ? "calculated again " + before + ", shown as " + now + "."
        : "before " + before + ", now " + now + ".") + "</span>";
}

/** The card above the overview's figures. A reading account learns that nothing can be changed, not where the difference is. */
export function booksAlarm(books, admin) {
  if (!books) return "";
  const { Differences: list = [], Updated, Holds } = books, n = list.length;
  const title = !n ? "A check found a figure that is not right"
    : Updated ? (n === 1 ? "After the update one figure is not right" : "After the update " + n + " figures are not right")
      : n === 1 ? "One figure of the books is not right" : n + " figures of the books are not right";
  return '<section id="books-alarm" class="books-alarm" role="status"><h2>' + esc(title) + "</h2>" +
    (n ? "<p>" + differenceText(list[0]) + (n > 1 ? " <span>" + esc(n === 2 ? "One more figure differs." : n - 1 + " more figures differ.") + "</span>" : "") + "</p>" : "") +
    "<p>" + esc(Holds ? "Until this is settled, nothing can be changed. Reading goes on." : "The first check found it, so it was like this before. Work goes on.") + "</p>" +
    (n ? '<div class="actions">' + button("bookFigures", "Compare all figures") +
      (admin && Updated ? '<button type="button" class="secondary" data-page="Backup">Backup from before the update</button>' : "") + "</div>" : "") + "</section>";
}
