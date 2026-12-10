package main

import (
	"bytes"
	"context"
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
		out, err := backupDownload(w, func() {})
		if err != nil {
			t.Error(err)
			return
		}
		defer out.done()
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
	out, err := backupDownload(w, func() {})
	if err != nil {
		t.Fatal(err)
	}
	defer out.done()
	start := time.Now()
	for range 2 {
		if _, err := out.Write([]byte("block")); err != nil {
			t.Fatal(err)
		}
	}
	// The first deadline is set before any block, so a first block that
	// arrives after the server's own write timeout can still move it.
	if len(w.write) != 3 || w.write[1].Before(start.Add(backupStallWindow)) || w.write[2].After(time.Now().Add(backupStallWindow)) {
		t.Fatalf("write deadlines %v do not follow the blocks", w.write)
	}
	ending := downloadProgress{w: w, control: http.NewResponseController(w), until: start.Add(time.Second),
		window: backupStallWindow, stall: time.AfterFunc(time.Hour, func() {})}
	defer ending.done()
	if _, err := ending.Write([]byte("block")); err != nil || !w.write[3].Equal(start.Add(time.Second)) {
		t.Fatalf("the last deadline %v passed the transfer window: %v", w.write[3], err)
	}
}

// A worker that stops sending ends the download after the stall window,
// although no write to the browser is waiting for its deadline.
func TestArchiveDownloadEndsWhenTheWorkerStalls(t *testing.T) {
	const window = 200 * time.Millisecond
	worker := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		for range 3 {
			if _, err := w.Write([]byte("block")); err != nil {
				return
			}
			if err := http.NewResponseController(w).Flush(); err != nil {
				return
			}
			time.Sleep(window / 2)
		}
		<-r.Context().Done()
	}))
	defer worker.Close()
	ctx, stop := context.WithCancel(context.Background())
	defer stop()
	browser := &deadlines{ResponseRecorder: *httptest.NewRecorder()}
	out, err := backupDownload(browser, stop)
	if err != nil {
		t.Fatal(err)
	}
	defer out.done()
	out.window = window
	out.stall.Reset(window)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, worker.URL, nil)
	if err != nil {
		t.Fatal(err)
	}
	res, err := worker.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	ended := make(chan error, 1)
	go func() {
		_, err := io.Copy(out, struct{ io.Reader }{res.Body})
		ended <- err
	}()
	select {
	case err := <-ended:
		// Blocks that keep arriving within the window do not end it.
		if err == nil || browser.Body.String() != "blockblockblock" {
			t.Fatalf("the download ended with %q and %v", browser.Body.String(), err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("a stalled worker kept the download open")
	}
}
