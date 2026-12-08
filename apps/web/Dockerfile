# syntax=docker/dockerfile:1.7
# Dm HR web (Next.js standalone). Build from the repo root:
#   docker build -f apps/web/Dockerfile -t dmhr-web .
# Runtime configuration comes from the environment (see .env.example);
# no .env file is copied into the image.

ARG NODE_VERSION=24
ARG PNPM_VERSION=12.8.1
ARG TURBO_VERSION=2.11.14

FROM node:${NODE_VERSION}-bookworm-slim AS base
ARG PNPM_VERSION
ENV NEXT_TELEMETRY_DISABLED=1 TURBO_TELEMETRY_DISABLED=1
RUN npm install --global pnpm@${PNPM_VERSION}
WORKDIR /repo

# 1. Keep only the web app and the workspace packages it depends on.
FROM base AS pruner
ARG TURBO_VERSION
COPY . .
RUN pnpm dlx turbo@${TURBO_VERSION} prune @dmhr/web --docker

# 2. Install from the pruned lockfile (cached on manifests), then build.
FROM base AS builder
COPY --from=pruner /repo/out/json/ .
RUN --mount=type=cache,id=dmhr-pnpm-store,target=/pnpm-store \
    pnpm install --frozen-lockfile --ignore-scripts --store-dir /pnpm-store
COPY --from=pruner /repo/out/full/ .
# Approved dependency build scripts only (pnpm-workspace.yaml allowBuilds).
RUN pnpm rebuild
# Turbo generates the Prisma client first (turbo.json: build dependsOn generate).
RUN pnpm turbo run build --filter=@dmhr/web
# Defence in depth: never ship a copied env file (Next copies loaded .env files into standalone).
RUN find apps/web/.next/standalone -maxdepth 3 -name '.env*' -not -path '*/node_modules/*' -delete

# 3. Minimal runtime: standalone server, static assets, public files.
FROM node:${NODE_VERSION}-bookworm-slim AS runner
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=builder /repo/apps/web/.next/standalone ./
COPY --from=builder /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=builder /repo/apps/web/public ./apps/web/public
# Code stays root-owned and read-only to the app; only Next's cache is writable.
RUN mkdir -p apps/web/.next/cache && chown node:node apps/web/.next/cache
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
