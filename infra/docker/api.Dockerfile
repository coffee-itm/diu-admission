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
RUN apk add --no-cache tini && addgroup -S app && adduser -S app -G app
WORKDIR /app
COPY --from=build --chown=app:app /out ./
USER app
EXPOSE 3000
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "--enable-source-maps", "dist/server.js"]
