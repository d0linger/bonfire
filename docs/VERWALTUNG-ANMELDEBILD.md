# Anmeldebild

Hinter der Anmeldekarte zeigt BONFIRE ein Bild, getrennt für den hellen und den dunklen Modus. Ohne eigene Wahl ist es die mitgelieferte Linienzeichnung. **Admin** ändert es unter **Verwaltung → Erscheinungsbild**.

## Auswahl

- **Linienzeichnung** und **Flächige Zeichnung** sind mitgeliefert und liegen unter `/backdrops/`.
- **Eigenes Bild** lädt ein Bild von diesem Computer hoch: WebP, JPEG oder PNG. Der Browser verkleinert es auf höchstens 2560 Pixel Breite; danach muss es mindestens 960 × 540 Pixel groß und höchstens 4096 Pixel hoch sein. Ein sehr breites Bild kann dabei unter die Mindesthöhe fallen, etwa 5120 × 1000 Pixel, die zu 2560 × 500 werden. Der Browser speichert es neu als WebP, ersatzweise als JPEG. Dabei fallen Metadaten der Datei weg, etwa Aufnahmeort und -zeit. Der Server nimmt höchstens 1,5 MB an und liest nur den Dateikopf.
- **Kein Bild** zeigt die einfarbige Seite.

Auf Bildschirmen unter 760 Pixeln Breite und im Druck bleibt das Bild weg.

## Öffentlich sichtbar

Die Anmeldeseite ist ohne Konto erreichbar, ebenso das Bild unter `/api/appearance/file/<SHA-256>`. Nur Bilder verwenden, die öffentlich gezeigt werden dürfen. Fotos echter Gebäude, Fahrzeuge oder Personen gehören nicht ins Repository, sondern werden hier hochgeladen.

## Speicherung, Audit und Sicherung

Die Wahl steht je Modus in `sign_in_pictures` und wird wie andere Änderungen auditiert. Das Audit-Log zeigt „Anmeldebild geändert“ mit Modus, Wahl und der vollständigen SHA-256-Prüfsumme eines eigenen Bildes. Die Bilddatei selbst liegt einmal je Prüfsumme in `sign_in_picture_files` und gelangt nicht ins Audit. Ein nicht mehr gewähltes Bild wird mit der Änderung gelöscht. Weil die Adresse die Prüfsumme enthält, dürfen Browser das Bild dauerhaft zwischenspeichern; ein neues Bild hat eine neue Adresse. Beide Tabellen sind Teil der Datenbanksicherung.
