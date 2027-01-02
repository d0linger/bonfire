import { checkTimes, cronGiven, timesFields, timesOf, timesText, weekdayOf } from "./backup-times.js";
import { showLosses } from "./restore-losses.js";
import { answerOf, backupNotices, clockTime, dat, dayAndTime, esc, failedTests, interfaceLanguage, own, reach, refusal, today, translatedIn, verbatim } from "./shared.js";

const stamp = (time) => (time ? clockTime(time) : "No runs yet");
const clock = (time) => clockTime(time).slice(-5);
const todayAt = (time) => (today(new Date(time)) === today() ? "today, " + clock(time) : clockTime(time));
// Written as in German in either language, like the amounts.
const figure = (n) => n.toLocaleString("de-AT", { maximumFractionDigits: 1 });
const size = (bytes) =>
  bytes >= 1073741824
    ? figure(bytes / 1073741824) + " GB"
    : bytes >= 1048576
      ? figure(bytes / 1048576) + " MB"
      : Math.ceil(bytes / 1024) + " kB";
const retries = 3;
// The copy of the key is hashed here, so the key itself never leaves the browser.
async function copyPrint(file) {
  if (file.size !== 32) throw Error("A backup key has exactly 32 bytes. This file is not a copy of one.");
  if (!crypto.subtle) throw Error("This check needs a secure connection (https).");
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
const names = {
  local: "Local volume",
  s3: "S3 storage",
  probe: "Restore test",
  upload: "Uploaded file",
};
const actions = {
  backup: "Backup",
  probe: "Restore test",
  promote: "Restore",
  restore: "Restore from the host",
  test: "S3 connection test",
};
const button = (act, label, primary = false) =>
  '<button type="button" data-backup="' +
  act +
  '" class="' +
  (primary ? "primary" : "secondary") +
  '">' +
  label +
  "</button>";
const note = (t) => '<p class="muted">' + esc(t) + "</p>";
const heldBy = ({ Years, Entries, Originals }) =>
  (Years === 1 ? "1 fiscal year" : Years + " fiscal years") + " · " + (Entries === 1 ? "1 entry" : Entries + " entries") + " · " +
  (Originals === 1 ? "1 issued original" : Originals + " issued originals");
const notices = (state) => backupNotices(state).map((text) => '<div class="ops-warning"><strong>' + text + "</strong></div>").join("");
function badge(text, warn = false) {
  return (
    '<span class="bk-badge' +
    (warn ? " bk-warn" : "") +
    '">' +
    esc(text) +
    "</span>"
  );
}
function heading(text, side = "") {
  return '<div class="bk-heading"><h2>' + text + "</h2>" + side + "</div>";
}
function stateText(h) {
  return h?.outcome === "failed"
    ? "Failed"
    : h?.outcome === "warning"
      ? "Done with a note"
      : h?.outcome === "running"
        ? "Running"
        : h?.due
          ? "Due"
          : h?.lastSuccess
            ? "Successful"
            : h?.enabled
              ? "Scheduled"
              : "Manual";
}

// What the last archive holds and what came since, where the worker follows it.
function sinceThen(h, cfg) {
  if (!cfg?.bookings || h?.outcome !== "ok" || h.due || !h.next) return stateText(h);
  return h.new ? "Newer entries will be saved at " + clock(h.next) : "Nothing new since then";
}
function plan(cfg) {
  const schedule = cfg.bookings
    ? "<dt>Schedule</dt><dd>15 minutes after the last booking,<br>after 2 hours at the latest</dd><dt>Without new bookings</dt><dd>Once a week</dd>"
    : "<dt>Schedule</dt><dd>" + (cfg.cron ? timesText(cfg.cron) : "Manual") + "</dd>";
  const kept = cfg.steps ? "Daily for 14 days<br>Monthly for 13 months<br>Yearly for 8 years" : cfg.days ? esc(cfg.days + " days") : "Unlimited";
  return schedule + "<dt>Retention</dt><dd>" + kept + "</dd>";
}
const pick = (label, name, value, options) =>
  "<label>" + label + '<select name="' + name + '">' +
  options.map(([v, text]) => '<option value="' + v + '"' + (v === value ? " selected" : "") + ">" + text + "</option>").join("") +
  "</select></label>";
// Which backup the scheduled restore test takes, as the worker takes them in turn.
const testNote = (turn = ["local"]) =>
  turn.length > 1 ? "The tests take turns: once the newest local backup, once the newest one in S3 storage. That one is downloaded for its test."
  : turn[0] === "s3" ? "The test downloads the newest backup from S3 storage and restores it."
  : "The test restores the newest local backup.";
// The form of one schedule. A part named "field:value" belongs to that choice.
function scheduleForm(k, cfg, off, turn) {
  const when = cfg.bookings ? "bookings" : !cfg.cron ? "hand" : timesOf(cfg.cron) ? "times" : "formula", probe = k === "probe";
  return (
    '<form data-bk-form="schedule"><input type="hidden" name="target" value="' + k + '"><fieldset' + (off ? " disabled" : "") + '><div class="bk-pair"><div>' +
    pick(probe ? "Test a restore" : "Back up", "when", when, [
      ...(probe ? [] : [["bookings", "After new bookings"]]), ["times", "At fixed times"], ["formula", "By a cron expression"], ["hand", "By hand only"],
    ]) +
    (probe ? "" : '<p class="muted" data-part="when:bookings">15 minutes after the last booking or other change, after 2 hours at the latest. Without anything new once a week, on Sunday at 03:00.</p>') +
    timesFields(cfg.bookings ? "" : cfg.cron || "") +
    (probe ? note(testNote(turn)) + "</div>"
      : "</div><div>" + pick("Keep", "keep", cfg.steps ? "steps" : "days", [["steps", "In steps"], ["days", "For a number of days"]]) +
        '<p class="muted" data-part="keep:steps">Every backup of the last 24 hours, then one for each of 14 days, 13 months and 8 years. The next backup deletes the others.</p>' +
        '<label data-part="keep:days">Retention in days (0 = unlimited)<input type="number" name="days" min="0" max="3650" required value="' + (cfg.days ?? 30) + '"></label></div>') +
    "</div><button>Save schedule</button></fieldset></form>"
  );
}
// Shows what belongs to the choices made, and leaves the rest out of the form.
function arrange(form) {
  for (const part of form.querySelectorAll("[data-part]")) {
    const [name, value] = part.dataset.part.split(":");
    part.hidden = form.elements[name].value !== value;
    for (const input of part.querySelectorAll("input")) input.disabled = part.hidden;
  }
  checkTimes(form, translatedIn(interfaceLanguage(), "Choose at least one day."));
}
function nextRun(h, cfg) {
  if (!h?.next) return note("Next run: None scheduled");
  if (cfg.bookings && !h.new) return note("Next run: 15 minutes after the next booking, otherwise " + stamp(h.next));
  const [day, time] = dayAndTime(h.next);
  return '<p class="muted"><span>Next run:</span> <span>' + weekdayOf(today(new Date(h.next))) + "</span>, <span>" + day + "</span>, <span>" + esc("at " + time) + "</span></p>";
}

function keyCopyPanel(copy) {
  if (!copy) return "";
  return (
    "<section>" +
    heading(
      "Your copy of the key",
      badge(copy.at ? (copy.due ? "Check due" : "Fits") : "Not checked yet", copy.due),
    ) +
    (copy.at
      ? "<p>Last checked " + esc(stamp(copy.at)) + " · " + own(copy.actor) + "</p>" +
        (copy.due ? "" : note("Next reminder: " + dat(today(new Date(copy.next)))))
      : "<p>Without this copy nobody can open the backups once this host is lost.</p>") +
    note("The check runs in your browser. Only a checksum is sent, never the key.") +
    button("keycopy", "Check copy") +
    "</section>"
  );
}
function historyPanel(recent) {
  return (
    "<section>" +
    heading("Job history") +
    (recent?.length
      ? '<div class="list card-list"><table><thead><tr><th>Time</th><th>Job</th><th>Result</th><th>Run by</th></tr></thead><tbody>' +
        recent
          .map(
            (j) =>
              '<tr><th scope="row">' +
              esc(clockTime(j.at, true)) +
              '</th><td data-label="Job">' +
              esc(actions[j.action] || j.action) +
              "<small>" +
              esc(names[j.target]) +
              (j.retry ? " · Automatic repeat " + j.retry + " of " + retries : "") +
              '</small></td><td class="card-wide" data-label="Result">' +
              badge(
                stateText({
                  outcome: j.outcome,
                  lastSuccess: j.outcome === "ok",
                }),
                j.outcome !== "ok",
              ) +
              (j.message === j.name ? "" : '<small class="' + (/\s/.test(j.message) ? "bk-message" : "bk-name") + '">' + esc(j.message) + "</small>") +
              (j.name ? '<small class="bk-name">' + own(j.name) + "</small>" : "") +
              '</td><td data-label="Run by"><span class="bk-name">' +
              own(j.actor) +
              "</span></td></tr>",
          )
          .join("") +
        "</tbody></table></div>"
      : note("No jobs have run yet.")) +
    "</section>"
  );
}

// What reading the last upload that arrived back came to, as the worker words it.
const uploads = {
  same: "Size and checksum match",
  size: "The size matches, the storage gives no checksum to compare",
  unread: "Could not be checked",
};
// The restore tests of each target, with its last one that passed.
function testsTile({ probe, tests = {}, testTurn = ["local"], s3Configured }) {
  const next = probe?.next && dat(today(new Date(probe.next))), failed = failedTests({ tests, testTurn }).length;
  const rows = [["local", "Local"], ...(s3Configured ? [["s3", "S3"]] : [])].map(([k, label]) => {
    const test = tests[k] || {};
    return "<dt>" + label + "</dt><dd><strong>" + esc(test.passed ? stamp(test.passed) : "Not tested yet") + "</strong>" +
      (test.failed ? '<span class="bk-late">' + esc("Failed · " + stamp(test.failed)) + "</span>" : "") + "</dd>";
  });
  return "<div><small>Restore tested</small><dl>" + rows.join("") + "</dl><span>" +
    esc(probe?.outcome === "running" ? "Running"
      // An uploaded file or a test that was interrupted says nothing about a target.
      : probe?.outcome === "failed" && !failed || probe?.outcome === "warning" ? stateText(probe) + " · " + stamp(probe.lastAttempt)
        : !next ? "Next test: None scheduled"
          : testTurn[0] === "s3" ? "Next test: S3, " + next : "Next test: Local, " + next) +
    "</span></div>";
}

export async function mountBackup(host, { api }) {
  let state,
    tab = "files",
    timer,
    dialog,
    selected,
    uploaded,
    notice = "";
  // While a dialog's request runs, its other buttons wait and Escape and Back
  // leave it open, as the user dialog does while it saves, so no second
  // request starts in it and nothing replaces it. Close stays the deliberate
  // way out, also from a request that stalls; an error that arrives after it
  // shows on the page.
  const pending = new WeakMap();
  function hold(owner, step) {
    const count = (pending.get(owner) || 0) + step;
    pending.set(owner, count);
    for (const b of owner.querySelectorAll('button:not([data-backup="cancel"])'))
      b.disabled = count > 0;
  }
  host.classList.add("bk");
  function message(value, unread = false) {
    notice = value;
    outage = unread ? value : "";
    const text = host.querySelector("[role=status]");
    if (text) text.textContent = value;
  }
  function tabButton(id, label) {
    return (
      '<button type="button" data-backup-tab="' +
      id +
      '" aria-current="' +
      (tab === id ? "page" : "false") +
      '">' +
      label +
      "</button>"
    );
  }
  function stats() {
    return (
      '<div class="bk-stats">' +
      [
        ["local", "Last local backup"],
        ["s3", "Last S3 backup"],
      ]
        .map(([k, label]) => {
          // An archive says to the minute what it holds since this is recorded.
          const saved = k === "local" && state.local?.saved;
          return (
            "<div><small>" +
            (saved ? "Everything is saved up to" : label) +
            "</small><strong>" +
            esc(
              k === "s3" && !state.s3Configured
                ? "Not configured"
                : saved ? todayAt(saved.at) : stamp(state[k]?.lastSuccess),
            ) +
            "</strong><span>" +
            esc(sinceThen(state[k], state.schedules[k])) +
            "</span></div>"
          );
        })
        .join("") +
      testsTile(state) +
      "</div>"
    );
  }
  function targetPanel(k) {
    const cfg = state.schedules[k] || {};
    return (
      "<section>" +
      heading(
        names[k],
        badge(
          k === "s3" && !state.s3Configured
            ? "Not configured"
            : stateText(state[k]),
          ["failed", "warning"].includes(state[k]?.outcome),
        ),
      ) +
      "<dl>" +
      plan(cfg) +
      (state[k]?.retryAt ? "<dt>Next attempt</dt><dd>" + esc(stamp(state[k].retryAt)) + "</dd>" : "") +
      (k === "local" && state.space ? "<dt>Free space</dt><dd>" + size(state.space.free) + "</dd>" : "") +
      (k === "s3" && uploads[state.s3?.upload] ? "<dt>Last uploaded</dt><dd>" + esc(stamp(state.s3.lastSuccess)) + "<br>" + uploads[state.s3.upload] + "</dd>" : "") +
      "</dl></section>"
    );
  }
  function files() {
    return (
      '<div class="bk-pair">' +
      targetPanel("local") +
      targetPanel("s3") +
      "</div>" + keyCopyPanel(state.keyCopy) + "<section>" +
      heading("Backup files") +
      (state.s3Error ? note(state.s3Error) : "") +
      (state.files.length
        ? '<div class="list card-list"><table><thead><tr><th>File</th><th>Destination</th><th>Size</th><th>Actions</th></tr></thead><tbody>' +
          state.files
            .map(
              (f, i) =>
                '<tr><th scope="row"><b class="bk-name">' +
                own(f.name) +
                "</b><small>" +
                esc(stamp(f.at)) +
                '</small></th><td data-label="Destination">' +
                esc(names[f.target]) +
                '</td><td data-label="Size">' +
                size(f.bytes) +
                '</td><td class="card-actions"><div class="bk-actions"><a href="/api/admin/backup/file?target=' +
                encodeURIComponent(f.target) +
                "&amp;name=" +
                encodeURIComponent(f.name) +
                '" download>Download</a><button type="button" data-bk-file="' +
                i +
                '" class="secondary">Test restore</button></div></td></tr>',
            )
            .join("") +
          "</tbody></table></div>"
        : note("No backup files yet.")) +
      "</section>"
    );
  }
  function schedules() {
    return (
      "<p>Time zone " +
      esc(state.timezone) +
      "</p>" +
      ["local", "s3", "probe"]
        .map((k) => {
          const cfg = state.schedules[k] || {},
            disabled = k === "s3" && !state.s3Configured;
          return (
            "<section>" +
            heading(names[k]) +
            (disabled
              ? note(
                  "Configure the S3 endpoint, bucket and credentials in your deployment.",
                )
              : "") +
            scheduleForm(k, cfg, disabled, state.testTurn) +
            nextRun(state[k], cfg) +
            "</section>"
          );
        })
        .join("")
    );
  }
  function render() {
    host.innerHTML =
      '<div class="page-head"><div><h1>Backup</h1><p>Back up and restore the entire installation.</p></div><div class="bk-actions">' +
      button("restore", "Restore") +
      button("new", "Back up now", true) +
      "</div></div>" + notices(state) + '<div class="tabs">' +
      tabButton("files", "Backups") +
      tabButton("schedule", "Schedules and destinations") +
      tabButton("jobs", "Restore tests and history") +
      '</div><p role="status" aria-live="polite">' +
      esc(notice || (state.active ? "Job in progress…" : "")) +
      "</p>" +
      stats() +
      (tab === "files"
        ? files()
        : tab === "schedule"
          ? schedules()
          : historyPanel(state.recent)) +
      '<div class="bk-actions">' +
      (tab === "schedule" && state.s3Configured ? button("test", "Test S3 connection") : "") +
      button("refresh", "Refresh") +
      "</div>";
    host.querySelectorAll('[data-bk-form="schedule"]').forEach(arrange);
  }
  let scheduleDirty = false, refreshRevision = 0, outage = "";
  host.addEventListener("input", (e) => {
    const form = e.target.closest('[data-bk-form="schedule"]');
    if (!form) return;
    scheduleDirty = true;
    arrange(form);
  });
  // A failed reading leaves what a failed save or start said where it is.
  const reread = (poll = false) => refresh(poll).catch((e) => ["", "Job accepted.", "Schedule saved.", outage].includes(notice) && message(e.message, true));
  async function refresh(poll = false) {
    clearTimeout(timer);
    const revision = ++refreshRevision, again = (wait) => (timer = setTimeout(() => host.isConnected && reread(true), wait));
    const latest = await api("admin/backup?files=all").catch((error) => {
      if (state && revision === refreshRevision && !(error.status < 500)) again(5000); // until the server answers
      if (revision === refreshRevision) throw error; // a later reading gives its own answer
    });
    if (!host.isConnected || revision !== refreshRevision) return;
    // The server answers again: its last failed answer is no longer news.
    if (outage && notice === outage) message("");
    const editing = poll && (dialog?.open || scheduleDirty);
    if (!editing) {
      state = latest;
      render();
    }
    if (editing || latest.active || latest.restorePending) again(latest.restorePending ? 5000 : 1500);
  }
  function open(title, body) {
    dialog?.close();
    dialog = document.createElement("dialog");
    dialog.className = "bk-dialog";
    dialog.setAttribute("aria-labelledby", "backup-dialog-title");
    dialog.innerHTML =
      '<div class="bk-heading"><h2 id="backup-dialog-title">' +
      title +
      "</h2>" +
      button("cancel", "Close") +
      "</div>" +
      body +
      '<p role="alert"></p>';
    host.append(dialog);
    const current = dialog;
    current.addEventListener("close", () => current.remove(), { once: true });
    current.addEventListener("cancel", (e) => {
      if (pending.get(current)) e.preventDefault();
    });
    dialog.showModal();
  }
  function restoreDialog() {
    const choices = [...(uploaded ? [uploaded] : []), ...state.files];
    const receipt = state.receipt;
    const index = choices.findIndex(
      (f) => f.name === selected?.name && f.target === selected?.target,
    );
    const options = choices
      .map(
        (f, i) =>
          '<option value="' +
          i +
          '" ' +
          (i === index ? "selected" : "") +
          ">" +
          esc(names[f.target] + " · " + verbatim(f.name)) +
          "</option>",
      )
      .join("");
    open(
      "Test a restore",
      "<p>The test restores the entire archive into a separate database.</p>" +
        (options
          ? '<form data-bk-form="probe"><label>Backup file<select name="file">' +
            options +
            "</select></label><button>Start restore test</button></form>"
          : "") +
        '<form data-bk-form="upload"><label>Encrypted archive from this computer<input type="file" required name="archive" accept=".enc"></label><button class="secondary">Upload for verification</button></form>' +
        (receipt
          ? "<h3>Successful restore test</h3><p>" +
            esc(names[receipt.Target]) + " · " + own(receipt.Name) +
            "</p><p>" +
            esc(stamp(receipt.At) + " · " + heldBy(receipt.Manifest)) +
            "</p>" +
            (receipt.Manifest.Installation &&
            Date.now() - Date.parse(receipt.At) < 3600000
              ? button("confirm", "Prepare restore")
              : "")
          : ""),
    );
  }
  async function post(body) {
    await api("admin/backup", body);
    dialog?.close();
    notice = "Job accepted.";
    await reread();
  }
  host.onclick = async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    try {
      if (b.dataset.backupTab) {
        scheduleDirty = false;
        tab = b.dataset.backupTab;
        render();
        return;
      }
      if (b.dataset.bkFile !== undefined) {
        selected = state.files[Number(b.dataset.bkFile)];
        restoreDialog();
        return;
      }
      switch (b.dataset.backup) {
        case "cancel":
          dialog?.close();
          return;
        case "refresh":
          notice = "";
          return void (await reread());
        case "restore":
          restoreDialog();
          return;
        case "keycopy":
          open(
            "Check your copy of the key",
            '<p>Choose the copy you keep apart from this host. BONFIRE compares it with the key in use.</p><form data-bk-form="keycopy"><label>Copy of the key<input type="file" required name="copy"></label><button>Check copy</button></form>',
          );
          return;
        case "test":
          await post({ action: "test", target: "s3" });
          return;
        case "new":
          open(
            "Create backup",
            '<p>The encrypted backup includes all fiscal years, receipts and settings.</p><form data-bk-form="backup"><label>Destination<select name="target"><option value="local">Local volume</option>' +
              (state.s3Configured
                ? '<option value="s3">S3 storage</option>'
                : "") +
              "</select></label><button>Back up now</button></form>",
          );
          return;
        case "confirm":
          open(
            "Replace the active database",
            "<p><b>Restore to this BONFIRE installation.</b> Restoring replaces changes made after this backup. The previous database is retained for recovery. Everyone will be signed out.</p><p>" +
              own(state.receipt.Name) +
              " · " +
              esc(stamp(state.receipt.Manifest.Created)) +
              '</p><section class="bk-lost"></section><form data-bk-form="promote"><label>Current password<input name="password" type="password" autocomplete="current-password" required></label><label>Authenticator or recovery code (if enabled)<input name="otp" autocomplete="one-time-code"></label><label>Type RESTORE to confirm<input name="confirmation" autocomplete="off" required pattern="RESTORE"></label><button>Restore database</button></form>',
          );
          showLosses(dialog.querySelector(".bk-lost"), api, state.receipt);
          return;
      }
    } catch (err) {
      message(err.message);
    }
  };
  host.onsubmit = async (e) => {
    const f = e.target.closest("[data-bk-form]");
    if (!f) return;
    e.preventDefault();
    e.stopPropagation();
    const v = Object.fromEntries(new FormData(f));
    const owner = f.closest("dialog");
    const submitter = e.submitter;
    if (owner) hold(owner, 1);
    else if (submitter) submitter.disabled = true;
    try {
      switch (f.dataset.bkForm) {
        case "schedule":
          await api("admin/backup", {
            action: "schedule",
            target: v.target,
            cron: cronGiven(new FormData(f)),
            days: Number(v.days || 0),
            bookings: v.when === "bookings",
            steps: v.keep === "steps",
          });
          scheduleDirty = false;
          notice = "Schedule saved.";
          await reread();
          break;
        case "backup":
          await post({ action: "backup", target: v.target });
          break;
        case "keycopy":
          await api("admin/backup", { action: "keycopy", copy: await copyPrint(v.copy) });
          if (owner === dialog) owner.close();
          message("Your copy is the key in use.");
          // As a poll, which leaves a dialog opened meanwhile alone.
          await reread(true);
          break;
        case "probe": {
          const file = [...(uploaded ? [uploaded] : []), ...state.files][
            Number(v.file)
          ];
          await post({ action: "probe", target: file.target, name: file.name });
          break;
        }
        case "upload": {
          const res = await reach("/api/admin/backup/upload", {
            method: "POST",
            body: v.archive,
          }, true);
          if (!res.ok) throw Error(await refusal(res, true));
          const out = await answerOf(res, true);
          uploaded = { target: "upload", name: out.name };
          if (dialog !== owner || !owner?.open || !host.isConnected) break;
          selected = uploaded;
          restoreDialog();
          break;
        }
        case "promote":
          await post({
            action: "promote",
            target: state.receipt.Target,
            name: state.receipt.Name,
            ...v,
          });
          break;
      }
    } catch (err) {
      if (owner && owner === dialog && owner.open) {
        // Submitted from higher up a scrolled dialog, the error scrolls into view.
        const alert = owner.querySelector("[role=alert]");
        alert.textContent = err.message;
        alert.scrollIntoView({ block: "nearest" });
      } else message(err.message);
    } finally {
      if (owner) hold(owner, -1);
      else if (submitter) submitter.disabled = false;
    }
  };
  host.innerHTML =
    "<h1>Backup</h1><p>Loading backup status…</p>";
  try {
    await refresh();
  } catch (err) {
    host.innerHTML =
      '<h1>Backup</h1><p role="status">' +
      esc(err.message) +
      "</p>" +
      button("refresh", "Retry");
  }
}
