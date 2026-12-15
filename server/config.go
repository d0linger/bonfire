package main

import (
	"errors"
	"fmt"
	"strconv"
	"strings"
)

// checkSettings reads the installation's settings once, at start: a wrong
// value stops the service with a line naming the variable, instead of failing
// the first request that needs it weeks later. The worker checks the backup
// settings it alone uses; the app checks the sign-in origin.
func checkSettings(get func(string) string, worker bool) error {
	var problems []error
	if !worker {
		if _, err := passkeyPolicyFor(get("BONFIRE_WEBAUTHN_ORIGIN")); err != nil {
			problems = append(problems, errors.New("BONFIRE_WEBAUTHN_ORIGIN must be https://name or http://localhost, with an optional port and without a path"))
		}
	}
	if raw := get("BONFIRE_BACKUP_UPLOAD_MAX_BYTES"); raw != "" {
		if _, ok := uploadLimitFrom(raw); !ok {
			problems = append(problems, fmt.Errorf("BONFIRE_BACKUP_UPLOAD_MAX_BYTES must be a whole number of bytes from 36 to %d", maxBackupUploadBytes))
		}
	}
	if worker {
		if raw := strings.TrimSpace(get("BONFIRE_EXTERNAL_BACKUP_SCHEMA")); raw != "" {
			if n, err := strconv.Atoi(raw); err != nil || n < 1 {
				problems = append(problems, errors.New("BONFIRE_EXTERNAL_BACKUP_SCHEMA must be the number of the schema the update migrates to"))
			}
		}
		for _, name := range []string{"BONFIRE_S3_USE_SSL", "BONFIRE_BACKUP_OPERATOR_ONLY"} {
			if value := get(name); value != "" && value != "true" && value != "false" {
				problems = append(problems, fmt.Errorf("%s must be true or false", name))
			}
		}
		// The four settings of the S3 connection, named by what follows BONFIRE_S3_.
		set := 0
		for _, part := range []string{"ENDPOINT", "BUCKET", "ACCESS_KEY", "SECRET_KEY"} {
			if get("BONFIRE_S3_"+part) != "" {
				set++
			}
		}
		if _, err := backupAlertFrom(get); err != nil {
			problems = append(problems, err)
		}
		if _, err := backupHeartbeatFrom(get); err != nil {
			problems = append(problems, err)
		}
		if set > 0 && set < 4 {
			problems = append(problems, errors.New("BONFIRE_S3_ENDPOINT, BONFIRE_S3_BUCKET, BONFIRE_S3_ACCESS_KEY and BONFIRE_S3_SECRET_KEY are set together or not at all"))
		}
	}
	return errors.Join(problems...)
}
