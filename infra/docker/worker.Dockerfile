# syntax=docker/dockerfile:1.7
FROM node:24-alpine AS base
RUN corepack enable && apk add --no-cache libc6-compat
WORKDIR /repo
FROM base AS build
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc ./
COPY packages ./packages
COPY apps/api ./apps/api
COPY apps/worker ./apps/worker
RUN --mount=type=cache,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile --filter "@diu/worker..."
RUN pnpm --filter @diu/worker build && pnpm --filter @diu/worker deploy --prod --legacy /out && cp -r apps/worker/dist /out/dist
FROM node:24-alpine
ENV NODE_ENV=production
# npm/npx/corepack/yarn are unused at runtime (node dist/...); their bundled deps fail the Trivy gate.
RUN apk upgrade --no-cache && apk add --no-cache tini && addgroup -S app && adduser -S app -G app \
 && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*
WORKDIR /app
COPY --from=build --chown=app:app /out ./
USER app
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "--enable-source-maps", "dist/index.js"]
