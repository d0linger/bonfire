package migrations

import (
	"fmt"
	"testing"
)

// The server applies the steps by number and takes their count as the schema
// version, so the embedded files must be exactly 001.sql to NNN.sql.
func TestFilesAreTheNumberedSteps(t *testing.T) {
	entries, err := Files.ReadDir(".")
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) == 0 {
		t.Fatal("No schema steps are embedded.")
	}
	for i, entry := range entries {
		if want := fmt.Sprintf("%03d.sql", i+1); entry.IsDir() || entry.Name() != want {
			t.Fatalf("Entry %d is %q, expected %q.", i+1, entry.Name(), want)
		}
		raw, err := Files.ReadFile(entry.Name())
		if err != nil {
			t.Fatal(err)
		}
		if len(raw) == 0 {
			t.Fatalf("%s is empty.", entry.Name())
		}
	}
}
