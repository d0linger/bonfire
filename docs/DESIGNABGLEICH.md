# BONFIRE im Vergleich zur Designübergabe

Grundlage sind die Designübergabe v1.0, die ursprüngliche Wortmarke, die Feuerwehr-Oberfläche und der Auftrag v0.5. Der frühere Einstieg führte nach der Anmeldung direkt zur Gerätevorbereitung. Dadurch blieben sämtliche Hauptmodule verborgen, bis ein lokales Profil gespeichert war.

| Bereich | Wo er jetzt erreichbar ist | Nachweis und Grenzen |
| --- | --- | --- |
| Einstieg und Orientierung | Nach der Anmeldung öffnet sich **Übersicht** mit Arbeitsbereich, Zeitraum, Kontostand laut Buchungen, Einnahmen, Überschuss, Aufgaben und letzten Buchungen. Bei einem bestehenden verschlüsselten Profil erscheint zuerst das lokale Entsperren. | `tests/workplace.mjs` prüft den Saldo anhand von Buchungen, Sitzungswiederaufnahme und acht Menüpunkte ohne Gerätezuteilung. |
| Marke und Navigation | Die Seitenleiste trägt Flamme, BONFIRE und Feuerwehrfinanzen. Im Arbeitsbereich erscheinen Feuerwehrrot, helle Arbeitsflächen, anthrazitfarbene Navigation und gelbe Aktivmarkierung. Das Organisationslogo wird separat verwaltet. | Logoquelle und Hash sind im Build dokumentiert. Bildschirmaufnahmen für Desktop und Mobilansicht entstehen im Arbeitsplatztest. Die Abnahme der installierten Icons auf den Zielgeräten ist offen. |
| Kassenbuch | **Kassenbuch** öffnet die Buchungsliste. Im vorbereiteten Profil stehen Erfassung, Filter und Berichtigungen bereit. | Die Prüfungen für Journalfilter, Kontomodus, Storno und Ersatz sind in der Abnahmematrix verlinkt. |
| Veranstaltung | **Veranstaltungen** bündelt Überblick, Geldtaschen, Zahlungen und Kosten, Preise und Druck sowie Sponsoren und Rechnungen. | Die Veranstaltungsübersicht unterscheidet Anfangs- und Endzählung, erfasste Geldtaschen und offene Gerätesiegel. Direkt erreichbar sind Abgleich und Abschlussprüfung. Stückzahlen zeigen während der Eingabe den Betrag je Stückelung und die Gesamtsumme. Die Tests für Geldtaschen und Preise prüfen Zählungen, finanzielle Wirkung und Preisstände. Ergonomie einer kompletten Zählung mit einem Handy in der Hand bleibt offen. |
| Kontakte und Spenden | **Kontakte** führt das Verzeichnis, **Spenden** die Vorgänge des aktiven Arbeitsbereichs. Die Rolle und der vorbereitete Gerätebestand bestimmen die verfügbaren Aktionen. | Getrennte Tests prüfen Archivierung, Rollen, Spendenprüfung und Zugriff auf Meldedaten. |
| Dokumente | **Dokumente** fragt, was erstellt werden soll, und zeigt die Angaben des gewählten Dokuments, die Vorschau und die ausgestellten Originale mit Suche und Korrektur. Die Vorschau erzeugt keine Belegnummer. Die elf Vorlagen bearbeitet ein Admin- oder Write-Konto auf der Seite **Vorlagen** mit Entwurf, Vorschau mit Beispieldaten und Freigabe. Auf schmalen Displays stehen Eingabe, Vorschau und Liste untereinander. | PDF und DOCX werden offline geprüft. Die physische Ausgabe, die Word-Darstellung auf Zielsystemen, alle Formularfelder der privaten Vorlagen und die Freigabe des T3-Hintergrunds bleiben gesonderte Prüfpunkte. |
| Abschluss | **Abschluss** zeigt Perioden und Bearbeitungsstand. Geräteende, vollständiger Abgleich, geklärte Widersprüche und Istvergleich bestimmen die Freigabe. | Finanz-, Konflikt-, Geräteverlust- und Abschlussprüfungen sind im Abnahmebericht aufgeführt. |
| Verwaltung | **Verwaltung** trennt Organisation, Gerät und Sync sowie Datenaustausch. Die Gerätevorbereitung ist eine ausdrückliche Aktion. Die Rolle Read erhält beim Öffnen eines Bereichs weder Schreibrecht noch Nummernreserve. | Der Arbeitsplatztest prüft Sitzungs- und Bereichsrechte sowie die unveränderte Gerätezahl. |
| Mobil und Desktop | Auf dem Desktop und am Tablet bleibt die Seitenleiste sichtbar. Am Handy führt eine Leiste am unteren Rand zu Übersicht, Kassenbuch und Veranstaltungen; **Erfassen** in ihrer Mitte bietet die häufigsten Buchungen des gewählten Arbeitsbereichs, **Mehr** öffnet die übrigen Module darüber. Formulare, Tabellen, Vorschau und Erfassungsaktionen passen sich der verfügbaren Breite an. | Der Browsertest verwendet 1440 und 390 Pixel. Touchbedienung, Screenreader, reale Drucker und ein Veranstaltungs-WLAN auf Zielhardware stehen noch aus. |

## Designvorschau vom 30.11.2026

Die Oberfläche folgt der ausgewählten klickbaren Designvorschau `bonfire-designvorschau.html` in ihrer zweiten Fassung (SHA-256 `82b95d501a57dbb9fa34092bfecd66ffb63d98da3ce500deddea516a878cf861`). Die Vorschau enthielt ausschließlich Demodaten und simulierte Aktionen. Übernommen wurden Gestaltung und Bedienmuster. Daten, Summen und Aktionen stammen unverändert aus den vorhandenen Funktionen der Anwendung.

### Regeln

| Bereich | Regel |
| --- | --- |
| Farben | Anthrazit `#20242B` für die Navigation, helle Arbeitsfläche `#F4F5F7` mit weißen Inhaltsflächen, Feuerwehrrot `#B91C24` für die eine Hauptaktion einer Ansicht und für Markenakzente. Die Linie unter dem Logo ist rot, gelb und weiß. Wiederholte wichtige Aktionen in Listen sind anthrazit, alle übrigen Schaltflächen neutral. Warnungen sind bernsteinfarben und tragen immer Text, bei Bedarf ein Symbol. |
| Schrift | IBM Plex Sans in den Schnitten 400, 500 und 600, lokal aus `@fontsource/ibm-plex-sans` gebündelt (SIL Open Font License 1.1, Lizenztext in `dist/ibm-plex-sans-license.txt`). Es wird keine Schrift von einem fremden Host geladen. Arbeitstext 14 px, am Handy 15 px, Formularfelder am Handy 16 px, Seitentitel 25 px. |
| Zahlen | Beträge rechtsbündig mit tabellarischen Ziffern im Format `de-AT`. Unbekannte Werte erscheinen kursiv mit gestrichelter Linie (`Pending`, `Not recorded`) und nie als Null. Nur eine dokumentierte Differenz von null erhält das Etikett `Balanced`. |
| Flächen | Eine Fläche je Aufgabe mit 8 px Radius und ohne Schatten. Gruppen innerhalb einer Fläche trennt eine Linie statt eines zweiten Rahmens. Die wichtigste Fläche einer Ansicht hat eine rote Oberkante. Schatten zeigen nur überlagernde Ebenen wie Dialoge. |
| Bedienelemente | 40 px Höhe und 6 px Radius, am Handy 44 px. Der Fokus ist ein blauer Rahmen. |
| Mobil | Unter 760 px stehen die Hauptseiten in der Leiste am unteren Rand, die übrige Navigation öffnet **Mehr** als Blatt darüber. Unter 600 px werden Tabellen zu Listen mit beschrifteten Werten. Lange Erfassungsformulare scrollen zwischen Titel und fester Aktionsleiste. |

Die Tokens stehen am Anfang von `web/app.css`. Der Dunkelmodus verwendet dieselben Tokens mit eigenen Werten.

### Zuordnung der Vorschau zu den Ansichten

| Vorschau | Anwendung | Datenquelle |
| --- | --- | --- |
| Navigation mit Geschäftsjahr, Kontextzeile | Seitenleiste, Geschäftsjahr-Auswahl, Kopfzeile mit Organisation und Bereich | vorhandene Navigation und Geschäftsjahre |
| Finanzübersicht | **Overview** mit Buchbestand, Einnahmen, Überschuss, Aufgaben, letzten Buchungen, Monaten und Kontoständen auf einem Bildschirm | `summary()` und `closure()`, `web/cashbook-overview.js` |
| Kassenbuch mit Beständen, Suche, Filtern, Summen | **Cashbook** und **Payments and costs**: Buchbestand über den ganzen Arbeitsbereich, Suche, weitere Filter, entfernbare Filtermarken, unter einem Namen gemerkte Filter, am Rechner Sortierung nach jeder Spalte, Summen der angezeigten Buchungen | `summary()` für Journal und Übersicht, Bestände aus `closure()` |
| Buchungsdetails neben dem Journal | Buchungsdetails als Seitenbereich mit Betrag, Zuordnungen, Belegen und Importnachweis | `bookingDetail()` |
| Buchungsformular | Erfassungsdialog mit Buchungsziel, Datum, Betrag, Zahlweg und Zuordnung | vorhandene Speicherung mit Vorgangsidentität und Wiederaufnahme |
| Veranstaltung, Geldtaschen, Abrechnung | Veranstaltungsübersicht, **Wallets** mit Anfangsbestand, Endzählung, Rückgabe, Bestand und Bareinnahmen je Tasche und Bar, Hinweis auf fehlende Endzählungen; am Handy statt der Tabelle eine Zeile je Geldtasche mit ihrem nächsten Schritt | `counted()`, `cashAfterCount()`, `pooledRevenue()`, `web/event-phone.js` |
| Stückelung und Zählung | Zählformular mit Stückelung, Schnelltasten und mitlaufender Summe | vorhandene Zählung |
| Abschlussvorbereitung | **Closing** mit Gesamturteil, Buchbestand, Istbestand und Differenz je Konto, Sperrgründen mit Sprungziel, Hinweisen und unabhängiger Prüfung | Serverprüfung `ClosingPreview` und `closure()` |
| Kontakte und Sponsoring | **Contacts** mit Adresse, zugesagtem und offenem Betrag | `sponsorshipStatus()` |
| Dokumente | Dokumentstudio mit Vorlage, Vorschau, Archiv und Nachdruck | vorhandene Dokumentausgabe |

### Notwendige Abweichungen

- Die Oberfläche erscheint wie die Vorschau standardmäßig deutsch. Die Schaltfläche neben dem Hell-Dunkel-Umschalter wechselt zu Englisch; die Wahl bleibt im Browser gespeichert. Erzeugte Dokumente (PDF, DOCX, Exporte) behalten ihre bisherige Sprache und Form.
- Am Handy hält die Leiste am unteren Rand nur Übersicht, Kassenbuch, Erfassen und Veranstaltungen. Die übrigen Bereiche, darunter Spenden und Verwaltung, sowie Geschäftsjahr und Konto öffnet **Mehr**. Sprache und Farben werden ebenfalls dort gewählt; die Kopfzeile ist eine Zeile hoch und hat den Namen der Seite und die Suche.
- Das Buchungsformular bleibt ein Dialog. Die Vorschau der Geldwirkung vor dem Speichern wurde nicht übernommen, weil sie eine zweite Rechenlogik neben dem Server erfordern würde.
- Buchungsdetails öffnen als Seitenbereich über dem Journal und sind nicht dauerhaft angedockt.
- Das Journal hat keine laufende Buchungsnummer, weil die Anwendung nur Dokumente nummeriert. Die Spalten **In** und **Out** folgen der vorhandenen Vorzeichenregel. Forderungen, Überträge und andere Einträge ohne Wirkung auf die Summen sind gedämpft dargestellt.
- Datumsangaben behalten das bisherige Format der Anwendung.
- Zählung und Rückgabe verwenden die vorhandenen Formulare und sind kein eigener zweistufiger Ablauf.
- Der Dunkelmodus bleibt erhalten. Die Vorschau zeigte nur das helle Thema.
- Eingabefelder haben einen dunkleren Rand als in der Vorschau. Deren Rand erreichte auf weißem Grund nur 1,6:1; ein Feld ist aber allein an seinem Rand erkennbar und braucht dafür 3:1 (WCAG 1.4.11).

Die [Einzelkriterien](AKZEPTANZ.csv) und die [50 Arbeitspakete](IMPLEMENTIERUNGSSTATUS.csv) führen den fachlichen Stand. Der historische Gesamtfall verband beide Offlinegeräte mit Konfliktklärung, manueller Istzählung, Abschluss, Prüfpaket und Restore. Für die Gesamtfreigabe fehlen unter anderem die vollständige Feld- und Seitenprüfung der Vorlagen sowie die Geräte- und Druckabnahme. Der [Abnahmebericht](ABNAHME.md) enthält die ausführbaren Nachweise.
