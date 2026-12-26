package main

import (
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"errors"
	"io"
	"strings"
	"testing"
)

func TestRestoreAuthorizationBindsExactArchiveIdentity(t *testing.T) {
	public, private, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	der, err := x509.MarshalPKIXPublicKey(public)
	if err != nil {
		t.Fatal(err)
	}
	key := pem.EncodeToMemory(&pem.Block{Type: "PUBLIC KEY", Bytes: der})
	expected := restoreAuthorization{Installation: uuid(), SHA256: strings.Repeat("1", 64)}
	body, err := json.Marshal(expected)
	if err != nil {
		t.Fatal(err)
	}
	signature := ed25519.Sign(private, body)
	got, err := validateRestoreAuthorization(key, body, signature)
	if err != nil || *got != expected {
		t.Fatalf("the signed archive could not be authorized: %v", err)
	}
	changed := append([]byte(nil), body...)
	changed[0] = '['
	if _, err := validateRestoreAuthorization(key, changed, signature); err == nil {
		t.Fatal("authorization accepted modified manifest bytes")
	}
}

// Nothing of an archive the signature does not name is loaded: its digest is
// checked in full first, and the archive is read again from its start.
func TestRestoreAuthorizationChecksTheArchiveFirst(t *testing.T) {
	digest := sha256.Sum256([]byte("archive"))
	a := &restoreAuthorization{Installation: "named", SHA256: hex.EncodeToString(digest[:])}
	file := strings.NewReader("archive")
	if err := a.covers(file); err != nil {
		t.Fatal(err)
	}
	if again, err := io.ReadAll(file); err != nil || string(again) != "archive" {
		t.Fatalf("read again: %q, %v", again, err)
	}
	if err := a.covers(strings.NewReader("archive.")); !errors.Is(err, errRestoreNotAuthorized) {
		t.Fatalf("another archive: %v", err)
	}
	// One of another installation is refused before the database is reached.
	var other strings.Builder
	key := make([]byte, 32)
	if err := sealAll(strings.NewReader("PGDMP"), &other, key, backupManifest{Installation: "other", DataHash: "test"}); err != nil {
		t.Fatal(err)
	}
	b := &backupWorker{key: key}
	if _, _, _, err := b.stageArchive(t.Context(), strings.NewReader(other.String()), a); !errors.Is(err, errRestoreNotAuthorized) {
		t.Fatalf("an archive of another installation: %v", err)
	}
}
