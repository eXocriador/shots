# syntax=docker/dockerfile:1
# shots: one Node process serving the API and the built SPA. Stages: base (pnpm fetch from the lockfile), build
# (api lint + typecheck + test + bundle), web (lint + typecheck + test + build + notices), prod-deps, runtime.
# Plain public registry, no build secrets: `docker build .` works on a clean machine. Every image is pinned by its
# multi-arch digest; Dependabot moves the pins.

FROM amacneil/dbmate:2.39.0@sha256:cf738768465232029c7f74bf0512f8e7d3a50e074ee59dcdc36843b5916b46a4 AS dbmate

FROM node:24-trixie-slim@sha256:dba4ec110a0d6a2f5c030319586a231e634325e344b80577e25f9cbf303aa6f7 AS base
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch

FROM base AS build
COPY tsconfig.base.json .oxlintrc.json ./
COPY packages ./packages
COPY apps/api ./apps/api
COPY apps/web/package.json ./apps/web/package.json
RUN pnpm install --offline --frozen-lockfile --filter "@shots/api..." --filter "{.}"
RUN pnpm exec oxlint --deny-warnings apps/api packages \
 && pnpm --filter @shots/api run typecheck \
 && pnpm --filter @shots/api run test
RUN pnpm --filter @shots/api run build

FROM base AS web
COPY tsconfig.base.json .oxlintrc.json ./
COPY packages ./packages
COPY apps/web ./apps/web
COPY apps/api/package.json ./apps/api/package.json
COPY scripts ./scripts
RUN pnpm install --offline --frozen-lockfile --filter "@shots/web..." --filter "{.}"
RUN pnpm exec oxlint --deny-warnings apps/web \
 && pnpm --filter @shots/web run typecheck \
 && pnpm --filter @shots/web run test \
 && pnpm --filter @shots/web run build
RUN pnpm --filter @shots/web licenses list --prod --json > /tmp/licenses.json \
 && node scripts/notices.mjs /tmp/licenses.json apps/web/dist/third-party-licenses.txt apps/web/public/fonts/OFL.txt

FROM base AS prod-deps
COPY packages ./packages
COPY apps/api/package.json ./apps/api/package.json
COPY apps/web/package.json ./apps/web/package.json
RUN rm -rf node_modules \
 && pnpm install --offline --frozen-lockfile --prod --filter @shots/api

FROM node:24-trixie-slim@sha256:dba4ec110a0d6a2f5c030319586a231e634325e344b80577e25f9cbf303aa6f7 AS runtime
# OS fixes published after the pinned digest; the next digest bump carries them anyway.
RUN apt-get update && apt-get upgrade -y --no-install-recommends && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
WORKDIR /repo/apps/api
COPY --from=prod-deps /repo/node_modules /repo/node_modules
COPY --from=prod-deps /repo/apps/api/node_modules ./node_modules
COPY apps/api/package.json ./
COPY --from=build /repo/apps/api/dist ./dist
COPY --from=web /repo/apps/web/dist /repo/apps/web/dist
# dbmate applies db/migrations before the service starts (compose's `migrate` service, or by hand).
COPY --from=dbmate /usr/local/bin/dbmate /usr/local/bin/dbmate
COPY apps/api/db/migrations ./db/migrations
COPY LICENSE NOTICE /repo/
# The runtime needs neither npm nor corepack.
RUN rm -rf /usr/local/lib/node_modules /opt/yarn-* \
 && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg
# Shots and the robot state live here (a volume in compose).
RUN mkdir -p /app/data && chown node:node /app/data
ARG APP_VERSION=dev
ENV APP_VERSION=${APP_VERSION}
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --start-interval=2s --retries=5 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/health/live').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "--enable-source-maps", "dist/index.js"]
