package main

import (
	"os"
	"os/exec"
	"strings"
	"testing"

	"go.yaml.in/yaml/v3"
)

// Exercise the actual manual release step with GitHub's two API responses.
// The fake rejects queries outside the main push at the release SHA.
func TestManualReleaseGate(t *testing.T) {
	bash, err := exec.LookPath("bash")
	if err != nil || exec.Command(bash, "-c", "command -v jq >/dev/null").Run() != nil {
		t.Skip("the GitHub runner's bash and jq are required")
	}
	var workflow struct {
		Jobs map[string]struct {
			Steps []struct{ If, Run string }
		}
	}
	body, err := os.ReadFile("../.github/workflows/release-candidate.yml")
	if err != nil {
		t.Fatal(err)
	}
	if err := yaml.Unmarshal(body, &workflow); err != nil {
		t.Fatal(err)
	}
	var gate string
	for _, step := range workflow.Jobs["build"].Steps {
		if step.If == "github.event_name == 'workflow_dispatch'" {
			gate = step.Run
			break
		}
	}
	if gate == "" {
		t.Fatal("manual release gate missing")
	}
	const fake = `gh() {
	  case " $* " in
	    *" repos/test/bonfire/actions/workflows/test.yml/runs "*)
	      for filter in event=push branch=main head_sha=abc; do
	        [[ " $* " == *" $filter "* ]] || return 1
	      done
	      printf '%s' "$RUN_ID" ;;
	    *" repos/test/bonfire/actions/runs/42/jobs?filter=latest&per_page=100 "*)
	      printf '%s' "$JOBS" ;;
	    *) return 1 ;;
	  esac
	}
	`
	const success = `{"name":"BONFIRE required checks","status":"completed","conclusion":"success"}`
	for _, tc := range []struct {
		name, run, jobs string
		allow           bool
	}{
		{"canonical success", "42", success, true},
		{"no canonical push", "", success, false},
		{"other job succeeded", "42", strings.Replace(success, "BONFIRE required checks", "Other job", 1), false},
		{"gate failed", "42", strings.Replace(success, "success", "failure", 1), false},
		{"duplicate gate", "42", success + "," + success, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			cmd := exec.Command(bash, "-c", fake+"\n"+gate)
			cmd.Env = append(os.Environ(), "GITHUB_REPOSITORY=test/bonfire", "GITHUB_SHA=abc",
				"RUN_ID="+tc.run, `JOBS=[{"jobs":[`+tc.jobs+`]}]`)
			out, err := cmd.CombinedOutput()
			if (err == nil) != tc.allow {
				t.Fatalf("expected release allowed=%t, got error %v: %s", tc.allow, err, out)
			}
		})
	}
}
