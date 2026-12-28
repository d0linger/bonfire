package main

import (
	"errors"
	"testing"
)

// An account that existed before the news is shown them, one created since is
// not, and a reading mark never goes back.
func TestNewsSeenPerAccount(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	seen := func(body any) *int {
		t.Helper()
		return f.atomic(a.news, "/api/news", body).(map[string]*int)["seen"]
	}
	// The fixture's account is as old as its database; without a row it is a new one.
	if _, err := f.owner.Exec(t.Context(), "DELETE FROM news_seen WHERE username='leitung'"); err != nil {
		t.Fatal(err)
	}
	if got := seen(nil); got != nil {
		t.Fatalf("a new account has a reading mark: %d", *got)
	}
	for _, step := range []struct{ send, want int }{{2, 2}, {1, 2}, {3, 3}} {
		if got := seen(map[string]int{"Seen": step.send}); got == nil || *got != step.want {
			t.Fatalf("after reading edition %d the mark is %v, want %d", step.send, got, step.want)
		}
	}
	if got := seen(nil); got == nil || *got != 3 {
		t.Fatalf("the mark was not kept: %v", got)
	}
	if got := f.value("SELECT count(*)::text FROM audit WHERE entity_type='news_seen'"); got != "0" {
		t.Fatalf("a reading mark entered the change journal %s times", got)
	}
	for _, bad := range []int{0, -1, 100001} {
		_, err := f.request(t.Context(), a.news, "/api/news", map[string]int{"Seen": bad})
		var refused problem
		if !errors.As(err, &refused) || refused.code != 422 {
			t.Fatalf("edition %d: %v", bad, err)
		}
	}
}
