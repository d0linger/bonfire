package main

import (
	"archive/zip"
	"bytes"
	"encoding/base64"
	"image"
	"image/png"
	"io"
	"slices"
	"testing"
)

func TestTemplateAttachmentProfilesAndPackageStructure(t *testing.T) {
	wordFile := func(names ...string) []byte {
		t.Helper()
		var body bytes.Buffer
		writer := zip.NewWriter(&body)
		for _, name := range names {
			part, err := writer.Create(name)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := io.WriteString(part, "<test />"); err != nil {
				t.Fatal(err)
			}
		}
		if err := writer.Close(); err != nil {
			t.Fatal(err)
		}
		return body.Bytes()
	}
	validWord := wordFile("[Content_Types].xml", "word/document.xml")
	var picture bytes.Buffer
	if err := png.Encode(&picture, image.NewGray(image.Rect(0, 0, 4, 2))); err != nil {
		t.Fatal(err)
	}
	logo := picture.Bytes()
	truncated := logo[:len(logo)-12]
	fixtures := []struct {
		name, profile string
		body          []byte
		accepted      bool
	}{
		{"Word accepted for the donation letter", "donation_letter_a4_new", validWord, true},
		{"Word rejected for the PDF form", "donation_lfk_a6", validWord, false},
		{"Unrecognized attachments rejected for standard profiles", "donation_confirmation_a4", validWord, false},
		{"Missing document part", "donation_letter_a4_new", wordFile("[Content_Types].xml"), false},
		{"Duplicate part names", "donation_letter_a4_new", wordFile("[Content_Types].xml", "word/document.xml", "word/document.xml"), false},
		{"Unknown package part", "donation_letter_a4_new", wordFile("[Content_Types].xml", "word/document.xml", "extra.xml"), false},
		{"Own logo for an invoice", "invoice_transfer_a4", logo, true},
		{"Own logo for the guest poster", "guest_poster_letter_or_a4", logo, true},
		{"Logo cut short", "invoice_transfer_a4", truncated, false},
		{"Logo with a header only", "invoice_transfer_a4", []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR"), false},
		{"Logo too large", "invoice_cash_a4", append(slices.Clone(logo), make([]byte, 300000)...), false},
		{"Logo that is no PNG", "donation_confirmation_a4", []byte("GIF89a"), false},
		{"No logo for the price cards", "price_drinks_a4_3up", logo, false},
	}
	for _, fixture := range fixtures {
		t.Run(fixture.name, func(t *testing.T) {
			err := checkTemplateAttachment(data{Reference: fixture.profile, File: base64.StdEncoding.EncodeToString(fixture.body)})
			if (err == nil) != fixture.accepted {
				t.Fatalf("unexpected attachment validation result: %v", err)
			}
		})
	}
}
