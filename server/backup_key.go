package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"errors"
	"log"
	"os"
	"path/filepath"
)

// The key of the archives has a volume of its own. The worker makes it once,
// for an installation that never took a backup. A key that is not there later
// was lost: a new one would open none of the earlier archives, and the copy
// the operator keeps elsewhere would open none of the later ones. The worker
// then holds back backups, restore tests and restores, and says so, until the
// copy is back or the operator makes a new key on purpose
// (docs/VERWALTUNG-BACKUP.md).
const (
	backupKeyDirectory = "/var/lib/bonfire-key"
	backupKeyName      = "backup.key"
	backupKeySize      = 32
)

var errBackupKeyMissing = errors.New("The backup key is missing or damaged. Backups and restores wait until its copy is back in place.")

func (b *backupWorker) keyRoot() string {
	if b.keyDir != "" {
		return b.keyDir
	}
	return backupKeyDirectory
}

// loadKey decides once, at start: the key in place, a new one for a new
// installation, or none.
func (b *backupWorker) loadKey(ctx context.Context) error {
	err := b.takeKey()
	if os.IsNotExist(err) {
		used, e := b.backedUpBefore(ctx)
		if e != nil {
			return e
		}
		if !used {
			if err = b.makeKey(); err == nil {
				err = b.takeKey()
			}
			if err != nil {
				return err
			}
		}
	}
	if err != nil {
		b.keyMissing = true
		log.Printf("%v (%v)", errBackupKeyMissing, err)
	}
	return nil
}

// takeKey uses the key in place. A file still being written, or of another
// kind, holds none.
func (b *backupWorker) takeKey() error {
	key, err := os.ReadFile(filepath.Join(b.keyRoot(), backupKeyName))
	if err != nil {
		return err
	}
	if len(key) != backupKeySize {
		return errors.New("the key file does not hold 32 bytes")
	}
	b.key, b.keyMissing = key, false
	return nil
}

// haveKey takes the key in place anew each time: a missing one put back, or a
// wrong one replaced, needs no restart. While none can be read there, the one
// in use stays. Call under mu.
func (b *backupWorker) haveKey() bool {
	used, missing := b.key, b.keyMissing
	if b.takeKey() == nil {
		if missing {
			log.Print("The backup key is back in place. Backups and restores run again.")
		} else if !bytes.Equal(used, b.key) {
			log.Print("Another backup key was put in place. It seals and opens the archives from now on.")
		}
	}
	return !b.keyMissing
}

// archiveKey is the key a job seals or opens an archive with.
func (b *backupWorker) archiveKey() []byte {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.key
}

// makeKey writes a new key under its name in one step. One that got there
// meanwhile stays.
func (b *backupWorker) makeKey() error {
	key := make([]byte, backupKeySize)
	if _, err := rand.Read(key); err != nil {
		return err
	}
	f, err := os.CreateTemp(b.keyRoot(), ".key-")
	if err != nil {
		return err
	}
	if _, err = f.Write(key); err == nil {
		err = f.Sync()
	}
	if err = errors.Join(err, f.Close()); err == nil {
		if err = os.Link(f.Name(), filepath.Join(b.keyRoot(), backupKeyName)); errors.Is(err, os.ErrExist) {
			err = nil
		}
	}
	return errors.Join(err, os.Remove(f.Name()))
}

// backedUpBefore says whether this installation ever had a key: the worker
// leaves its state on the backup volume at every start, and the database
// lists each archive written, also when both of the worker's volumes are gone.
func (b *backupWorker) backedUpBefore(ctx context.Context) (bool, error) {
	files, err := os.ReadDir(b.storageRoot())
	if err != nil {
		return false, err
	}
	for _, f := range files {
		if f.Name() == "state.json" || backupName.MatchString(f.Name()) {
			return true, nil
		}
	}
	c, err := b.connect(ctx, b.db.Database)
	if err != nil {
		return false, errors.New("The maintenance database is unreachable.")
	}
	defer c.Close(ctx)
	// A table that does not exist cannot be named even in a branch never taken.
	var listed bool
	if err = c.QueryRow(ctx, "SELECT to_regclass('backup_history') IS NOT NULL").Scan(&listed); err == nil && listed {
		err = c.QueryRow(ctx, "SELECT EXISTS(SELECT FROM backup_history)").Scan(&listed)
	}
	return listed, err
}
