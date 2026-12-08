# syntax=docker/dockerfile:1.7
# Dm HR worker (pg-boss jobs + PDF rendering with headless Chromium).
# Build from the repo root:
#   docker build -f apps/worker/Dockerfile -t dmhr-worker .
# Runtime configuration comes from the environment (DATABASE_URL_JOBS, ...).

ARG NODE_VERSION=24
ARG PNPM_VERSION=12.8.1
ARG TURBO_VERSION=2.11.14
# Must equal the playwright-core version in apps/worker/package.json;
# the runner stage fails the build if they differ.
ARG PLAYWRIGHT_VERSION=1.65.2

FROM node:${NODE_VERSION}-bookworm-slim AS base
ARG PNPM_VERSION
ENV TURBO_TELEMETRY_DISABLED=1
RUN npm install --global pnpm@${PNPM_VERSION}
WORKDIR /repo

FROM base AS pruner
ARG TURBO_VERSION
COPY . .
RUN pnpm dlx turbo@${TURBO_VERSION} prune @dmhr/worker --docker

FROM base AS builder
COPY --from=pruner /repo/out/json/ .
RUN --mount=type=cache,id=dmhr-pnpm-store,target=/pnpm-store \
    pnpm install --frozen-lockfile --ignore-scripts --store-dir /pnpm-store
COPY --from=pruner /repo/out/full/ .
RUN pnpm rebuild
RUN pnpm turbo run build --filter=@dmhr/worker
# Production dependencies + dist only ("files": ["dist"]).
RUN --mount=type=cache,id=dmhr-pnpm-store,target=/pnpm-store \
    pnpm --filter @dmhr/worker deploy --prod --store-dir /pnpm-store /out

FROM node:${NODE_VERSION}-bookworm-slim AS runner
ARG PLAYWRIGHT_VERSION
ENV NODE_ENV=production PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
# Chromium headless shell and its system libraries, in a layer that only
# changes when the Playwright version does. PDF fonts are embedded by the
# worker itself (IBM Plex via Fontsource, D23), not taken from the OS.
RUN npx --yes playwright-core@${PLAYWRIGHT_VERSION} install --with-deps chromium-headless-shell \
    && rm -rf /var/lib/apt/lists/* /root/.npm
WORKDIR /app
COPY --from=builder /out ./
RUN test "$(node -p "require('./node_modules/playwright-core/package.json').version")" = "${PLAYWRIGHT_VERSION}" \
    || (echo "PLAYWRIGHT_VERSION build arg does not match the installed playwright-core" >&2 && exit 1)
USER node
CMD ["node", "dist/index.js"]
