// The offline capture screens: preparing a device, a prepared device's own
// workspace and its local profiles, and the device's own buttons. Offline
// entry is switched off (offlineEnabled in app.js), so none of this is shown.
// It is kept in this one module so that offline entry can be switched on
// again once it has a specification. The device's encrypted local copy is
// store.js. The device sync, the local saves and the handlers of these
// screens' forms stay in app.js, in code online entry shares, each behind
// offlineEnabled.
//
// app.js hands in its form helpers and its state through `ui`, the state as
// getters, since a module cannot read another module's variables as they
// change.
import { esc, icon, moduleList, titleOf, sectionOf, route, tabs, eventTabs, overview, bookings, ledger, namedText, keepsBooks } from "./workplace.js";
import { contractProfiles } from "./export-profiles.js";
import { availableNumbers } from "./domain.js";
import { readVault } from "./store.js";
import { b64, download } from "./files.js";

let ui;
let readiness = [];
export function offlineScreens(context) {
  ui = context;
  return { profileTools, onlineView, deviceAction };
}
// What the last readiness check found, for the device page.
export const readinessNotes = () => readiness.map((t) => "<p>" + esc(t) + "</p>").join("");
function preparePanel() {
  return ui.panel(
    "Prepare event",
    ui.events.some((e) => !e.Closed)
      ? ui.form(
          "prepare",
          ui.select(
            "event",
            "Event",
            ui.events.filter((e) => !e.Closed).map((e) => [e.ID, namedText(e)]),
          ) +
            ui.field("name", "Device name", "text", true) +
            (!keepsBooks(ui.onlineUser?.role)
              ? '<input name="digitalCount" type="hidden" value="0">'
              : ui.field(
                  "digitalCount",
                  "Digital receipt numbers needed (0–1000)",
                  "number",
                  true,
                  "1000",
                )) +
            ui.select("donor", "Reporting data on this device", [
              ["", "Standard profile"],
              ...(keepsBooks(ui.onlineUser?.role)
                ? [["ja", "Receipt profile with sensitive data"]]
                : []),
            ]) +
            ui.field(
              "pass",
              "Local password (at least 10 characters)",
              "password",
              true,
            ),
          "Save offline profile",
        )
      : "<p>No open event assigned.</p>",
  );
}
function profileTools() {
  return ui.panel(
    "Offline profiles on this device",
    '<div class="actions">' +
      ui.button("newProfile", "New work profile", true) +
      ui.profilesLocal
        .map(
          (k, i) =>
            ' <a href="/?profil=' +
            encodeURIComponent(k) +
            '">Profile ' +
            (i + 1) +
            "</a>",
        )
        .join("") +
      "</div>" +
      (!ui.saved
        ? "<h3>View device backup</h3><p>Enter the previous local password to open the encrypted backup. It opens as a read-only snapshot.</p>" +
          ui.form(
            "recoverProfile",
            ui.label(
              "Encrypted device backup",
              '<input type="file" name="file" required>',
            ) + ui.field("pass", "Previous local password", "password", true),
            "Open as read-only archive",
          )
        : ""),
  );
}
function prepareView() {
  return (
    ui.pageHead(
      "Prepare device",
      "For local recording, issuing receipts and working offline.",
    ) +
    preparePanel() +
    "<details><summary>Other profiles and recovery</summary>" +
    profileTools() +
    "</details>"
  );
}
function onlineView() {
  if (ui.page === "Einrichtung") return prepareView();
  if (
    ui.page === "Verwaltung" ||
    ui.page === "Gerät & Sync" ||
    ui.page === "Datenaustausch"
  )
    return (
      ui.pageHead("Administration", ui.pageDescriptions.Verwaltung) +
      route("Einrichtung", "Prepare device", "secondary", "Laptop") +
      ui.onlineAdmin() +
      "<details><summary>Profiles and backups</summary>" +
      profileTools() +
      "</details>"
    );
  if (!ui.onlineData)
    return (
      ui.pageHead(
        "Your workspace",
        "No workspace has been assigned yet.",
      ) +
      (keepsBooks(ui.onlineUser.role)
        ? route("Verwaltung", "Create workspace", "primary", "Plus")
        : "<p>An administrator can assign you an event or a cashbook.</p>")
    );
  const { event: e, entries: list, pending, conflicts } = ui.onlineData;
  if (ui.onOverview())
    return overview(
      e,
      list,
      pending,
      conflicts,
      false,
      ui.page === "Veranstaltungen",
      ui.onlineUser.role,
      ui.overviewPeriod,
    );
  const isEvent = sectionOf(ui.page) === "Veranstaltungen";
  const content =
    ui.page === "Journal" || ui.page === "Zahlungen"
      ? ledger(bookings(list))
      : ui.page === "Dokumente"
        ? '<ul class="catalog">' +
          contractProfiles
            .map((p) => "<li>" + icon("Files") + esc(p) + "</li>")
            .join("") +
          "</ul>"
        : moduleList(ui.page, list);
  return (
    ui.pageHead(
      isEvent ? namedText(e) : titleOf(ui.page),
      ui.pageDescriptions[ui.page] || namedText(e),
      e.Closed
        ? ""
        : route(
            "Einrichtung",
            keepsBooks(ui.onlineUser.role)
              ? "Prepare recording"
              : "Prepare read-only profile",
            "primary",
            "Laptop",
          ),
    ) +
    (isEvent ? tabs(eventTabs, ui.page, ui.sectionAddress) : "") +
    ui.panel(
      ui.page === "Dokumente"
        ? "Template profiles"
        : isEvent
          ? eventTabs.find(([k]) => k === ui.page)[1]
          : ui.page === "Journal"
            ? "Bookings"
            : "Entries",
      content,
    )
  );
}
// The device's own buttons: whether it is ready to work offline, the end of
// its recording, and its encrypted backup. False when the person cancels.
async function deviceAction(act) {
  switch (act) {
    case "readiness": {
      const missing = [];
      for (const path of [
        "/",
        "/app.js",
        "/app.css",
        "/theme.js",
        "/manifest.webmanifest",
        "/logo-original.svg",
        "/icon-192.png",
        "/icon-512.png",
      ])
        if (!(await caches.match(path))) missing.push(path);
      const usage = await navigator.storage.estimate();
      readiness = [
        missing.length
          ? "Offline package incomplete: " + missing.join(", ")
          : "App, renderer, branding and icons available locally",
        ui.s.synced
          ? "Records last confirmed: " + ui.s.synced
          : "Records have not been synchronized",
        Date.parse(ui.s.expires) > Date.now()
          ? "Device authorization valid"
          : "Device authorization expired",
        "Available receipt numbers: " + availableNumbers(ui.s),
        "Estimated free space: " +
          Math.floor(((usage.quota || 0) - (usage.usage || 0)) / 1048576) +
          " MiB",
        (await navigator.storage.persisted())
          ? "Browser granted persistent storage"
          : "Persistent storage unconfirmed",
      ];
      break;
    }
    case "seal":
      if (!confirm("Finish recording on this device?")) return false;
      await ui.commit({ ...ui.s, ending: true });
      await ui.sync();
      await ui.sync({ Action: "Ende", Last: ui.s.seq });
      break;
    case "recover": {
      const v = await readVault();
      download(
        new Blob(
          [
            JSON.stringify({
              version: 1,
              salt: [...v.salt],
              iv: [...v.iv],
              ciphertext: await b64(new Blob([v.bytes])),
            }),
          ],
          { type: "application/json" },
        ),
        "bonfire-device-backup.json",
      );
      break;
    }
  }
  return true;
}
