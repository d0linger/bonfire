package main

import (
	"bytes"
	"crypto/rand"
	"errors"
	"io"
	"testing"
	"time"
)

// sealAll seals a whole dump at once.
func sealAll(src io.Reader, dst io.Writer, key []byte, m backupManifest) error {
	w, err := sealBackup(dst, key, m)
	if err == nil {
		_, err = io.Copy(w, src)
	}
	if err == nil {
		err = w.Close()
	}
	return err
}

// unsealAll reads an archive to its end.
func unsealAll(src io.Reader, dst io.Writer, key []byte) (backupManifest, error) {
	m, r, err := unsealBackup(src, key)
	if err == nil {
		_, err = io.Copy(dst, r)
	}
	return m, err
}

func TestBackupArchiveAuthentication(t *testing.T) {
	key := make([]byte, 32)
	rand.Read(key)
	input := make([]byte, frameSize+17)
	rand.Read(input)
	meta := backupManifest{Installation: "test", DataHash: "content", Originals: 2}
	var enc bytes.Buffer
	if err := sealAll(bytes.NewReader(input), &enc, key, meta); err != nil {
		t.Fatal(err)
	}
	var plain bytes.Buffer
	m, err := unsealAll(bytes.NewReader(enc.Bytes()), &plain, key)
	if err != nil || m != meta || !bytes.Equal(plain.Bytes(), input) {
		t.Fatal("Archiv stimmt nicht überein", err)
	}
	for _, change := range []func([]byte) []byte{
		func(b []byte) []byte { return b[:len(b)-20] },
		func(b []byte) []byte { b[70] ^= 1; return b },
		func(b []byte) []byte { return append(b, 0) },
	} {
		data := change(bytes.Clone(enc.Bytes()))
		var discarded bytes.Buffer
		if _, err = unsealAll(bytes.NewReader(data), &discarded, key); err == nil {
			t.Fatal("Manipulation unerkannt")
		}
	}
}

// A writer may pass nothing or any amount at once. Neither may end the archive
// early, and what is read back is authentic up to where an archive breaks off.
func TestArchiveTakesWritesOfAnySize(t *testing.T) {
	key := make([]byte, 32)
	rand.Read(key)
	var enc bytes.Buffer
	w, err := sealBackup(&enc, key, backupManifest{Installation: "test", DataHash: "content"})
	if err != nil {
		t.Fatal(err)
	}
	var want []byte
	for _, size := range []int{0, 1, 0, 32 << 10, frameSize, 2*frameSize + 5} {
		part := make([]byte, size)
		rand.Read(part)
		if n, err := w.Write(part); err != nil || n != size {
			t.Fatalf("%d of %d bytes written: %v", n, size, err)
		}
		want = append(want, part...)
	}
	open := func() ([]byte, error) {
		_, r, err := unsealBackup(bytes.NewReader(enc.Bytes()), key)
		if err != nil {
			t.Fatal(err)
		}
		got, err := io.ReadAll(r)
		if (err != nil) != (r.failure() != nil) {
			t.Fatalf("the reader ended with %v and tells %v", err, r.failure())
		}
		return got, err
	}
	// Everything was written, but the archive was not ended.
	if got, err := open(); !errors.Is(err, errBackupUnreadable) || !bytes.HasPrefix(want, got) {
		t.Fatalf("an archive without its end: %d bytes, %v", len(got), err)
	}
	if err = w.Close(); err != nil {
		t.Fatal(err)
	}
	if got, err := open(); err != nil || !bytes.Equal(got, want) {
		t.Fatalf("read back %d of %d bytes: %v", len(got), len(want), err)
	}
	// The pieces a dump came in do not show in the size of its archive.
	var whole bytes.Buffer
	if err = sealAll(bytes.NewReader(want), &whole, key, backupManifest{Installation: "test", DataHash: "content"}); err != nil || whole.Len() != enc.Len() {
		t.Fatalf("%d bytes in pieces, %d at once: %v", enc.Len(), whole.Len(), err)
	}
}

func TestArchiveNamesItsSizeLimit(t *testing.T) {
	w, err := sealBackup(io.Discard, make([]byte, 32), backupManifest{})
	if err != nil {
		t.Fatal(err)
	}
	w.total = archiveLimit - 1
	if _, err = w.Write([]byte("a")); err != nil {
		t.Fatalf("the last byte an archive holds: %v", err)
	}
	if _, err = w.Write([]byte("b")); !errors.Is(err, errBackupTooLarge) || !errors.Is(w.Close(), errBackupTooLarge) {
		t.Fatalf("beyond the limit: %v", err)
	}
}

func TestBackupLeavesSpaceOnItsVolume(t *testing.T) {
	free, looks := uint64(storageReserve+2*spaceStep), 0
	var file bytes.Buffer
	w := &spaceWriter{dst: &file, capacity: func() map[string]uint64 { looks++; return map[string]uint64{"free": free} }}
	part := make([]byte, 1<<20)
	for range 10 {
		if _, err := w.Write(part); err != nil {
			t.Fatal(err)
		}
	}
	if looks != 1 {
		t.Fatalf("looked %d times within one step", looks)
	}
	free = storageReserve
	var err error
	for range 10 {
		if _, err = w.Write(part); err != nil {
			break
		}
	}
	if looks != 2 || !errors.Is(err, errBackupSpace) || safeBackupError(err) != err.Error() || file.Len() > spaceStep+len(part) {
		t.Fatalf("a filling volume: %d bytes written, %v", file.Len(), err)
	}
	// Where the free space cannot be told, the disk itself decides.
	w = &spaceWriter{dst: io.Discard, capacity: func() map[string]uint64 { return nil }}
	if _, err = w.Write(part); err != nil {
		t.Fatal(err)
	}
}

func TestImpossibleBackupSchedule(t *testing.T) {
	start := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	worker := backupWorker{state: backupState{Schedules: map[string]backupSchedule{"local": {Cron: "0 0 31 2 *", Since: start}}}}
	status := worker.health("local", start.AddDate(1, 0, 0))
	if status.Next != nil || status.Due {
		t.Fatalf("impossible schedule has a next execution: %+v", status)
	}
}
