package main

import "testing"

func TestAttachmentMetadataMigration(t *testing.T) {
	f := newTxFixture(t)
	ctx := t.Context()
	tx, err := f.owner.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	exec := func(sql string) {
		t.Helper()
		if _, err := tx.Exec(ctx, sql); err != nil {
			t.Fatal(err)
		}
	}
	// Run the upgrade on pre-existing rows, independently of other fixtures.
	exec(`CREATE SCHEMA attachment_upgrade;
		SET LOCAL search_path TO attachment_upgrade,pg_catalog;
		CREATE TABLE entries (event text,id text,revision bigint,device text,kind text,data jsonb,cash_order bigint,balance_order bigint);
		CREATE TABLE operations (kind text,outcome text,data jsonb);
		CREATE VIEW settlement_entries AS SELECT event,id,revision,device,kind,data FROM entries;
		INSERT INTO entries VALUES ('practice','invoice',1,'cashier','attachment',
			'{"Filename":"one.pdf","Fields":{"sha256":"old"},"File":"YWJj","BalanceOrder":"bad"}',4,7);
		INSERT INTO operations VALUES ('attachment-file','Konflikt','{"File":"YWJj","Fields":{"revision":"1"}}')`)
	upgrade, err := migrations.ReadFile("051.sql")
	if err != nil {
		t.Fatal(err)
	}
	exec(string(upgrade))
	check := func(query string) {
		t.Helper()
		var ok bool
		if err := tx.QueryRow(ctx, query).Scan(&ok); err != nil || !ok {
			t.Fatalf("metadata mismatch: %s (%v)", query, err)
		}
	}
	check(`SELECT data = '{"Filename":"one.pdf","Fields":{"sha256":"old"},"FileAvailable":true,"PostingOrder":"4","BalanceOrder":"7"}'::jsonb
		FROM online_settlement_entries WHERE id='invoice'`)
	check(`SELECT data->>'File'='YWJj' AND attachment_metadata='{"FileAvailable":true,"Fields":{"revision":"1"}}'::jsonb FROM operations`)
	exec(`UPDATE entries SET revision=2, data='{"Filename":"two.pdf","File":"","Fields":{"sha256":"new"}}';
		INSERT INTO entries VALUES ('practice','pending',1,'cashier','attachment','{"Filename":"pending.pdf"}',NULL,NULL);
		INSERT INTO entries VALUES ('practice','posting',1,'cashier','income','{"Amount":150}',NULL,NULL)`)
	check(`SELECT data='{"Filename":"two.pdf","Fields":{"sha256":"new"},"FileAvailable":false,"PostingOrder":"4","BalanceOrder":"7"}'::jsonb
		FROM online_settlement_entries WHERE id='invoice'`)
	check(`SELECT data='{"Filename":"pending.pdf","FileAvailable":false}'::jsonb FROM online_settlement_entries WHERE id='pending'`)
	check(`SELECT data='{"Amount":150}'::jsonb FROM online_settlement_entries WHERE id='posting'`)
}
