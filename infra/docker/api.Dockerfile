# syntax=docker/dockerfile:1.7
FROM node:24-alpine AS base
RUN corepack enable && apk add --no-cache libc6-compat
WORKDIR /repo
FROM base AS build
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc ./
COPY packages ./packages
COPY apps/api ./apps/api
RUN --mount=type=cache,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile --filter "@diu/api..."
RUN pnpm --filter @diu/api build && pnpm --filter @diu/api deploy --prod --legacy /out && cp -r apps/api/dist /out/dist && mkdir -p /out/migrations && cp -r packages/db/migrations/. /out/migrations/
FROM node:24-alpine
ENV NODE_ENV=production MIGRATIONS_DIR=/app/migrations
# npm/npx/corepack/yarn are unused at runtime (node dist/...); their bundled deps fail the Trivy gate.
RUN apk upgrade --no-cache && apk add --no-cache tini && addgroup -S app && adduser -S app -G app \
 && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*
WORKDIR /app
COPY --from=build --chown=app:app /out ./
USER app
EXPOSE 3000
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "--enable-source-maps", "dist/server.js"]
