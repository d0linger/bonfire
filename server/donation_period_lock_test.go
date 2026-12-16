package main

import (
	"context"
	"testing"
	"time"
)

// A file for the tax office holds its reporting period's lock until it is
// recorded. A request that saves a donation of that period waits for it, so
// the donations the file compared stay as read; one of another period goes on.
func TestDonationWritesWaitForTheirPeriod(t *testing.T) {
	f := newTxFixture(t)
	file, err := f.owner.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer file.Rollback(context.Background())
	if err = lockDonationPeriod(t.Context(), file, "2093"); err != nil {
		t.Fatal(err)
	}
	save := func(day string) error {
		ctx, cancel := context.WithTimeout(t.Context(), time.Second)
		defer cancel()
		tx, err := f.owner.Begin(ctx)
		if err != nil {
			return err
		}
		defer tx.Rollback(context.Background())
		donation := op{ID: uuid(), Kind: "donation", Target: uuid(), Data: data{Date: day, Fields: map[string]string{}}}
		return lockBatchPeriods(ctx, tx, uuid(), []op{donation}, false, "")
	}
	if err = save("2093-04-05"); err == nil {
		t.Fatal("a donation of the period held by a file was saved without waiting")
	}
	if err = save("2094-04-05"); err != nil {
		t.Fatalf("a donation of another period waited: %v", err)
	}
	// Once the file is recorded, the donation is saved.
	if err = file.Rollback(t.Context()); err != nil {
		t.Fatal(err)
	}
	if err = save("2093-04-05"); err != nil {
		t.Fatalf("the donation still waited after the file: %v", err)
	}
}
