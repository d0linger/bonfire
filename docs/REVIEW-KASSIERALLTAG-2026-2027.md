# Review Kassieralltag: Datenpflege 2026/2027, Abläufe und Bedienbarkeit

Stand 9. Dezember 2026, Codestand `main` 5331a2d. Technischer Bericht ohne echte Finanzdaten: Namen, Beträge und Abgleichstabellen liegen in privaten Unterlagen außerhalb des Repositorys. Beispiele hier stammen aus der synthetischen Prüfumgebung („FF Übungsdorf“, „Übungsfest“).

Dieser Bericht enthält Empfehlungen. Die Freigabe kam am 9. Dezember 2026 für alle Punkte; was umgesetzt wurde, steht in Abschnitt 10.

## 1. Vorgehen

- Die lokale Installation wurde gelöscht und aus den Originalunterlagen neu aufgebaut, und zwar über die Oberfläche, so wie es eine Kassierin oder ein Kassier tun würde.
  - Neu erfasst wurden zwei Geschäftsjahre mit eigenen Grenzen (nicht Kalenderjahre), dazu Eröffnung, belegte Kontostände, Journal, Kontakte, Belege und Istbestand.
  - Das erste Jahr wurde abgeschlossen und die Eröffnung ins Folgejahr übernommen.
  - Dazu kamen Veranstaltungen mit Ergebnis laut Abrechnungsblatt bzw. mit zugeordneten Kassenbuchungen sowie eine Geldtaschenliste.
- Vor jedem Schreiben wurden Sicherung, Probelauf (Importvorschau) und Duplikatprüfung gemacht. Unklare Fälle wurden gesammelt statt erfunden. Geplante Beträge und Vorlagen wurden nicht als Buchung erfasst.
- Schreibende Prüfungen von Abläufen liefen nur in einer isolierten Prüfumgebung mit synthetischen Daten.
- Werkzeuge:
  - Playwright für Browserabläufe auf Desktop und Mobil (Pixel 7).
  - axe-core für WCAG 2.2 AA.
  - openpyxl für Arbeitsmappen und XLSX-Exporte.
  - pdfplumber für alle erzeugten PDFs.
  - Word-XML-Auswertung für DOCX-Exporte.
- Zusätzlich lief eine Prüfung der Wegwerfkopie der alten Datenbank: Sie enthielt nichts, was der Neuaufbau nicht wieder enthält.

## 2. Ergebnis der Finanzprüfung

Quelle, Datenbank, Oberfläche, Berichte (PDF) und Exporte (CSV, XLSX, Prüfpaket) stimmen für beide Jahre überein:

- Eröffnung + Einnahmen − Ausgaben = erwarteter Endbestand; Istbestand gleich, Differenz 0.
- Die Übernahme ins Folgejahr entspricht genau dem bestätigten Endbestand; die belegten Kontostände werden mitübernommen.
- Zuordnungen von Kassenbuchungen zu einer Veranstaltung ändern weder Kassenbuch noch Summen. Das Ergebnis zählt einmal in der Veranstaltung.
- Ein Ergebnis laut Abrechnungsblatt erzeugt keine Buchung und doppelt keine Einnahmen.
- Wechselgeld hin und zurück wurde bewusst nicht gebucht (Abgleichsvermerk). Es entsteht kein Scheinumsatz.
- Doppelte Übernahme verhindert: Eine bereits importierte Quellzelle wird abgelehnt; Doppelklick auf „Speichern“ erzeugt keinen zweiten Eintrag.

**Prüfpunkte im Einzelnen:**

| Prüfpunkt | Ergebnis | Grundlage |
|---|---|---|
| Eröffnung + Zuflüsse − Abflüsse = erwarteter Endbestand | erfüllt | beide Jahre: Datenbank, Journal-Export, Abschlussabgleich |
| Interne Überträge erzeugen keine Einnahmen oder Ausgaben | erfüllt | Kein Übertrag ist als Einnahme oder Ausgabe gebucht. Die Verschiebung zwischen den Konten steht nur in den belegten Kontoständen, deren Summe gleich dem Buchbestand ist (Gesamtmodus). |
| Rückgabe von Wechselgeld erzeugt keinen Umsatz | erfüllt | echte Daten: Wechselgeld hin und zurück nicht gebucht; synthetisch: Ergebnis = Einnahmen − Ausgaben, nicht Endzählung |
| Veranstaltungsumsatz zählt nicht doppelt | erfüllt | Ergebnis laut Abrechnungsblatt ohne Buchung; zugeordnete Buchungen zählen einmal, Kassenbuch unverändert |
| Bestehende Zahlungen ohne neue Buchung zuordnen | erfüllt | Zuordnung von vier Buchungen zu einer Veranstaltung |
| Privatauslagen und Erstattungen nicht doppelt | erfüllt im Bestand | jede Erstattung einmal als Ausgabe; kein gleicher Betrag am selben Tag doppelt. Die Vorgänge „Privatauslage/Erstattung“ wurden nicht durchgespielt. |
| Kartenauszahlung doppelt den Umsatz nicht | synthetisch erfüllt | Kartenumsatz als Einnahme, Auszahlung als Übertrag zwischen Konten |
| Fehlender Bestand gilt nicht als bestätigte Null | erfüllt | Abschlussabgleich des offenen Jahres zeigt „Pending“ statt 0 |
| Barüberschuss und Gesamtergebnis getrennt | teilweise | Zeilen je Bereich und „Whole event“ getrennt, aber „Cash surplus“ und „Shared costs“ irreführend (V8) |
| Historische Berichte passen zu den Daten | erfüllt | PDF-Werte gleich Datenbank und Export |

Es wurde kein Rechenfehler der Anwendung gefunden. Die Abweichungen liegen in den Quellen (kopierte und nachträglich geänderte Abrechnungsblätter in der Arbeitsmappe des Folgejahres); sie sind privat dokumentiert und offen zur Klärung.

## 3. Was gut funktioniert und bleiben soll

- **Buchungen einer Veranstaltung zuordnen:** Suche, Mehrfachauswahl, Begründung. Die Summen erscheinen auf der Veranstaltung, das Kassenbuch bleibt unverändert.
- **Ergebnis laut Abrechnungsblatt** für Feste ohne Einzelbuchungen.
- **Jahreswechsel:** Eröffnung aus dem Vorjahr mit einem Schritt; belegte Konten werden automatisch übernommen. Kontakte und Vorlagen gelten über alle Jahre.
- **„Veranstaltung kopieren“** mit Ziel-Geschäftsjahr, Bars, Geldtaschen, Schichten, Preisentwurf und Vorlagen.
- **Mobil:** kein waagrechtes Scrollen auf allen geprüften Seiten, untere Navigation, Dialoge als Blatt.
- **Tastatur:**
  - Der Fokus springt in den Dialog, die Reihenfolge ist sinnvoll, und der Fokusrahmen ist sichtbar.
  - Esc schließt den Dialog, danach steht der Fokus wieder auf dem Auslöser.
  - Der Suchbegriff bleibt nach einem Seitenwechsel erhalten.
- **Briefe** (Sponsoringrechnung Überweisung und Bar, Dankschreiben) deutsch und nach Vorlage der Feuerwehr.
- **Abschlussabgleich** mit Soll, Ist und Differenz; Prüfpaket mit Prüfsummen und Status „unabhängige Prüfung nicht erfasst“. Es wird keine Freigabe vorgetäuscht.

## 4. Befunde und Vorschläge

Status: R = reproduziert, B = beobachtet (belegt, nicht gezielt nachgestellt), H = Hypothese.
Priorität: P0 Finanzintegrität, Sicherheit oder kritischer Funktionsfehler; P1 erheblich oder häufig; P2 nützliche Vereinfachung; P3 optional.

### V1 · P0 · R — Organisationsprofil gilt nur im Arbeitsbereich, in dem es erfasst wurde

- **Wo:** Verwaltung → Eintrag hinzufügen (Organisationsprofil); Dokumente jeder Veranstaltung und jedes weiteren Geschäftsjahres.
- **Verhalten:**
  - Die Dokumente lesen das Profil nur aus dem aktuellen Arbeitsbereich: `web/app.js` (`rows().find(… Kind === "organization")`, Zeilen 3669, 4917) und `server/original_render.go:49` (`WHERE event=$1 … kind='organization'`).
  - In einem neuen Geschäftsjahr und in jeder Veranstaltung erscheint daher der Hinweis „Es ist noch keine Organisation erfasst“. PDF und Word nennen dann „Fire brigade“ als Absender, ohne Anschrift, IBAN und Steuertext.
- **Nachstellen:**
  1. Prüfumgebung: Profil im Kassenbuch 2040 erfassen.
  2. Veranstaltung öffnen → Dokumente → Spendenbestätigung A6 → PDF zeigt „Fire brigade“.
  3. Neues Geschäftsjahr anlegen → Dokumente → derselbe Hinweis.
- **Umgehung:**
  - Im Kassenbuch jedes neuen Geschäftsjahres lässt sich das Profil erneut erfassen; das wirkt (geprüft).
  - Für Veranstaltungen gibt es keinen Weg, weil „Eintrag hinzufügen“ in der Verwaltung immer auf das Kassenbuch zielt.
- **Folgen:**
  - Spendenbestätigungen (LFK-Spendenblock A6), Abrechnungen, Preislisten und Sponsoringrechnungen aus einer Veranstaltung nennen keinen Aussteller.
  - Nach jedem Jahreswechsel gehen Rechnungen ohne IBAN hinaus, bis jemand den Hinweis bemerkt.
- **Vorschlag:**
  - Das Profil wird ein installationsweiter Stammsatz, wie Kontakte und Vorlagen. Bestehende Arbeitsbereichsprofile bleiben als Historie; das jüngste wird übernommen.
  - Ein ausgestelltes Original behält den Profilstand seines Ausstellungszeitpunkts.
- **Komplexität:** mittel (Server-Render, Client-Lookup, Migration, Tests). Keine Abhängigkeit.
- **Regeln:** Nur die Administration ändert das Profil. Jede Änderung wird auditiert. Archivierte Originale bleiben bytegleich.
- **Abnahme:**
  1. Das Profil wird einmal erfasst und erscheint in Vorschau, PDF, Word und serverseitigem Original jedes Geschäftsjahres und jeder Veranstaltung.
  2. Vor der Änderung ausgestellte Originale bleiben unverändert (Prüfsumme gleich).
  3. Der Hinweis erscheint nur, wenn installationsweit kein Profil existiert.
  4. Regressionstests: neues Geschäftsjahr, Veranstaltung, Original.

### V2 · P1 · R — Berichte und Belege sind englisch und haben ein fremdes Datumsformat

- **Wo:** alle erzeugten Dokumente außer den Briefe-Vorlagen sowie Datumsanzeigen der Oberfläche.
- **Verhalten:**
  - Die Dokumente tragen englische Titel und Texte, auch bei deutscher Oberfläche: „Donation receipt · A6“, „Cash denomination count“, „Event financial statement“, „Closing reconciliation“, „Journal and supporting documents“, „Guest price list“, Preiskarten „Price“. Prüfbericht und Belegregister im Prüfpaket ebenso.
  - Die Daten stehen im ISO-Format. Die Oberfläche zeigt „01/01/2040 – 30/09/2040“, weil `web/workplace.js:346` und `web/admin-audit.js:8` fest `en-GB` verwenden.
- **Folgen:** Belege für Spender, Gäste und Kassenprüfer sind nicht in der Vereinssprache. Datumsangaben sind missverständlich.
- **Vorschlag:**
  - Dokumente folgen der Sprache der Oberfläche, über den vorhandenen Katalog `web/i18n-de.json`.
  - Daten werden im Format der aktiven Sprache ausgegeben (13.06.2040).
- **Komplexität:** mittel (viele Texte, Katalog vorhanden).
- **Abnahme:**
  1. In deutscher Oberfläche ist jedes PDF und jedes Word-Dokument deutsch und hat TT.MM.JJJJ.
  2. Die englische Oberfläche bleibt unverändert.
  3. Ein i18n-Test zählt alle Dokumenttexte ab.

### V3 · P1 · R — Abschluss einer Veranstaltung: Istbestand und spät datierte Gebühren

- **Wo:** Veranstaltung → Abschluss.
- **Verhalten:**
  - Der Abschluss wird mit „Den festgestellten Bestand nach der letzten Buchung erneut bestätigen“ gesperrt, wenn eine Gebühr nach dem Datum des Istbestands liegt. Kartengebühren kommen typischerweise Tage nach dem Fest.
  - Die Meldung nennt weder die Buchung noch das Datum.
  - Den Istbestand muss die Kassierin oder der Kassier selbst ausrechnen, obwohl die Endzählungen der Geldtaschen erfasst sind.
- **Nachstellen:** Prüfumgebung „Übungsfest“: Endzählungen erfassen → Kartengebühr mit Datum zwei Tage nach Festende → Istbestand am Festende → Abschluss gesperrt.
- **Vorschlag:**
  - Die Meldung listet die betroffenen Buchungen mit Datum und Betrag und bietet „Istbestand neu bestätigen“ mit vorbelegtem Datum der letzten Buchung.
  - Der Istbestand wird aus den Endzählungen vorbelegt und bleibt eine bewusste Bestätigung durch eine Person.
- **Regeln:** Der Istbestand wird nie automatisch gespeichert. Die Prüfung der Buchungsreihenfolge bleibt erhalten.
- **Abnahme:**
  1. Die Sperrmeldung nennt jede Buchung nach dem Istbestand.
  2. Der vorbelegte Istbestand entspricht der Summe der Endzählungen.
  3. Ohne Klick auf „Speichern“ entsteht kein Eintrag.

### V4 · P1 · R — Die Zurück-Geste verlässt die Anwendung

- **Wo:** gesamte Anwendung, besonders als PWA am Telefon.
- **Verhalten:** Die Adresse bleibt immer „/“ und der Browserverlauf wächst nicht. „Zurück“ (Android-Geste, Browser) verlässt BONFIRE, statt den Dialog oder die vorige Seite zu schließen.
- **Vorschlag:**
  - Jede Seite bekommt einen eigenen Verlaufseintrag (z. B. `#kassenbuch`, `#veranstaltung/<id>/geldtaschen`). „Zurück“ schließt zuerst einen offenen Dialog und geht dann zur vorigen Seite.
  - Ein Neuladen bleibt auf der Seite.
  - Offline bleibt deaktiviert.
- **Komplexität:** mittel.
- **Abnahme:**
  1. „Zurück“ schließt den Dialog, dann folgt die vorige Seite.
  2. Neuladen und ein Link nach der Anmeldung öffnen dieselbe Seite.

### Weitere Befunde (kompakt)

| Nr. | Prio | Status | Bereich | Befund | Vorschlag (kleinste wirksame Änderung) |
|---|---|---|---|---|---|
| V5 | P2 | R | Import (einmaliger Altbestand) | Die Vorschau listet alle Blätter: Abrechnungsblätter mit Stückelungen erscheinen als buchbare Zeilen, die leere Gegenspalte erscheint als eigene Zeile, eine Saldenzeile wird als Einnahme vorgeschlagen. Formelzellen sind gesperrt. Übernahme Zeile für Zeile; bewusst ausgelassene Zeilen sind nirgends vermerkt. | Filter nach Blatt und Status, Vorgabe Journalblatt; Salden- und Abrechnungszeilen als „keine Buchung“ markieren; geprüfte Zeilen gesammelt übernehmen; „bewusst ausgelassen, Grund“ speichern; Formelzelle mit gespeichertem Wert und sichtbarer Formel nach Bestätigung übernehmen. |
| V6 | P2 | R | Dokumente | „PDF“ bleibt aktiv, wenn eine Voraussetzung fehlt (Preise nicht freigegeben, Barspende ohne Geldtasche); der Klick tut nichts, der Grund steht nur in der Vorschau. Preiskarten werden auch im Kassenbuch angeboten. | Knopf sperren und Grund direkt daneben nennen, mit Link zur Stelle, an der es behoben wird; Preiskarten nur in Veranstaltungen. |
| V7 | P2 | R | Veranstaltung durchführen | „Entnommen aus“ ist Freitext, der Kartenanbieter hat keine Vorgabe, bei Ausgaben steckt die Geldtasche unter „Mehr Details“, Einnahmen werden je Geldtasche einzeln gebucht. | Letzten Wert vorbelegen; Anbieter je Organisation merken; Geldtasche bei Ausgaben in Veranstaltungen sichtbar; Einnahmen aller gezählten Geldtaschen in einem Schritt. |
| V8 | P2 | R | Abrechnung | „Cash surplus“ steht beim Ergebnis laut Abrechnungsblatt (kein Bargeld); die Zeile „Shared costs“ enthält auch Einnahmen (`web/layouts.js:137`, `:170`, `web/export.js:284`); das Belegregister zeigt Beträge ohne Vorzeichen. | „Ergebnis“ bzw. „Keiner Bar zugeordnet“; Vorzeichen im Register. |
| V9 | P2 | R | Exporte für Kassenprüfer | Journal in Cent, technische Typen, Geldtaschen als UUID, unsortiert, ohne Notiz, Veranstaltung und Belegbezug; das Prüfpaket legt Belege als `<hex>.bin` ohne Namen ab. | Zusätzliches Blatt „Prüferansicht“ in XLSX (Euro, deutsche Begriffe, Namen, sortiert); maschinelles CSV-Format unverändert; Belegdateien als `<Journalnr>_<Originalname>`. |
| V10 | P2 | R | Jahresabschluss | Abschluss mit einem Klick, ohne Vermerk; die Meldung zum Kontenabgleich klingt nach Fehler, solange nur der Istbestand fehlt. | Optionaler Abschlussvermerk im bestehenden Dialog, gedruckt im Abschlussbericht (kein neuer Bestätigungsschritt); Meldung „Istbestand fehlt noch“. |
| V11 | P2 | R | Konten einrichten | Drei Schritte mit Fachbegriffen aus dem Code (Schatzkonto, Arbeitsbereichskonto). | Ein Schritt „Konto für dieses Geschäftsjahr anlegen“; Begriffe „Bankkonto/Kasse“. |
| V12 | P2 | R | Belege | Ein Beleg wird über einen eigenen Vorgang „Beleg“ angehängt, die Buchung wird aus einer langen Auswahlliste gewählt. | „Beleg anhängen“ direkt in den Buchungsdetails. |
| V13 | P2 | R | Rechnungen | Eine Rechnung ohne freigegebenen Rechnungstext (Steuerhinweis) entsteht ohne Hinweis. | Hinweis in der Vorschau, kein Sperren. |
| V14 | P2 | R | Mobil, Barrierefreiheit | Die waagrecht scrollbare Geldtaschentabelle ist per Tastatur nicht erreichbar (axe `scrollable-region-focusable`, serious). | `tabindex="0"` und Beschriftung am Scrollbereich. |
| V15 | P2 | R | Druck | Die Preisliste für Gäste ist standardmäßig im Format Letter. | Vorgabe A4. |
| V16 | P2 | B | Veranstaltung durchführen | Pflichtfelder sind nicht markiert; die Auszahlungsmeldung „Select different source and destination accounts.“ nennt das leere Feld nicht. | Pflichtfelder kennzeichnen; Meldung nennt das Feld. |
| V17 | P3 | R | Geldtaschenliste | Textsortierung („Kassa 10“ vor „Kassa 2“). | Natürliche Sortierung. |
| V18 | P3 | B | Buchungsdialog | „Vorgang“ hat 21 ungruppierte Einträge; „Einnahmen“ (Mehrzahl) steht neben „Ausgabe“. | Gruppen (Alltag, Veranstaltung, Sonderfälle); einheitliche Einzahl. |
| V19 | P3 | R | Preise | Der Preisdialog zeigt „Buchungsziel“ und Felder der Quellenklärung für jeden Preis; „Note“ ist unübersetzt; Datum ist Pflicht. | Klärungsfelder hinter „Weitere Angaben“; Übersetzung. |
| V20 | P3 | R | Kassenbuch | „Nr.“ einer importierten Buchung ist die Zellreferenz; der Zuordnungsdialog zeigt `source:<Hash>`. | Journalnummer anzeigen, Quellbezug in die Details. |
| V21 | P3 | B | Mobil | Einige Tippziele sind 22 px hoch (axe ohne Verstoß dank Abstand). | 44 px für Listeneinträge und Filter. |
| V22 | P3 | B | Allgemein | Kein „Zum Inhalt springen“; leere Dokumententabelle ohne Hinweis; „Fehlbetrag“ erscheint mitten im Fest vor den Einnahmen; der Abschluss-Reiter ist sehr dicht. | Sprunglink; Leerzustand; Ergebnis erst nach den ersten Einnahmen bewerten. |
| — | — | H | Geldtaschen | Häkchen im Dialog „Aus Geldtaschenliste hinzufügen“ gehen bei sehr schnellem Klick verloren. | Erst nachstellen, dann beheben. |

Zurückgezogen nach Nachprüfung: Der Verdacht „rohe Feldnamen als zugängliche Namen“ stammte aus dem eigenen Prüfhelfer. Die echten zugänglichen Namen stimmen, und axe meldet in allen geprüften Dialogen keinen Verstoß.

## 5. Abläufe A–G: Ist → Schwierigkeiten → Vorschlag

**A. Geschäftsjahr vorbereiten**
- **Ist:**
  1. Geschäftsjahr anlegen (Sidebar → Geschäftsjahre).
  2. „Anfangsbestand fehlt“ → aus dem Vorjahr übernehmen.
  3. Konten werden übernommen.
  4. Feste über „Veranstaltung kopieren“ übernehmen.
- **Schwierigkeiten:** Das Organisationsprofil fehlt im neuen Jahr (V1). Konten erstmals einrichten braucht drei Schritte (V11).
- **Vorschlag:** V1 und V11. Kein Assistent nötig, der Ablauf ist sonst kurz.

**B. Laufende Buchhaltung**
- **Ist:** Buchung erfassen → Vorgang, Bezeichnung, Datum, Betrag, Zahlweg → „Zuordnung, Beleg und Notiz“ → Speichern. Gefunden wird über die Suche.
- **Schwierigkeiten:** Der Beleg wird über einen eigenen Vorgang angehängt (V12). Die Vorgangsliste ist lang (V18). Das Datumsformat ist fremd (V2).
- **Vorschlag:** V12, V18, V2.
- **Nicht geprüft:** Korrektur einer gebuchten Buchung mit echten Daten, Kontenzuordnung „ein“ mit echten Daten (beide Jahre laufen ohne Kontenzuordnung).

**C. Veranstaltung vorbereiten**
- **Ist:**
  1. Anlegen oder kopieren.
  2. Geldtaschen aus der Liste übernehmen.
  3. Wechselgeld mit Stückelung planen.
  4. Preise erfassen und freigeben.
  5. Preiskarten und Preisliste drucken.
  6. Zählblatt drucken.
- **Schwierigkeiten:**
  - Ohne freigegebene Preise tut „PDF“ nichts (V6).
  - Die Preisliste ist im Format Letter (V15) und englisch (V2).
  - Der Preisdialog ist überladen (V19).
- **Vorschlag:** V6, V15, V19.
- **Nicht geprüft:** Verantwortliche bzw. Schichten.

**D. Veranstaltung durchführen**
- **Ist (synthetisch am Desktop durchgespielt):** Wechselgeld ausgeben, Nachschub, Ausgabe aus einer Geldtasche, Spende, Kartenumsatz, Gebühr und Auszahlung.
- **Nicht durchgespielt:** Abschöpfung während des Festes, Eingaben am Telefon. Mobil wurden nur Layout, Dialoge, Tastatur und Barrierefreiheit geprüft.
- **Schwierigkeiten:** Freitext-Quelle, keine Vorgabe für den Kartenanbieter, die Geldtasche bei Ausgaben ist versteckt (V7). „Zurück“ verlässt die App (V4).
- **Vorschlag:** V7, V4.

**E. Veranstaltung abrechnen**
- **Ist:**
  1. Endzählung je Geldtasche.
  2. Einnahmen je Geldtasche buchen.
  3. Istbestand selbst ausrechnen und erfassen.
  4. Kassenbuchungen zuordnen.
  5. Abschluss.
  6. Abrechnung erzeugen.
- **Schwierigkeiten:**
  - Den Istbestand rechnet die Kassierin oder der Kassier selbst, und spät datierte Gebühren sperren ohne Hinweis (V3).
  - „Cash surplus“ und „Shared costs“ sind missverständlich (V8).
  - Wo das Geld gerade ist, zeigt die Geldtaschenübersicht gut. Was schon im Journal steht, zeigt die Zuordnungsliste.
- **Vorschlag:** V3, V8. Den Unterschied zwischen historischer Endzählung und aktuellem Kassenbestand beibehalten.

**F. Sponsoring und Spenden**
- **Ist:** Kontakt wählen, Sponsoring oder Spende buchen, dann aus der Buchung die Rechnung (Überweisung/Bar), die Spendenbestätigung A6 oder das Dankschreiben (mehrere Empfänger) erzeugen.
- **Schwierigkeiten:**
  - Der Aussteller fehlt in Veranstaltungen (V1).
  - Es gibt keinen Hinweis bei fehlendem Rechnungstext (V13).
  - Sponsoringrechnungen werden einzeln erzeugt; eine Sammelerstellung fehlt (B).
- **Vorschlag:** V1, V13. Sammelerstellung von Rechnungen nur, wenn sich das wiederholt (bei einem großen Fest viele gleichartige Rechnungen).
- **Nicht geprüft:** Eine Übersicht offener Rechnungen wurde nicht gefunden und nicht gezielt gesucht.

**G. Geschäftsjahr abschließen**
- **Ist:**
  1. Belegte Kontostände erfassen.
  2. Istbestand erfassen.
  3. Abgleich (Soll, Ist, Differenz).
  4. Abschluss.
  5. Prüfpaket erzeugen.
  6. Übernahme ins Folgejahr.
- **Schwierigkeiten:**
  - Die Meldung im Kontenabgleich klingt nach Fehler (V10).
  - Es gibt keinen Abschlussvermerk (V10).
  - Das Prüfpaket ist für Menschen schwer lesbar (V9) und englisch (V2).
- **Vorschlag:** V10, V9, V2.
- **Status:** Die Zustände „Arbeitskopie“, „vorläufig“, „abgeschlossen“ und „unabhängige Prüfung nicht erfasst“ sind unterscheidbar. Eine Prüfungsfreigabe wurde nicht vorgetäuscht.

## 6. Fehlende Funktionen mit belegtem Nutzen

- **Installationsweites Organisationsprofil (V1):** Dafür gibt es einen belegten Fehler.
- **Prüferansicht im Export (V9):** Der Kassenprüfer liest heute Cent und UUIDs.
- **Wiederkehrende Buchungen (P3):** Bankspesen, Buchungsentgelte und Zinsen kommen jedes Quartal; der Nutzen ist gering.
- **Nicht empfohlen** (kein belegter Bedarf, schon vorhanden oder zu groß):
  - Assistent für den Jahreswechsel: Der Wechsel ist schon kurz.
  - Sammelzuordnung: Die Zuordnung erlaubt bereits Mehrfachauswahl.
  - Zentrales Aufgaben-Dashboard: Die Hinweise sitzen bereits an Übersicht und Abschluss.

## 7. Schnelle Verbesserungen und größere Änderungen

- **Schnell, klein:**
  - V6: Knopf sperren und Grund nennen.
  - V8: Beschriftungen der Abrechnung.
  - V14: `tabindex` am Scrollbereich.
  - V15: A4 als Vorgabe.
  - V16: Pflichtfelder kennzeichnen, Meldung nennt das Feld.
  - V17: natürliche Sortierung.
  - V18: Begriffe.
  - V20: Nummernanzeige.
  - V10: Meldungstext.
- **Mittel:**
  - V1 (zuerst).
  - V2.
  - V3.
  - V4.
  - V9.
  - V10: Vermerk.
  - V12.
  - V13.
- **Größer:**
  - V5: Import.
  - V7: Vorgaben bei Festen.
  - V11: Kontoeinrichtung.
  - Sammelerstellung von Rechnungen.

## 8. Tests

**Ausgeführt auf `main` 5331a2d (sauberer Arbeitsbaum):**
- `npm test`: 101 von 101 bestanden.
- eslint ohne Warnung.
- `npm audit` ohne Befund.
- Go-Transaktionssuite gegen eine Wegwerf-PostgreSQL: bestanden (`ok`, 496 s).

**Browser auf synthetischen Daten:**
- Kompletter Festablauf bis Abschluss und Prüfpaket.
- Alle Dokumentarten in Kassenbuch und Veranstaltung: erzeugbar oder mit Grund gesperrt.
- Preise mit Doppelklicktest.
- Tastatur, Kontext beim Seitenwechsel, Zurück-Geste.
- Mobil (Pixel 7).
- axe WCAG 2.2 AA auf Desktop und Mobil.

**Mit echten Daten über die Oberfläche (privat abgeglichen):** zwei Geschäftsjahre, Abschluss, Übernahme, Veranstaltungen, Exporte.

**Nicht ausgeführt:**
- Gleichzeitige Bearbeitung und Verbindungsabbruch im Browser. Serverseitig decken bestehende Go-Tests Sperren, Wiederaufnahme nach Abbruch und Gerätekonflikte ab (`prelock_test.go`, `transaction_recovery_test.go`, `wallet_receipts_test.go`).
- Bildschirmleser.
- iOS-Gerät.

**Vorgeschlagene Regressionstests** (mit der jeweiligen Behebung):
- Profil in neuem Geschäftsjahr und Veranstaltung, mit bytegleichem Original (V1).
- Dokumenttexte und Datumsformat je Sprache (V2).
- Sperrmeldung nennt spät datierte Buchungen (V3).
- Verlauf und „Zurück“ (V4).
- Gesperrter Knopf mit Grund (V6).
- Prüferansicht-Summen gleich den CSV-Summen (V9).

## 9. Umsetzungsplan (nach Freigabe)

Wegen des Prüfkontingents möglichst wenige, gebündelte PRs:

- **Sofort, ohne Code (Betrieb):** In laufenden Installationen das Organisationsprofil im Kassenbuch jedes neuen Geschäftsjahres erfassen, bis V1 ausgeliefert ist.
- **PR 1:** V1 (P0) und die schnellen Verbesserungen aus Abschnitt 7.
- **PR 2:** V2, V3, V4 (P1).
- **PR 3:** P2-Paket: V9, V10, V12, V13, V11.
- **Später, nur bei Bedarf:** V5 (falls weiter aus Arbeitsmappen importiert wird), V7, Sammelerstellung von Rechnungen.

Unverändert bleiben:
- Offline deaktiviert; Mehrbenutzerbetrieb, PWA, Desktop und Mobil.
- Konfigurierbare Geschäftsjahre und Kontenzuordnung.
- Gemeinde/Globalbudget ausgeschlossen; keine Kassensystem- oder Einlassfunktionen.
- Rechte, Audit, archivierte Dokumente und das freigegebene Design.

## 10. Umsetzung (9. Dezember 2026)

Alle Punkte V1–V22 und H in einem Branch und einem PR nach `dev`, wegen des Prüfkontingents gebündelt. Die drei offenen Dependabot-Updates (globals, lucide, Playwright) sind mit drin.

| Nr. | Umgesetzt | Entscheidung |
|---|---|---|
| V1 | Ein Organisationsprofil für die ganze Installation. Die Verwaltung bearbeitet dieses eine Profil, vorbelegt mit allen Feldern und Logo. | Keine Migration: Das zuletzt gespeicherte Profil gilt, die bisherigen bleiben als Historie. Ausgestellte Originale behalten ihren Profilstand. |
| V2 | Dokumente in der Sprache der Oberfläche, deutsche Daten als TT.MM.JJJJ, auch in der Oberfläche. | Namen, Bezeichnungen und Notizen bleiben, wie erfasst. Ein Original ohne Sprachangabe ist deutsch. |
| V3 | Die Abschlussprüfung nennt jede Buchung nach dem Istbestand mit Datum, Art und Betrag und bietet „Istbestand neu bestätigen“. | Vorbelegung aus den Endzählungen; gespeichert wird nur durch eine Person. |
| V4 | Jede Seite hat einen eigenen Verlaufseintrag. „Zurück“ schließt zuerst Dialog oder Menü. | Neuladen und Links öffnen dieselbe Seite, wenn das Konto sie öffnen darf. |
| V5 | Importvorschau je Blatt mit Filtern; Salden-, Übertrags- und Zählzeilen sind „keine Buchung“; geprüfte Zeilen gesammelt übernehmen. | Bewusst ausgelassene Zeilen werden mit Grund als Quellenfrage vermerkt. |
| V6 | Gesperrte Knöpfe mit Grund und Link zur Stelle, an der es behoben wird. Preisdokumente nur in Veranstaltungen. | — |
| V7 | Einnahmen aller gezählten Geldtaschen in einem Schritt; Kartenanbieter als Vorschlagsliste mit üblichem Anbieter im Profil; letzte Werte vorbelegt; Geldtasche bei Ausgaben im Fest sichtbar. | Vor dem Buchen wird der Plan erneut geprüft. |
| V8 | „Ergebnis nach bezahlten Kosten“ und „Keiner Bar zugeordnet“; Vorzeichen im Belegregister. | — |
| V9 | Blatt „Prüferansicht“ im XLSX (Euro, deutsche Begriffe, Namen, sortiert, Summenzeile mit Formeln); Belegdateien als `<Journalnr>_<Name>`. | Die Journalnummer ist die Position in der Prüferansicht des ganzen Arbeitsbereichs; auch mit gewähltem Zeitraum behält jede Buchung ihre Nummer. Das CSV bleibt maschinell. |
| V10 | Optionaler Abschlussvermerk (bis 500 Zeichen) im bestehenden Dialog, gedruckt im Abschlussbericht; Meldungen „Anfangsbestand fehlt noch“ und „Istbestand fehlt noch“. | Neue Spalte über Migration 056; der Audit-Auslöser bleibt unverändert. |
| V11 | „Bankkonto oder Kasse anlegen“ mit Geschäftsjahr und optionalem Anfangsbestand in einem Schritt. | Neue Serveraktion `create-in-year`, mit denselben Prüfungen und Audit-Einträgen wie die drei Einzelschritte. |
| V12 | „Beleg anhängen“ direkt in den Buchungsdetails. | — |
| V13 | Hinweis in der Vorschau, wenn kein freigegebener Rechnungstext im Profil steht. | Der Hinweis sperrt nicht. |
| V14 | Die Geldtaschentabelle ist per Tastatur erreichbar und beschriftet. | — |
| V15 | Preisliste für Gäste standardmäßig A4. | Letter nur, wenn Vorlage oder Auswahl es nennen. |
| V16 | Pflichtfelder mit Stern und Erklärung; leere Seite einer Umbuchung oder Auszahlung wird benannt. | Der Stern kommt aus dem Stylesheet und wird nicht vorgelesen. |
| V17 | Natürliche Sortierung der Geldtaschen in Liste, Tabelle, Auswahl und Sammeldialog. | — |
| V18 | Vorgänge in vier Gruppen (Alltag, Sponsoring und Rechnungen, Bei Veranstaltungen, Sonderfälle); „Einnahme“ in der Einzahl. | Summen heißen weiter „Einnahmen“. |
| V19 | Klärungsfelder unter „Weitere Angaben“; „Arbeitsbereich“ statt „Buchungsziel“; Datum „Gültig ab“. | „Note“ war schon übersetzt. Das Datum bleibt Pflicht und vorbelegt. |
| V20 | Journalnummer statt Zellreferenz in Liste, Zuordnungs- und Entfernen-Dialog; Suche nach der Nummer. | Der Server nummeriert wie die Prüferansicht; dieselbe Nummer steht auch in Exporten eines Zeitraums. Der Quellbezug steht nur in den Details. |
| V21 | 44 px für Buchungstexte, Filter, Chips, Sortierknöpfe und „Anfangsbestand fehlt“ auf schmalen und Touch-Bildschirmen. | Desktop mit Maus bleibt dicht. |
| V22 | „Bisheriges Ergebnis“ ohne rote Wertung, bis Einnahmen gebucht sind; Satz statt leerer Tabelle im Belegregister; Trennlinien in der Abschlussprüfung. | Der Sprunglink war vorhanden; ein Test sichert ihn jetzt ab. |
| H | Nicht nachstellbar. Ein Regressionstest setzt Häkchen sofort beim Öffnen. | Mit Maus und Touch, deutsch und englisch, sofort und nach dem Öffnen: Der Dialog wird nicht neu aufgebaut, kein Häkchen geht verloren. Der erste Fehlschlag waren Klicks unterhalb des sichtbaren Bereichs. |

Nicht im Code, sondern im Betrieb: In der Produktivumgebung werden IBAN und vollständige Anschrift im Profil ergänzt. Die Abweichungen in den Quellen (Abschnitt 2) sind dort bereits bereinigt.
