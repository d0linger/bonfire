package main

import (
	"bytes"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

// A download that keeps moving outlasts the server's read and write
// deadlines: the read deadline would otherwise end the request's context,
// the write deadline the connection.
func TestArchiveDownloadOutlastsServerDeadlines(t *testing.T) {
	chunk := bytes.Repeat([]byte("a"), 1024)
	const chunks = 8
	canceled := make(chan error, 1)
	server := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		out, err := backupDownload(w)
		if err != nil {
			t.Error(err)
			return
		}
		control := http.NewResponseController(w)
		for range chunks {
			time.Sleep(100 * time.Millisecond)
			if _, err := out.Write(chunk); err != nil {
				canceled <- err
				return
			}
			if err := control.Flush(); err != nil {
				canceled <- err
				return
			}
		}
		canceled <- r.Context().Err()
	}))
	server.Config.ReadTimeout = 300 * time.Millisecond
	server.Config.WriteTimeout = 300 * time.Millisecond
	server.Start()
	defer server.Close()
	response, err := server.Client().Get(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	body, err := io.ReadAll(response.Body)
	if err != nil || len(body) != chunks*len(chunk) {
		t.Fatalf("received %d of %d bytes: %v", len(body), chunks*len(chunk), err)
	}
	if err := <-canceled; err != nil {
		t.Fatalf("the download ended early: %v", err)
	}
}

// deadlines records what a download sets on its connection.
type deadlines struct {
	httptest.ResponseRecorder
	write []time.Time
}

func (d *deadlines) SetReadDeadline(time.Time) error { return nil }
func (d *deadlines) SetWriteDeadline(at time.Time) error {
	d.write = append(d.write, at)
	return nil
}

// Each block moves the write deadline a stall window ahead, never past the
// end of the transfer window.
func TestArchiveDownloadDeadlineFollowsProgress(t *testing.T) {
	w := &deadlines{ResponseRecorder: *httptest.NewRecorder()}
	out, err := backupDownload(w)
	if err != nil {
		t.Fatal(err)
	}
	start := time.Now()
	for range 2 {
		if _, err := out.Write([]byte("block")); err != nil {
			t.Fatal(err)
		}
	}
	if len(w.write) != 2 || w.write[0].Before(start.Add(backupStallWindow)) || w.write[1].After(time.Now().Add(backupStallWindow)) {
		t.Fatalf("write deadlines %v do not follow the blocks", w.write)
	}
	ending := downloadProgress{w, http.NewResponseController(w), start.Add(time.Second)}
	if _, err := ending.Write([]byte("block")); err != nil || !w.write[2].Equal(start.Add(time.Second)) {
		t.Fatalf("the last deadline %v passed the transfer window: %v", w.write[2], err)
	}
}
