import {
  appNamed, auditLogNotice, auditLogState, backupNotices, backupState, clockTime, dat, decisionControl, download, esc, eur, failedTests, figureLabel, figureValue,
  own, pageRelease, today, toggleDecision, verbatim,
} from "./shared.js";

const clock = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "medium",
  timeZone: "Europe/Vienna",
});
const when = (value) => (value ? clock.format(new Date(value)) : "–");
const bytes = (value) =>
  new Intl.NumberFormat("en-GB", { maximumFractionDigits: 1 }).format(
    value / 1048576,
  ) + " MiB";
const num = (value) => (Number.isFinite(value) ? String(value) : "–");
const button = (key, label) =>
  '<button type="button" class="secondary" data-check="' +
  key +
  '">' +
  esc(label) +
  "</button>";
// The fourth value marks a name the user chose, which no language rewords.
const option = (value, label, selected, mine = false) =>
  "<option" + (mine ? ' translate="no"' : "") + ' value="' +
  esc(value) +
  '"' +
  (value === selected ? " selected" : "") +
  ">" +
  esc(label) +
  "</option>";
const row = (label, value) =>
  '<div class="ops-row"><span>' +
  esc(label) +
  "</span><b>" +
  esc(value) +
  "</b></div>";
const panel = (heading, content, extra = "") =>
  '<section class="ops-panel"><div class="ops-heading"><h2>' +
  esc(heading) +
  "</h2>" +
  extra +
  "</div>" +
  content +
  "</section>";
const pageHead = (heading, lead, buttons) =>
  '<div class="page-head"><div><h1>' +
  esc(heading) +
  "</h1><p>" +
  esc(lead) +
  '</p></div><div class="actions">' +
  buttons +
  "</div></div>";
const badge = (label, tone = "ok") =>
  '<span class="ops-badge ' + tone + '">' + esc(label) + "</span>";

const outcomeLabel = (value) => ({
  Übernommen: "Accepted", Konflikt: "Conflict", Geklärt: "Resolved",
  Abgewiesen: "Rejected", Erfolgreich: "Successful", Fehlgeschlagen: "Failed", "Mit Hinweis": "Done with a note",
}[value] || value);

// The log finds a line by its number, written this way.
const lineNumber = (id) => "#" + id;
function integrity(check) {
  return (
    check.Chains
      .map((c) =>
        row(
          "Audit chain " + c.Lane,
          [c.OK ? "Intact" : "Broken", c.Entries + " entries", ...(c.First ? ["from entry " + lineNumber(c.First)] : [])].join(" · "),
        ),
      )
      .join("") + row("Verified at", when(check.At))
  );
}

const checkOutcomes = { intact: "Intact", broken: "Not intact", unfinished: "Not completed" };
// The checks of the audit log, the weekly ones and those somebody started: how the
// last one ended, then the newest four and, folded, those of the year before.
function auditChecks(checks) {
  if (!checks) return row("Integrity check", "Unknown");
  if (!checks.length) return row("Integrity check", "No check yet");
  const list = (part) => '<ul class="ops-checks">' + part.map((check) =>
    '<li><time datetime="' + esc(check.At) + '">' + esc(clockTime(check.At)) + "</time><span>" + (check.By ? own(check.By) : "Automatic") +
    '</span><b class="' + check.Outcome + '">' + checkOutcomes[check.Outcome] +
    (check.Outcome === "unfinished" ? "" : " · " + check.Chains.reduce((sum, chain) => sum + chain.Entries, 0) + " entries") + "</b></li>").join("") + "</ul>";
  return row("Integrity check", checkOutcomes[checks[0].Outcome] + " · " + when(checks[0].At)) +
    '<div class="ops-checked"><h3>Weekly checks</h3>' + list(checks.slice(0, 4)) +
    (checks.length > 4 ? "<details><summary>Earlier checks</summary>" + list(checks.slice(4)) + "</details>" : "") + "</div>";
}
// Where the audit log was altered, the notice opens the first line that does not
// match; there is none to open where lines are missing at the end, or where only a
// seal in the S3 storage tells it.
function alteredLog(checks, seals) {
  const { broken, altered } = auditLogState(checks, seals);
  if (!broken && !altered) return "";
  const lines = broken ? broken.Chains.map((chain) => chain.First).filter(Boolean) : [];
  const first = lines.length ? lineNumber(Math.min(...lines)) : "";
  return '<div class="ops-warning ops-altered"><strong>' + auditLogNotice({ broken, altered }) + "</strong>" +
    (first ? ' <button type="button" class="secondary" data-admin-route="Audit-Log" data-admin-search="' + first + '">Open entry ' + first + "</button>" : "") + "</div>";
}

// The seals of the log that the backup worker keeps in the S3 storage, where one is set up.
function logSeals(seals) {
  if (!seals) return "";
  // Right after a restore there may be none that counts until the next one is there.
  const says = seals.altered ? "Not intact · " + when(seals.altered)
    : seals.at ? "Intact · last on " + when(seals.at) + (seals.since ? " · since " + dat(today(new Date(seals.since))) : "") : "None yet";
  return row("Seals in the S3 storage", says);
}

// How the books came through the last update, figure by figure for the two newest years, and the check of every night
// (server/book_checks.go).
function bookChecks(answer) {
  if (!answer) return row("Check of the books", "Unknown");
  const { Last, Update, Failed } = answer, waits = (check) => check.Outcome === "different" && !check.DecidedAt;
  const lead = (caption, at, says, tone = "intact") =>
    '<div class="ops-row ops-lead"><span>' + esc(caption + " · " + clockTime(at)) + '</span><b class="' + tone + '">' + esc(says) + "</b></div>";
  const failed = Failed ? row("The figures could not be calculated", clockTime(Failed)) : "";
  if (!Update) return failed || row("Check of the books", "No check yet");
  const { Before: before, Now: now = [] } = Update.Figures, was = (b) => before?.find((x) => x.ID === b.ID);
  const line = (label, value) => '<div class="ops-row"><span>' + label + "</span><b>" + esc(value) + "</b></div>";
  const total = (books, figure) => books.reduce((sum, b) => sum + (b.Figures[figure] || 0), 0);
  const compared = ([b, figure]) => {
    const value = figureValue(figure, b.Figures[figure]), old = figureValue(figure, was(b)?.Figures[figure]);
    return line(figureLabel(b, figure), value === old ? value + " · same" : "before " + old + " · now " + value);
  };
  const newest = now.filter((b) => b.General).slice(0, 2);
  const figures = [...newest.map((b) => [b, "balance"]), ...newest.filter((b) => !b.Closed).map((b) => [b, "opening"])];
  const lines = before
    ? [["Bookings", "bookings"], ["Supporting documents", "receipts"]].map(([title, figure]) => line(title, "before " + total(before, figure) + " · now " + total(now, figure))).join("") +
      figures.map(compared).join("") +
      line("Audit log", Update.Differences.some((d) => d.Figure === "log") ? "does not go on where it ended" : "goes on without a gap")
    : "";
  const came = Update.DecidedAt ? ["Differences accepted by " + verbatim(Update.DecidedBy), "muted"]
    : Update.Outcome === "different" ? (waits(Last) ? ["Figures differ", "broken"] : ["Settled since then"])
      : Update.Comparison === "first" ? ["The first check, nothing to compare with yet", "muted"]
        : Update.Comparison === "entered" ? ["Not compared: something was entered right before", "muted"] : ["Books unchanged"];
  return '<div class="ops-books">' + lead("Last update", Update.At, ...came) + '<div class="ops-figures">' + lines + "</div>" +
    lead("Check of the sums every night", Last.At, ...(waits(Last) ? ["Figures differ", "broken"] : ["All years add up"])) + failed +
    '<div class="actions"><button type="button" class="secondary" data-act="bookFigures">Compare all figures</button><button type="button" class="secondary" data-act="checkBooks">Check now</button></div></div>';
}

export function mountAudit(host, { api, identity, search = "" }) {
  const root = document.createElement("div");
  root.className = "ops-admin";
  host.replaceChildren(root);
  const filters = {
    q: search,
    user: "",
    action: "",
    outcome: "",
    from: "",
    until: "",
    event: "",
    year: "",
  };
  const cursors = [""];
  const expanded = new Set();
  let years = [],
    events = [],
    items = [],
    more = false,
    proof = null,
    loaded = false,
    revision = 0;
  const isAdmin = identity?.role === "Admin";
  function render() {
    const extraCount = Object.entries(filters).filter(([key, value]) => key !== "q" && value).length;
    const filtersOpen = root.querySelector(".ops-extra-filters")?.open;
    root.innerHTML =
      pageHead(
        "Audit log",
        "Review financial postings, access changes and system events.",
        (isAdmin ? button("integrity", "Verify audit chains") : "") +
          button("csv", "Export CSV"),
      ) +
      '<form class="ops-filter"><label>Search<input name="q" maxlength="256" value="' +
      esc(filters.q) +
      '" placeholder="Action, object or event"></label>' +
      '<details class="ops-extra-filters"' + (filtersOpen ? " open" : "") +
      '><summary>More filters' + (extraCount ? " (" + extraCount + " active)" : "") +
      '</summary><div class="ops-extra-fields"><label>Action<input name="action" maxlength="256" value="' +
      esc(filters.action) +
      '"></label>' +
      '<label>User<input name="user" maxlength="512" value="' +
      esc(filters.user) +
      '"></label><label><span id="audit-outcome-label">Outcome</span><select name="outcome" aria-labelledby="audit-outcome-label">' +
      option("", "All outcomes", filters.outcome) +
      [
        "Übernommen",
        "Konflikt",
        "Geklärt",
        "Abgewiesen",
        "Erfolgreich",
        "Mit Hinweis",
        "Fehlgeschlagen",
      ]
        .map((value) => option(value, outcomeLabel(value), filters.outcome))
        .join("") +
      "</select></label>" +
      '<label>Fiscal year<select name="auditYear">' +
      option("", "All fiscal years", filters.year) +
      years.map((y) => option(y.ID, y.Name, filters.year, true)).join("") +
      "</select></label>" +
      '<label>Workspace<select name="event">' +
      eventOptions(filters.year, filters.event) +
      "</select></label>" +
      '<label>From<input type="date" name="from" value="' +
      esc(filters.from) +
      '"></label>' +
      '<label>Through<input type="date" name="until" value="' +
      esc(filters.until) +
      '"></label></div></details>' +
      '<div class="actions"><button>Filter</button>' +
      button("clear", "Reset") +
      "</div></form>" +
      '<p class="ops-notice" role="status"></p>' +
      (proof
        ? panel("Integrity check", integrity(proof))
        : "") +
      panel(
        "Audit entries",
        !loaded
          ? '<p class="ops-empty">Loading audit entries…</p>'
          : !items.length
            ? '<p class="ops-empty">No entries match these filters.</p>'
            : '<div class="list"><table><thead><tr><th>Server time</th><th>Action</th><th>Performed by</th><th>Workspace</th></tr></thead><tbody>' +
              items
                .map(
                  (e) =>
                    "<tr" +
                    (expanded.has(e.ID) ? ' class="ops-selected"' : "") +
                    "><td>" +
                    esc(when(e.At)) +
                    '</td><td><button type="button" class="ops-record" data-entry="' +
                    e.ID +
                    '" aria-expanded="' +
                    expanded.has(e.ID) +
                    '" aria-controls="audit-detail-' +
                    e.ID +
                    '">' +
                    esc(e.Action) +
                    "</button></td><td>" +
                    own(e.User) +
                    "</td><td>" +
                    (e.Event ? own(e.Event) : "Installation") +
                    '</td></tr><tr class="ops-detail" id="audit-detail-' +
                    e.ID +
                    '"' +
                    (expanded.has(e.ID) ? "" : " hidden") +
                    '><td colspan="4">' +
                    (expanded.has(e.ID) ? details(e) : "") +
                    "</td></tr>",
                )
                .join("") +
              "</tbody></table></div>" +
              '<div class="ops-pages"><span>Page ' +
              cursors.length +
              " · " +
              items.length +
              ' entries</span><div class="actions">' +
              (cursors.length > 1 ? button("prev", "Newer") : "") +
              (more ? button("next", "Older") : "") +
              "</div></div>",
      );
  }
  function eventOptions(year, value) {
    return (
      option("", "All workspaces", value) +
      events
        .filter((e) => !year || e.Year === year)
        .map((e) => option(e.ID, e.Name, value, !appNamed(e)))
        .join("")
    );
  }
  function changeTable(changes) {
    if (!changes || !Object.keys(changes).length) return "";
    const value = (v) => {
      if (v === null) return "—";
      if (v === "***REDACTED***") return "Withheld";
      // A stored value is shown as it was stored, in either language.
      return own(typeof v === "string" ? v : JSON.stringify(v));
    };
    const fields = Object.entries(changes).sort(([a], [b]) => a.localeCompare(b));
    return '<div class="list"><table><caption>Field changes</caption><thead><tr><th scope="col">Field</th><th scope="col">Before</th><th scope="col">After</th></tr></thead><tbody>' +
      fields.map(([key, change]) => '<tr><th scope="row">' + esc(key) + "</th><td>" +
        value(change.old_value) + "</td><td>" + value(change.new_value) + "</td></tr>").join("") + "</tbody></table></div>";
  }
  function details(e) {
    const cols = [
      ["Action", e.Action],
      ["User", verbatim(e.User)],
      ["Entity type", e.EntityType],
      ["Reference", verbatim(e.Subject)],
      ["Workspace", e.Event ? verbatim(e.Event) : "Installation"],
      ["Fiscal year", verbatim(e.Year)],
      ["Source", e.Source],
      ["Received by server", when(e.At)],
      ["Entered locally", e.LocalTime ? when(e.LocalTime) : ""],
      ["Outcome", outcomeLabel(e.Outcome)],
      ["Previous revision", e.Base],
      ["New revision", e.Revision],
      ["Previous amount", e.PreviousCents != null ? eur(e.PreviousCents) : ""],
      ["New amount", e.Cents != null ? eur(e.Cents) : ""],
      ["Source account", verbatim(e.Origin)],
      ["Destination account", verbatim(e.Destination)],
      ["Reason", verbatim(e.Reason)],
    ];
    return panel(
      "Event " + e.ID,
      cols
        .filter(([, v]) => v != null && v !== "")
        .map(([k, v]) => row(k, v))
        .join("") + changeTable(e.Changes) +
        (isAdmin && e.HasDecision ? decisionControl(e.ID) : ""),
    );
  }
  const query = () =>
    new URLSearchParams(Object.entries(filters).filter(([, v]) => v));
  async function fetchPage(candidate = cursors.slice()) {
    const token = ++revision,
      params = query();
    if (candidate.at(-1)) params.set("before", candidate.at(-1));
    const reply = await api("admin/audit?" + params);
    if (token !== revision) return;
    cursors.splice(0, cursors.length, ...candidate);
    items = reply.rows;
    more = reply.more;
    loaded = true;
    expanded.clear();
    const match = items.find((e) => "#" + e.ID === filters.q);
    if (match) expanded.add(match.ID);
    render();
  }
  async function run(fn) {
    try {
      await fn();
    } catch (err) {
      const msg = root.querySelector(".ops-notice");
      if (msg) msg.textContent = err.message || "Audit log unavailable.";
    }
  }
  root.addEventListener("change", (e) => {
    if (e.target.name === "auditYear")
      root.querySelector('[name="event"]').innerHTML = eventOptions(
        e.target.value,
        "",
      );
  });
  root.addEventListener("submit", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const { auditYear, ...fields } = Object.fromEntries(new FormData(e.target));
    Object.assign(filters, fields, { year: auditYear });
    run(() => fetchPage([""]));
  });
  root.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b || b.type === "submit") return;
    e.stopPropagation();
    if (b.dataset.entry) {
      const id = Number(b.dataset.entry);
      const entryRow = b.closest("tr");
      const detailRow = entryRow.nextElementSibling;
      const opening = detailRow.hidden;
      if (opening) {
        expanded.add(id);
        if (!detailRow.cells[0].hasChildNodes())
          detailRow.cells[0].innerHTML = details(
            items.find((item) => item.ID === id),
          );
      } else {
        expanded.delete(id);
        detailRow.cells[0].replaceChildren();
      }
      detailRow.hidden = !opening;
      entryRow.classList.toggle("ops-selected", opening);
      b.setAttribute("aria-expanded", String(opening));
      return;
    }
    run(async () => {
      if (b.dataset.decision) return toggleDecision(b, api);
      switch (b.dataset.check) {
        case "clear":
          for (const k of Object.keys(filters)) filters[k] = "";
          return fetchPage([""]);
        case "prev":
          return fetchPage(cursors.slice(0, -1));
        case "next":
          return fetchPage([...cursors, String(items.at(-1).ID)]);
        case "integrity":
          proof = await api("admin/audit/integrity", {});
          render();
          return;
        case "csv": {
          const { csv } = await api("admin/audit/export?" + query(), {});
          download(new Blob([csv], { type: "text/csv;charset=utf-8" }), "bonfire-audit.csv");
          return;
        }
        default:
          return;
      }
    });
  });
  render();
  run(async () => {
    [years, events] = await Promise.all([api("years"), api("events")]);
    await fetchPage();
  });
}

function backupStatus(answer, target) {
  const health = answer?.[target];
  if (!health) return "Unknown";
  switch (backupState(answer, target)) {
    case "failed": {
      const test = target === "probe" && answer.tests?.[failedTests(answer)[0]];
      return "Failed · " + when(test ? test.failed : health.lastAttempt);
    }
    case "overdue":
      return "Overdue · last success " + when(health.lastSuccess);
    case "warning":
      return "Done with a note · " + when(health.lastAttempt);
  }
  if (target !== "probe" && !health.enabled)
    return health.lastSuccess
      ? "Schedule off · last success " + when(health.lastSuccess)
      : "Schedule disabled";
  if (health.lastSuccess) return "Successful · " + when(health.lastSuccess);
  return "No successful check recorded";
}

export function mountStatus(host, { api }) {
  const root = document.createElement("div");
  root.className = "ops-admin";
  host.replaceChildren(root);
  const intro = pageHead(
    "System status",
    "Service health and results of the latest checks.",
    button("refresh", "Refresh"),
  );
  let generation = 0;
  async function refresh() {
    const token = ++generation;
    root.innerHTML =
      intro + '<p role="status">Loading system status…</p>';
    try {
      const [s, backup, log, failures, books] = await Promise.all([
        api("admin/status"),
        api("admin/backup").catch(() => null),
        api("admin/audit/integrity").catch(() => null),
        api("admin/audit?outcome=Fehlgeschlagen").catch(() => null),
        api("book-checks").catch(() => null),
      ]);
      if (token !== generation) return;
      const hours = Math.floor(
        (Date.parse(s.at) - Date.parse(s.started)) / 3600000,
      );
      const uptime =
        hours < 1
          ? "Less than an hour"
          : Math.floor(hours / 24) + " days, " + (hours % 24) + " hours";
      const links =
        '<div class="actions"><button type="button" class="secondary" data-admin-route="Backup">Open backups</button>' +
        '<button type="button" class="secondary" data-admin-route="Audit-Log">Open audit log</button></div>';
      const states = ["local", "s3", "probe"].map((target) => backupState(backup, target));
      const failed = states.includes("failed");
      const noted = states.includes("warning");
      const warning = failed
        ? '<div class="ops-warning"><strong>Backup or restore test failed.</strong> <button type="button" class="secondary" data-admin-route="Audit-Log" data-admin-search="Backup">View backup events</button></div>'
        : noted
          ? '<div class="ops-warning"><strong>A backup job ended with a note.</strong> <button type="button" class="secondary" data-admin-route="Backup">Open backups</button></div>'
          : "";
      const notices = backupNotices(backup).map((text) => '<div class="ops-warning"><strong>' + text + "</strong></div>").join("");
      root.innerHTML =
        intro +
        alteredLog(log?.checks, backup?.logSeals) +
        notices +
        warning +
        '<div class="ops-pair">' +
        panel(
          "Application",
          row("Operating mode", s.offline ? "Device mode" : "Online") +
            row("Uptime", uptime) +
            row("Server release", s.release || "Local build") +
            row("Page release", pageRelease || "Local build") +
            row("Server build", s.build) +
            row("Go runtime", s.runtime) +
            row(
              "Free application disk space",
              s.appDisk
                ? bytes(s.appDisk.free) + " of " + bytes(s.appDisk.total)
                : "Measurement unavailable",
            ) +
            row(
              "Failed HTTP requests since startup",
              num(s.failedRequests),
            ),
          badge("Reachable"),
        ) +
        panel(
          "PostgreSQL",
          row("Version", s.postgres) +
            row("Schema", "Migration " + s.schema) +
            row("Database size", bytes(s.databaseBytes)) +
            row(
              "Application pool connections",
              s.usedConnections +
                " active / " +
                s.openConnections +
                " open / " +
                s.maxConnections +
                " maximum",
            ) +
            row("Active sessions", num(s.sessions)),
          badge("Ready"),
        ) +
        "</div>" +
        panel(
          "Operational checks",
          bookChecks(books) +
            row("Local backup", backupStatus(backup, "local")) +
            row("S3 backup", backupStatus(backup, "s3")) +
            row("Restore test", backupStatus(backup, "probe")) +
            auditChecks(log?.checks) +
            logSeals(backup?.logSeals) +
            row("Unresolved financial conflicts", num(s.conflicts)) +
            links,
        ) +
        (!failures ? panel("Recent failed jobs", "<p>The failed jobs could not be read. Refresh to try again.</p>") : "") +
        (failures?.rows.length
          ? panel(
              "Recent failed jobs",
              failures.rows
                .slice(0, 5)
                .map(
                  (e) =>
                    '<div class="ops-row"><span>' +
                    esc(when(e.At)) +
                    '</span><button type="button" class="ops-record" data-admin-route="Audit-Log" data-admin-search="#' +
                    e.ID +
                    '">' +
                    esc(e.Action + " · " + verbatim(e.Subject)) +
                    "</button></div>",
                )
                .join(""),
            )
          : "");
    } catch (err) {
      if (token === generation)
        root.innerHTML =
          intro +
          '<p role="alert">' +
          esc(err.message || "Could not load system status.") +
          "</p>";
    }
  }
  root.addEventListener("click", (e) => {
    if (e.target.closest('[data-check="refresh"]')) {
      e.stopPropagation();
      refresh();
    }
  });
  refresh();
}
