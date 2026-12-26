package main

import (
	"bytes"
	"context"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

// toolWorker is a worker whose pg_dump and pg_restore are the given scripts.
func toolWorker(t *testing.T, scripts map[string]string) *backupWorker {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("the stand-ins are shell scripts")
	}
	bin := t.TempDir()
	for name, script := range scripts {
		if err := os.WriteFile(filepath.Join(bin, name), []byte("#!/bin/sh\n"+script), 0o700); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	cfg, err := pgx.ParseConfig("postgres://nobody@127.0.0.1:1/none?sslmode=disable")
	if err != nil {
		t.Fatal(err)
	}
	return &backupWorker{db: cfg, toolTLS: []string{"PGSSLMODE=disable"}, key: bytes.Repeat([]byte{7}, 32), storageDir: t.TempDir()}
}

var streamed = backupManifest{Installation: "test", DataHash: "test"}

// The dump goes from pg_dump into the archive. One that pg_dump did not finish
// is an error, and what was written of it opens as no complete archive.
func TestDumpIsSealedAsItIsWritten(t *testing.T) {
	seal := func(b *backupWorker, ctx context.Context) (string, error) {
		path := filepath.Join(b.storageDir, "new.dump.enc")
		_, err := b.sealDump(ctx, "books", "snapshot", path, streamed)
		return path, err
	}
	read := func(b *backupWorker, path string) (string, error) {
		raw, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		if bytes.Contains(raw, []byte("PGDMP")) {
			t.Fatal("the dump lies in the clear")
		}
		var plain bytes.Buffer
		_, err = unsealAll(bytes.NewReader(raw), &plain, b.key)
		return plain.String(), err
	}
	b := toolWorker(t, map[string]string{"pg_dump": "printf 'PGDMP %s %s' \"$PGDATABASE\" \"$*\""})
	path, err := seal(b, t.Context())
	if err != nil {
		t.Fatal(err)
	}
	if got, err := read(b, path); err != nil || got != "PGDMP books --format=custom --snapshot=snapshot" {
		t.Fatalf("the archive holds %q, %v", got, err)
	}

	b = toolWorker(t, map[string]string{"pg_dump": "printf 'PGDMP begun'; exit 1"})
	if path, err = seal(b, t.Context()); err == nil || safeBackupError(err) != "pg_dump failed" {
		t.Fatalf("a failed pg_dump: %v", err)
	}
	if got, err := read(b, path); err == nil {
		t.Fatalf("a dump broken off opens as complete: %q", got)
	}

	b = toolWorker(t, map[string]string{"pg_dump": "printf 'PGDMP begun'; exec sleep 60"})
	ctx, cancel := context.WithTimeout(t.Context(), 300*time.Millisecond)
	defer cancel()
	began := time.Now()
	if path, err = seal(b, ctx); err == nil || time.Since(began) > 20*time.Second {
		t.Fatalf("a job past its time: %v after %s", err, time.Since(began))
	}
	if got, err := read(b, path); err == nil {
		t.Fatalf("a dump cut off by the job's end opens as complete: %q", got)
	}
}

// pg_restore reads the dump while it is unsealed. It counts only if both its
// own result and the end of the archive are good, and the archive's fault is
// named before the failure it causes in pg_restore.
func TestDumpIsLoadedAsItIsUnsealed(t *testing.T) {
	dump := append([]byte("PGDMP"), bytes.Repeat([]byte("0123456789abcdef"), frameSize/4)...)
	all, first, fails := "cat > \"$OUT\"", "head -c 5 > /dev/null", "exit 1"
	key := bytes.Repeat([]byte{7}, 32)
	var sealed bytes.Buffer
	if err := sealAll(bytes.NewReader(dump), &sealed, key, streamed); err != nil {
		t.Fatal(err)
	}
	whole := sealed.Bytes()
	changed := bytes.Clone(whole)
	changed[len(changed)/2] ^= 1
	unreadable := errBackupUnreadable.Error()
	for _, c := range []struct {
		name, restore string
		archive       []byte
		want          string
	}{
		{"complete", all, whole, ""},
		{"pg_restore ends before the archive", first, whole, ""},
		{"pg_restore fails at once", fails, whole, "pg_restore failed"},
		{"without its last frame", all, whole[:len(whole)-20], unreadable},
		{"without its last frame, unread by pg_restore", first, whole[:len(whole)-20], unreadable},
		{"cut off in the middle", all + "; exit 1", whole[:len(whole)/2], unreadable},
		{"changed in the middle", all, changed, unreadable},
		{"followed by more", all, append(bytes.Clone(whole), 0), unreadable},
	} {
		t.Run(c.name, func(t *testing.T) {
			out := filepath.Join(t.TempDir(), "loaded")
			b := toolWorker(t, map[string]string{"pg_restore": "OUT=" + out + "\n" + c.restore})
			_, r, err := unsealBackup(bytes.NewReader(c.archive), key)
			if err != nil {
				t.Fatal(err)
			}
			err = b.loadDump(t.Context(), "probe", r)
			if (err == nil) != (c.want == "") || err != nil && safeBackupError(err) != c.want {
				t.Fatalf("%v, want %q", err, c.want)
			}
			if c.want == "" && c.restore == all {
				if got, err := os.ReadFile(out); err != nil || !bytes.Equal(got, dump) {
					t.Fatalf("loaded %d of %d bytes: %v", len(got), len(dump), err)
				}
			}
		})
	}
}

// What a killed worker left goes at the next start, and nothing else does.
func TestUnfinishedJobsAreRemovedAtStart(t *testing.T) {
	b := &backupWorker{storageDir: t.TempDir()}
	keep := []string{"state.json", "bonfire-20260101T000000Z-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.dump.enc", "uploads"}
	for _, dir := range []string{".job-1", ".job-2", "uploads"} {
		if err := os.Mkdir(filepath.Join(b.storageDir, dir), 0o700); err != nil {
			t.Fatal(err)
		}
	}
	for _, name := range []string{filepath.Join(".job-1", "db.dump"), keep[0], keep[1]} {
		if err := os.WriteFile(filepath.Join(b.storageDir, name), []byte("content"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	b.removeUnfinished()
	for _, name := range keep {
		if _, err := os.Stat(filepath.Join(b.storageDir, name)); err != nil {
			t.Errorf("%s: %v", name, err)
		}
	}
	for _, dir := range []string{".job-1", ".job-2"} {
		if _, err := os.Stat(filepath.Join(b.storageDir, dir)); !errors.Is(err, os.ErrNotExist) {
			t.Errorf("%s stayed: %v", dir, err)
		}
	}
}
