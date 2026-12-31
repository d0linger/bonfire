// The button that shows the private explanation of a decision, which the server reads only when somebody asks for it.
import { esc } from "./workplace.js";
import { verbatim } from "./i18n.js";

export function decisionControl(id, label = "private explanation") {
  if (!/^[1-9]\d*$/.test(String(id))) return "";
  return '<button type="button" class="secondary" aria-expanded="false" aria-controls="private-decision-' +
    id + '" data-decision="' + id + '" data-subject="' + esc(label) + '">View ' + esc(label) +
    '</button><p id="private-decision-' + id + '" role="status"></p>';
}

export async function toggleDecision(b, api) {
  const note = b.nextElementSibling;
  if (b.getAttribute("aria-expanded") === "true") {
    note.textContent = "";
    b.setAttribute("aria-expanded", "false");
    b.textContent = "View " + b.dataset.subject;
    return;
  }
  b.disabled = true;
  try {
    const result = await api("admin/audit/decision?id=" + encodeURIComponent(b.dataset.decision), undefined, "");
    note.textContent = verbatim(result.explanation);
    b.setAttribute("aria-expanded", "true");
    b.textContent = "Hide " + b.dataset.subject;
  } finally {
    b.disabled = false;
  }
}
