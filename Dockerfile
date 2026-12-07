FROM golang:1.27.4-alpine3.24@sha256:70bd7ddea8b6cbe5d6943cde279d6b67feb10cc924fb9100d1d8757c1575b280 AS go-toolchain

FROM go-toolchain AS postgres-helper
# The upstream image ships gosu 1.20 linked to Go 1.24.6. Rebuild the same release.
RUN CGO_ENABLED=0 GOBIN=/out go install -trimpath github.com/tianon/gosu@v0.0.0-20261025094355-29b939aa5bd4

FROM postgres:19-alpine3.24@sha256:cac45fb483caee3668946088a1c0532db89d5285c28dbfeac889b4068296e06f AS database
RUN apk upgrade --no-cache && apk add --no-cache 'busybox>=1.37.0-r32' 'libxml2>=2.13.9-r5' 'libssl3>=3.5.10-r0' 'libcrypto3>=3.5.10-r0'
COPY --from=postgres-helper /out/gosu /usr/local/bin/gosu
RUN test "$(gosu postgres id -u)" = "$(id -u postgres)"

FROM node:26-alpine3.24@sha256:0b8e30cad39525bc7475b098af04fae90f37a981945a51bc129288087ec9129f AS assets
WORKDIR /src
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY build.mjs ./
COPY web ./web
RUN npm run build

FROM go-toolchain AS server
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY migrations ./migrations
COPY server ./server
ARG BONFIRE_COVER=false
RUN CGO_ENABLED=0 go build -cover=$BONFIRE_COVER -trimpath -o /bonfire ./server

FROM alpine:3.24@sha256:f59abe656b692d901e184be3445e084786602108599d2a51d229c0f5a48c71bf AS backup-worker
# Security fixes published after the pinned base image (for example OpenSSL).
RUN apk upgrade --no-cache && apk add --no-cache postgresql18-client tzdata ca-certificates 'libssl3>=3.5.10-r0' 'libcrypto3>=3.5.10-r0'
WORKDIR /app
COPY --from=server /bonfire /app/bonfire
RUN mkdir -p /var/lib/bonfire-backup /var/lib/bonfire-key /run/bonfire-backup && chown -R 65532:65532 /var/lib/bonfire-backup /var/lib/bonfire-key /run/bonfire-backup
USER 65532:65532
# Healthy once the worker serves and has migrated the database. The start
# period matches the 15 minutes one migration attempt may take; the first
# successful probe ends it. The start interval, here and for the app, needs
# Docker Engine 25.0 or newer to build.
HEALTHCHECK --interval=5s --timeout=5s --start-period=15m --start-interval=2s --retries=12 \
    CMD ["/app/bonfire", "operator-backup", "ready"]
ENTRYPOINT ["/app/bonfire", "backup-worker"]

FROM alpine:3.24@sha256:f59abe656b692d901e184be3445e084786602108599d2a51d229c0f5a48c71bf AS app
WORKDIR /app
# The distro renderer uses Alpine's independently updatable OpenSSL libraries.
RUN apk upgrade --no-cache && apk add --no-cache nodejs icu-data-full 'libssl3>=3.5.10-r0' 'libcrypto3>=3.5.10-r0' \
    && test "$(apk version -t "$(node -p 'process.versions.openssl')" 3.5.10)" != '<'
RUN install -d -m 0700 -o 65532 -g 65532 /run/bonfire-totp && mkdir -p /run/bonfire-backup && chown 65532:65532 /run/bonfire-backup
COPY --from=server /bonfire /app/bonfire
COPY --from=assets /src/dist /app/dist
COPY --from=assets /src/render-original.cjs /app/render-original.cjs
USER 65532:65532
# Where a deployment mounts the worker's socket and the authenticator key.
ENV BONFIRE_BACKUP_SOCKET=/run/bonfire-backup/worker.sock \
    BONFIRE_TOTP_KEY_FILE=/run/bonfire-totp/key
EXPOSE 8080
# /health answers only while the database connection works.
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --start-interval=2s --retries=4 \
    CMD ["wget", "-qO", "/dev/null", "http://127.0.0.1:8080/health"]
ENTRYPOINT ["/app/bonfire"]
