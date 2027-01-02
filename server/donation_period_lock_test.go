package main

import (
	"context"
	"errors"
	"testing"
	"time"
)

// A file for the tax office holds its reporting period's lock until it is
// recorded. A request that saves a donation of that period, or an income
// called one, waits for it and then goes on, so the donations the file compared stay as read; one of
// another period does not wait.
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
	save := func(ctx context.Context, kind, label, day string) error {
		tx, err := f.owner.Begin(ctx)
		if err != nil {
			return err
		}
		defer tx.Rollback(context.Background())
		donation := op{ID: uuid(), Kind: kind, Target: uuid(), Data: data{Label: label, Date: day, Fields: map[string]string{}}}
		return lockBatchPeriods(ctx, tx, uuid(), []op{donation}, false, "")
	}
	quick, cancel := context.WithTimeout(t.Context(), 2*time.Second)
	defer cancel()
	if err = save(quick, "donation", "Synthetic", "2094-04-05"); err != nil {
		t.Fatalf("a donation of another period waited: %v", err)
	}
	if err = save(quick, "income", "Synthetic raffle", "2093-04-05"); err != nil {
		t.Fatalf("an income that is no donation waited: %v", err)
	}
	// The same period's save is under way and stays waiting on the lock.
	done := make(chan error, 1)
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		done <- save(ctx, "income", "Spende", "2093-04-05")
	}()
	waiting := false
	for deadline := time.Now().Add(10 * time.Second); !waiting && time.Now().Before(deadline); time.Sleep(50 * time.Millisecond) {
		if err = f.owner.QueryRow(t.Context(), `SELECT EXISTS(SELECT FROM pg_locks WHERE locktype='advisory' AND NOT granted)`).Scan(&waiting); err != nil {
			t.Fatal(err)
		}
	}
	if !waiting {
		t.Fatal("the save of the held period did not wait for its lock")
	}
	select {
	case err = <-done:
		t.Fatalf("the save of the held period ended while the file held it: %v", err)
	default:
	}
	// Once the file is recorded, that same save goes on.
	if err = file.Rollback(t.Context()); err != nil {
		t.Fatal(err)
	}
	select {
	case err = <-done:
		if err != nil {
			t.Fatalf("the waiting save failed after the file: %v", err)
		}
	case <-time.After(15 * time.Second):
		t.Fatal(errors.New("the waiting save did not go on after the file"))
	}
}
