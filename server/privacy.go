package main

import (
	"encoding/json"
	"strings"
)

func projectData(v *data, kind string, d device) {
	if kind == "import-source" && !keepsBooks(d.Role) {
		v.File = ""
		v.Filename = ""
	}
	// Whose account a payment goes to concerns those who pay.
	if !keepsBooks(d.Role) {
		delete(v.Fields, "iban")
	}
	if d.Donor {
		return
	}
	if kind == "contact" {
		delete(v.Fields, "birth")
		delete(v.Fields, "vbpk")
	}
	// Who gave a donation is reporting data: without donor access an
	// assignment shows only that it exists.
	if kind == "donor-link" {
		*v = data{Label: "Donor assignment", Date: v.Date}
	}
	if kind != "original" {
		return
	}
	var snapshot struct{ Profile string }
	if json.Unmarshal([]byte(v.Note), &snapshot) != nil || strings.Contains(snapshot.Profile, "donation") {
		v.Note = "A document profile is required to access this original."
		v.PDF = ""
		v.DOCX = ""
		v.FileAvailable = false
	}
}
