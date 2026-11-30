import { esc, icon, own } from "./workplace.js";

// A free-form name can contain no calendar year, or more than one.
// In those cases both dates need the full year to be unambiguous.
export function fiscalRange(year) {
  const numbers = new Set(year.Name.match(/\b\d{4}\b/g) || []);
  const [namedYear] = numbers.size === 1 ? numbers : [];
  function endpoint(iso) {
    const [yyyy, mm, dd] = iso.split("-");
    return dd + "." + mm + "." + (yyyy === namedYear ? "" : yyyy);
  }
  return endpoint(year.Starts) + " – " + endpoint(year.Ends);
}

export function fiscalPicker(years, selected, hasLegacy) {
  const options = years.map((y) => ({
    id: y.ID,
    name: y.Name.replace(/^(?:Geschäftsjahr|Fiscal year)\s+(?=\d{4}$)/i, ""),
    range: fiscalRange(y) + (y.Closed ? " · Closed" : ""),
  }));
  if (hasLegacy)
    options.push({ id: "unassigned", name: "Unassigned", range: "" });
  const current = options.find((y) => y.id === selected);
  const lines = (y) =>
    "<span><strong>" +
    (y.id && y.id !== "unassigned" ? own(y.name) : esc(y.name)) +
    "</strong>" +
    (y.range ? "<small>" + esc(y.range) + "</small>" : "") +
    "</span>";
  return (
    '<details id="fiscal-switch"><summary><span class="fiscal-caption">Fiscal year</span><span class="fiscal-value">' +
    lines(current || { name: "Select" }) +
    icon("ChevronDown") +
    "</span></summary>" +
    '<div class="fiscal-options">' +
    options
      .map(
        (y) =>
          '<button type="button" data-fiscal="' +
          esc(y.id) +
          '"' +
          (y.id === selected ? ' aria-current="true"' : "") +
          ">" +
          lines(y) +
          (y.id === selected ? icon("Check") : "") +
          "</button>",
      )
      .join("") +
    '<button type="button" class="fiscal-manage" data-fiscal="">' +
    icon("CalendarDays") +
    "Manage fiscal years</button></div></details>"
  );
}
