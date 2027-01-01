package main

import (
	"bufio"
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"math/big"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// The way back in when nobody is left who could reset a password in BONFIRE:
// a command at the server, in the backup worker's container. Whoever runs
// commands there reaches the database as its owner already, so it opens
// nothing new, and no request from a browser leads to it.

const (
	// How long the one-time password of such a reset is good for a sign-in.
	oneTimeLife = 30 * time.Minute
	// How long every account is told about a reset at the server.
	resetNoticeDays = 14
	// As an administrator's reset is recorded; this part says where it came from.
	resetAction, resetAtServer = "Passwort zurückgesetzt", " · am Server"
)

// oneTimeDigest is what the account keeps of a one-time password: its end in
// Unix seconds, in front of the digest. bcrypt takes the whole for no digest,
// so whatever does not know this form refuses the password, an earlier release
// included.
func oneTimeDigest(digest []byte, until time.Time) string {
	return strconv.FormatInt(until.Unix(), 10) + ":" + string(digest)
}

// comparableDigest takes the end off a stored digest again and says whether it
// has passed. The digest of any other password stands alone.
func comparableDigest(stored string, now time.Time) (digest []byte, ended bool) {
	until, rest, oneTime := strings.Cut(stored, ":")
	if !oneTime {
		return []byte(stored), false
	}
	end, err := strconv.ParseInt(until, 10, 64)
	return []byte(rest), err != nil || !now.Before(time.Unix(end, 0))
}

// oneTimeWords make a password that is easy to read off a screen and to type.
var oneTimeWords = strings.Fields(`
adler amsel anker apfel arnika aster bambus basalt baum becher beere berg besen biber biene birke blitz blume
boje bogen brille brot brunnen bucht burg butter dachs deich distel docht donner dorf eiche eimer elster ente
erbse erle esche esel eule fackel faden falke farn fasan feder fenster feuer fichte filz fink fisch flagge
flasche fliege flocke flosse fluss forelle frosch fuchs gabel gans garten geige gerste giraffe glas glocke
graben granit grille gurke hafen hafer hahn hammer hamster harfe hase haus hecht hecke hering herbst hirsch
hocker honig hopfen horn hummel hund igel iltis ingwer insel kabel kachel kamel kamin kamm kanne kanu karotte
karte kasten katze kelle kerze kessel kette kiebitz kiesel kirsche kissen klee knopf koffer kohle kompass korb
krabbe kranich kreide kreis krone kuchen kugel kupfer lachs lama lampe laterne laub leiter lerche libelle
licht linde linse luchs magnet mandel mantel marder marmor maus melone messing minze mohn mond moos muschel
nadel nebel nelke nest netz ofen olive orgel palme panda papier pappel paprika pfanne pfeffer pferd pflaume
pilz pinie pinsel pumpe quelle quitte rabe rakete regal regen reiher rinde robbe roggen rose ruder sand sattel
schere schiff schilf schirm schnee schwan segel seil sense sichel silber sonne spaten specht spiegel spinne
stein stern stiefel storch strand strauch stroh sturm tanne tasche tasse teich teller tiger tinte tisch traube
treppe tulpe turm ulme vase vogel vulkan wachtel wagen wald wasser weide weizen welle wespe wiese wind winter
wolke wolle wurzel zange zaun zebra zelt ziege ziegel zimt zirkel zitrone zucker zweig zwiebel
`)

// oneTimePassword is one of 167 billion: three words and four digits. The
// sign-in allows a few dozen guesses a minute, for half an hour.
func oneTimePassword() (string, error) {
	var picked [4]int64
	for i, among := range []int{len(oneTimeWords), 10000, len(oneTimeWords), len(oneTimeWords)} {
		n, err := rand.Int(rand.Reader, big.NewInt(int64(among)))
		if err != nil {
			return "", err
		}
		picked[i] = n.Int64()
	}
	return fmt.Sprintf("%s-%04d-%s-%s", oneTimeWords[picked[0]], picked[1], oneTimeWords[picked[2]], oneTimeWords[picked[3]]), nil
}

// accountStore is the database, as one connection or as a pool.
type accountStore interface {
	Begin(context.Context) (pgx.Tx, error)
	QueryRow(context.Context, string, ...any) pgx.Row
}

// runOperatorAccount is the command: operator-account reset <sign-in name>.
func runOperatorAccount(args []string, in io.Reader, out io.Writer) error {
	if len(args) != 2 || args[0] != "reset" {
		return errors.New("Use operator-account reset <sign-in name>")
	}
	cfg, err := pgx.ParseConfig(os.Getenv("DATABASE_URL"))
	if err != nil {
		return errors.New("Invalid database configuration.")
	}
	ctx := context.Background()
	db, err := pgx.ConnectConfig(ctx, cfg)
	if err != nil {
		return errors.New("The database does not answer.")
	}
	defer db.Close(ctx)
	return resetByOperator(ctx, db, loginName(args[1]), in, out)
}

// resetByOperator has the sign-in name typed once more, and then gives the
// account a one-time password. The name of the account itself, if it is not
// what it signs in with, stays internal.
func resetByOperator(ctx context.Context, db accountStore, login string, in io.Reader, out io.Writer) error {
	var account, admins *string
	if err := db.QueryRow(ctx, `SELECT (SELECT name FROM users WHERE coalesce(login_alias,name)=$1 AND active AND deleted_at IS NULL),
		(SELECT string_agg(coalesce(login_alias,name),', ' ORDER BY coalesce(login_alias,name)) FROM users WHERE active AND role='Admin')`, login).Scan(&account, &admins); err != nil {
		return errors.New("The accounts could not be read from the database.")
	}
	if account == nil {
		if admins == nil {
			return fmt.Errorf("There is no active account %q.", login)
		}
		return fmt.Errorf("There is no active account %q. Administrators: %s", login, *admins)
	}
	fmt.Fprintf(out, "This ends every session of %s and removes its passkeys and codes.\nType the sign-in name to confirm: ", login)
	typed, err := bufio.NewReader(in).ReadString('\n')
	if (err != nil && !errors.Is(err, io.EOF)) || loginName(typed) != login {
		return errors.New("Not confirmed. Nothing was changed.")
	}
	password, err := oneTimePassword()
	if err != nil {
		return err
	}
	if err = resetAccount(ctx, db, *account, password, time.Now().Add(oneTimeLife)); err != nil {
		return err
	}
	_, err = fmt.Fprintf(out, "One-time password: %s\nValid for %d minutes, until a new password is chosen with it.\nThe audit log records the reset, and every account sees a notice for %d days.\n",
		password, int(oneTimeLife.Minutes()), resetNoticeDays)
	return err
}

// resetAccount leaves the one-time password as the only way into the account:
// it lets its owner choose a new password and nothing else.
func resetAccount(ctx context.Context, db accountStore, account, password string, until time.Time) error {
	digest, err := accountPassword(password)
	if err != nil {
		return err
	}
	tx, err := db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if err = setAuditActor(ctx, tx, operatorActor); err != nil {
		return err
	}
	tag, err := tx.Exec(ctx, "UPDATE users SET password=$2,password_change_required=true,factor_due=NULL,account_revision=account_revision+1 WHERE name=$1 AND active AND deleted_at IS NULL",
		account, oneTimeDigest(digest, until))
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return errors.New("The account was disabled meanwhile. Nothing was changed.")
	}
	factor, err := removeSecondFactor(ctx, tx, account)
	if err != nil {
		return err
	}
	passkeys, err := removePasskeys(ctx, tx, account)
	if err != nil {
		return err
	}
	if err = revokeAccountAccess(ctx, tx, account); err != nil {
		return err
	}
	if err = auditDecision(ctx, tx, "", operatorActor, resetAction+resetAtServer+mustChangePart+revokedPart+passkeys, account, ""); err != nil {
		return err
	}
	if factor {
		if err = auditDecision(ctx, tx, "", operatorActor, factorResetAction, account, ""); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

// serverReset is a reset at the server, as every account is told about it.
type serverReset struct {
	Account string
	At      time.Time
}

// serverResets names each account that was reset in these days once, with the
// latest time.
func (a *app) serverResets(ctx context.Context) ([]serverReset, error) {
	rows, err := a.db.Query(ctx, `SELECT `+accountLabel+`,max(a.at) FROM audit a JOIN users u ON audit_actor_id(u.name)=a.subject
		WHERE a.username=$1 AND a.at>now()-make_interval(days=>$2) AND starts_with(a.action,$3) GROUP BY u.name ORDER BY max(a.at) DESC`,
		operatorActor, resetNoticeDays, resetAction+resetAtServer)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[serverReset])
}
