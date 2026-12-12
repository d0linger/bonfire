# Datenschutz: Aufbewahrung, Auskunft und Löschung

Diese Anleitung beschreibt, welche personenbezogenen Daten BONFIRE speichert, wie lange sie bleiben und wie Anfragen betroffener Personen bearbeitet werden. Die Fristen sind die üblichen gesetzlichen Mindestfristen in Österreich. Die verbindliche Festlegung trifft der Verein. Diese Anleitung ist keine Rechtsberatung.

## Gespeicherte Daten

| Bereich | Inhalt | Zweck |
|---|---|---|
| Konten | Anmeldename, Anzeigename, Rolle, Kennwort als bcrypt-Hash, zweiter Faktor (verschlüsselt), Passkeys, Sitzungen, Anmeldeversuche | Zugang und Nachvollziehbarkeit |
| Kontakte | Name, Anrede, Adresse, Unterscheidungsmerkmal, Geburtsdatum für die Spendenmeldung | Belege, Forderungen, Spendenmeldung |
| Buchungen | Kontaktbezug und eine Kopie der Belegadresse | Buchhaltung |
| Originalbelege | ausgestellte PDF- und DOCX-Dateien mit Name und Adresse | Buchhaltung |
| Spendenmeldungen | an das Finanzamt übermittelte Daten | Spendenabsetzbarkeit |
| Prüfprotokoll | handelnde Konten pseudonym, geänderte Texte maskiert | Nachvollziehbarkeit |
| Sicherungen | verschlüsselte Kopien aller Daten | Wiederherstellung |

BONFIRE gibt keine Daten an Dritte weiter. Eine S3-Sicherung erhält nur verschlüsselte Archive. Die Anwendung setzt nur das technisch notwendige Sitzungs-Cookie, daher ist kein Einwilligungsbanner nötig.

## Aufbewahrungsfristen

| Daten | Frist | Grundlage |
|---|---|---|
| Buchungen, Originalbelege, Spendenmeldungen und die Kontakte, auf die sie sich beziehen | 7 Jahre ab Ende des Kalenderjahres der letzten Buchung | § 132 BAO, Art. 6 Abs. 1 lit. c DSGVO |
| Kontakte ohne Buchung | bis zur Archivierung, spätestens 1 Jahr nach dem letzten Anlass | Art. 6 Abs. 1 lit. f DSGVO |
| Gelöschte Konten: Anmelde- und Anzeigename | solange das Prüfprotokoll sie benennt | Nachvollziehbarkeit, Art. 6 Abs. 1 lit. f DSGVO |
| Prüfprotokoll | so lange wie die Buchungen, auf die es sich bezieht | wie Buchungen |
| Sicherungen | nach dem Aufbewahrungsplan der Sicherung | Wiederherstellung |

Einmal im Jahr, nach dem Jahresabschluss, prüft ein Admin, welche Kontakte ihre Frist überschritten haben, und löscht sie wie unten beschrieben.

## Anfragen betroffener Personen

**Auskunft.** Ein Admin öffnet den Kontakt und die Buchungen mit diesem Kontakt und stellt Name, Adresse, Geburtsdatum, Buchungen und ausgestellte Belege zusammen. Die Antwort geht innerhalb eines Monats an die Person.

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

4. Löschen. Nennt eine Buchung der letzten 7 Kalenderjahre den Kontakt, bricht die Löschung ab und ändert nichts:

   ```sh
   docker exec bonfire-db psql -U bonfire -d bonfire -c "SELECT erase_contact('<id>')"
   ```

5. Die Anwendung wieder starten: `docker start bonfire-app`.
6. In BONFIRE unter **Verwaltung → Audit-Log** mit **Protokollketten prüfen** die Integrität prüfen.

Speichert danach jemand den Kontakt aus einem noch offenen Formular mit den alten Angaben, lehnt BONFIRE das ab; der Kontakt bleibt gelöscht.

**Ergebnis.** Der Kontakt heißt danach „Gelöscht · “ mit den ersten acht Zeichen seiner Kennung und ist archiviert. Name, Adresse, Geburtsdatum und alle weiteren Angaben sind in der aktuellen Fassung und in allen früheren Fassungen entfernt. Buchungen, die ihn nennen, bleiben gültig. Das Prüfprotokoll vermerkt die Löschung mit dem Akteur „Operator“, ohne Namen.

**Was bleibt.** Buchungen mit Adresskopie, ausgestellte Originalbelege und Spendenmeldungen behalten ihre eigenen Angaben, solange ihr Geschäftsjahr aufbewahrt wird. Ältere Sicherungen enthalten den Kontakt, bis sie nach dem Aufbewahrungsplan entfallen. Eine Wiederherstellung aus einer solchen Sicherung macht die Löschung rückgängig: Danach die Löschung wiederholen.
