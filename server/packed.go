package main

import (
	"compress/gzip"
	"net/http"
)

// packed sends a route's answers compressed to a browser that takes them so:
// the entries of a workspace repeat their words and shrink to about a tenth,
// which counts on a phone. Only for answers without a token, as the length of
// a compressed answer can give one away.
func packed(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !acceptsGzip(r.Header.Get("Accept-Encoding")) {
			next(w, r)
			return
		}
		p := &packer{ResponseWriter: w}
		next(p, r)
		if p.gz != nil && p.gz.Close() != nil {
			failedRequests.Add(1)
		}
	}
}

// packer decides with the first piece of an answer, which route writes whole:
// a refusal and an answer that fits one packet anyway go as they are.
type packer struct {
	http.ResponseWriter
	gz    *gzip.Writer
	plain bool
}

func (p *packer) WriteHeader(code int) {
	p.plain = true
	p.ResponseWriter.WriteHeader(code)
}

func (p *packer) Write(b []byte) (int, error) {
	if p.gz == nil && (p.plain || len(b) < 1400) {
		p.plain = true
		return p.ResponseWriter.Write(b)
	}
	if p.gz == nil {
		p.Header().Set("Content-Encoding", "gzip")
		p.gz = gzip.NewWriter(p.ResponseWriter)
	}
	return p.gz.Write(b)
}

func (p *packer) Unwrap() http.ResponseWriter { return p.ResponseWriter }
