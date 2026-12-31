# Audit-Log und Systemstatus

**Admin** öffnet Audit und Systemstatus über **Verwaltung**. **Write** sieht und exportiert das Audit aller Arbeitsbereiche, Geschäftsjahre, Feuerwehrkonten und der Geldtaschenliste, **Read** das Audit der freigegebenen Arbeitsbereiche. Anmeldungen, Konten und Sicherungen der Installation, die Integritätsprüfung und der Systemstatus erfordern **Admin**.

## Einen Vorgang prüfen

Nach Benutzer, Aktion, Geschäftsjahr, Arbeitsbereich und Datum filtern. „Bis einschließlich“ bezieht sich auf den ganzen Tag in Europe/Vienna. Die Suche findet unter anderem Objektkennungen und Ereignisnummern. Die Aktionsbezeichnung klappt die Details direkt unter dem Eintrag auf und wieder zu. Mehrere Einträge lassen sich gleichzeitig öffnen. Bei finanziellen Berichtigungen kommen der ursprüngliche und der berichtigte Centbetrag sowie Revisionen aus dem Storno- und Ersatzjournal. Die Zeit der Serverannahme und eine vorhandene lokale Erfassungszeit stehen getrennt in der Ansicht. Seit Migration 038 speichert das Audit zu jedem Konto eine technische Kennung (`user#…`). Ihren Namen behalten das Konto `leitung`, das vor der Wahl des ersten Kontonamens eingerichtete Installationen noch haben, sowie Dienste und Datenbankrollen wie `service/system` oder `database/postgres`. Ältere Einträge können noch einen Anmeldenamen enthalten, den die Ansicht ebenso in die Kennung umrechnet. Ausgenommen sind `System` und `Operator`: Frühere Versionen schrieben Betriebsvorgänge und gleichnamige Konten gleich, daher erscheinen solche Einträge als `legacy/System` und `legacy/Operator`. Die Ansicht und der Export zeigen dafür das Konto: Anzeigename und Anmeldename in Klammern, ohne Anzeigenamen nur den Anmeldenamen. Der Benutzerfilter findet ein Konto über Anmeldenamen, Anzeigenamen oder Kennung. Eine Kennung ohne bestehendes Konto bleibt stehen, ebenso Dienste wie `service/system`. Der Auftragsverlauf unter **Backup** zeigt die Konten genauso. Aufträge aus der Zeit vor Migration 038 können dort den damals gespeicherten Anmeldenamen behalten, und ein Backupstatus über 4 MiB erscheint mit den gespeicherten Kennungen. Seit Migration 038 zeigt „Field changes“ direkt am Ereignis die geänderten Felder mit ihrem alten und neuen Wert. [Feldvergleich und Beispiele](change-audit.md)

Der CSV-Export verwendet die aktiven Filter und den serverseitigen Berechtigungsumfang. Über 10.000 Treffer oder mehr als 8 MiB Feldänderungen erfordern eine engere Auswahl. Der Export selbst erzeugt einen Betriebseintrag. Die Schnittstelle gibt nur ausgewählte Metadaten aus. Kontengeheimnisse, Geburtsdatenfelder, Belegdateien und komplette Datensätze werden nicht in diese Ansicht übernommen. Die allgemeine Auditansicht und ihr Export blenden Freitextbegründungen aus. Begründungen sollten ausschließlich fachlich erforderliche Informationen enthalten.

## Was die Integritätsprüfung belegt

Migration 020 erzeugt einen Ausgangsstand aus der vorhandenen Historie. Neue Ereignisse werden in derselben Datenbanktransaktion wie der fachliche Vorgang in die jeweilige SHA-256-Kette aufgenommen. Sperren pro Kette ordnen gleichzeitige Einträge. Die Prüfung liest einen konsistenten Stand, berechnet die Hashes erneut und kontrolliert Verknüpfungen, Länge, Kettenkopf und fehlende Siegel. Zum Nachweis gehören die beim Eintrag bereits vorhandenen Finanzrevisionen und unveränderlichen Operationsmetadaten.

BONFIRE prüft beide Ketten jeden Sonntag um 04:00 Uhr (Europe/Vienna) von selbst. Lief die App da nicht, oder ist die Version mit dieser Prüfung neu, folgt die Prüfung innerhalb einer Minute nach dem Start. **Protokollketten prüfen** im Audit-Log startet eine Prüfung von Hand; läuft gerade schon eine, weist BONFIRE darauf hin. Seit Schema 70 bleibt jedes Ergebnis in der Tabelle `audit_checks`: Zeitpunkt, Zahl der Einträge, Prüfwert des letzten Eintrags und bei einer Prüfung von Hand das Konto. Die nächste Prüfung sucht den Prüfwert der letzten ohne Fund wieder. Deshalb fällt auch auf, wenn jemand Einträge am Ende entfernt und den Kettenkopf darauf zurücksetzt, selbst wenn danach neue dazugekommen sind. Die Anwendung kann Ergebnisse hinzufügen, aber nicht ändern oder löschen. Im Audit-Log selbst steht eine Prüfung nicht, sonst würde sie das Protokoll verlängern, das sie gerade geprüft hat.

Die laufende Anwendung hat Leserechte auf die Siegel, der Datenbanktrigger schreibt sie. Eine nachträgliche Prüfung kann frühere, bereits vor Migration 020 veränderte Daten nicht erkennen. Wer Datenbank und sämtliche Kettenköpfe mit Eigentümerrechten ersetzen kann, kann auch einen neuen konsistenten Stand erzeugen. Unabhängig aufbewahrte verschlüsselte Sicherungen und deren Prüfwerte bleiben daher wichtige Nachweise.

## Wenn die Prüfung etwas findet

Passt ein Eintrag nicht zu seinem Siegel oder fehlt einer, steht bei allen Admins ein roter Hinweis auf der Übersicht und im Systemstatus. Er lässt sich nicht wegklicken und verschwindet erst, wenn eine spätere Prüfung nichts mehr findet. Die [Meldeadresse der Sicherungen](VERWALTUNG-BACKUP.md) erhält eine Nachricht, und die Messwerte zeigen es an. **Eintrag … öffnen** führt zum ersten Eintrag, der nicht passt; bei einer Lücke ist das der erste dahinter. Fehlen Einträge am Ende, gibt es keinen, und der Knopf fehlt.

1. In der Datenbank nichts ändern und nichts „reparieren“. Neu berechnete Siegel würden den Nachweis vernichten.
2. Den jetzigen Stand mit **Jetzt sichern** festhalten und das Archiv herunterladen. Dazu das letzte Archiv von vor der letzten Prüfung ohne Fund herunterladen, bevor die Aufbewahrung es löscht.
3. Klären, wer seit der letzten Prüfung ohne Fund auf den Host oder direkt auf die Datenbank zugegriffen hat, und ob es einen Fehler am Datenträger gab. Die App selbst kann bestehende Einträge und Siegel nicht ändern.
4. Das frühere Archiv auf einem anderen Rechner oder in einem eigenen Compose-Projekt wiederherstellen und den genannten Eintrag dort vergleichen. Erst danach entscheiden, ob der frühere Stand übernommen wird.

„Nicht abgeschlossen“ heißt nur, dass eine Prüfung nicht zu Ende kam, etwa weil die Datenbank nicht antwortete. BONFIRE versucht es nach sechs Stunden wieder. Ein früherer Fund bleibt dabei bestehen.

## Prüfung der Bücher

Eine Minute nach der letzten Eingabe merkt sich BONFIRE die Zahlen jedes Arbeitsbereichs: Buchungen, Belege, Dokumente, Anfangsbestand, Einnahmen, Ausgaben, Buchbestand, gezählten Bestand und Ergebnis. Nach jeder Aktualisierung und jede Nacht um 04:10 Uhr (Europe/Vienna) rechnet es alle neu und prüft dreierlei: ob sie noch dieselben sind wie vorher, ob jede abgeschlossene Veranstaltung und jeder freigegebene Zeitraum noch ergibt, was beim Abschluss freigegeben wurde, und ob ein zweiter Rechenweg auf denselben Buchbestand kommt. Wurde seit dem Merken etwas erfasst, entfällt der Vergleich mit vorher. Was die erste Prüfung einer Installation findet, zeigt sie nur an, denn es war schon vorher so.

**Betriebsprüfungen** im Systemstatus nennt das letzte Update und die letzte Prüfung der Nacht. **Alle Zahlen vergleichen** listet jede Zahl, **Jetzt prüfen** startet eine Prüfung von Hand. Seit Schema 74 steht jedes Ergebnis in der Tabelle `book_checks`. Ließ sich nicht rechnen, versucht es BONFIRE nach zehn Minuten wieder; gesperrt wird deshalb nichts.

### Wenn eine Zahl abweicht

Alle Konten sehen dann einen roten Hinweis auf der Übersicht, und die Bücher lassen sich nur lesen: Die Datenbank lehnt jede Änderung der App an ihnen ab. Verwaltung und Sicherungen arbeiten weiter. Was in einem Formular steht, bleibt stehen, und ein am Handy fotografierter Beleg bleibt dort und geht später von selbst hinaus. Die [Meldeadresse der Sicherungen](VERWALTUNG-BACKUP.md) erhält eine Nachricht.

1. **Alle Zahlen vergleichen** öffnen. Oben steht, was wo abweicht, darunter jede Zahl aller Jahre.
2. Stimmen die neuen Zahlen, etwa weil ein Update einen Fehler behoben hat: den Grund angeben, mit dem Passwort bestätigen und **Zahlen annehmen** wählen. Danach können alle weiterarbeiten. Das Audit-Log hält Konto und Zeitpunkt fest, den Grund mit den übrigen Begründungen.
3. Stimmen sie nicht, nichts annehmen. Entweder unter **Verwaltung → Backup** die Sicherung von vor dem Update wiederherstellen und die frühere Version starten; was seit dieser Sicherung erfasst wurde, fehlt dann und ist neu einzutragen. Oder auf eine Version warten, die den Fehler behebt. Sobald eine Prüfung alle Zahlen wieder wie vorher findet, auch eine mit **Erneut prüfen**, hebt sie die Sperre auf.

## Betriebsdaten lesen

**Betriebsprüfungen** im Systemstatus nennt Zeitpunkt und Ergebnis der letzten Integritätsprüfung. Darunter stehen die Prüfungen etwa eines Jahres, die letzten vier offen, die übrigen unter **Frühere Prüfungen**, jeweils mit „Automatisch“ oder dem Konto und der Zahl der Einträge.

Systemstatus zeigt Build-ID der laufenden Binärdatei, Laufzeit des Prozesses, PostgreSQL-Version und Schema, Datenbankgröße, Sitzungen, Verbindungsbelegung und offene Klärfälle. Die freie Kapazität beschreibt unter Linux das Dateisystem des App-Containers. Das Datenbankvolume kann separat liegen. Zeitpunkte und letzte Ergebnisse der Ziel- und Restore-Läufe liefert der Backupdienst. Fehlende Messungen erscheinen als unbekannt. Der HTTP-Fehlerzähler gilt seit Prozessstart und umfasst auch abgewiesene Anfragen.

## Abnahme

`tests/admin-audit.mjs` prüft in einem getrennten lokalen Stack zwei Finanzrevisionen, Beträge, maskierte Begründungen, CSV, Jahres-/Arbeitsbereichssicht, Rechte, abgemeldete Sitzungen, Integrität und echte Statusmesswerte. `server/audit_checks_test.go` verändert, entfernt und verschiebt Einträge eines echten Protokolls und erwartet jedes Mal den richtigen Eintrag im Ergebnis. `tests/audit-checks.mjs` prüft die Anzeige auf Übersicht, Systemstatus und Audit-Log und läuft gegen Ende von `ops/accept-online.ps1`, denn nichts, was die übrigen getan haben, darf die Ketten unterbrechen. `tests/book-checks.mjs` folgt ihr: Alle Bücher, die die übrigen Suiten hinterlassen, müssen stimmen, danach verändert sie in der Datenbank einen Betrag. Vor dem Aufruf `BONFIRE_URL` auf den zufälligen Loopback-Prüfport setzen. Das Skript verwendet synthetische Datensätze.
