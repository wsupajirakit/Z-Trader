# syntax=docker/dockerfile:1

# Pinned to the patch release (same as zTraderService/Dockerfile); bump on every Node 26 security release.
ARG NODE_IMAGE=node:26.13.1-alpine

# ---- dependencies (production only, no install scripts) ----
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

# ---- runtime ----
FROM ${NODE_IMAGE}
ENV NODE_ENV=production
WORKDIR /app

# Code stays owned by root and read-only for the app user.
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY public ./public

# the loop state (RESUME_ENGINE) lives in a volume mounted here; a new volume takes this owner
RUN mkdir -p /app/data && chown node:node /app/data

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

# Run node directly (not via npm) so SIGTERM reaches the app for a graceful shutdown.
CMD ["node", "src/server.js"]
