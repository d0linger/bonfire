// Package migrations holds the database schema steps 001.sql to NNN.sql,
// numbered without gaps. The server embeds them, applies them in order and
// records each step's digest.
package migrations

import "embed"

// Files holds every schema step under its file name, such as 001.sql.
//
//go:embed *.sql
var Files embed.FS
