package main

import "regexp"

// The release build names its commit and the commit's date:
//
//	go build -ldflags "-X main.releaseCommit=… -X main.releaseDate=…"
//
// A local build leaves both empty.
var releaseCommit, releaseDate string

var releasePart = regexp.MustCompile(`^[0-9a-f]{7,40}$`)

// release names the build the server runs, such as "d108cbd · 2026-12-12",
// or "" for a local build. Signed-in pages compare it with the release their
// own script was built from, so a page an old copy was served for says so.
func release() string {
	if !releasePart.MatchString(releaseCommit) {
		return ""
	}
	name := releaseCommit[:7]
	if releaseDate != "" {
		name += " · " + releaseDate
	}
	return name
}
