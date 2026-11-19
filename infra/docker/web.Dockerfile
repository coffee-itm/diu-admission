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

FROM caddy:2.10-alpine
COPY infra/caddy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /repo/apps/candidate/dist /srv/candidate
COPY --from=build /repo/apps/console/dist /srv/console
