package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"strconv"
	"time"
)

// This command runs inside the worker container via an operator's Docker session.
func runOperatorBackup(args []string) error {
	usage := errors.New("Use operator-backup status, ready, backup <local|s3>, schedule <local|s3> <cron|bookings> <retention days|steps>, or restore <local|s3> <archive name> RESTORE")
	if len(args) == 0 {
		return usage
	}
	action := args[0]
	method := http.MethodGet
	var body io.Reader
	if (action != "status" && action != "ready") || len(args) != 1 {
		if len(args) < 2 || (args[1] != "local" && args[1] != "s3") {
			return usage
		}
		command := backupCommand{Action: action, Target: args[1]}
		switch {
		case action == "backup" && len(args) == 2:
		case action == "schedule" && len(args) == 4:
			if command.Bookings = args[2] == "bookings"; !command.Bookings {
				command.Cron = args[2]
			}
			if command.Steps = args[3] == "steps"; !command.Steps {
				days, err := strconv.Atoi(args[3])
				if err != nil {
					return usage
				}
				command.Days = days
			}
		case action == "restore" && len(args) == 4:
			command.Name, command.Confirmation = args[2], args[3]
		default:
			return usage
		}
		raw, err := json.Marshal(command)
		if err != nil {
			return err
		}
		body, method = bytes.NewReader(raw), http.MethodPost
	}
	transport := &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "unix", "/run/bonfire-backup/worker.sock")
	}}
	defer transport.CloseIdleConnections()
	// The health check asks every few seconds and needs one value, not the
	// archive list that the status reads from disk.
	path := "/"
	if action == "ready" {
		path = "/ready"
	}
	answer, err := operatorRequest(transport, method, path, body)
	if err != nil {
		return err
	}
	if action == "ready" {
		return workerReady(answer)
	}
	if action != "restore" {
		_, err = os.Stdout.Write(answer)
		return err
	}
	// A restore replaces the database. Return only with its result, so that
	// nothing restarts the app or the worker while it runs.
	var accepted struct {
		Job string `json:"job"`
	}
	if err = json.Unmarshal(answer, &accepted); err != nil || accepted.Job == "" {
		return errors.New("the backup worker accepted the restore without a job identifier")
	}
	return waitForOperatorRestore(transport, accepted.Job, 2*time.Second, backupJobTimeout+5*time.Minute)
}

// operatorRequest sends one request to the worker's socket and returns the
// answer, or the worker's refusal as an error.
func operatorRequest(transport http.RoundTripper, method, path string, body io.Reader) ([]byte, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, method, "http://backup"+path, body)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Bonfire-Actor", operatorActor)
	response, err := transport.RoundTrip(req)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	answer, err := io.ReadAll(io.LimitReader(response.Body, 16<<20))
	if err != nil {
		return nil, err
	}
	if response.StatusCode >= http.StatusBadRequest {
		return nil, fmt.Errorf("backup worker returned %d: %s", response.StatusCode, bytes.TrimSpace(answer[:min(len(answer), 1024)]))
	}
	return answer, nil
}

// workerReady is the health check of the worker: it is ready once it has
// migrated the database at its start.
func workerReady(status []byte) error {
	var state struct {
		Ready bool `json:"ready"`
	}
	if err := json.Unmarshal(status, &state); err != nil {
		return err
	}
	if !state.Ready {
		return errors.New("The backup worker has not migrated the database yet.")
	}
	return nil
}

// operatorRestoreMisses is how many polls in a row may bring neither the
// result nor a running job, about two minutes.
const operatorRestoreMisses = 60

// waitForOperatorRestore polls the worker until the restore it accepted as
// job has finished, and reports its outcome.
func waitForOperatorRestore(transport http.RoundTripper, job string, interval, limit time.Duration) error {
	deadline := time.Now().Add(limit)
	misses := 0
	for {
		// Waiting for the result needs the job history, not the archives.
		answer, err := operatorRequest(transport, http.MethodGet, "/?files=none", nil)
		var status struct {
			Active  bool           `json:"active"`
			Running string         `json:"running"`
			Recent  []backupResult `json:"recent"`
		}
		if err == nil {
			err = json.Unmarshal(answer, &status)
		}
		// This restore's entry in Recent is its result once it runs no more,
		// even while another job (such as a scheduled backup) is already running.
		for _, result := range status.Recent {
			if result.Job != job || status.Running == job {
				continue
			}
			if result.Action != "restore" || result.Outcome != "ok" {
				return fmt.Errorf("restore %s: %s", result.Outcome, result.Message)
			}
			_, err = fmt.Fprintln(os.Stdout, result.Message)
			return err
		}
		// One lost answer says nothing about the restore, which goes on. A
		// worker that stays silent, or that runs no job and has no result, as
		// after a restart, will not report it any more.
		if err == nil && !status.Active {
			err = errors.New("the worker has no result for it")
		}
		if misses++; err == nil {
			misses = 0
		}
		if misses >= operatorRestoreMisses {
			return fmt.Errorf("the restore could not be followed to its end; check operator-backup status: %w", err)
		}
		if time.Now().After(deadline) {
			return errors.New("the restore did not finish in time; check operator-backup status")
		}
		time.Sleep(interval)
	}
}
