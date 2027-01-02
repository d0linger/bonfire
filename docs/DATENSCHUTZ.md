# Datenschutz: Aufbewahrung, Auskunft und Löschung

Diese Anleitung beschreibt, welche personenbezogenen Daten BONFIRE speichert, wie lange sie bleiben und wie Anfragen betroffener Personen bearbeitet werden. Die Fristen sind die üblichen gesetzlichen Mindestfristen in Österreich. Die verbindliche Festlegung trifft der Verein. Diese Anleitung ist keine Rechtsberatung.

## Gespeicherte Daten

| Bereich | Inhalt | Zweck |
|---|---|---|
| Konten | Anmeldename, Anzeigename, Rolle, Kennwort als bcrypt-Hash, zweiter Faktor (verschlüsselt), ob er verlangt ist, und die Frist zum Einrichten, Passkeys, Sitzungen, Anmeldungen und abgewiesene Versuche mit Zeitpunkt und Art des Geräts; ein Handy, auf dem der Fingerabdruck eingerichtet ist, merkt sich in seinem Browser den Anmeldenamen | Zugang und Nachvollziehbarkeit |
| Kontakte | Name, Anrede, Adresse, IBAN, Unterscheidungsmerkmal, Geburtsdatum für die Spendenmeldung, verschlüsseltes bereichsspezifisches Personenkennzeichen für Steuern (vbPK SA) aus der Registerabfrage | Belege, Forderungen, Bezahlung von Rechnungen, Spendenmeldung |
| Buchungen | Kontaktbezug und eine Kopie der Belegadresse; bei einer Rechnung und ihrer Bezahlung auch die IBAN des Empfängers | Buchhaltung |
| Wartende Belege | Foto oder Datei eines Belegs, der noch nicht verbucht ist, mit Notiz, Zeitpunkt, Tag und Betrag aus seinem Code und dem Konto, das ihn abgelegt hat | Buchhaltung |
| Kassenprüfungen | Namen der Kassenprüfer, Tag und Ort der Prüfung, Ergebnis und Anmerkungen, das eintragende Konto; Bezeichnung und Betrag der geprüften Buchungen, wie sie an diesem Tag waren | Nachweis der Prüfung |
| Originalbelege | ausgestellte PDF- und DOCX-Dateien mit Name und Adresse; Vermerk, wie und wann ein Original versandt wurde | Buchhaltung |
| Spendenmeldungen | an das Finanzamt übermittelte Daten, auch zu Einnahmen, in deren Bezeichnung „Spende“ steht; neben einer Spende vermerkter Spender oder Grund, warum sie nicht zu melden ist, mit der Bezeichnung der Spende; jede für FinanzOnline erstellte Datei mit ihrer MessageRefId; je Spender und Jahr eine Referenznummer, die nur der Prüfsumme des Kennzeichens zugeordnet ist | Spendenabsetzbarkeit |
| Prüfprotokoll | handelnde Konten pseudonym, geänderte Texte maskiert | Nachvollziehbarkeit |
| Sicherungen | Kopien aller Daten: die Archive des Sicherungsdienstes verschlüsselt, eine manuelle Sicherung mit `ops/backup.ps1` unverschlüsselt | Wiederherstellung |

BONFIRE gibt keine Daten an Dritte weiter. Ein S3-Speicher erhält nur verschlüsselte Archive und täglich ein Siegel des Prüfprotokolls: dessen Länge und zwei Prüfwerte, keine Inhalte. Eine manuelle Sicherung mit `ops/backup.ps1` ist ein unverschlüsselter Datenbankabzug: nur auf einem verschlüsselten, zugriffsgeschützten Laufwerk ablegen und nach dem Aufbewahrungsplan löschen. Die Anwendung setzt nur das technisch notwendige Sitzungs-Cookie, daher ist kein Einwilligungsbanner nötig.

**Aufnahmeort in Belegfotos.** Vor dem Speichern entfernt der Browser aus JPEG- und PNG-Fotos, was das Handy neben dem Bild hineinschreibt, etwa Aufnahmeort, Gerät und Uhrzeit. Fotos über 700 kB verkleinert er dabei, außer die volle Auflösung wird gewählt oder das Bild würde nicht kleiner. Früher gespeicherte oder abgeschickte Belege bleiben, wie sie sind.

**Belege an Buchungen.** Einen hochgeladenen Beleg sieht jedes Konto, das den Arbeitsbereich öffnen darf, auch ein Konto mit der Rolle **Read** oder **Audit**, denn die Kassenprüfung braucht ihn. Das gilt auch für Belege an Spenden. Der Zugriff auf Spendendaten schützt nur Geburtsdatum, Kennzeichen und ausgestellte Spendenbestätigungen, nicht den Inhalt hochgeladener Dateien. Deshalb nur hochladen, was die Buchung belegt, und Geburtsdatum oder Kontonummer auf einem Spendenformular vorher schwärzen, wenn nicht alle Lesenden sie sehen sollen.

**Wartende Belege.** Ein Beleg, der noch auf seine Buchung wartet, gehört zu keinem Arbeitsbereich. Jedes Konto, das Buchungen erfasst (**Admin** und **Write**), sieht ihn mit seiner Notiz und dem Namen des Kontos, das ihn abgelegt hat; ein Konto mit der Rolle **Read** oder **Audit** sieht ihn nicht. **Beleg entfernen** löscht Datei und Notiz, anders als bei einem verbuchten Beleg; ältere Sicherungen enthalten beide, bis sie nach dem Aufbewahrungsplan entfallen. Mit der Buchung wird daraus ein Beleg an ihr, für den der vorige Absatz gilt. Den quadratischen Code eines Kassenbons liest BONFIRE auf dem Gerät, das Foto geht dafür an keinen anderen Dienst; übernommen werden nur Zeitpunkt und Betrag. Ebenso liest BONFIRE eine Eingangsrechnung auf dem Gerät, ihren Zahlungscode und den Text ihres PDFs; an den Server geht davon nur, was im Formular steht und gespeichert wird. Auch zugeschnitten wird ein Foto auf dem Gerät: Bis dahin liegt es dort als Ganzes, danach nur noch der ausgeschnittene Beleg, und nur dieser geht an den Server. Was wegfällt, etwa der Tisch darunter, speichert BONFIRE nicht. Ein Foto, das der Server noch nicht hat, liegt so lange im Speicher des Browsers auf dem Gerät, das es aufgenommen hat, samt Notiz und Zeitpunkt, aber ohne den Aufnahmeort. Nur das Konto, das es aufgenommen hat, sieht und sendet es dort; verschlüsselt ist es nicht, wer das entsperrte Gerät in der Hand hat, kann es also finden. Sobald der Server es hat, löscht BONFIRE es vom Gerät, beim Abmelden nach einer Rückfrage ebenso; gelingt das einmal nicht, sagt BONFIRE es vor dem Abmelden, und die Daten dieser Website sind im Browser zu löschen. Läuft nur die Anmeldung ab, bleibt es bis zur nächsten. Was niemand verbucht, regelmäßig entfernen: Eine Frist setzt BONFIRE dafür nicht durch.

**Belege per Link.** Ausgeschaltet, bis ein Administrator es unter **Benutzer → Anmelderichtlinie** erlaubt. Dann kann ein Konto, das Buchungen erfasst, für eine Buchung ohne Beleg einen Link erstellen und selbst verschicken; BONFIRE verschickt nichts. Wer den Link hat, braucht kein Konto und sieht den Namen der Organisation, die Bezeichnung der Buchung, den Geschäftspartner und den Tag, aber keinen Betrag und nichts sonst aus den Büchern. Steht in der Bezeichnung ein Name, sieht er auch den: vorher prüfen, was dort steht. Der Link gilt für diesen einen Beleg und 14 Tage; er endet früher, wenn der Beleg da ist, ein neuer Link erstellt, die Anforderung zurückgezogen oder ein Backup wiederhergestellt wird. Er ruht, solange der Arbeitsbereich abgeschlossen oder die Periode der Buchung freigegeben ist. Sein geheimer Teil steht hinter dem „#“ der Adresse, den ein Browser an keinen Server schickt, und BONFIRE speichert davon nur eine Prüfsumme. Was ankommt, sehen nur Konten, die Buchungen erfassen, mit der Notiz dazu; wer es geschickt hat, hält BONFIRE nicht fest. **Nicht dieser Beleg** löscht Datei und Notiz.

**Kassenprüfungen.** Namen der Kassenprüfer, Ergebnis und Anmerkungen sieht jedes Konto, das das allgemeine Kassenbuch öffnen darf; sie stehen auch im Protokoll und im Prüfpaket, Namen und Ergebnis ebenso im Abschlussbericht. Das Prüfprotokoll von BONFIRE vermerkt, wer eine Prüfung eingetragen, geändert oder entfernt hat, nennt die Kassenprüfer und ihre Anmerkungen aber nicht. Der festgehaltene Stand der Buchungen bleibt unverändert, auch wenn eine davon später gelöscht oder anders benannt wird.

**Rückfragen der Kassenprüfer.** Eine Rückfrage zu einer Buchung und ihre Antwort bleiben mit Namen und Zeit bei der Buchung gespeichert. Alle Konten, die Bücher führen, und die Kassenprüfer mit Zugriff auf den Arbeitsbereich lesen sie; ein Konto mit der Rolle **Read** sieht sie nicht. Zurücknehmen kann eine Nachricht nur, wer sie geschrieben hat, und nur, solange danach nichts geschrieben wurde. Das Prüfprotokoll vermerkt, wer wann zu welcher Buchung gefragt oder geantwortet hat, nicht den Text. BONFIRE verschickt nichts: Die Rückfrage steht beim Kassier auf der Übersicht.

**Zweckgebundenes Geld.** Wofür ein Betrag gedacht ist, steht im Klartext in der Liste, zum Beispiel „Spende der Gemeinde für den Spreizer“. Es sehen ihn nur Konten, die Bücher führen (**Admin** und **Write**). Das Prüfprotokoll vermerkt, wer einen Betrag eingetragen, geändert oder von der Liste genommen hat, und den Betrag, nicht den Zweck.

**Eigene Aufgaben.** Was in **Zu erledigen** eingetragen wurde, steht dort im Klartext und kann eine Person nennen. Es sehen nur Konten, die Bücher führen (**Admin** und **Write**). Eine einmalige Aufgabe löscht BONFIRE 30 Tage, nachdem sie erledigt wurde, eine andere bleibt, bis jemand sie löscht. Das Prüfprotokoll vermerkt, wer eine Aufgabe eingetragen, geändert, abgehakt oder gelöscht hat, nicht ihren Text. **In den Kalender** speichert den Text in einer Datei auf dem Gerät; im Kalender gilt für ihn, wer diesen Kalender sieht.

**Seite Kontakte.** Sie zeigt zu einem Kontakt seine Buchungen aus allen Jahren und Veranstaltungen, einem Konto mit der Rolle **Read** oder **Audit** nur jene aus den Arbeitsbereichen, die es öffnen darf. Notizen, Dateien und Bankverbindungen der Buchungen sendet der Server dafür nicht. Wer einer Spende eines abgeschlossenen Arbeitsbereichs nachträglich als Spender zugeordnet wurde, steht dort nur bei Zugriff auf Spendendaten.

**Gelöschte Buchungen.** Eine gelöschte Buchung bleibt mit ihren Belegen gespeichert, solange ihr Geschäftsjahr aufbewahrt wird. Konten, die Buchungen erfassen (**Admin** und **Write**), sehen sie am Ende der Buchungsliste unter **Gelöschte Buchungen**, solange der Arbeitsbereich offen ist, und können sie dort erneut erfassen; ein Konto mit der Rolle **Read** oder **Audit** sieht sie nicht. Eine versehentlich hochgeladene Datei ist durch das Löschen der Buchung also nicht aus BONFIRE entfernt.

**IBAN.** Die IBAN eines Kontakts, einer Rechnung und einer Zahlung sehen nur Konten, die Buchungen erfassen (**Admin** und **Write**), nicht die Rollen **Read** und **Audit**. Zu einer neuen Zahlung zeigt BONFIRE ihnen auch die zuletzt für diesen Kontakt verwendete IBAN, aus welchem Arbeitsbereich sie auch stammt. Den Zahlungscode erzeugt der Browser; BONFIRE sendet nichts an eine Bank.

**Kontoauszug vergleichen.** Die Datei der Bank liest der Browser auf dem Gerät. Sie geht an keinen anderen Dienst und auch nicht an den Server, BONFIRE speichert sie nicht. Der Server merkt sich je geklärter Zeile den Tag und den Betrag und für welche Buchung sie steht oder warum sie keine braucht, und je Auszug den ersten und letzten Tag, die Kennzeichen seiner Zeilen und eine Prüfsumme der Datei. Das Kennzeichen einer Zeile ist eine Prüfsumme ihres Inhalts. Was aus einer Zeile gebucht wird, übernimmt ihren Verwendungszweck und den Namen der Gegenseite, aber keine IBAN; für diese Buchung gilt dasselbe wie für jede andere.

**Filter und Verlauf.** Die Adresse einer Buchungsliste nennt ihre Filter, einen Kontakt oder ein Konto nur mit seiner Kennung. Suchtext und eingetippte Namen stehen nicht darin; sie bleiben im Verlauf des Tabs und gehören dort dem Konto, das gesucht hat: Meldet sich darin ein anderes an, bekommt es sie nicht zu sehen. Den Tab zu schließen beendet das nicht immer, denn der Browser kann ihn mitsamt dem Verlauf wieder öffnen. Gemerkte Filter speichert der Browser für das jeweilige Konto, auch nach dem Abmelden. Name und Suchtext eines gemerkten Filters können eine Person nennen: an einem gemeinsam genutzten Rechner mit **Umbenennen oder löschen …** entfernen, was nicht bleiben soll.

**Letzte Anmeldungen.** Zu jeder Anmeldung und jedem abgewiesenen Versuch merkt sich BONFIRE den Zeitpunkt und die Art des Geräts, zum Beispiel „Chrome · Windows“, aber keine IP-Adresse. Die Liste sieht nur die Person selbst unter **Konto und Sicherheit**; nach 90 Tagen löscht BONFIRE die Einträge. Administratoren finden dieselben Zeitpunkte ohne Gerät im Prüfprotokoll. Ein Versuch mit einem Anmeldenamen, den es nicht gibt, hinterlässt nichts.

**Kopierte und gespeicherte Buchungen.** Kopierte Zeilen und Excel-Dateien nennen in der Spalte **Rechnung** Rechnungssteller, Zahler und Spender beim Namen, einen anonymen Spender nicht. Die Kassaberichte als PDF haben diese Spalte nicht; ein Name steht dort nur, wenn er im Betreff steht. Sobald eine Kopie oder Datei BONFIRE verlässt, gilt für sie weder die Rollenverteilung noch die Aufbewahrung von BONFIRE: nur weitergeben, was der Empfänger sehen soll, und Kopien löschen, die nicht mehr gebraucht werden.

**Belege prüfen.** Was jemand beim Prüfen der Belege als geprüft markiert und als Rückfrage notiert, speichert der Browser für das jeweilige Konto, auch nach dem Abmelden. Die Markierungen sendet BONFIRE nicht an den Server, eine Rückfrage nur, wenn ein Konto mit der Rolle **Audit** sie an den Kassier schickt: Dann bleibt sie bei der Buchung gespeichert und lässt sich nur dort zurücknehmen, wie unter **Rückfragen der Kassenprüfer** beschrieben. Von den übrigen erfahren andere nur, wenn die kopierte Liste weitergegeben wird. Eine Rückfrage kann eine Person nennen: an einem gemeinsam genutzten Rechner nach der Prüfung **Alle Markierungen entfernen** wählen. Das löscht, was im Browser steht, und keine gesendete Rückfrage.

**Angefangene Eingaben.** Läuft die Anmeldung ab, während ein Buchungsformular offen ist, bewahrt der Browser die Eingaben in diesem Tab auf und bietet sie nach der nächsten Anmeldung desselben Kontos wieder an. Darunter können Name, Anschrift und Geburtsdatum eines Spenders sein. Sie verlassen den Rechner nicht und bleiben, bis die Buchung gespeichert oder verworfen, der Tab geschlossen oder darin ein anderes Konto angemeldet wird. Hat das Konto inzwischen eine andere Rolle oder ist der Arbeitsbereich abgeschlossen, verwirft BONFIRE sie bei der nächsten Anmeldung. Nimmt der Speicher des Browsers sie nicht auf, gehen sie schon beim Neuladen der Seite verloren. Eine mit **Abbrechen** oder **×** geschlossene Eingabe hält die Seite 20 Sekunden lang zum Zurückholen, nur in ihrem Arbeitsspeicher (länger nur, solange der Mauszeiger oder die Tastatur auf dem Hinweis steht); beim Abmelden, beim Wechsel des Arbeitsbereichs und sobald die nächste Eingabe mit Änderungen oder Dateien so geschlossen oder eine Buchung gelöscht wird, ist sie weg. Wer sich selbst abmeldet, hinterlässt keine Eingaben. An einem gemeinsam genutzten Rechner deshalb nach der Arbeit abmelden. Den Tab zu schließen genügt nicht immer: Der Browser kann ihn mitsamt den Eingaben wieder öffnen.

## Aufbewahrungsfristen

| Daten | Frist | Grundlage |
|---|---|---|
| Buchungen, Kassenprüfungen, Originalbelege, Spendenmeldungen und die Kontakte, auf die sie sich beziehen | mindestens 7 Jahre ab Ende des Kalenderjahres der letzten Buchung | § 132 BAO, Art. 6 Abs. 1 lit. c DSGVO |
| Wartende Belege | bis zur Buchung oder bis jemand sie entfernt; auf dem Gerät nur, bis sie gesendet sind, oder bis zum Abmelden | wie Buchungen |
| Kontakte ohne Buchung | bis zur Archivierung, spätestens 1 Jahr nach dem letzten Anlass | Art. 6 Abs. 1 lit. f DSGVO |
| Eigene Aufgaben | 30 Tage, nachdem eine einmalige erledigt wurde, sonst bis jemand sie löscht | Kassenführung, Art. 6 Abs. 1 lit. f DSGVO |
| Letzte Anmeldungen mit Gerät | 90 Tage, höchstens bis zum Löschen des Kontos | Schutz des eigenen Kontos, Art. 6 Abs. 1 lit. f DSGVO |
| Gelöschte Konten: Anmelde- und Anzeigename | solange das Prüfprotokoll sie benennt | Nachvollziehbarkeit, Art. 6 Abs. 1 lit. f DSGVO |
| Prüfprotokoll | so lange wie die Buchungen, auf die es sich bezieht | wie Buchungen |
| Sicherungen | nach dem Aufbewahrungsplan der Sicherung | Wiederherstellung |

BONFIRE löscht abgelaufene Buchungen, ihre früheren Fassungen und Adresskopien, Originalbelege und Spendenmeldungen nicht: Ein Geschäftsjahr lässt sich nur löschen, solange es leer ist, und die Löschung unten entfernt nur die Angaben des Kontakts. Für Buchungen nach Fristablauf setzt BONFIRE die Frist also nicht durch; sie bleiben, bis der Verein über ihre Löschung außerhalb von BONFIRE entscheidet.

Einmal im Jahr, nach dem Jahresabschluss, prüft ein Admin, welche Kontakte mit Buchungen ihre Frist überschritten haben, und löscht sie wie unten beschrieben. Kontakte ohne Buchung prüft ein Admin jedes Quartal und löscht jene, deren letzter Anlass mehr als 9 Monate zurückliegt, damit keiner länger als 1 Jahr bleibt.

## Anfragen betroffener Personen

**Auskunft.** Ein Admin öffnet den Kontakt auf der Seite **Kontakte**, die seine Buchungen aus allen Jahren und Veranstaltungen auflistet, und stellt Name, Adresse, IBAN, Geburtsdatum, Buchungen und ausgestellte Belege mit ihrem Versandvermerk zusammen. Wartende Belege, die Aufgaben unter **Zu erledigen** und die Zwecke unter **Zweckgebundenes Geld** nennen keinen Kontakt, können aber die Person nennen: ihre Fotos, Notizen und Texte eigens durchsehen. Das gespeicherte Spender-Kennzeichen (vbPK) zeigt BONFIRE nur Konten mit Zugriff auf Spendendaten; für die Auskunft liefert es auf dem Host:

```sh
docker exec bonfire-db psql -U bonfire -d bonfire -c "SELECT data->'Fields'->>'vbpk' FROM directory WHERE id='<id>'"
```

Gespeicherte Prüfläufe der Spendenmeldung halten Name, Geburtsdatum, Postleitzahl, Ort und Kennzeichen so, wie sie beim Lauf waren, auch wenn der Kontakt sich seither geändert hat. Die erste Abfrage liefert sie; die zweite die Dateien für FinanzOnline mit ihrem Inhalt, die die Meldenummer (RefNr) eines Kennzeichens aus der ersten nennen. Änderungen und Stornos tragen nur diese Nummer, nicht das Kennzeichen:

```sh
docker exec bonfire-db psql -U bonfire -d bonfire -c "SELECT r.period, s.status, l FROM donation_reports r JOIN LATERAL (SELECT status FROM donation_report_steps WHERE report=r.id ORDER BY seq DESC LIMIT 1) s ON true, jsonb_array_elements(convert_from(r.payload,'UTF8')::jsonb->'Spenden') l WHERE l->>'Kontakt'='<id>'"
docker exec bonfire-db psql -U bonfire -d bonfire -c "SELECT t.message_ref, t.created_at, t.protocol_at, convert_from(t.file,'UTF8') AS datei, convert_from(t.protocol,'UTF8') AS protokoll FROM donation_transmissions t JOIN donation_reports r ON r.id=t.report JOIN donation_refs f ON f.period=r.period AND f.donor=encode(sha256(convert_to('<Kennzeichen>','UTF8')),'hex') WHERE position('<RefNr>'||f.refnr||'</RefNr>' in convert_from(t.file,'UTF8'))>0 ORDER BY t.created_at"
```

Eine Datei und ihr Protokoll enthalten auch die Meldungen anderer Spender. An die Person gehen nur die Einträge mit ihrer Meldenummer (RefNr): aus der Datei die `Sonderausgaben`-Blöcke dieser Nummer, aus dem Protokoll die Zeilen, die sie nennen. Hat FinanzOnline die ganze Datei abgewiesen (`NOK`), nennt das Protokoll keine Nummer; dann geht an die Person, dass ihre Meldung mit dieser Datei abgewiesen wurde. Die Meldenummer gilt je verschlüsseltem Kennzeichen und Jahr: Wurde eine Person nach einer Korrektur neu abgefragt, kann sie in einem Jahr mehrere Nummern haben, und jede ist abzufragen.

Nach einer Zusammenführung kann eine Buchung, etwa in einem abgeschlossenen Jahr, noch den archivierten doppelten Kontakt nennen; sein Lebenslauf-Grund beginnt mit „Zusammengeführt mit“. Die Abfragen dieses Abschnitts sind dann auch mit seiner Kennung auszuführen, und sein Kennzeichen kann von dem des behaltenen Kontakts abweichen.

Prüfläufe im älteren Format `BONFIRE-Spendenpruefung/1` nennen keinen Kontakt, die erste Abfrage findet sie daher nicht. Sie halten Name und Geburtsdatum je Buchung (`Vorgang`): Ihre Einträge zu den Buchungen der Person, die die letzte Abfrage dieses Abschnitts liefert (`target`), liefert:

```sh
docker exec bonfire-db psql -U bonfire -d bonfire -c "SELECT r.period, l FROM donation_reports r, jsonb_array_elements(convert_from(r.payload,'UTF8')::jsonb->'Spenden') l WHERE convert_from(r.payload,'UTF8')::jsonb->>'Format'='BONFIRE-Spendenpruefung/1' AND l->>'Vorgang' IN ('<target>','<target>')"
```

BONFIRE zeigt nur die aktuelle Fassung des Kontakts; frühere Fassungen, etwa eine alte Adresse, liefert auf dem Host:

```sh
docker exec bonfire-db psql -U bonfire -d bonfire -c "SELECT recorded_at, data FROM operations WHERE kind='contact' AND target='<id>' ORDER BY recorded_at"
```

Eine gelöschte Buchung steht nur noch unter **Gelöschte Buchungen**, eine umgebuchte zeigt BONFIRE an ihrer alten Stelle nicht mehr. Die gespeicherten Fassungen beider mit diesem Kontakt liefert:

```sh
docker exec bonfire-db psql -U bonfire -d bonfire -c "SELECT recorded_at, kind, data FROM journal_history WHERE data->>'Contact'='<id>' ORDER BY recorded_at"
```

Nicht jede Buchungsart hat diese Historie: Wird etwa eine Sponsoring-Rechnung auf einen anderen Kontakt umgestellt, bleibt ihre frühere Fassung mit Adresse nur in den übermittelten Änderungen. Jede übermittelte Fassung einer Buchung mit diesem Kontakt liefert, mit Veranstaltung und Kennung der Buchung, über die sich ausgestellte Originalbelege zuordnen lassen:

```sh
docker exec bonfire-db psql -U bonfire -d bonfire -c "SELECT recorded_at, event, target, kind, data FROM operations WHERE kind<>'contact' AND data->>'Contact'='<id>' ORDER BY recorded_at"
```

Die Antwort geht innerhalb eines Monats an die Person.

**Berichtigung.** Den Kontakt in BONFIRE bearbeiten. Bereits ausgestellte Belege bleiben unverändert und werden bei Bedarf storniert und neu ausgestellt.

**Löschung während der Frist.** Daten, die Buchungen belegen, bleiben bis zum Fristende gespeichert (Art. 17 Abs. 3 lit. b DSGVO). Bis dahin den Kontakt in BONFIRE archivieren, damit er in keiner Auswahl mehr erscheint. Der Person mitteilen, wann die Löschung erfolgt. Die Anfrage selbst außerhalb von BONFIRE vermerken.

**Löschung ohne Buchung oder nach Fristende.** Wie im folgenden Abschnitt.

## Einen Kontakt löschen

Bearbeiten allein reicht nicht: Jede frühere Fassung eines Kontakts bleibt gespeichert. Die Löschung läuft deshalb auf dem Host mit dem Datenbankeigentümer. Die Webanwendung kann sie nicht auslösen. Die Beispiele verwenden die Containernamen des Portainer-Stacks (`bonfire-app`, `bonfire-db`). Mit der Compose-Datei dieses Repositorys stehen stattdessen im Projektordner `docker compose stop app`, `docker compose exec db …` und `docker compose start app`.

1. Eine frische Sicherung anlegen.
2. Die Anwendung anhalten, damit während der Löschung niemand bucht: `docker stop bonfire-app`. Die Datenbank läuft weiter.
3. Die Kennung des Kontakts suchen:

   ```sh
   docker exec bonfire-db psql -U bonfire -d bonfire -c "SELECT id, data->>'Label' FROM directory WHERE data->>'Label' ILIKE '%Nachname%'"
   ```

   Zusammengeführte Kontakte löscht BONFIRE gemeinsam, gleich welche ihrer Kennungen angegeben ist: Auch eine Dublette liegt archiviert mit eigenem Namen, eigener Adresse und eigenem Geburtsdatum vor. Alle Kennungen, die Schritt 5 löscht, nennt:

   ```sh
   docker exec bonfire-db psql -U bonfire -d bonfire -c "SELECT id, data->>'Label' FROM directory WHERE id IN (SELECT contact_with_duplicates('<id>'))"
   ```

   Eine wiederhergestellte Dublette ist wieder ein eigener Kontakt und gehört nicht dazu.

4. Im Löschverzeichnis des Vereins außerhalb von BONFIRE die Löschung mit allen diesen Kennungen, Datum und Uhrzeit als „ausstehend“ eintragen, bevor sie läuft.
5. Löschen, mit der Kennung aus Schritt 3. Nennt eine Buchung der letzten 7 Kalenderjahre einen dieser Kontakte, bricht die Löschung ab, nennt die Kennung und ändert nichts:

   ```sh
   docker exec bonfire-db psql -U bonfire -d bonfire -c "SELECT erase_contact('<id>')"
   ```

6. Den Eintrag im Löschverzeichnis mit Datum und Uhrzeit des Abschlusses als „erledigt“ oder, wenn die Löschung abbrach, als „abgebrochen“ markieren.
7. Die Anwendung wieder starten: `docker start bonfire-app`.
8. In BONFIRE unter **Verwaltung → Audit-Log** mit **Protokollketten prüfen** die Integrität prüfen.
9. Auf der Übersicht wartende Belege, **Zu erledigen** und **Zweckgebundenes Geld** durchsehen und ändern oder löschen, was die Person nennt. Sie verweisen auf keinen Kontakt; Schritt 5 erfasst sie deshalb nicht.

Speichert danach jemand den Kontakt aus einem noch offenen Formular mit den alten Angaben, lehnt BONFIRE das ab; der Kontakt bleibt gelöscht.

**Ergebnis.** Jeder dieser Kontakte heißt danach „Gelöscht · “ mit den ersten acht Zeichen seiner Kennung und ist archiviert. Name, Adresse, IBAN, Geburtsdatum und alle weiteren Angaben sind in der aktuellen Fassung und in allen früheren Fassungen entfernt. Buchungen, die ihn nennen, bleiben gültig. Das Prüfprotokoll vermerkt die Löschung jeder Kennung mit dem Akteur `service/operator`, ohne Namen.

**Vor Schema 67 gelöschte Kontakte.** Bis Dezember 2026 löschte dieser Weg nur die genannte Kennung; ihre Dubletten blieben mit allen Angaben im Archiv. Nur wenn damals ein Kontakt gelöscht wurde, einmal gleich nach der Aktualisierung nachsehen:

```sh
docker exec bonfire-db psql -U bonfire -d bonfire -c "SELECT d.id, d.data->>'Label', d.data->'Fields'->>'lifecycleReason' FROM directory d LEFT JOIN directory k ON k.id=d.data->'Fields'->>'mergedInto' WHERE d.data->'Fields'->>'lifecycleReason' LIKE 'Zusammengeführt mit %' AND (k.id IS NULL OR k.data->'Fields'->>'lifecycleReason'='Nach Ablauf der Aufbewahrung gelöscht')"
```

Der Grund nennt den Kontakt, in den die Dublette zusammengeführt wurde. Ist dieser gelöscht, auch die Dublette auf dem beschriebenen Weg löschen, von Schritt 1 an und mit ihrer eigenen Kennung. War die damals gelöschte Kennung selbst die einer Dublette, blieb der Kontakt, in den sie zusammengeführt wurde. Die Abfrage nennt ihn nicht: ihn nach Namen suchen und ebenso löschen.

**Was bleibt.** Buchungen mit ihrer Kopie von Adresse und IBAN, ausgestellte Originalbelege mit Versandvermerk und Spendenmeldungen behalten ihre eigenen Angaben, solange ihr Geschäftsjahr aufbewahrt wird. Ältere Sicherungen enthalten den Kontakt, bis sie nach dem Aufbewahrungsplan entfallen. Beiseitegelegte Archive in `verschlossen` und Rückfalldatenbanken `bf_rollback_…` entfernt nur der Betreiber.

**Nach einer Wiederherstellung.** Eine Wiederherstellung aus einer solchen Sicherung macht die Löschung rückgängig. Deshalb die Anwendung anhalten oder angehalten lassen und zuerst jeden „erledigten“ Eintrag des Löschverzeichnisses wiederholen, dessen Abschluss am selben Tag wie die Sicherung oder später liegt.

Bei einem „ausstehenden“ Eintrag steht nicht fest, ob die Löschung gelang oder an einer Buchung scheiterte, die in der Sicherung vielleicht fehlt. Ihn deshalb nur dann ebenso wiederholen, wenn nach den Unterlagen seit der Sicherung keine Buchung, Zusage oder Spenderzuordnung einen seiner Kontakte nannte, auch keine später umgebuchte oder entfernte. Die Namen zeigt die zweite Abfrage aus Schritt 3, für jede Kennung einzeln. Sonst und im Zweifel den Eintrag stehen lassen und erst wiederholen, wenn die fehlenden Buchungen nachgetragen sind, mit demselben Befehl und wieder bei angehaltener Anwendung: Dann entscheidet BONFIRE, ob eine davon die Löschung verhindert.

Alle Kennungen eines Eintrags in einem Befehl löschen, durch Kommas getrennt. Wie beim ersten Mal gelingt das für alle oder, wenn eine Buchung der letzten 7 Kalenderjahre einen der Kontakte nennt, für keinen. Gelingt es, den Eintrag mit dem neuen Datum samt Uhrzeit als „erledigt“ markieren, denn eine Sicherung aus der Zeit davor enthält den Kontakt wieder. Das Schema einer älteren Sicherung hat die Wiederherstellung schon auf den Stand des Programms gebracht:

```sh
docker exec bonfire-db psql -U bonfire -d bonfire -c "SELECT erase_contact(id, only_this => true) FROM unnest('{<id>,<id>}'::text[]) AS id"
```

Eine Dublette, die nicht im Löschverzeichnis steht, war bei der Löschung schon wieder ein eigener Kontakt. In der älteren Sicherung hängt sie noch am gelöschten; ohne den Zusatz würde sie mitgelöscht. So bleibt sie archiviert und lässt sich nach dem Start in BONFIRE wiederherstellen.

Eine schon gelöschte Kennung zu löschen schadet nicht. Meldet die Löschung „There is no contact“, enthält die Sicherung den genannten Kontakt nicht, weil er erst danach angelegt wurde. Stimmt die Kennung mit dem Löschverzeichnis überein, ist für ihn nichts zu tun: den Befehl ohne sie wiederholen. Erst nach diesen Einträgen die Anwendung starten, Schritt 9 wiederholen und fehlende Buchungen nachtragen.

Bricht eine wiederholte Löschung ab, weil eine Buchung der letzten 7 Kalenderjahre einen der Kontakte nennt, einen „ausstehenden“ Eintrag als „abgebrochen“ markieren; alle seine Kontakte bleiben, solange die Buchung einen davon nennt. Das gilt auch für einen „erledigten“, wenn die Buchung erst nach der Wiederherstellung entstand. Sonst bei ihm vor dem Start der Anwendung klären, ob der Eintrag stimmt und die Sicherung zu dieser Installation gehört: Die Löschung wäre schon beim ersten Mal daran gescheitert, denn BONFIRE behält jede Fassung einer Buchung, und auch eine entfernte oder umgebuchte zählt.
