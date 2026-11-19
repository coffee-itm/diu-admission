# syntax=docker/dockerfile:1.7
# Caddy + both built SPAs (§17.1). Only this image publishes ports.
FROM node:24-alpine AS build
RUN corepack enable
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc ./
COPY packages ./packages
COPY infra/scripts ./infra/scripts
COPY apps/candidate ./apps/candidate
COPY apps/console ./apps/console
ARG CONSOLE_BASE=/console/
# Public Turnstile site key (baked into both SPAs); empty = no widget.
ARG VITE_TURNSTILE_SITE_KEY=
ENV VITE_TURNSTILE_SITE_KEY=${VITE_TURNSTILE_SITE_KEY}
RUN --mount=type=cache,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile --filter "@diu/candidate..." --filter "@diu/console..."
RUN pnpm --filter @diu/candidate build && CONSOLE_BASE=${CONSOLE_BASE} pnpm --filter @diu/console build

# Caddy rebuilt from source with a patched Go toolchain + golang.org/x/net (D-22): the official caddy:2.11.9 binary is
# built with go1.27.3 / x/net v0.60.0, which Trivy flags HIGH (fixed in go1.27.4 / x/net v0.62.0). Same version, same
# standard modules. Drop this stage (use the stock binary) once an official image ships the fixes.
FROM golang:1.27.4-alpine AS caddy
ARG CADDY_VERSION=v2.11.9
ARG XNET_VERSION=v0.62.0
WORKDIR /src
RUN printf 'package main\n\nimport (\n\tcaddycmd "github.com/caddyserver/caddy/v2/cmd"\n\t_ "github.com/caddyserver/caddy/v2/modules/standard"\n)\n\nfunc main() { caddycmd.Main() }\n' > main.go \
 && go mod init caddy \
 && go get github.com/caddyserver/caddy/v2@${CADDY_VERSION} golang.org/x/net@${XNET_VERSION} \
 && go mod tidy \
 && CGO_ENABLED=0 go build -trimpath -ldflags '-s -w' -o /caddy .

FROM caddy:2.11-alpine
RUN apk upgrade --no-cache
COPY --from=caddy /caddy /usr/bin/caddy
COPY infra/caddy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /repo/apps/candidate/dist /srv/candidate
COPY --from=build /repo/apps/console/dist /srv/console
