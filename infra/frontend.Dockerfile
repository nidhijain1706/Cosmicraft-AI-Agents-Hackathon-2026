# REBOT frontend (Next.js). Build from the repo root:
#   docker build -f infra/frontend.Dockerfile .

# --- Build: install everything, build, then drop dev dependencies ----------
FROM node:20-slim AS build

ENV NEXT_TELEMETRY_DISABLED=1

RUN mkdir -p /app/frontend && chown node:node /app/frontend
WORKDIR /app/frontend
USER node

COPY --chown=node:node frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY --chown=node:node frontend/ ./

# The browser calls the backend directly, and Next.js inlines NEXT_PUBLIC_*
# values at build time, so the URL is a build argument, not a runtime setting.
ARG NEXT_PUBLIC_API_BASE_URL=http://localhost:8000
ARG NEXT_PUBLIC_REBOT_EXTENSION_ID=""
ENV NEXT_PUBLIC_API_BASE_URL=${NEXT_PUBLIC_API_BASE_URL} \
    NEXT_PUBLIC_REBOT_EXTENSION_ID=${NEXT_PUBLIC_REBOT_EXTENSION_ID}
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

# --- Run: the built app and production dependencies only -------------------
FROM node:20-slim

ENV NEXT_TELEMETRY_DISABLED=1 \
    NODE_ENV=production

WORKDIR /app/frontend
COPY --from=build --chown=node:node /app/frontend ./
USER node

EXPOSE 3000
CMD ["npm", "start", "--", "--hostname", "0.0.0.0", "--port", "3000"]
