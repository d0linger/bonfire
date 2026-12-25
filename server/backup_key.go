package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/binary"
	"errors"
	"io"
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
// (docs/VERWALTUNG-BACKUP.md). So it does with a key that opens none of the
// archives kept here, such as the copy of another installation's.
const (
	backupKeyDirectory = "/var/lib/bonfire-key"
	backupKeyName      = "backup.key"
	backupKeySize      = 32
)

var errForeignBackupKey = errors.New("the key opens none of the archives here")
var errBackupKeyMissing = errors.New("The backup key is missing, damaged or not the one of the archives here. Backups and restores wait until the right copy is in place.")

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
// kind, holds none, and a key foreign to the archives here is not used.
func (b *backupWorker) takeKey() error {
	key, err := os.ReadFile(filepath.Join(b.keyRoot(), backupKeyName))
	if err != nil {
		return err
	}
	if len(key) != backupKeySize {
		return errors.New("the key file does not hold 32 bytes")
	}
	if !bytes.Equal(key, b.key) && b.foreignKey(key) {
		return errForeignBackupKey
	}
	b.key, b.keyMissing, b.keyTold = key, false, false
	return nil
}

// foreignKey: archives are kept here, and the key opens none of them. The next
// ones would be sealed with it, and the others deleted as they age. One that
// opens is enough: an archive of another installation may lie among them. A
// file without a manifest to try the key on says nothing.
func (b *backupWorker) foreignKey(key []byte) bool {
	files, err := b.listFiles(context.Background(), "local")
	if err != nil {
		return false
	}
	foreign := false
	for _, f := range files {
		start, err := b.archiveStart(f.Name)
		if err != nil {
			continue
		}
		// The manifest is there once the key has opened it.
		if m, _ := unsealBackup(bytes.NewReader(start), io.Discard, key); m.Installation != "" {
			return false
		}
		foreign = true
	}
	return foreign
}

// archiveStart reads an archive to the end of its first frame, which holds the
// manifest alone (sealBackup). One of the earlier format has none, nor has one
// cut off before, such as a copy still being written.
func (b *backupWorker) archiveStart(name string) ([]byte, error) {
	file, err := b.openArchive(context.Background(), "local", name)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	start := make([]byte, len(backupMagic)+32+4)
	if _, err = io.ReadFull(file, start); err != nil {
		return nil, err
	}
	size := binary.BigEndian.Uint32(start[len(start)-4:])
	if !bytes.HasPrefix(start, []byte(backupMagic)) || size > frameSize+16 {
		return nil, errors.New("the archive has no manifest of its own")
	}
	frame := make([]byte, size)
	_, err = io.ReadFull(file, frame)
	return append(start, frame...), err
}

// haveKey takes the key in place anew each time: a missing one put back, or a
// wrong one replaced, needs no restart. While none can be read there, the one
// in use stays. A foreign one holds jobs back at once, as it would after the
// next start. Call under mu.
func (b *backupWorker) haveKey() bool {
	used, missing := b.key, b.keyMissing
	switch err := b.takeKey(); {
	case errors.Is(err, errForeignBackupKey) && !missing:
		b.keyMissing = true
		log.Printf("%v (%v)", errBackupKeyMissing, err)
	case err == nil && missing:
		log.Print("The backup key is back in place. Backups and restores run again.")
	case err == nil && !bytes.Equal(used, b.key):
		log.Print("Another backup key was put in place. It seals and opens the archives from now on.")
	}
	return !b.keyMissing
}

// tellKey sends the alert once each time jobs come to wait for a key: soon
// after such a start, or while the worker runs. Call under mu.
func (b *backupWorker) tellKey() {
	if !b.haveKey() && !b.keyTold {
		b.keyTold = true
		b.notify(backupKeyAlert())
	}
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
