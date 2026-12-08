# syntax=docker/dockerfile:1.7
# Dm HR realtime gateway (Socket.IO). Build from the repo root:
#   docker build -f apps/realtime/Dockerfile -t dmhr-realtime .
# Runtime configuration comes from the environment (REALTIME_PORT, APP_URL, REALTIME_TICKET_SECRET,
# DATABASE_URL_APP).

ARG NODE_VERSION=24
ARG PNPM_VERSION=12.8.1
ARG TURBO_VERSION=2.11.14

FROM node:${NODE_VERSION}-bookworm-slim AS base
ARG PNPM_VERSION
ENV TURBO_TELEMETRY_DISABLED=1
RUN npm install --global pnpm@${PNPM_VERSION}
WORKDIR /repo

FROM base AS pruner
ARG TURBO_VERSION
COPY . .
RUN pnpm dlx turbo@${TURBO_VERSION} prune @dmhr/realtime --docker

FROM base AS builder
COPY --from=pruner /repo/out/json/ .
RUN --mount=type=cache,id=dmhr-pnpm-store,target=/pnpm-store \
    pnpm install --frozen-lockfile --ignore-scripts --store-dir /pnpm-store
COPY --from=pruner /repo/out/full/ .
RUN pnpm rebuild
RUN pnpm turbo run build --filter=@dmhr/realtime
RUN --mount=type=cache,id=dmhr-pnpm-store,target=/pnpm-store \
    pnpm --filter @dmhr/realtime deploy --prod --store-dir /pnpm-store /out

FROM node:${NODE_VERSION}-bookworm-slim AS runner
ENV NODE_ENV=production REALTIME_PORT=4001
WORKDIR /app
COPY --from=builder /out ./
USER node
EXPOSE 4001
CMD ["node", "dist/index.js"]
