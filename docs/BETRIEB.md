# Betrieb und Wiederanlauf

## Aktueller Onlinebetrieb

Die Jahresauswahl, Anlage und Zuordnung vorhandener Arbeitsbereiche beschreibt der [lokale Einstieg](../README.md). Geschäftsjahreswahl und direkter Serverzugriff sind die Standardeinstellung. Die Anleitungen dieses Dokuments zu Geräteprofilen, Gerätesiegeln und Offlineabgleich gelten für den früheren Gerätebetrieb. Der Gerätebetrieb ist zurückgestellt. [Abgrenzung und Umgang mit Altbeständen](offline-backlog.md).

## Installation, Aktualisierung und Sicherung

Dies ist die Betriebsanleitung einer BONFIRE-Installation; die READMEs verweisen hierher.

**Installation.** `./ops/init.ps1` legt die `.env` mit Zufallskennwörtern an, `docker compose up -d --build --wait` startet Datenbank, Sicherungsdienst und App. Die mitgelieferte `compose.yaml` bindet den Webport an die Loopback-Adresse. Hinter einem Reverse-Proxy mit HTTPS nennt `BONFIRE_TRUSTED_PROXIES` dessen Adresse und `BONFIRE_WEBAUTHN_ORIGIN` die Adresse, unter der die Anwendung erreichbar ist. Eine Installation mit eigener Compose-Datei, etwa in Portainer, verwendet die veröffentlichten Images aus `ghcr.io` und hält ihre Aktualisierungsschritte bei dieser Datei; die Schritte unten gelten sinngemäß.

**Sicherung.** Der Sicherungsdienst erstellt verschlüsselte Archive (`BONFIRE2`) nach Zeitplan oder kurz nach neuen Buchungen, lokal und auf Wunsch in einem S3-kompatiblen Ziel, und prüft sie mit Wiederherstellungsproben. Zeitpläne, Ziele und Proben stehen unter **Verwaltung → Sicherung** ([Anleitung](VERWALTUNG-BACKUP.md)); eine fehlgeschlagene oder überfällige Sicherung zeigt die Übersicht einem Admin an. Das Volume mit dem Sicherungsschlüssel getrennt von den Archiven geschützt aufbewahren: Ohne diesen Schlüssel ist kein Archiv lesbar. `ops/backup.ps1` ist ein Altwerkzeug. Es schreibt einen **unverschlüsselten** Datenbankabzug und dient nur der Entwicklung und dem früheren `BONFIRE1`-Rotationslauf.

**Aktualisierung.**

1. Unter **Verwaltung → Sicherung** eine Sicherung auslösen, für das neue Archiv eine Wiederherstellungsprobe starten und ihr Ergebnis abwarten. Eine manuelle Sicherung startet keine Probe von selbst. Mit `compose.operator-backups.yaml` sind Sicherung und Probe im Browser gesperrt: Dann startet `docker compose exec backup /app/bonfire operator-backup backup local` die Sicherung auf dem Host. Der Befehl kehrt zurück, sobald der Auftrag angenommen ist: Erst wenn `operator-backup status` den Lauf als erfolgreich meldet, dieses neue Archiv mit `./ops/rehearse-recovery.ps1` in einem getrennten PostgreSQL-Server prüfen ([Anleitung](OPERATOR-RECOVERY.md#prepare-a-recovery-authorization)).
2. Bisherigen Stand und Konfiguration notieren: Git-Stand oder Image-Digests und die `.env`.
3. Neue Version holen. Bei einem Build aus dem Quelltext den Git-Stand wechseln und dem Build seinen Namen geben, sonst zeigen alter und neuer Stand gleich „Local build“. In PowerShell: `$env:BONFIRE_RELEASE_COMMIT = git rev-parse HEAD`, `$env:BONFIRE_RELEASE_DATE = git show -s --format=%cs HEAD`, dann `docker compose up -d --build --wait`. Bei veröffentlichten Images die Digests der Compose-Datei ersetzen und `docker compose up -d --wait` ausführen. Läuft die Installation mit Overlays, etwa `compose.operator-backups.yaml` oder `compose.monitoring.yaml`, jedem dieser Befehle dieselben `-f`-Dateien wie im Betrieb mitgeben, zum Beispiel `docker compose -f compose.yaml -f compose.operator-backups.yaml -f compose.monitoring.yaml up -d --build --wait`; ohne sie startet die Grundkonfiguration ohne Sperre der Browser-Sicherung und ohne Metrik-Einstellungen. Datenvolumes dabei nie entfernen.
4. Der Sicherungsdienst migriert die Datenbank beim Start, die App startet erst danach. **Verwaltung → Systemstatus** zeigt die Server-Version und die Version der geladenen Seite. Weichen beide ab, bietet die Seite das Neuladen an; bleibt die Abweichung danach bestehen, liefert ein Proxy-Cache noch die alte Seite aus.
5. Anmelden und Jahresübersicht, eine Buchung und die nächste Sicherung prüfen.

Vor jeder Migration einer bestehenden Datenbank legt der Sicherungsdienst selbst eine lokale Sicherung an und migriert erst nach ihrem Erfolg. Eine Datenbank unter Schemaversion 21 kennt das Sicherungsformat noch nicht oder lässt sich mit dem Wiederherstellungstest nicht prüfen: Für sie entfällt diese automatische Sicherung, und Schritt 1 geht nur mit einem Abzug, der getrennt aufbewahrt wird. Er entsteht und wird geprüft im Datenbank-Container, was aus jeder Shell gleich funktioniert (mit der mitgelieferten Compose-Datei; bei anderen Container-Namen den der Datenbank einsetzen): `docker compose exec db sh -c 'umask 077 && pg_dump -U bonfire -Fc -f /tmp/vor-update.dump bonfire'` legt ihn nur für den Eigentümer lesbar an, `docker compose exec db pg_restore --file=/dev/null /tmp/vor-update.dump` liest jeden Datenblock und bricht bei einer abgeschnittenen Datei mit einem Fehler ab, `docker compose cp db:/tmp/vor-update.dump vor-update.dump` holt ihn auf den Host, und `docker compose exec db rm /tmp/vor-update.dump` entfernt ihn im Container wieder. Der Abzug enthält alle Daten unverschlüsselt: `docker compose cp` übernimmt diese Rechte auf den Host; ihn dort in einem Verzeichnis ablegen, das andere Konten nicht lesen. Automatische Aktualisierungen gehören für eine solche Datenbank bis dahin abgeschaltet.

Ein Archiv fasst höchstens 16 GiB Dumpinhalt. Ist die Datenbank größer, gelingt die Sicherung vor der Migration nie, und die Migration wartet. Für dieses eine Update dann vorher einen Abzug wie oben anlegen und prüfen (der Datenträger braucht dafür Platz für zwei Kopien des Abzugs; besser noch zusätzlich in eine getrennte Datenbank wiederherstellen) und dem Sicherungsdienst mit `BONFIRE_EXTERNAL_BACKUP_SCHEMA=<Schemaversion>` bestätigen, dass dieser Abzug die Migration auf diese Version abdeckt. Die Zahl nennt die Logzeile „Backing up the database before its migration to schema …“. Der Dienst migriert dann ohne eigene Sicherung und schreibt das ins Log. Die Angabe gilt nur für die genannte Version; nach dem Update entfernen, damit das nächste wieder selbst sichert.

Umbenannte Umgebungsvariablen nennt das [README](../README.md#backup-updates-and-monitoring).

## Zuständigkeit

Die Installation besteht aus PostgreSQL, dem Sicherungsdienst und der App. PostgreSQL speichert synchronisierte Einträge und Originaldateien. Die aktuelle Oberfläche erfasst ausschließlich online. Frühere Geräteprofile können noch verschlüsselte, unübertragene Einträge enthalten. Ein Veranstaltungsserver benötigt einen stabilen HTTPS-Origin im lokalen WLAN, ein auf den Geräten vertrauenswürdiges Zertifikat und genau eine zuständige Schreibinstanz.

Ein Admin richtet Benutzer ein. Arbeitsbereiche, Kontenoption und Nummern richten Admin- und Write-Konten ein. Zur Einsicht genügt **Read** mit Freigaben für die betroffenen Arbeitsbereiche. Konten mit **Write** buchen in allen Arbeitsbereichen und brauchen keine Freigaben. Für Spendenmeldedaten muss ein Admin- oder Write-Konto ein eigenes berechtigtes Gerät vorbereiten. Die Webanwendung verbindet sich als `bonfire_runtime`. Schemaänderungen führt der Backup-Worker beim Start mit dem Datenbankeigentümer aus. Die Webanwendung erhält dieses Kennwort nicht und startet erst, wenn die Migration abgeschlossen ist.

## Vor einer Veranstaltung

1. Sicherung erzeugen und eine Wiederherstellung prüfen. Zeitpunkt, Softwarestand, Schlüsselverantwortung und Sicherungsziel intern festhalten.
2. Arbeitsbereiche, frei gewählte Perioden, Eröffnungswerte, Konten und Geldtaschen prüfen. Beide Kassiere können im zugewiesenen Arbeitsbereich auf alle Geldtaschen buchen. Nur geklärte Preise freigeben. Originalformulare und Rechtstexte benötigen die Freigabe der verantwortlichen Stelle.
3. Jedes Gerät mit eigenem Profil vorbereiten. Daten abgleichen, den gewünschten Vorlagenstand anheften und unter **Gerät & Sync** die Offlinebereitschaft prüfen. Netz trennen, PWA vollständig beenden und erneut öffnen. Bei Formular- oder Druckbedarf die konkrete Ausgabe auf demselben Gerät erproben.
4. Gerätepasswort sicher verwahren. Verschlüsseltes Gerätearchiv zusätzlich sichern. Auf dem Server fehlen während der Trennung die dort noch nicht bestätigten Vorgänge und Dateien.

## Abschluss und Gerätevorfälle

Jedes beteiligte Gerät übermittelt nach Ende der Erfassung seine ausstehenden Daten und bestätigt das Erfassungsende. Ein Admin- oder Write-Konto klärt Konflikte mit Gegenüberstellung und Begründung, vergleicht unabhängig erhobene Istwerte und gibt den passenden Zeitraum frei. Eine Wiederöffnung benötigt einen dokumentierten Grund. Das Nummernregister zeigt die reservierten Digital- und Papierbereiche je Gerät. Papierbelege auf bereits erfasste Zahlungen beziehen.

Bei Geräteverlust den Vorfall im zugehörigen Arbeitsbereich dokumentieren, den letzten Abgleich prüfen und die Rechte am Server entziehen. Eine getrennte PWA erfährt den Entzug erst bei erneuter Verbindung. Mit einem vorhandenen Gerätearchiv kann der geschützte Lesemodus die lokalen Daten und Originale prüfen. Die Wiederherstellung vergibt keine neue Schreib- oder Ausstellungsbefugnis und ersetzt keine Bestätigung des fehlenden Geräts. Unter **Gerät & Sync** meldet ein Admin- oder Write-Konto das betroffene Gerät als vermisst und kann die Rekonstruktion und verbleibende Lücke dokumentieren. Der Bereich bleibt bis zur Rückmeldung unvollständig. Bei physischer Rückkehr gibt ein Admin- oder Write-Konto das Gerät zur Einzelprüfung frei. Die zugehörige Person meldet sich auf demselben Profil erneut an. Der neue Geräteschlüssel ersetzt den bisherigen. Nachgereichte Vorgänge bleiben bis zur begründeten Entscheidung eines Admin- oder Write-Kontos in der Konfliktliste. Anschließend bestätigt das zurückgekehrte Gerät seinen letzten Sequenzstand.

## Spenden prüfen und exportieren

Spenden eines Kalenderjahres sind bis Ende Februar des Folgejahres zu melden, jede mit Vorname, Nachname und Geburtsdatum. Ab Jänner steht deshalb auf der Übersicht des allgemeinen Kassenbuchs die Karte **Spendenmeldung** mit den verbleibenden Tagen, nach Ende Februar in Rot. Sie bleibt, bis ein Prüflauf dieses Jahres als übermittelt vermerkt ist oder keine Spende mehr zu melden ist. **Spender prüfen** öffnet das Kassenbuch mit den meisten dieser Spenden und lädt den Prüfstatus.

Steht der Name mit einem Geburtsdatum am Anfang der Bezeichnung, etwa „Maria Muster, 12.04.1968“, trägt BONFIRE beides in eine Liste ein. Dort vergleichen, bei vertauschter Reihenfolge **Namen tauschen**, und alle angehakten Spender auf einmal übernehmen. Bei einer Spende im offenen Kassenbuch wird der Kontakt an der Spende selbst eingetragen, die bisherige Notiz bleibt. Eine Spende eines abgeschlossenen Geschäftsjahres bleibt unverändert, der Spender wird im offenen Kassenbuch daneben vermerkt. Die übrigen Spenden erhalten ihre Angaben einzeln oder den Vermerk **Nicht zu melden** mit einem Grund, etwa Firma oder Verein. Der Vermerk lässt sich mit **Doch melden** zurücknehmen und endet, wenn die Spende korrigiert wird.

Sonst auf der Seite **Spenden** die Meldedaten freischalten und den Meldezeitraum laden. Die Vorschau nennt meldbare Einzelbeträge und ausgeschlossene Vorgänge. Anonyme Spenden erscheinen dort nur mit Kennung und Ausschlussgrund. Ein Admin- oder Write-Konto prüft die Liste, dokumentiert einen Prüfvermerk und gibt den Export frei. Beim Abruf verifiziert der Browser die SHA-256-Prüfsumme der gespeicherten JSON-Datei. Für eine extern erfolgte Übermittlung oder Bestätigung einen separaten Nachweis hinterlegen. Änderungen erfordern einen begründeten Korrekturlauf. Frühere freigegebene Dateien bleiben unter ihrem Prüflauf abrufbar.

## Belegübertragung und Gerätereserve

Bei der Vorbereitung lässt sich die benötigte Zahl digitaler Belegnummern zwischen 0 und 1000 wählen. Der Papierkreis bleibt getrennt. Unter **Dokumente** stehen bei den ausgestellten Originalen die nächste Belegnummer und die Zahl der noch verfügbaren Digitalnummern. Nach Verbrauch des Bereichs sind weiter Arbeitsfassungen und Nachdrucke möglich.

Neue PDF-, JPEG- und PNG-Anhänge werden lokal zusammen mit ihren Metadaten gespeichert. Der Server bestätigt die Metadaten und anschließend die mit Länge und SHA-256 geprüfte Datei. Andere Geräte sehen während der Unterbrechung den ausständigen Dateistand. Der nächste Abgleich setzt die Übertragung fort. Ein fehlender Anhang verhindert den vollständigen Abschluss.

## Strittige Originalbelege und frühere Preisstände

Bei doppelten Belegen die Zahlungsreferenz und beide Fassungen unter **Gerät & Sync** prüfen. Ein Admin- oder Write-Konto entscheidet über die finanzielle Wirkung. Über **Strittige Originalfassungen laden** können berechtigte Personen PDF und DOCX anhand der Vorgangskennung erneut abrufen. Spendenoriginale benötigen ein Meldedatenprofil. Das Nummernregister enthält auch die Nummern geklärter Konfliktfassungen.

Für Karten und Gästepreislisten steht im Dokumentformular der beim letzten Abgleich übernommene Preisverlauf zur Auswahl. Bei Widersprüchen zwischen zwei Portionsangaben die Quellangaben separat erhalten, die zutreffende Ausgabeeinheit eintragen und die Entscheidung begründen. Die erste Migration archiviert den vorhandenen Preisstand. Frühere Ausgaben bleiben als vorhandene Dateien belegt.

Unter **Kontakte & Preise** können Name, Adresse und dokumentierte Abgrenzung in der Kontaktauswahl gesucht werden. Gleichnamige Offline-Neuanlagen prüft ein Admin- oder Write-Konto. Eine begründete getrennte Neuanlage behält beide Adressen. Bei Sponsoringforderungen zeigt die Anwendung Zusage, Zahlungen, offenen Rest und je nummeriertem Beleg den externen Übergabevermerk. Eine tatsächlich erfolgte Übergabe wird mit Nachweis manuell erfasst. Ein Korrekturbeleg erhält einen eigenen Versandstand.

Bei einer freigegebenen Importzeile sichert der Server die Quellenstelle über alle Veranstaltungen gegen Doppelübernahme. Admin- und Write-Konten können die Quelldatei prüfen. Ein Leseprofil erhält nur die Quellenreferenz. Formeln, Summenzeilen und Folgevorlagen bleiben in der historischen Vorschau Vergleichsdaten.

## Recovering an installation

If only a password is lost, no archive is needed: another administrator resets it under **Administration → Users**, and without one [a single command at the server](OPERATOR-RECOVERY.md#reset-a-password-from-the-host) does.

For a **BONFIRE2** archive from the backup worker, restore the installation's backup-key volume from protected storage first. On a rebuilt host, or when nobody can sign in, restore it from the host with `operator-backup restore` as described under [independent recovery](OPERATOR-RECOVERY.md#restore-an-archive-from-the-host). Otherwise use **Administration → Backup → Restore** to select or upload the encrypted archive. Run the restore rehearsal and inspect the integrity results, installation identity and original document hashes. During an approved maintenance window, stop incoming writes, confirm the restore using the administrator password and sign in again. The worker preserves the displaced database and invalidates old sessions. Check the fiscal year, balances, document originals, audit chain and a fresh backup against the recovered database.

The legacy host rotation script produces **BONFIRE1** archives. Only for this format, use `ops/verify-restore.ps1 -Path <archive> -KeyFile <legacy-key>` to decrypt and verify in a separate database. The worker uses a different archive format and key. For a manual database switch, stop the app and the backup worker, set the same verified target database for the app and the backup worker, and retain their distinct database roles. Start the worker first: it migrates the target database and reports healthy once that is done. Then recreate the app, verify read access and perform a fresh backup and restore rehearsal before reopening writes. Keep the original database available for rollback.

## Monitoring

Both services write their log as JSON lines on standard error. Each request gets an ID in the `X-Request-ID` header. API requests and every server error leave a line with that ID, the method, the route pattern, the status and the duration; the query string and request bodies are never logged. A handler that fails unexpectedly answers with status 500 and the same ID, instead of dropping the connection. When the interface reports a server error, it adds "Reference" and the ID's first eight characters: `docker compose logs app | grep <reference>` finds the line.

At start, the app checks `BONFIRE_WEBAUTHN_ORIGIN` and `BONFIRE_BACKUP_UPLOAD_MAX_BYTES`. The backup worker checks the upload limit, `BONFIRE_S3_USE_SSL`, `BONFIRE_BACKUP_OPERATOR_ONLY`, that the four S3 connection settings are given together, the optional failure alert (`BONFIRE_BACKUP_ALERT_URL`, `_FORMAT`, `_TOKEN`) the optional success ping (`BONFIRE_BACKUP_HEARTBEAT_URL`; see VERWALTUNG-BACKUP.md) and that `BONFIRE_EXTERNAL_BACKUP_SCHEMA`, when set, is a schema number. A wrong value stops the service with a line naming the variable. Earlier releases started anyway and failed only when a passkey was registered or an archive was uploaded.

`/health` checks the database connection. The monitoring Compose overlay enables the separate `app:9091/metrics` listener inside the Docker network. The app port no longer exposes metrics. The overlay sets the listener address in the container, so a host environment variable alone does not publish it.

For a scraper on the same host, append a Compose override with this loopback binding. A remote scraper can use a private transport such as a tunnel to that binding. Keep bundled Prometheus on `app:9091`.

```yaml
services:
  app:
    ports:
      - "127.0.0.1:9091:9091"
```

The online alert uses `bonfire_online_request_errors_total`, which counts server errors (HTTP 5xx) on POST requests to the online workspace. Permission denials, validation errors and ordinary revision conflicts do not increment it. Monitor archive retention and the result of a restore rehearsal alongside the completion timestamp. The host rotation job records the digest only after it produces the encrypted archive.

The app checks the audit log against its seals every Sunday at 04:00 in Vienna, and within a minute of its start when that was missed. `bonfire_audit_log_broken` is 1 while the last completed check found lines altered or missing; `BonfireAuditLogBroken` reports it at once, and [the guide](VERWALTUNG-AUDIT.md#wenn-die-prüfung-etwas-findet) says what to do. `bonfire_audit_log_checked_timestamp_seconds` is the time of that check, zero for none. `BonfireAuditLogUnchecked` fires when it is more than 15 days old.

The monitoring overlay also scrapes `backup:9091/metrics` on the private Compose network. Each enabled local, S3 or probe schedule exports its last success and the time overdue since its first missed scheduled success. A schedule that follows new bookings is overdue from the moment its backup should have started, and without anything new after a week. A zero last-success timestamp identifies a schedule that has never succeeded. The per-target alert fires after 15 minutes overdue. Size that grace period for the expected job duration. With an S3 schedule the worker also exports when a restore test last passed with a copy from there (`bonfire_backup_test_success_timestamp_seconds`, zero for never) and for how long one has been missing (`bonfire_backup_test_overdue_seconds`), which `BonfireOffsiteBackupUntested` watches: 35 days without one, or longer where the tests are planned further apart. The alert on a last archive older than a day (`BonfireBackupOverdue`) covers installations without a schedule for local or S3 archives, such as those backed up by the host's own scripts. Where one Prometheus watches several installations, give both targets of each the same label `installation`, so that the schedule of one does not silence this alert for another.
