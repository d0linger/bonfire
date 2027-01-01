FROM golang:1.27.5-alpine3.25@sha256:8a75a689dd0c842764e6df05ff6d8a06fd2c2824f3668352f747bef28e6b39fa AS go-toolchain

FROM go-toolchain AS postgres-helper
# The upstream image ships gosu 1.20 linked to Go 1.24.6. Rebuild the same release.
RUN CGO_ENABLED=0 GOBIN=/out go install -trimpath github.com/tianon/gosu@v0.0.0-20261025094355-29b939aa5bd4

FROM postgres:18-alpine3.24@sha256:35e905948140421ac0f2eb620a4c387d3d9de12d20e6654f14917dbd2851e0df AS database
RUN apk upgrade --no-cache && apk add --no-cache 'busybox>=1.37.0-r32' 'libxml2>=2.13.9-r5' 'libssl3>=3.5.10-r0' 'libcrypto3>=3.5.10-r0'
COPY --from=postgres-helper /out/gosu /usr/local/bin/gosu
RUN test "$(gosu postgres id -u)" = "$(id -u postgres)"

# The assets are built, the tests run and the renderer runs on one Node major
# version, the one .nvmrc names: Alpine's nodejs package in the app image below.
FROM node:26-alpine3.25@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS assets
WORKDIR /src
RUN --mount=type=bind,source=.nvmrc,target=/tmp/node-version \
    test "$(node -p 'process.versions.node.split(".")[0]')" = "$(cat /tmp/node-version)"
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY build.mjs ./
COPY web ./web
# The release workflow names the commit and its date; a local build names none.
ARG BONFIRE_RELEASE_COMMIT=
ARG BONFIRE_RELEASE_DATE=
RUN npm run build

FROM go-toolchain AS server
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY migrations ./migrations
COPY server ./server
ARG BONFIRE_COVER=false
ARG BONFIRE_RELEASE_COMMIT=
ARG BONFIRE_RELEASE_DATE=
RUN CGO_ENABLED=0 go build -cover=$BONFIRE_COVER -trimpath \
    -ldflags "-X main.releaseCommit=$BONFIRE_RELEASE_COMMIT -X main.releaseDate=$BONFIRE_RELEASE_DATE" \
    -o /bonfire ./server

FROM alpine:3.25@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e AS backup-worker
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
# The start covers a backup before a migration (up to two hours) and the
# migration itself (up to 15 minutes); readiness is seen within seconds.
HEALTHCHECK --interval=5s --timeout=5s --start-period=140m --start-interval=2s --retries=12 \
    CMD ["/app/bonfire", "operator-backup", "ready"]
ENTRYPOINT ["/app/bonfire", "backup-worker"]

FROM alpine:3.25@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e AS app
WORKDIR /app
# The distro renderer uses Alpine's independently updatable OpenSSL libraries.
RUN --mount=type=bind,source=.nvmrc,target=/tmp/node-version \
    apk upgrade --no-cache && apk add --no-cache nodejs icu-data-full 'libssl3>=3.5.10-r0' 'libcrypto3>=3.5.10-r0' \
    && test "$(apk version -t "$(node -p 'process.versions.openssl')" 3.5.10)" != '<' \
    && test "$(node -p 'process.versions.node.split(".")[0]')" = "$(cat /tmp/node-version)"
RUN install -d -m 0700 -o 65532 -g 65532 /run/bonfire-totp && mkdir -p /run/bonfire-backup && chown 65532:65532 /run/bonfire-backup
COPY --from=server /bonfire /app/bonfire
COPY --from=assets /src/dist /app/dist
COPY --from=assets /src/render-original.cjs /src/book-figures.cjs /app/
USER 65532:65532
# Where a deployment mounts the worker's socket and the authenticator key.
ENV BONFIRE_BACKUP_SOCKET=/run/bonfire-backup/worker.sock \
    BONFIRE_TOTP_KEY_FILE=/run/bonfire-totp/key
EXPOSE 8080
# /health answers only while the database connection works.
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --start-interval=2s --retries=4 \
    CMD ["wget", "-qO", "/dev/null", "http://127.0.0.1:8080/health"]
ENTRYPOINT ["/app/bonfire"]
