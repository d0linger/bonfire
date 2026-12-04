package main

import (
	"strings"
	"testing"
)

func TestBootstrapLogin(t *testing.T) {
	for configured, want := range map[string]string{
		"":                      "admin",
		"  ":                    "admin",
		"admin":                 "admin",
		" leitung ":             "leitung",
		"Kassier.Verein":        "Kassier.Verein",
		"Kassa@Example.Invalid": "kassa@example.invalid",
	} {
		if got, err := bootstrapLogin(configured); err != nil || got != want {
			t.Errorf("bootstrapLogin(%q) = %q, %v; want %q", configured, got, err, want)
		}
	}
	for _, configured := range []string{
		"system", "Operator", // operational audit identities
		"kassa:verein",       // a Basic sign-in ends the name at the colon
		"zwei worte", "käse", // outside the characters a sign-in name may have
		"12345",                                // reads like a decision
		"0f8fad5b-d9cb-469f-a165-70867728950e", // reads like a workspace
		strings.Repeat("a", 161),
	} {
		if got, err := bootstrapLogin(configured); err == nil {
			t.Errorf("bootstrapLogin(%q) = %q; want a refusal", configured, got)
		}
	}
	// The audit log stores "leitung" as it is, so no other account may take
	// it. "admin" is a name like any other: an installation that has
	// "leitung" can rename it.
	if !reservedLogin("leitung") || reservedLogin("admin") {
		t.Errorf("reservedLogin: leitung %v, admin %v", reservedLogin("leitung"), reservedLogin("admin"))
	}
}
