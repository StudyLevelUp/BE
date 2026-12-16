# syntax=docker/dockerfile:1

# A/L Course Marketplace API: multi-stage build on Node 26 (Alpine).
#   docker build -t al-courses-api .
#   docker run --env-file .env -p 3000:3000 al-courses-api
# On start the container applies pending migrations (`prisma migrate deploy`)
# and then starts the API as the unprivileged `node` user.

ARG NODE_IMAGE=node:26-alpine

# ---- deps: all dependencies, for the build ----------------------------------
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
# Toolchain only for native modules without a musl prebuild (argon2 ships one;
# this is the fallback). It stays in this stage and never reaches the runtime.
RUN apk add --no-cache python3 make g++
COPY package.json package-lock.json ./
RUN npm ci

# ---- build: generate the Prisma client, compile, drop dev dependencies -------
FROM deps AS build
COPY tsconfig.json tsconfig.build.json nest-cli.json prisma.config.ts ./
COPY prisma ./prisma
COPY src ./src
# prisma.config.ts requires DATABASE_URL to be set; generating does not connect.
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build npm run build \
 && npm prune --omit=dev \
 && npm cache clean --force

# ---- runtime ---------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    PORT=3000 \
    PRISMA_HIDE_UPDATE_MESSAGE=1
WORKDIR /app
# ffmpeg/ffprobe for VIDEO_PROCESSING_PROVIDER=ffmpeg (HLS transcoding).
RUN apk add --no-cache ffmpeg
COPY --from=build --chown=node:node /app/package.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/prisma ./prisma
COPY --from=build --chown=node:node /app/prisma.config.ts ./
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:${PORT}/health || exit 1
# `exec` hands PID 1 to Node, so SIGTERM reaches Nest's shutdown hooks.
CMD ["sh", "-c", "./node_modules/.bin/prisma migrate deploy && exec node dist/main.js"]
