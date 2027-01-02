package main

import (
	"os"
	"testing"
)

// Deleting an account takes every way back in and leaves the user list. The
// row stays for the records that name it, and so does its sign-in name.
func TestAdminDeletesAccount(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	// Without an "@", only the deletion's own action label makes the audit
	// store the account pseudonymized.
	user := "deleted-" + uuid()[:8]
	workspace := f.value("INSERT INTO events(id,name,starts,ends) VALUES($1,'Deletion fixture','2318-03-01','2318-03-01') RETURNING id::text", uuid())
	q := changeAccount{Action: "create", Login: user, Label: "Synthetic leaver", Role: roleRead, Password: secret(), CurrentPassword: os.Getenv("BONFIRE_ADMIN_PASSWORD"), Events: []string{workspace}, Reason: "Synthetic account"}
	if _, err := f.request(t.Context(), a.editAdminUser, "/api/admin/users", q); err != nil {
		t.Fatal(err)
	}
	f.value("INSERT INTO sessions(token,username,expires) VALUES($1,$2,now()+interval '1 hour') RETURNING username", hash(secret()), user)
	f.value("INSERT INTO recovery_codes(username,digest) VALUES($1,$2) RETURNING username", user, hash(secret()))
	f.value(`INSERT INTO passkeys(id,username,rp_id,name,credential_id,credential)
		VALUES(gen_random_uuid(),$1,'localhost','Synthetic key',convert_to(gen_random_uuid()::text,'UTF8'),'{}'::jsonb) RETURNING username`, user)
	f.value("UPDATE users SET otp_secret='synthetic' WHERE name=$1 RETURNING name", user)
	f.value("INSERT INTO sign_ins(username,browser) VALUES($1,'Firefox · Linux') RETURNING username", user)

	if _, err := f.request(t.Context(), a.editAdminUser, "/api/admin/users", changeAccount{Action: "delete", ID: "leitung", Version: 1, CurrentPassword: q.CurrentPassword, Reason: "Own account"}); err != fail("You cannot delete your own account.") {
		t.Fatalf("an administrator deleted their own account: %v", err)
	}
	q.Action, q.ID, q.Version, q.Reason = "delete", user, 1, "Left the brigade"
	f.atomic(a.editAdminUser, "/api/admin/users", q)

	if got := f.value(`SELECT concat_ws(' ',active,deleted_at IS NOT NULL,password='',otp_secret IS NULL,display_name,
		(SELECT count(*) FROM sessions WHERE username=u.name),(SELECT count(*) FROM recovery_codes WHERE username=u.name),
		(SELECT count(*) FROM passkeys WHERE username=u.name),(SELECT count(*) FROM grants_event WHERE username=u.name),
		(SELECT count(*) FROM sign_ins WHERE username=u.name))
		FROM users u WHERE name=$1`, user); got != "f t t t Synthetic leaver 0 0 0 0 0" {
		t.Fatalf("deleted account kept a way in or lost its name: %s", got)
	}
	// An attempt refused while the account was being deleted is noted after that, and goes with the next round.
	f.value("INSERT INTO sign_ins(username,browser,refused) VALUES($1,'Firefox · Linux','password') RETURNING username", user)
	if err := a.pruneSignIns(t.Context()); err != nil {
		t.Fatal(err)
	}
	if got := f.value("SELECT count(*)::text FROM sign_ins WHERE username=$1", user); got != "0" {
		t.Fatalf("a deleted account kept %s attempts", got)
	}
	if got := f.value("SELECT count(*)::text FROM audit WHERE action LIKE 'Benutzer gelöscht%' AND subject=audit_actor_id($1)", user); got != "1" {
		t.Fatalf("deletion audit rows naming the pseudonymized account: %s", got)
	}
	list, err := f.request(t.Context(), a.adminUsers, "/api/admin/users", nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, u := range list.(map[string]any)["users"].([]accountSummary) {
		if u.ID == user {
			t.Fatal("the user list still shows the deleted account")
		}
	}
	for _, action := range []string{"enable", "delete", "password", "edit"} {
		q.Action, q.Version, q.Login = action, 2, user
		if _, err := f.request(t.Context(), a.editAdminUser, "/api/admin/users", q); err != (problem{404, "Unknown user."}) {
			t.Fatalf("%s on a deleted account: %v", action, err)
		}
	}
	q = changeAccount{Action: "create", Login: user, Role: roleRead, Password: secret(), CurrentPassword: q.CurrentPassword, Reason: "New holder"}
	if _, err := f.request(t.Context(), a.editAdminUser, "/api/admin/users", q); err != (problem{409, "This sign-in name belonged to a deleted account and cannot be used again."}) {
		t.Fatalf("a deleted account's sign-in name was given out again: %v", err)
	}
	if _, err := f.request(t.Context(), a.access, "/api/access", map[string]string{"Action": "grant", "Name": user, "Event": workspace, "Reason": "Restore access", "CurrentPassword": q.CurrentPassword}); err != (problem{404, "Account not found."}) {
		t.Fatalf("a deleted account received a workspace: %v", err)
	}
}
