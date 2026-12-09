package main

import (
	"context"
	"errors"
	"strconv"

	"github.com/jackc/pgx/v5"
)

// The organization profile is the installation's: the one saved last, in
// whichever workspace that happened. A change counts from when it took effect:
// an accepted change when it was recorded, an adopted conflict when it was
// adopted, which its audited decision records. A profile stored without a
// recorded change ranks after every saved one. The profile is no kind that
// moves between workspaces, so its changes stay with its row.
const profileRows = ` FROM entries p
 WHERE p.kind='organization' AND p.id='organization'
 ORDER BY (SELECT max(c.at) FROM (
     SELECT o.recorded_at AS at FROM operations o
      WHERE o.event=p.event AND o.target='organization' AND o.kind='organization' AND o.outcome='Übernommen'
     UNION ALL
     SELECT a.at FROM operations o JOIN audit a ON a.event=o.event AND a.subject=o.id::text AND a.action LIKE 'übernehmen:%'
      WHERE o.event=p.event AND o.target='organization' AND o.kind='organization' AND o.outcome='Geklärt') c) DESC NULLS LAST,
  p.revision DESC, p.event
 LIMIT 1`

// overtakenProfileChange is refused: the changes rank by when their
// transactions started, so a change that started first, or at the same moment,
// but is committed after one saved meanwhile in another workspace would not
// count although it is the last. Profile changes take turns, and such a change
// is saved again.
const overtakenProfileChange = "The organization profile was changed in another workspace meanwhile. Reload and save it again."

func profileChangeInTurn(ctx context.Context, tx pgx.Tx, event string) error {
	if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended('organization-profile',0))"); err != nil {
		return err
	}
	var overtaken bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM operations o
	  WHERE o.event<>$1 AND o.target='organization' AND o.kind='organization' AND o.outcome='Übernommen' AND o.recorded_at>=now())
	 OR EXISTS(SELECT 1 FROM operations o JOIN audit a ON a.event=o.event AND a.subject=o.id::text AND a.action LIKE 'übernehmen:%'
	  WHERE o.event<>$1 AND o.target='organization' AND o.kind='organization' AND o.outcome='Geklärt' AND a.at>=now())`, event).Scan(&overtaken); err != nil {
		return err
	}
	if overtaken {
		return problem{409, overtakenProfileChange}
	}
	return nil
}

// latestProfile reads the installation's profile as an entry row.
const latestProfile = `SELECT p.id,p.kind,p.device::text,p.revision,p.data` + profileRows

// profile is the installation's organization profile with the workspace and
// revision it was read from, so a change anywhere gives it a new version.
type profile struct {
	Data    data
	Version string
}

// installationProfile returns the installation's organization profile; found
// is false while none is recorded anywhere.
func installationProfile(ctx context.Context, tx pgx.Tx) (p profile, found bool, err error) {
	var source string
	var revision int64
	err = tx.QueryRow(ctx, `SELECT p.data,p.event::text,p.revision`+profileRows).Scan(&p.Data, &source, &revision)
	if errors.Is(err, pgx.ErrNoRows) {
		return profile{}, false, nil
	}
	if err != nil {
		return profile{}, false, err
	}
	p.Version = source + ":" + strconv.FormatInt(revision, 10)
	return p, true, nil
}
