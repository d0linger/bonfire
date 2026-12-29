<div align="center">

<img src="docs/logo-original.svg" width="80" alt="BONFIRE">

# BONFIRE

**Self-hosted fire brigade finance ledger** for fiscal years, events, cash wallets, donations and receipts. Go, PostgreSQL and Docker Compose.

[![CI](https://github.com/d0linger/bonfire/actions/workflows/test.yml/badge.svg?branch=dev)](https://github.com/d0linger/bonfire/actions/workflows/test.yml)

</div>

## Screenshots

![BONFIRE-Anmeldung im Hellmodus](docs/login-light.png)

![Kassenbuch mit Buchbestand, Suche, Filtern und Summen, synthetische Buchungen](docs/cashbook-light.png)

<img src="docs/cashbook-mobile.png" width="320" alt="Kassenbuch am Handy, synthetische Buchungen">

## Features

### Kassenalltag der beiden Kassiere

- Die Oberfläche erscheint auf Deutsch. Die Sprachschaltfläche neben dem Hell-Dunkel-Umschalter wechselt zu Englisch und zurück; der Browser merkt sich die Wahl. Eigene Bezeichnungen, Namen und erzeugte Dokumente bleiben unverändert.
- Im **Kassenbuch** oder unter **Veranstaltung → Zahlungen & Kosten** bei einer Ausgabe Rechnungssteller und Einkaufszweck erfassen. Im Filter findet die Suche auch den Rechnungssteller. Die zentrale Kontaktpflege führt Straße und Hausnummer sowie PLZ und Ort. Bestehende Anschriften lassen sich weiterhin verwenden.
- Unter **Verwaltung → Feuerwehrkonten** legt ein Admin- oder Write-Konto Handkassa, Bank- und Sparkonten an und ordnet ihnen die jeweiligen Konten der Arbeitsbereiche zu. Bei aktivierter Kontozuordnung erscheinen sie im Buchungsdialog. **Kassenbuch → Abschluss → Kontenabgleich** zeigt die Bewegungen je Konto und den Abgleich mit Kassensturz oder Kontoauszug. Unter **Bestände erfassen** lässt sich der bestätigte Vorjahresstand als Anfang übernehmen. Läuft das allgemeine Kassenbuch ohne Kontozuordnung, stehen seine Feuerwehrkonten unter **Dokumentierte Kontostände**: Dort werden Anfangs- und Endstand je Konto festgehalten, ohne dass jede Buchung ein Konto braucht. Sind Stände erfasst, verlangt der Jahresabschluss beide Werte für jedes dieser Konten, und zusammen müssen sie den Anfangsbestand und den festgestellten Bestand des Kassenbuchs ergeben. Kassenbücher, die sich ein dokumentiertes Konto teilen, werden gemeinsam mit ihrem zusammengerechneten Bestand verglichen, alle anderen jeweils für sich. Wird ein solches Konto im selben Jahr auch in einem Arbeitsbereich mit Kontozuordnung verwendet, zählt dessen Anteil mit dem Anfangsbestand und dem festgestellten Bestand dieses Arbeitsbereichs.
- Unter **Geldtaschen** erscheint der Wechselgeldbedarf aus Plänen und erfassten Anfangsbeständen. Bei **Zahlungen & Kosten → Bargeld an Gast auszahlen** Geldtasche, Terminal-Verrechnungskonto und Anbieter wählen. Die spätere Anbieterauszahlung auf das Bankkonto und eine Gebühr getrennt erfassen. **Veranstaltung → Abschluss → Festabrechnung** verbindet die Zählungen mit Vorverkauf, bezahlten Forderungen, Spenden und Kosten. Jede Ergebniszeile zeigt ihre Quellen.
- Bei einer Forderung kann die Forderungsart **Ausgangsrechnung** gewählt werden. In der Buchungszeile **Rechnung**, **Zahlung bestätigen** oder **Spendenbeleg** öffnen. Der allgemeine Spendenbeleg ist eine eigene Bestätigung. Das A6-Profil für die Sammlung bleibt im Dokumentenbereich verfügbar. Der Dialog nennt die Belegnummer, die vergeben wird. Vor dem Ausstellen liest er den Serverstand und fragt erneut, wenn die Nummer inzwischen vergeben oder die Buchung geändert wurde. Nach der Ausgabe öffnet derselbe Knopf das archivierte Original für PDF, DOCX und auf unterstützten Geräten die PDF-Dateifreigabe.
- **Dokumente** fragt zuerst, was erstellt werden soll, und zeigt danach nur die Angaben dieses Dokuments mit der Vorschau daneben. Sponsoringrechnung und Spendenbestätigung werden nach einer Rückfrage als Original mit Belegnummer ausgestellt, die Spendenbestätigung von einem Admin- oder Write-Konto. Deren Meldedaten werden vor der Rückfrage entsperrt, damit die Vorschau den Beleg so zeigt, wie er ausgestellt wird. Hat eine Buchung bereits ein Original, zeigt die Vorschau das archivierte Dokument. Darunter stehen die ausgestellten Originale mit Suche, Nachdruck und **Korrigieren**. Für die Gästepreisliste stehen ein oder zwei Exemplare auf A4 oder Letter zur Wahl. Ein Admin- oder Write-Konto öffnet über **Vorlagen verwalten** die elf Vorlagen des Arbeitsbereichs: Eine Änderung bleibt Entwurf, bis sie freigegeben ist, auch während ein anderer Arbeitsbereich geöffnet ist; die Vorschau zeigt Beispieldaten. **Aus Bibliothek übernehmen** zeigt die Standardvorlage und gespeicherte Freigaben mit Quelle und Version; die gewählte Fassung wird zum Entwurf. **Veranstaltung kopieren** zeigt das Quellfest und übernimmt die ausgewählten Strukturdaten in das Zielgeschäftsjahr.


Lokale Entwicklungsinstallation für eine Feuerwehr mit einer zuständigen PostgreSQL-Datenbank. Der Lieferstand und die Grenzen der Finanz-, Offline- und Vorlagenfunktionen stehen in [der Statusmatrix](docs/IMPLEMENTIERUNGSSTATUS.csv), in der [Einzelprüfung der 111 Akzeptanzkriterien](docs/AKZEPTANZ.csv) und im [Prüfbericht](docs/ABNAHME.md).

## Lokaler Start

Voraussetzungen sind Docker Engine 25.0 oder neuer mit Compose und für die folgenden Betriebsbefehle PowerShell 7.4 oder neuer. Eine ältere Engine kann die Images nicht bauen, weil deren Health-Checks ein Startintervall setzen. Im Verzeichnis dieses Repositorys ausführen.

```powershell
./ops/init.ps1
docker compose up -d --build --wait
```

Auf bestehenden Entwicklungsinstallationen die vorhandene `.env` weiterverwenden. Die Oberfläche öffnet unter [localhost:8137](http://localhost:8137). Der Backup-Worker richtet beim Start Schema und Rollen ein; die App startet erst danach. Ältere Installationen behalten den beendeten Container des früheren Dienstes `migrate`; `docker compose up -d --wait --remove-orphans` entfernt ihn. Dabei dieselben `-f`-Dateien angeben, mit denen die Installation läuft; sonst entfernt Compose auch die Container von Ergänzungen wie dem Monitoring. Der HTTP-Dienst läuft mit der eingeschränkten Datenbankrolle `bonfire_runtime`. `init.ps1` ergänzt deren Zufallskennwort auch bei bestehenden Entwicklungsinstallationen und stellt eine vorhandene `.env` auf die neuen Variablennamen um. Die erste Anmeldung verwendet `admin` und den lokal generierten Wert von `BONFIRE_ADMIN_PASSWORD` aus `.env`. `BONFIRE_ADMIN_USERNAME` gibt dem Konto beim ersten Start einen anderen Namen. Eine Installation, die vor dieser Wahl eingerichtet wurde, behält `leitung`. Das Startpasswort wird beim ersten Einrichten der Datenbank gehasht. Die Entwicklungsumgebung bindet den HTTP-Port an die Loopback-Adresse.

## Von der Anmeldung zum Finanzarbeitsplatz

Der halb gefüllte Kreis oben rechts schaltet mit einem Klick zwischen Hell- und Dunkelmodus um. Bis zur ersten manuellen Auswahl folgt BONFIRE dem Betriebssystem. Die Auswahl gilt im jeweiligen Browser für Anmeldung und Arbeitsplatz und bleibt nach einem Neustart erhalten.

1. Mit E-Mail-Adresse oder bestehendem Kontonamen und Passwort anmelden. Bei aktiviertem MFA folgt der Authenticator- oder Recoverycode.
2. Unter **Geschäftsjahre** eine Bezeichnung, den ersten und den letzten Tag eingeben. Beide Tage gehören zum Jahr. Geschäftsjahre können kürzer oder länger als zwölf Monate sein. Eine Überschneidung wird abgewiesen. Für den Zeitraum entsteht ein allgemeines Kassenbuch.
3. In der linken Navigation unter dem BONFIRE-Logo, am Handy unter **Mehr**, das Geschäftsjahr auswählen. Unter der Bezeichnung steht der Zeitraum; bei 2027 beispielsweise 01.11.2026 – 31.12. Unter **Kassenbuch** buchen beide Kassiere in das allgemeine Kassenbuch des gewählten Jahres. Für ein Fest **Veranstaltungen → Fest auswählen → Veranstaltungsbuchungen öffnen** wählen. Unter **Zahlungen & Kosten** erfasst ihr auch Sponsoringforderungen, zugehörige Zahlungen und direkt beim Fest erhaltene Spenden. Bei der Forderung lässt sich ein Sponsor aus dem zentralen Kontaktverzeichnis auswählen. **Rechnung öffnen** führt mit dieser Forderung zur Dokumenterstellung. Allgemeine Feuerwehrspenden werden im **Kassenbuch** erfasst, Kontakte zentral unter **Kontakte** gepflegt. Die Seitenleiste führt zurück zum allgemeinen Jahresbereich. Im Erfassungsdialog stehen Buchungsziel und Geschäftsjahr. Nach dem Neuladen bleibt das Jahr ausgewählt. Wer ausschließlich für Veranstaltungen freigeschaltet ist, wählt das Fest aus der Liste.
4. **Speichern** überträgt die Buchung direkt an PostgreSQL. Bei unterbrochener Verbindung ist keine Buchung möglich. Beide Kassiere können im selben zugewiesenen Arbeitsbereich buchen. **Serverstand aktualisieren** lädt die Buchungen des anderen Kontos. Berechtigungen lassen sich unter **Verwaltung → Benutzer** zuweisen.
5. Vorhandene Arbeitsbereiche ohne Jahresbezug stehen unter **Geschäftsjahr → Geschäftsjahre öffnen → Bisherige Arbeitsbereiche** bereit. Ein Admin- oder Write-Konto kann sie einem passenden Jahr zuordnen. Dabei werden der Veranstaltungszeitraum und bestehende Finanzbuchungen geprüft.

Unter **Geschäftsjahresauswahl → Geschäftsjahre öffnen → Bearbeiten** können Admins Name, Startdatum und Enddatum eines offenen Geschäftsjahrs korrigieren. Das allgemeine Kassenbuch übernimmt den Zeitraum. Alle zugeordneten Veranstaltungen, Finanzbuchungen, Zählungen und Abrechnungsperioden müssen weiterhin hineinpassen. Das Audit-Log hält die bisherigen und neuen Angaben fest.

Auf der Jahresübersicht oder der Übersicht einer geöffneten Veranstaltung können Admins **Anfangsbestand fehlt** anklicken. Der Dialog zeigt das Buchungsziel und schlägt den ersten Tag des angezeigten Zeitraums vor. Auch ein bestätigter Anfangsbestand von 0,00 EUR ist möglich.

Am Beginn eines Arbeitsbereichs bietet der Dialog **Händisch erfassen** und **Aus Vorjahr übernehmen** an. Die Übernahme verwendet bestätigte Istbestände aus einem abgeschlossenen Vorjahreskassenbuch bzw. einer ausdrücklich ausgewählten Vorjahresveranstaltung. Auch eine freigegebene Abrechnungsperiode, die das gesamte Vorjahr umfasst, kann die Istbestände des jeweiligen Arbeitsbereichs bestätigen. Bei Kontozuordnung wählst du die Zielkonten. Prüfe Quelle und Summe und klicke auf **Anfangsbestand übernehmen**. Läuft das allgemeine Kassenbuch ohne Kontozuordnung, übernimmt derselbe Schritt auch für jedes dokumentierte Konto den bestätigten Schlussbestand als Anfangsstand; der Dialog listet diese Konten vorher auf. Ein bereits erfasster Anfangsstand bleibt.

Ein Geschäftsjahr, das am Tag nach dem Ende des vorigen beginnt, führt sein allgemeines Kassenbuch wie bisher: mit oder ohne Kontozuordnung und mit denselben aktiven Feuerwehrkonten, die beim Anlegen zugeordnet werden.

Unter **Veranstaltungen → Bearbeiten** können Admins den Namen und den Zeitraum eines offenen Fests korrigieren. Die Aktion ist auch auf der Festübersicht verfügbar. Bestehende Buchungen behalten ihr Buchungsdatum. Das Audit-Log hält die ursprünglichen und die korrigierten Angaben fest.

Unter **Veranstaltungen → Fest auswählen → Geldtaschen** wählst du **Anfangsbestand zählen** oder **Endbestand zählen**. Gib den gezählten Betrag direkt ein oder wähle **Münzen und Scheine zählen**. Für eine Auswertung je Börse lege die Geldtaschen einzeln an und ordne sie bei Bedarf einer Bar zu. Die Tabelle zeigt Anfangsbestand, Endbestand und Sammelbareinnahme je Börse, je zugeordneter Bar und für das Fest. Fehlende Zählungen bleiben als offen erkennbar.

Bei **Anfangsbestand zählen**, **Wechselgeld nachlegen** und **Endbestand zählen** ist die direkte Betragseingabe voreingestellt. Unter **Münzen und Scheine zählen** erhöht jeder Tipp auf **+1**, **+2**, **+5** oder **+10** die Stückzahl des jeweiligen Nennwerts. Du kannst die Stückzahl im Feld korrigieren. BONFIRE zeigt die Summe sofort an und speichert die Stückelung mit dem Vorgang.

Wenn ihr das Bargeld am Ende gemeinsam zählt, wählt **Alle Geldtaschen zusammen**. Als Anfangsbestand genügt entweder eine gemeinsame Zählung oder die Summe der Anfangszählungen aller angelegten Börsen. Ein gemeinsamer Start und ein gemeinsames Ende funktionieren auch ohne angelegte Börsen. Die gemeinsame Endzählung ergibt eine einzige Buchung über **Gesamtbetrag buchen**. Bei aktiver Kontozuordnung wählst du das Buchungskonto. Einzelne Endbestände lassen sich aus dem Gesamtbetrag nicht ableiten.

Die Endzählung erfolgt vor der Schlussrückgabe. Unter **Wechselgeld nachlegen** erfasst du Betrag, Quelle und empfangende Geldtasche. Die Abrechnung berücksichtigt Nachversorgung, Abschöpfungen und schon erfasste Barbewegungen. Bei einer gemeinsamen Zählung gehört eine Barbuchung ohne Geldtasche zum gemeinsamen Bestand, wenn kein separates Konto angegeben ist. Eine bereits erfasste Barspende wird so nicht nochmals als Sammelbareinnahme gebucht. Unter **Weitere Vorgänge** findest du Wechselgeldplanung, Bars und Schichten, Abschöpfung, Zwischenzählung und Rückgabe.

Admins wählen auf der Festübersicht oder im Reiter **Abschluss** die Aktion **Veranstaltung abschließen**. BONFIRE prüft Eröffnungs- und Istbestände, Geldtaschenabrechnungen, offene Privatauslagen und Sponsoringforderungen sowie ausstehende Geräte und Konflikte. Beheben lässt sich ein gemeldeter Hinderungsgrund im weiterhin offenen Arbeitsbereich.

Sind alle Feste abgeschlossen, steht auf der Jahresübersicht **Geschäftsjahr abschließen** bereit. Der Jahresabschluss prüft und sperrt auch das allgemeine Kassenbuch. Die Daten bleiben einsehbar. Für eine Korrektur wählt ein Admin- oder Write-Konto **Geschäftsjahr wieder öffnen** und gibt den Grund an. Damit öffnet sich das Kassenbuch. Jedes Fest bleibt bis zu seiner eigenen begründeten Freigabe gesperrt. Abschluss und Wiederöffnung erscheinen im Audit-Log.

Der Offlinebetrieb ist vorerst deaktiviert. Bereits vorhandene verschlüsselte Geräteprofile bleiben im jeweiligen Browser erhalten. Ausschließlich dort gespeicherte Altvorgänge erscheinen erst nach einer gesonderten Übernahme im zentralen Kassenbuch. Für die Weiterarbeit das Browserprofil aufbewahren.

## Konto und Sicherheit

Beide Kassiere öffnen ihr eigenes Konto links unter ihrem Namen. Das funktioniert auch vor der Zuweisung eines Arbeitsbereichs.

- **Passwort ändern** verlangt das aktuelle Passwort und bei aktivierter Zwei-Faktor-Anmeldung zusätzlich einen Authenticator- oder Recoverycode. Die aktuelle Sitzung erhält ein neues Cookie. Andere Sitzungen enden.
- **Authenticator einrichten** zeigt einen lokal erzeugten QR-Code und einen manuellen Schlüssel. Den sechsstelligen Code der App bestätigen und die acht einmal angezeigten Recoverycodes sicher verwahren. Jeder Recoverycode kann einmal verwendet werden. Erneuern ersetzt den gesamten Satz.
- **Passkey hinzufügen** vergibt einen Namen für den Schlüssel. Anschließend im Browser mit dem Gerät oder einem Sicherheitsschlüssel bestätigen. Bei der nächsten Anmeldung **Mit Passkey anmelden** wählen. Unter **Passkeys** stehen registrierte Schlüssel und ihre letzte Verwendung.
- **Aktive Sitzungen** zeigt Browser, Beginn, Ablauf und die aktuelle Sitzung. Andere Sitzungen lassen sich einzeln oder zusammen beenden.

Für Passkeys lokal immer dieselbe Adresse verwenden: `http://localhost:8137`. Eine Installation unter eigener HTTPS-Adresse setzt `BONFIRE_WEBAUTHN_ORIGIN` auf die von den Browsern verwendete Origin einschließlich eines abweichenden Ports. Ein vollständiger Restore stellt auch die registrierten Passkeys des Sicherungszeitpunkts wieder her. Nach dem Restore zwischenzeitlich entfernte Schlüssel prüfen.

## Verwaltung

Unter **Verwaltung → Benutzer** wählt ein Admin die Rolle und die freigegebenen Arbeitsbereiche eines Kontos. Freigaben wirken nur für **Read**: Admin und Write arbeiten in allen Arbeitsbereichen.

Unter **Verwaltung → Benutzer → Anmelderichtlinie** legt ein Admin die Sitzungsdauer fest: 30 Minuten (Standard), 1, 2, 4, 8 oder 12 Stunden. Die Änderung verlangt das eigene Passwort und bei aktivierter Zwei-Faktor-Anmeldung einen Code; das Audit-Protokoll zeigt „Sitzungsdauer geändert“. Die Dauer gilt für Anmeldungen ab der Änderung, offene Sitzungen behalten ihr Ende. Das Ende steht mit der Anmeldung fest: Arbeiten in BONFIRE verlängert eine Sitzung nicht.

| Rolle | Berechtigung |
| --- | --- |
| **Admin** | Alles, was Write darf. Dazu Benutzer und Freigaben, Backups, Systemstatus, die Integritätsprüfung des Audits und die geschützten Begründungen von Entscheidungen. |
| **Write** | Führt die Bücher aller Kassenbücher und Veranstaltungen: bucht, legt Geschäftsjahre und Veranstaltungen an, bearbeitet und löscht sie, verwaltet Feuerwehrkonten und Vorlagen, gibt Preise, Importe und Zeiträume frei, klärt Konflikte und Gerätevorfälle, schließt ab und öffnet wieder. Sieht Spendenmeldedaten und das Audit aller Arbeitsbereiche, nicht aber Anmeldungen, Konten und Sicherungen der Installation. |
| **Read** | Darf Daten und Audit der freigegebenen Arbeitsbereiche einsehen. Buchungen, Änderungen an Fachdaten und Abschlussfreigaben sind gesperrt. |

Alle drei Rollen verwalten ihr eigenes Passwort, MFA, Passkeys und ihre Sitzungen unter **Konto und Sicherheit**. Bei der Aktualisierung übernimmt BONFIRE bestehende Konten und Zuweisungen. **Leitung** wird **Admin**, **Kassa** wird **Write** und **Prüfung** wird **Read**. Abschlüsse und Ausnahmeentscheidungen bei Gerätevorfällen geben Admin- und Write-Konten frei. Zwischen Buchen und Freigeben trennen diese beiden Rollen nicht: Wer ein Vier-Augen-Prinzip braucht, regelt es organisatorisch. Der bisherige Anmeldename bleibt gültig.

Die Sicherungen umfassen den gesamten Serverbestand mit seinen Geschäftsjahren. Eine Restore-Probe läuft in einer getrennten Datenbank. Die [Anleitung für Backup und Wiederherstellung](docs/VERWALTUNG-BACKUP.md) beschreibt Verschlüsselung, Schlüsselverwahrung und S3-Konfiguration. Die [Anleitung für Audit und Systemstatus](docs/VERWALTUNG-AUDIT.md) erklärt Filter, Rechte und Integritätsprüfungen. Das öffentliche Bild hinter der Anmeldekarte wählt **Admin** unter **Verwaltung → Erscheinungsbild** ([Anleitung](docs/VERWALTUNG-ANMELDEBILD.md)).

Für einen vollständigen S3-Probelauf mit einem lokalen S3-kompatiblen Dienst und einem eigenen Test-Bucket `./ops/accept-s3.ps1` ausführen.

## Entwicklung und Tests

Die Onlineabnahme verwendet ein eigenes Compose-Projekt mit PostgreSQL, synthetischen Daten und zufälligem lokalen Port. Sie prüft die Anmeldung, Geschäftsjahre, Buchungen und den Restore. Für die Browserprüfungen Chromium installieren.

```powershell
./ops/init.ps1
go test ./...
go vet ./...
npm ci
npm test
npm run build
npx playwright install chromium
./ops/accept-online.ps1
```

| Ordner | Inhalt |
|---|---|
| `server/` | Go-Dienst, Backup-Worker und Betreiberbefehl |
| `migrations/` | SQL-Schritte des Schemas, die der Dienst einbettet und der Reihe nach anwendet |
| `web/` | Browseranwendung, Gestaltung und Dokumentrenderer |
| `tests/` | Browser-, API- und Fachtests sowie die mit den Go-Tests geteilten Prüfvektoren |
| `ops/` | Einrichtung, Abnahme, Sicherung, Wiederherstellung und Abdeckung |
| `docs/` | Betriebs- und Verwaltungsanleitungen, README-Bilder in `docs/readme/` |

`compose.yaml` startet die lokale Umgebung; die übrigen `compose.*.yaml` ergänzen sie um Monitoring, reine Betreibersicherung und Wiederherstellungsübungen.

[Teststrategie](docs/testing.md) · [Referenzvergleich](docs/reference-reuse.md) · [Offline derzeit deaktiviert; Spezifikation offen](docs/offline-backlog.md) · [Issues](https://github.com/d0linger/bonfire/issues) · [Releases](https://github.com/d0linger/bonfire/releases)

## Betrieb, Aktualisierung und Sicherung

- **Datenhaltung.** PostgreSQL enthält Vorgänge, Revisionen, Konflikte, Audit, Gerätestände, Originaldateien und Anhänge. Im aktuellen Onlinebetrieb bestätigt der Server jede Buchung. Alte, nur lokal vorliegende Gerätesicherungen gesondert aufbewahren.
- **Sicherung.** Der Sicherungsdienst erstellt verschlüsselte Archive nach Zeitplan oder 15 Minuten nach der letzten Buchung, lokal und auf Wunsch in S3, und prüft sie mit Wiederherstellungsproben (**Verwaltung → Sicherung**). Den Sicherungsschlüssel getrennt von den Archiven verwahren. `ops/backup.ps1` ist ein Altwerkzeug für die Entwicklung und schreibt einen unverschlüsselten Abzug. Vorhandene Gerätesicherungen bleiben bis zu einer gesonderten Wiederaufnahme des Offlinebetriebs separat verwahrt.
- **Wiederherstellung.** Archive des Sicherungsdienstes (Format `BONFIRE2`) stellt **Verwaltung → Sicherung → Wiederherstellen** wieder her, auf einem neu aufgebauten Host `operator-backup restore`. Die Schritte beschreibt die [Betriebsanleitung](docs/BETRIEB.md#recovering-an-installation). Die folgenden Skripte gelten nur für Archive des früheren hostseitigen Laufs (`BONFIRE1`): `./ops/verify-restore.ps1 -Path <Sicherung> -KeyFile <Schlüssel>` entschlüsselt das Archiv, legt eine neue Datenbank mit eigenem Namen an, führt eine isolierte App mit Loopback-Port gegen den Klon aus und vergleicht Geschäftsjahre, Arbeitsbereichszuordnung und Originalhashes. `./ops/restore-test.ps1 -Path <Abzug>` stellt nur einen bereits entschlüsselten Abzug wieder her. Der historische Übungslauf mit `-VerifyExercise` prüft zusätzlich Gerätewiederholungen. Der Prüfcontainer wird beendet. Die isolierte Datenbank bleibt zur Nachprüfung verfügbar. Im Ernstfall muss der alte Schreibserver vor der Umschaltung außer Betrieb sein.
- **Aktualisierung.** Die Schritte beschreibt die [Betriebsanleitung](docs/BETRIEB.md#installation-aktualisierung-und-sicherung): Sicherung mit Wiederherstellungsprobe, neue Version starten, Version im Systemstatus prüfen. Mehrere Variablen haben neue Namen: `BONFIRE_DB_PASSWORD` (Eigentümer der Datenbank) heißt `BONFIRE_DB_OWNER_PASSWORD`, `BONFIRE_RUNTIME_PASSWORD` heißt `BONFIRE_DB_PASSWORD`, `BONFIRE_PASSKEY_ORIGIN` heißt `BONFIRE_WEBAUTHN_ORIGIN`, `BONFIRE_PORT` heißt `BONFIRE_HTTP_PORT`, `BONFIRE_TZ` heißt `BONFIRE_TIMEZONE`, und aus `BONFIRE_S3_USE_HTTP=true` wird `BONFIRE_S3_USE_SSL=false`. `./ops/init.ps1` stellt eine vorhandene `.env` um und behält die Werte; die beiden Kennwörter gemeinsam umbenennen.
- **Monitoring.** `/health` prüft die aktive Datenbankverbindung. `/metrics` liefert offene Konflikte und Gerätestände, Synchronisationsfehler, Datenbankgröße und letzten Sicherungszeitpunkt. Mit `docker compose -f compose.yaml -f compose.monitoring.yaml up -d` startet zusätzlich der lokale Prometheus auf Port 9137 mit Alarmregeln. Eine externe Alarmzustellung benötigt ein Betriebsziel. Diagnoseprotokolle enthalten keine Nutzdaten; App und Sicherungsdienst schreiben sie als JSON-Zeilen. Meldet die Oberfläche einen Serverfehler, nennt sie eine Referenz, mit der `docker compose logs app | grep <Referenz>` die Zeile der Anfrage findet. Beim Start prüfen beide Dienste ihre Einstellungen und brechen bei einem falschen Wert mit einer Zeile ab, die die Variable nennt, etwa bei einer `BONFIRE_WEBAUTHN_ORIGIN` mit Pfad oder IP-Adresse oder bei unvollständigen S3-Angaben. Compose meldet den Gesundheitszustand beider Dienste mit `docker compose ps`.
- **Veranstaltungs-WLAN.** Für weitere Geräte ist ein vertrauenswürdiger HTTPS-Endpunkt vor genau dieser Instanz erforderlich. Im lokalen DNS denselben stabilen Namen auf den Veranstaltungsserver auflösen und Zertifikatsvertrauen auf jedem Gerät prüfen. Ein Wechsel des Origins erzeugt einen anderen lokalen Browserspeicher. Die aktuelle Compose-Datei ist für localhost bestimmt.
- **Git.** Lokale Arbeit auf `dev`, Übernahme nach `main` per Pull Request. Übergabepaket, Privatquellen, Kennwörter, DB-Dumps und Testprofile gehören außerhalb des Git-Bestands.

## Früherer hostseitiger Sicherungslauf

Der Sicherungsdienst ersetzt diesen Lauf. Er bleibt für vorhandene `BONFIRE1`-Archive beschrieben. Für die Werkzeuge wird zusätzlich Node.js 26 benötigt. Beispiel für den Betrieb unter PowerShell aus dem Repositoryverzeichnis. Schlüsselverzeichnis und Sicherungsziel vorab mit passenden Zugriffsrechten bereitstellen. Ein Wiederherstellungsschlüssel benötigt eine separate, zugriffsgeschützte Kopie.

```powershell
node ops/crypt.mjs keygen X:/Schluessel/bonfire.key
./ops/rotate-backup.ps1 -Directory Y:/Sicherungen -KeyFile X:/Schluessel/bonfire.key -RetentionDays 30
./ops/verify-restore.ps1 -Path Y:/Sicherungen/<Dateiname>.dump.enc -KeyFile X:/Schluessel/bonfire.key
```

Der Rotationslauf erstellt einen konsistenten Custom-Dump und verschlüsselt ihn mit AES-256-GCM. Nach erfolgreicher Sicherung entfernt er eigene Archivdateien im gewählten Ziel, deren Alter die Aufbewahrungsfrist überschreitet. Der Prüflauf authentisiert das Archiv vor der Wiederherstellung. Die hostseitige Aufgabenplanung kann denselben Rotationsbefehl mit dem Repository als Arbeitsverzeichnis ausführen. Für die temporäre Klartextdatei ein zugriffsgeschütztes, verschlüsseltes Laufwerk verwenden. Dateizugriffsrechte für Schlüssel, Sicherungsziel und temporäres Verzeichnis liegen beim Betriebskonto.

Die [Betriebsanleitung](docs/BETRIEB.md) beschreibt Rollen, Sicherungsprüfung und den Wiederanlauf auf separater Hardware. Aufbewahrungsfristen, Auskunft und die Löschung eines Kontakts beschreibt die Anleitung [Datenschutz](docs/DATENSCHUTZ.md).

## Technische Entscheidungen

Der Browserclient sendet Buchungen über das Go-Backend an PostgreSQL. Beim Abgleich serialisiert eine Zeilensperre die Vorgänge derselben Veranstaltung. Der Server prüft Gerätefolge, Operationsidentität, Digest, erwartete Revision und fachliche Grenzen. Eine ID mit geändertem Inhalt wird abgelehnt. Gleich hohe Beträge verschiedener Vorgänge behalten eigene Identitäten.

Die produktbezogene Marke kommt ausschließlich aus dem Symbol Flame des Pakets `lucide` in der Version aus `package.json`, mit dokumentierten Farben, Abmessungen und Strichstärke 1,7. Der Build erzeugt das transparente SVG und Raster-Icons in 32, 192 und 512 Pixeln. SHA-256 des SVG ist `f12b47ae30d1c088420b3407eae7ad912218208440d851c8c848772ec7f46119`. Die Wortmarke nutzt die übergebenen HTML-Schriftparameter. Renderer und Marke werden lokal gebündelt. Die Oberfläche verwendet IBM Plex Sans (SIL Open Font License 1.1) aus `@fontsource/ibm-plex-sans`, ebenfalls lokal gebündelt. Die Urheber- und Lizenzhinweise aller gebündelten Pakete sammelt der Build in `third-party-notices.txt`, die mit der Anwendung ausgeliefert wird. Farben, Schrift und Komponenten beschreibt der [Designabgleich](docs/DESIGNABGLEICH.md).

Die installierte PWA benötigt für die Finanzfunktionen ein erreichbares Backend. Offline-Erfassung, automatische Nachbuchung und Offline-Belegausgabe sind zurückgestellt.
