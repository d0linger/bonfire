package main

import (
	"fmt"
	"io/fs"
	"os"
	"path"
	"regexp"
	"slices"
	"strings"
	"testing"
	"testing/fstest"

	"go.yaml.in/yaml/v3"
)

// GitHub.com accepts both repository-root syntaxes and resolves them at the caller's commit.
func localWorkflowPath(ref string) (string, bool) {
	const dir = "/.github/workflows/"
	if !strings.HasPrefix(ref, "$"+dir) && !strings.HasPrefix(ref, "."+dir) {
		return "", false
	}
	name := ref[1+len(dir):]
	valid := name != "" && path.Base(name) == name && !strings.ContainsAny(name, "@\\") &&
		(path.Ext(name) == ".yml" || path.Ext(name) == ".yaml")
	return path.Join(".github/workflows", name), valid
}

func checkLocalWorkflowRef(repo fs.FS, ref string) error {
	target, ok := localWorkflowPath(ref)
	if !ok {
		return fmt.Errorf("invalid reusable workflow path %q", ref)
	}
	info, err := fs.Stat(repo, target)
	if err != nil {
		return fmt.Errorf("workflow %q: %w", ref, err)
	}
	if !info.Mode().IsRegular() {
		return fmt.Errorf("workflow %q must be a regular file", ref)
	}
	return nil
}

func TestWorkflowPathSyntax(t *testing.T) {
	repo := fstest.MapFS{".github/workflows/test.yml": &fstest.MapFile{}}
	for _, ref := range []string{"$/.github/workflows/test.yml", "./.github/workflows/test.yml"} {
		if err := checkLocalWorkflowRef(repo, ref); err != nil {
			t.Error(err)
		}
	}
	for _, ref := range []string{"$./.github/workflows/test.yml", "$/.github/workflows/sub/test.yml", "./.github/workflows/test.yml@dev", "./.github/workflows/../test.yml", "./.github/workflows/test.txt", "./.github/workflows/deleted.yml"} {
		if err := checkLocalWorkflowRef(repo, ref); err == nil {
			t.Errorf("accepted invalid local reference %q", ref)
		}
	}
}

func TestReusableWorkflowPaths(t *testing.T) {
	repo := os.DirFS("..")
	files, err := fs.ReadDir(repo, ".github/workflows")
	if err != nil {
		t.Fatal(err)
	}
	external := regexp.MustCompile(`^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/\.github/workflows/[^/@]+\.ya?ml@[^[:space:]@]+$`)
	for _, file := range files {
		if ext := path.Ext(file.Name()); ext != ".yml" && ext != ".yaml" {
			continue
		}
		var workflow struct {
			Jobs map[string]struct{ Uses string }
		}
		raw, err := fs.ReadFile(repo, path.Join(".github/workflows", file.Name()))
		if err != nil {
			t.Fatal(err)
		}
		if err = yaml.Unmarshal(raw, &workflow); err != nil {
			t.Fatal(err)
		}
		for job, config := range workflow.Jobs {
			ref := config.Uses
			if ref == "" || external.MatchString(ref) {
				continue
			}
			if err := checkLocalWorkflowRef(repo, ref); err != nil {
				t.Errorf("%s job %s: %v", file.Name(), job, err)
			}
		}
	}
}

// The protected check must include every CI job. A newly added job must not
// silently become optional when someone forgets to add its name to needs.
// Only a job that itself waits for the check, such as publishing after it,
// runs outside it.
func TestRequiredJobs(t *testing.T) {
	var workflow struct {
		Jobs map[string]struct {
			Needs []string
			If    string
			Env   map[string]string
		}
	}
	raw, err := os.ReadFile("../.github/workflows/test.yml")
	if err != nil {
		t.Fatal(err)
	}
	if err = yaml.Unmarshal(raw, &workflow); err != nil {
		t.Fatal(err)
	}
	gate, ok := workflow.Jobs["gate"]
	if !ok || gate.If != "always()" || gate.Env["JOB_RESULTS"] != "${{ toJSON(needs) }}" {
		t.Fatal("The protected check must evaluate every prerequisite, even after a failure")
	}
	for job := range workflow.Jobs {
		if job == "gate" || slices.Contains(workflow.Jobs[job].Needs, "gate") {
			continue
		}
		if !slices.Contains(gate.Needs, job) {
			t.Errorf("Required check omits %q", job)
		}
	}
}
