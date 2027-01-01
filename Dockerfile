# AegisPay on Syncbay: one image for every service in the pnpm workspace.
#
# Syncbay builds this Dockerfile from the repository root for each service;
# the service's start command picks which process runs (api, worker,
# simulator, checkout, dashboard -- see docs/deploy-syncbay.md). Building the
# whole workspace in one image keeps pnpm workspace links intact, which a
# per-app root directory would break.
#
# Sandbox only: this deploys the Slice 1 simulator demo. It is not connected
# to Raast or any live partner and must never move real money.

FROM node:22-bookworm-slim AS build
# CI=true: pnpm must never prompt (the earlier template build died on
# ERR_PNPM_ABORTED_REMOVE_MODULES_DIR_NO_TTY during `pnpm install --prod`).
ENV CI=true \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate

# Install with only the manifests present first, so dependency layers cache
# across source-only changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/api/package.json apps/api/package.json
COPY apps/simulator/package.json apps/simulator/package.json
COPY apps/web-checkout/package.json apps/web-checkout/package.json
COPY apps/web-dashboard/package.json apps/web-dashboard/package.json
COPY packages/db/package.json packages/db/package.json
COPY packages/money/package.json packages/money/package.json
RUN pnpm install --frozen-lockfile

COPY . .
# After the build, drop devDependencies. `pnpm install --prod` (not
# `pnpm prune --prod`, which breaks workspace links) with CI=true so pnpm
# never prompts for a TTY.
RUN pnpm build \
    && CI=true pnpm install --prod --frozen-lockfile \
    && rm -rf .turbo apps/*/.turbo packages/*/.turbo

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production \
    HOSTNAME=0.0.0.0 \
    BLOBSTORE_DIR=/tmp/aegis-blobstore
WORKDIR /app
COPY --from=build --chown=node:node /app /app
USER node

# PORT is assigned per service by Syncbay (worker health defaults to 4001).
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
    CMD ["node", "scripts/healthcheck.mjs"]

# Default process; every Syncbay service overrides this with its own start
# command (docs/deploy-syncbay.md).
CMD ["node", "apps/api/dist/main.js"]
