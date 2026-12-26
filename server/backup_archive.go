package main

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"os"
)

const backupMagic = "BONFIRE2"
const archiveLimit int64 = 16 << 30
const frameSize = 256 << 10

// frameFits says whether a frame can be this long: its seal alone takes 16 bytes.
func frameFits(length uint32) bool {
	return length >= 16 && length <= frameSize+16
}

// backupManifest describes the archived state. DataHash covers the tables each
// schema version names, which is all that archives and releases before AllHash
// know; AllHash covers every table. Both are written, so that releases of the
// same schema can restore each other's archives.
type backupManifest struct {
	Installation                          string
	Created                               string
	Years, Workspaces, Entries, Originals int64
	DataHash                              string
	AllHash                               string `json:",omitempty"`
}

// describes tells whether the restored state is the archived one. AllHash alone
// decides where there is one: a newer release may name other tables by version.
func (m backupManifest) describes(state backupManifest) bool {
	if m.AllHash != "" {
		state.DataHash = m.DataHash
	} else {
		state.AllHash = ""
	}
	state.Created = m.Created
	return m == state
}

// Derive a fresh key per archive; the position is an authenticated nonce within it.
// The final authenticated empty frame detects truncation at a frame boundary.
func backupCipher(key, salt []byte) (cipher.AEAD, error) {
	k, err := hkdf.Key(sha256.New, key, salt, "BONFIRE encrypted database v2", 32)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(k)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}

var (
	errBackupUnreadable = errors.New("The backup is incomplete, unreadable or encrypted with another key.")
	errBackupTooLarge   = errors.New("The backup exceeds the size limit.")
)

// frameNonce is a frame's position in its archive.
func frameNonce(position uint64) []byte {
	return binary.BigEndian.AppendUint64(make([]byte, 4, 12), position)
}

// archiveWriter seals what is written to it frame by frame, so a dump becomes
// an archive without lying anywhere in the clear. Only Close adds the empty
// frame that ends an archive: one broken off before is never taken for complete.
type archiveWriter struct {
	dst    io.Writer
	aead   cipher.AEAD
	header []byte
	frames uint64
	total  int64
	// open is what waits for its frame to be full, buf the frame as written.
	open []byte
	buf  []byte
	err  error
}

// sealBackup begins an archive on dst with its manifest.
func sealBackup(dst io.Writer, key []byte, m backupManifest) (*archiveWriter, error) {
	salt := make([]byte, 32)
	if _, err := rand.Read(salt); err != nil {
		return nil, err
	}
	aead, err := backupCipher(key, salt)
	if err != nil {
		return nil, err
	}
	meta, err := json.Marshal(m)
	if err != nil {
		return nil, err
	}
	w := &archiveWriter{dst: dst, aead: aead, header: append([]byte(backupMagic), salt...)}
	if _, err = dst.Write(w.header); err != nil {
		return nil, err
	}
	w.put(meta)
	return w, w.err
}

// put writes one frame. After an error, which stays, it writes nothing more.
func (w *archiveWriter) put(data []byte) {
	if w.err != nil {
		return
	}
	w.buf = w.aead.Seal(append(w.buf[:0], 0, 0, 0, 0), frameNonce(w.frames), data, w.header)
	w.frames++
	size := len(w.buf) - 4
	if size < 0 || size > frameSize+16 {
		w.err = errors.New("encrypted frame exceeds its supported size")
		return
	}
	binary.BigEndian.PutUint32(w.buf, uint32(size))
	_, w.err = w.dst.Write(w.buf)
}

// Write collects full frames, however small the pieces a dump comes in: the
// size of an archive follows from that of its dump.
func (w *archiveWriter) Write(p []byte) (int, error) {
	done := 0
	for done < len(p) && w.err == nil {
		data := p[done:min(len(p), done+frameSize-len(w.open))]
		if w.total += int64(len(data)); w.total > archiveLimit {
			w.err = errBackupTooLarge
			break
		}
		w.open = append(w.open, data...)
		done += len(data)
		if len(w.open) == frameSize {
			w.put(w.open)
			w.open = w.open[:0]
		}
	}
	return done, w.err
}

func (w *archiveWriter) Close() error {
	if len(w.open) > 0 {
		w.put(w.open)
	}
	w.put(nil)
	return w.err
}

// archiveReader reads the dump of an archive. Each frame is authenticated with
// its position before anything of it is handed on, and io.EOF comes only after
// the authenticated end, with nothing behind it.
type archiveReader struct {
	src    io.Reader
	aead   cipher.AEAD
	header []byte
	frames uint64
	total  int64
	buf    []byte
	// open is what of the last frame was not read yet, err how reading ended.
	open []byte
	err  error
}

// unsealBackup opens an archive and reads its manifest, so a wrong key shows
// before anything is done with the dump. A BONFIRE1 archive has no manifest.
func unsealBackup(src io.Reader, key []byte) (backupManifest, *archiveReader, error) {
	var m backupManifest
	head := make([]byte, 8)
	if _, err := io.ReadFull(src, head); err != nil {
		return m, nil, errBackupUnreadable
	}
	if string(head) == "BONFIRE1" {
		plain, err := unsealLegacy(src, head, key)
		return m, &archiveReader{open: plain, err: io.EOF}, err
	}
	salt := make([]byte, 32)
	if _, err := io.ReadFull(src, salt); err != nil || string(head) != backupMagic {
		return m, nil, errBackupUnreadable
	}
	aead, err := backupCipher(key, salt)
	if err != nil {
		return m, nil, err
	}
	r := &archiveReader{src: src, aead: aead, header: append(head, salt...)}
	meta, err := r.frame()
	if err != nil {
		return m, nil, err
	}
	if json.Unmarshal(meta, &m) != nil || m.Installation == "" || m.DataHash == "" {
		return backupManifest{}, nil, errBackupUnreadable
	}
	return m, r, nil
}

// unsealLegacy opens PowerShell's original one-shot GCM format, which needs
// bounded memory for authentication.
func unsealLegacy(src io.Reader, head, key []byte) ([]byte, error) {
	nonce := make([]byte, 12)
	if _, err := io.ReadFull(src, nonce); err != nil {
		return nil, errBackupUnreadable
	}
	const oldLimit = 128 << 20
	raw, err := io.ReadAll(io.LimitReader(src, oldLimit+1))
	if err != nil || len(raw) > oldLimit {
		return nil, errors.New("Legacy archive unreadable or larger than 128 MiB. Use the external restore procedure.")
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	g, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	plain, err := g.Open(raw[:0], nonce, raw, append(head, nonce...))
	if err != nil || !bytes.HasPrefix(plain, []byte("PGDMP")) {
		return nil, errBackupUnreadable
	}
	return plain, nil
}

// frame opens the next frame. Its content is valid until the one after it.
func (r *archiveReader) frame() ([]byte, error) {
	var size [4]byte
	if _, err := io.ReadFull(r.src, size[:]); err != nil {
		return nil, errBackupUnreadable
	}
	n := binary.BigEndian.Uint32(size[:])
	if !frameFits(n) {
		return nil, errBackupUnreadable
	}
	if r.buf == nil {
		r.buf = make([]byte, frameSize+16)
	}
	sealed := r.buf[:n]
	if _, err := io.ReadFull(r.src, sealed); err != nil {
		return nil, errBackupUnreadable
	}
	plain, err := r.aead.Open(sealed[:0], frameNonce(r.frames), sealed, r.header)
	r.frames++
	if err != nil {
		return nil, errBackupUnreadable
	}
	return plain, nil
}

// next returns the content of the next frame, or io.EOF after the last one.
func (r *archiveReader) next() ([]byte, error) {
	plain, err := r.frame()
	if err != nil {
		return nil, err
	}
	if len(plain) == 0 {
		var one [1]byte
		if _, err = io.ReadFull(r.src, one[:]); err != io.EOF {
			return nil, errBackupUnreadable
		}
		return nil, io.EOF
	}
	if r.total += int64(len(plain)); r.total > archiveLimit {
		return nil, errBackupUnreadable
	}
	return plain, nil
}

func (r *archiveReader) Read(p []byte) (int, error) {
	if len(r.open) == 0 && r.err == nil {
		r.open, r.err = r.next()
	}
	if len(r.open) == 0 {
		return 0, r.err
	}
	n := copy(p, r.open)
	r.open = r.open[n:]
	return n, nil
}

// failure is what kept the archive from being read, not its regular end.
func (r *archiveReader) failure() error {
	if r.err == io.EOF {
		return nil
	}
	return r.err
}

// storageReserve stays free on the volume of the archives, which the database
// may share.
const storageReserve = 64 << 20

// spaceStep is how much a backup writes between two looks at the free space.
const spaceStep = 16 << 20

var errBackupSpace = errors.New("The backup was stopped because too little free space is left.")

// spaceWriter ends a backup before it has filled its disk.
type spaceWriter struct {
	dst io.Writer
	// capacity is the volume's, or nil where it cannot be told.
	capacity func() map[string]uint64
	left     int
}

func (w *spaceWriter) Write(p []byte) (int, error) {
	if w.left -= len(p); w.left < 0 {
		if room := w.capacity(); room != nil && room["free"] < storageReserve+spaceStep {
			return 0, errBackupSpace
		}
		w.left = spaceStep - len(p)
	}
	return w.dst.Write(p)
}

var errBackupStatePublished = errors.New("backup state renamed but directory sync failed")

func (b *backupWorker) saveBackupJSON(name string, v any) error {
	if name != "state.json" && name != ".swap.json" {
		return errors.New("unknown backup state file")
	}
	root, err := os.OpenRoot(b.storageRoot())
	if err != nil {
		return err
	}
	defer root.Close()
	// Create, rename and sync within the same pinned directory even if its path moves.
	tmp := ".state-" + rand.Text()
	f, err := root.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return err
	}
	defer root.Remove(tmp)
	if err = json.NewEncoder(f).Encode(v); err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	if err = root.Rename(tmp, name); err != nil {
		return err
	}
	dir, err := root.Open(".")
	if err != nil {
		return errors.Join(errBackupStatePublished, err)
	}
	defer dir.Close()
	if err = dir.Sync(); err != nil {
		return errors.Join(errBackupStatePublished, err)
	}
	return nil
}
