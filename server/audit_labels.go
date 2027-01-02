package main

// Audit actions are retained verbatim in the sealed journal. The audit query
// uses these labels for both display and search, before applying pagination.
var auditLabels = func() map[string]string {
	labels := map[string]string{
		"Übernommen": "Accepted", "Konflikt": "Conflict", "Geklärt": "Resolved", "Abgewiesen": "Rejected", "Fehlgeschlagen": "Failed", "Mit Hinweis": "Done with a note", "Erfolgreich": "Successful",
		"Anmeldung erfolgreich": "Signed in", "Anmeldung abgewiesen": "Sign-in denied", "Zweiter Faktor vorübergehend gesperrt": "Second factor locked for a while", "Abmeldung": "Signed out",
		"Eigenes Passwort geändert": "Changed own password", "Eigener Authenticator deaktiviert": "Disabled own authenticator",
		"Eigene Recoverycodes erneuert": "Regenerated recovery codes", "Eigene Sitzung widerrufen": "Revoked own session",
		"Andere eigene Sitzungen widerrufen": "Revoked other sessions", "Authenticator eingerichtet": "Authenticator set up", "TOTP eingerichtet": "Authenticator set up",
		"Passkey eingerichtet": "Passkey registered", "Passkey entfernt": "Passkey removed", "Startpasswort geändert": "Initial password changed",
		"Benutzer angelegt": "User created", "Benutzer zugewiesen": "User assigned", "Kontodaten bearbeitet": "Account updated",
		"Benutzer gesperrt": "User disabled", "Benutzer wieder aktiviert": "User reactivated", "Benutzer gelöscht": "User deleted", "Kontakt nach Ablauf der Aufbewahrung gelöscht": "Contact erased after retention", "Sitzungen widerrufen": "Sessions revoked", "Zugriffsende erreicht": "Access period ended", "Konto deaktiviert": "Account disabled",
		"Passwort zurückgesetzt": "Password reset", "Zweiter Faktor und Recoverycodes zurückgesetzt": "Second factor and recovery codes reset",
		"Zugriff zugewiesen": "Access granted", "Zugriff entzogen": "Access revoked", "Anmeldebild geändert": "Sign-in picture changed", "Sitzungsdauer geändert": "Session duration changed",
		"Zweiter Schritt beim Anmelden freiwillig": "Second step at sign-in voluntary", "Zweiter Schritt beim Anmelden für Administratoren": "Second step at sign-in for administrators",
		"Zweiter Schritt beim Anmelden für alle, die buchen": "Second step at sign-in for everyone who books", "Zweiter Schritt beim Anmelden für ausgewählte Benutzer": "Second step at sign-in for chosen users",
		"Zweiter Schritt beim Anmelden verlangt": "Second step at sign-in required", "Zweiter Schritt beim Anmelden nicht mehr verlangt": "Second step at sign-in no longer required", "Zeit für den zweiten Schritt verlängert": "More time given for a second step",
		"Audit-CSV exportiert":   "Audit log exported",
		"Geschäftsjahr angelegt": "Fiscal year created", "Geschäftsjahr bearbeitet": "Fiscal year updated", "Jahresplan gespeichert": "Annual plan saved", "Übergabe ans Kassenbuch": "Handed over to the cashbook",
		"Spender-Kennzeichen eingelesen": "Donor identifiers read", "Spender-Kennzeichen übernommen": "Donor identifier taken over", "Kontakt zusammengeführt": "Contact merged",
		"Spendendaten für das Finanzamt erstellt": "Donation data for the tax office built", "FinanzOnline-Protokoll eingelesen": "FinanzOnline protocol read",
		"Geschäftsjahr abgeschlossen": "Fiscal year closed", "Geschäftsjahr wieder geöffnet": "Fiscal year reopened",
		"Arbeitsbereich wieder geöffnet": "Workspace reopened", "Bestehenden Arbeitsbereich zugeordnet": "Existing workspace assigned",
		"Veranstaltung im Geschäftsjahr angelegt": "Event created in fiscal year", "Veranstaltung bearbeitet": "Event updated",
		"Veranstaltungsstruktur kopiert": "Event setup copied", "Leere Veranstaltung gelöscht": "Empty event deleted",
		"Leeres Geschäftsjahr gelöscht": "Empty fiscal year deleted", "Veranstaltungsabschluss": "Event closed",
		"Kassenbuch abgeschlossen": "Cashbook closed", "Periodenabschluss": "Accounting period closed",
		"Periode wieder geöffnet": "Accounting period reopened",
		"Feuerwehrkonto gepflegt": "Fire brigade account updated", "Feuerwehrkonto zugeordnet": "Fire brigade account linked",
		"Jahreskontenstand erfasst": "Annual account balance recorded", "Kassa geprüft": "Cash checked", "Kontozuordnung aktiviert": "Account assignment enabled",
		"Kontozuordnung deaktiviert": "Account assignment disabled", "Kontozuordnung geklärt": "Account assignment resolved",
		"Eintrag entfernt": "Entry removed", "Buchung storniert": "Booking reversed", "Eintrag umgebucht": "Entry moved", "Gelöschte Buchung erneut erfasst": "Deleted booking entered again",
		"Beleg zum Verbuchen abgelegt": "Receipt kept for booking", "Wartender Beleg entfernt": "Waiting receipt removed",
		"Kassenprüfung eingetragen": "Cash audit recorded", "Kassenprüfung geändert": "Cash audit corrected", "Kassenprüfung entfernt": "Cash audit removed",
		"Beleg per Link angefordert": "Receipt asked for by link", "Beleganforderung zurückgezogen": "Request for a receipt withdrawn", "Angeforderter Beleg eingelangt": "Requested receipt arrived",
		"Eigenbeleg ausgestellt": "Substitute receipt issued", "Eigenbeleg entfernt": "Substitute receipt removed", "Kein Beleg nötig": "No receipt needed", "Beleg wieder nötig": "Receipt needed again",
		"Rückfrage gestellt": "Question asked", "Rückfrage beantwortet": "Question answered", "Rückfrage zurückgenommen": "Question taken back", "Antwort zurückgenommen": "Answer taken back",
		"Zweckgebundenes Geld eingetragen": "Money with a purpose noted", "Zweckgebundenes Geld geändert": "Money with a purpose changed", "Zweckgebundenes Geld nicht mehr gebunden": "Money no longer kept for its purpose",
		"Aufgabe eingetragen": "Task noted", "Aufgabe geändert": "Task changed", "Aufgabe erledigt": "Task done", "Aufgabe wieder offen": "Task open again", "Aufgabe gelöscht": "Task deleted",
		"Belege per Link erlaubt": "Receipts by link allowed", "Belege per Link nicht mehr erlaubt": "Receipts by link no longer allowed",
		"Kontoauszug verglichen": "Bank statement compared", "Zeilen eines Kontoauszugs geklärt": "Lines of a bank statement settled",
		"Veranstaltung zugeordnet": "Assigned to an event", "Veranstaltungszuordnung aufgehoben": "Event assignment removed",
		"Veranstaltung zugeordnet im abgeschlossenen Geschäftsjahr":           "Assigned to an event in a closed fiscal year",
		"Veranstaltungszuordnung aufgehoben im abgeschlossenen Geschäftsjahr": "Event assignment removed in a closed fiscal year",
		"Ergebnis laut Abrechnung erfasst":                                    "Settlement sheet result recorded", "Ergebnis laut Abrechnung entfernt": "Settlement sheet result removed",
		"Veranstaltung im abgeschlossenen Geschäftsjahr nachgetragen": "Event added to a closed fiscal year", "Archiviert": "Archived",
		"Umbuchung aus Veranstaltung": "Transferred from event", "Geldbewegung berichtigt": "Financial transaction corrected",
		"Wiederhergestellt": "Restored", "Archivierte Konfliktfassung abgerufen": "Archived conflict revision retrieved",
		"beibehalten": "Kept existing version", "übernehmen": "Accepted incoming version", "Nachdruck": "Reprint",
		"Spendenprüfliste eingesehen": "Donation review list viewed", "Spendenexport abgerufen": "Donation export retrieved",
		"Wiederherstellung übernommen": "Restore applied", "Gerät vorbereitet": "Device prepared", "Gerätefreigabe erneuert": "Device authorization renewed",
		"Rückkehr abgeglichen und bestätigt": "Returning device reconciled and confirmed", "Erfassungsende": "Entry completed",
		"Gerät vermisst": "Device reported missing", "Begründung geschützt": "Earlier reason protected", "Ausnahmeentscheid – Abschluss unvollständig": "Exception recorded – closing incomplete",
		"Gerät zurück – ausstehende Vorgänge einzeln prüfen": "Device returned – review pending entries",
		"Backup · Zeitplan geändert":                         "Backup schedule changed", "Backup · Datei zur Probe hochgeladen": "Backup uploaded for verification",
		"Backup · Schlüsselkopie geprüft": "Copy of the backup key checked", "Abweichende Summen angenommen": "Differing figures accepted",
	}
	for de, en := range map[string]string{"Geldbewegung": "Financial transaction", "Facheintrag": "Entry", "Belegausgabe": "Document issued"} {
		for _, result := range []string{"Übernommen", "Konflikt"} {
			labels[de+" · "+result] = en + " · " + labels[result]
		}
	}
	for de, en := range map[string]string{"Geprüft": "Reviewed", "Exportiert": "Exported", "Übermittelt": "Submitted", "Bestätigt": "Confirmed", "Korrektur": "Correction"} {
		labels["Spendenprüflauf · "+de] = "Donation review · " + en
	}
	for _, action := range []string{"backup", "probe", "promote", "restore", "test"} {
		labels["Backup · Gestartet "+action] = "Backup · started " + action
	}
	return labels
}()
