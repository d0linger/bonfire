package main

const (
	roleAdmin = "Admin"
	roleWrite = "Write"
	roleRead  = "Read"
	roleAudit = "Audit"
)

// Existing clients may still submit the role names used before migration 026.
func canonicalRole(value string) string {
	switch value {
	case "Leitung":
		return roleAdmin
	case "Kassa":
		return roleWrite
	case "Prüfung":
		return roleRead
	default:
		return value
	}
}

// keepsBooks reports whether a role keeps the books. Admin and Write accounts
// work in every workspace: they record, approve, close and reopen, and set up
// fiscal years, events and fire brigade accounts. Users and their grants,
// backups, the system status, the audit log of the installation and the
// protected reasons of decisions stay with the Admin role.
func keepsBooks(role string) bool { return role == roleAdmin || role == roleWrite }

// seesReports reports whether a role reads what goes beyond the entries of a
// workspace: the reports of a year and who changed a booking when. An auditor
// does, and asks about bookings (booking_questions.go); like a Read account it
// writes nothing else and opens only what it was given.
func seesReports(role string) bool { return keepsBooks(role) || role == roleAudit }
