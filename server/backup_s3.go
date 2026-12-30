package main

import (
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"
)

var backupName = regexp.MustCompile(`^bonfire-[0-9]{8}T[0-9]{6}Z-[a-f0-9-]{32,36}\.dump\.enc$`)

type backupFile struct {
	Name   string    `json:"name"`
	Target string    `json:"target"`
	Bytes  int64     `json:"bytes"`
	At     time.Time `json:"at"`
}

// archiveTime is how the name of an archive says when it was made.
const archiveTime = "20060102T150405Z"

// made is when an archive was made, by its name: At is the time of the file,
// which a move to another disk or bucket may set anew.
func (f backupFile) made() time.Time {
	// Only names of the form backupName are listed.
	if stamp, found := strings.CutPrefix(f.Name, "bonfire-"); found && len(stamp) > len(archiveTime) {
		if at, err := time.Parse(archiveTime, stamp[:len(archiveTime)]); err == nil {
			return at
		}
	}
	return f.At
}

func newS3() (*minio.Client, string, string, error) {
	ep, bucket, key, secret := os.Getenv("BONFIRE_S3_ENDPOINT"), os.Getenv("BONFIRE_S3_BUCKET"), os.Getenv("BONFIRE_S3_ACCESS_KEY"), os.Getenv("BONFIRE_S3_SECRET_KEY")
	if ep == "" && bucket == "" && key == "" && secret == "" {
		return nil, "", "", nil
	}
	if ep == "" || bucket == "" || key == "" || secret == "" {
		return nil, "", "", errors.New("Incomplete S3 configuration.")
	}
	prefix := strings.Trim(os.Getenv("BONFIRE_S3_PREFIX"), "/")
	if prefix != "" {
		prefix += "/"
	}
	c, err := minio.New(ep, &minio.Options{Creds: credentials.NewStaticV4(key, secret, ""), Secure: os.Getenv("BONFIRE_S3_USE_SSL") != "false", Region: os.Getenv("BONFIRE_S3_REGION")})
	return c, bucket, prefix, err
}

// putS3 uploads an archive and reads back what the storage holds of it. A checksum
// goes along with the file, or with each part of a large one, and the storage
// refuses what arrives with another.
func (b *backupWorker) putS3(ctx context.Context, name, path string) (string, error) {
	if b.s3 == nil {
		return "", errors.New("S3 is not configured.")
	}
	key := b.prefix + name
	sent, err := b.s3.FPutObject(ctx, b.bucket, key, path, minio.PutObjectOptions{ContentType: "application/octet-stream", SendContentMd5: true})
	if err != nil {
		return "", err
	}
	held, err := b.s3.StatObject(ctx, b.bucket, key, minio.StatObjectOptions{})
	return checkUpload(sent, held, err)
}

// listFiles lists a target's archives, newest first, up to what a page can show.
func (b *backupWorker) listFiles(ctx context.Context, target string) ([]backupFile, error) {
	return b.archives(ctx, target, 10000)
}

// archives reads what a target holds, newest first. More than most S3 objects
// are refused; 0 takes any number.
func (b *backupWorker) archives(ctx context.Context, target string, most int) ([]backupFile, error) {
	files := []backupFile{}
	if target == "s3" {
		if b.s3 == nil {
			return files, errors.New("S3 is not configured.")
		}
		ctx, cancel := context.WithCancel(ctx)
		defer cancel()
		n := 0
		for obj := range b.s3.ListObjects(ctx, b.bucket, minio.ListObjectsOptions{Prefix: b.prefix + "bonfire-", Recursive: false}) {
			if obj.Err != nil {
				return nil, obj.Err
			}
			n++
			if most > 0 && n > most {
				return nil, errors.New("Too many S3 objects under the prefix.")
			}
			name := strings.TrimPrefix(obj.Key, b.prefix)
			if backupName.MatchString(name) {
				files = append(files, backupFile{name, target, obj.Size, obj.LastModified})
			}
		}
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
	} else {
		entries, err := os.ReadDir(b.storageRoot())
		if err != nil {
			return nil, err
		}
		for _, e := range entries {
			if !e.Type().IsRegular() || !backupName.MatchString(e.Name()) {
				continue
			}
			i, err := e.Info()
			if err != nil {
				return nil, err
			}
			files = append(files, backupFile{e.Name(), target, i.Size(), i.ModTime()})
		}
	}
	sort.Slice(files, func(i, j int) bool { return files[i].At.After(files[j].At) })
	return files, nil
}

func (b *backupWorker) openArchive(ctx context.Context, target, name string) (io.ReadCloser, error) {
	if !backupName.MatchString(name) {
		return nil, errors.New("Invalid backup file.")
	}
	switch target {
	case "local", "upload":
		dir := b.storageRoot()
		if target == "upload" {
			dir = filepath.Join(dir, "uploads")
		}
		root, err := os.OpenRoot(dir)
		if err != nil {
			return nil, err
		}
		defer root.Close()
		before, err := root.Lstat(name)
		if err != nil || !before.Mode().IsRegular() {
			return nil, errors.New("backup file not found")
		}
		file, err := root.Open(name)
		if err != nil {
			return nil, err
		}
		after, err := file.Stat()
		if err != nil || !os.SameFile(before, after) {
			return nil, errors.Join(errors.New("backup file changed while opening"), file.Close())
		}
		return file, nil
	case "s3":
		if b.s3 == nil {
			return nil, errors.New("S3 is not configured.")
		}
		key := b.prefix + name
		meta, err := b.s3.StatObject(ctx, b.bucket, key, minio.StatObjectOptions{})
		if err != nil {
			return nil, err
		}
		if meta.Size > archiveLimit+(64<<20) {
			return nil, errBackupTooLarge
		}
		return b.s3.GetObject(ctx, b.bucket, key, minio.GetObjectOptions{})
	}
	return nil, errors.New("Invalid backup destination.")
}

// Kept in steps are the archives of the last day and the last one of each day,
// month and year, for so many of them as have one: a gap without backups or a
// clock that ran wrong takes none of the earlier ones away.
const keptDays, keptMonths, keptYears = 14, 13, 8

// retain splits archives, oldest first, into those a schedule keeps and the
// rest. The newest always stays.
func (s backupSchedule) retain(files []backupFile, now time.Time) (kept, gone []backupFile) {
	if !s.Steps {
		// 0 keeps every archive. A negative number, which only a damaged state file
		// can hold, would put the limit into the future and remove all but one.
		n, cutoff := 0, now.AddDate(0, 0, -s.Days)
		for s.Days > 0 && n < len(files)-1 && files[n].At.Before(cutoff) {
			n++
		}
		return files[n:], files[:n]
	}
	// The last day goes by the time of the file, not by the name: an older archive
	// put here to be restored would else be gone with the next backup. After a move
	// to another disk all of them stay for that day.
	var newest time.Time
	for _, f := range files {
		if f.At.After(newest) {
			newest = f.At
		}
	}
	latest := slices.Clone(files)
	slices.SortStableFunc(latest, func(a, b backupFile) int { return b.made().Compare(a.made()) })
	// The days, months and years seen last, and how many more may stay.
	last, more := [3]int{}, [3]int{keptDays, keptMonths, keptYears}
	for _, f := range latest {
		stays := newest.Sub(f.At) < 24*time.Hour
		year, month, day := f.made().In(time.Local).Date()
		date := year*10000 + int(month)*100 + day
		for i, period := range [3]int{date, date / 100, date / 10000} {
			if period != last[i] && more[i] > 0 {
				last[i], stays = period, true
				more[i]--
			}
		}
		if stays {
			kept = append(kept, f)
		} else {
			gone = append(gone, f)
		}
	}
	return kept, gone
}

// prune removes the archives a schedule keeps no longer.
func (b *backupWorker) prune(ctx context.Context, target string, s backupSchedule) error {
	if !s.Steps && s.Days <= 0 {
		return nil
	}
	files, err := b.archives(ctx, target, 0)
	if err != nil {
		return err
	}
	slices.Reverse(files)
	_, gone := s.retain(files, time.Now())
	for _, f := range gone {
		if target == "s3" {
			err = b.s3.RemoveObject(ctx, b.bucket, b.prefix+f.Name, minio.RemoveObjectOptions{})
		} else {
			err = os.Remove(filepath.Join(b.storageRoot(), f.Name))
		}
		if err != nil {
			return err
		}
	}
	return nil
}
