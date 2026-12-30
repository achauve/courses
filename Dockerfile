# The application in an image, to run it somewhere else than on Vercel (ticket
# #324). Build, run and migrate: docs/self-hosting.md. Check that it works:
# `node scripts/verify-image.mjs`.
#
# Three stages: `build` has the whole toolchain, `runtime` only what serves
# the application (a standalone Next.js server, the files it serves, and the
# commands of the database), as a user without privileges.
#
# Nothing of an environment is written into the image: the database, the
# members, the secrets all arrive when the container starts. What Next.js
# writes into the build, and so is given here (`--build-arg`), is listed in
# docs/self-hosting.md.
#
# The base image is pinned by digest and followed by Dependabot (docker
# ecosystem, directory `/`), as the one of ci/postgres/Dockerfile is. Its
# Node.js must stay on the major version of .nvmrc: a test of `pnpm test`
# (scripts/dockerfile.test.mjs) says so.
FROM node:26.15.1-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS base
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app

FROM base AS build
# pnpm, in the version of the `packageManager` field (Node.js no longer ships
# Corepack).
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN npm install --global "pnpm@$(node -p "require('./package.json').packageManager.split('@')[1]")"
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile

COPY . .
# What the build writes into the application (docs/self-hosting.md): the
# address of the Sentry project, and the commit that names the release. Left
# out, there is no Sentry in the browser and no release name.
ARG NEXT_PUBLIC_SENTRY_DSN
ARG VERCEL_GIT_COMMIT_SHA
# The same `pnpm build` as everywhere (service worker included), with a
# standalone server on top (next.config.ts).
RUN NEXT_OUTPUT=standalone pnpm build

# The commands of the database, each in one file with what it needs (the
# migrations are read from the folder next to the file), because the standalone
# server holds only what the routes use.
RUN node_modules/.bin/esbuild \
      src/db/cli/migrate.ts src/db/cli/check-runtime.ts src/db/cli/purge-journal.ts \
      --bundle --platform=node --format=esm --target=node26 \
      --external:pg-native --out-extension:.js=.mjs --outdir=/out/db \
      --banner:js="import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" \
 && cp -r src/db/migrations /out/db/migrations \
 && cp -r .next/standalone/. /out/ \
 && mkdir -p /out/.next && cp -r .next/static /out/.next/static \
 && cp -r public /out/public \
 && chown -R node:node /out

FROM base AS runtime
ARG VERCEL_GIT_COMMIT_SHA
LABEL org.opencontainers.image.title="courses" \
      org.opencontainers.image.revision="${VERCEL_GIT_COMMIT_SHA}"
# The release of the server spans is the one of the build: same value, without
# giving it twice. Empty without `--build-arg`, which leaves the release out.
ENV VERCEL_GIT_COMMIT_SHA=${VERCEL_GIT_COMMIT_SHA}
ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /out/ ./
USER node
EXPOSE 3000
# `/connexion` is a static page: it answers without the database.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/connexion`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
# The migrations are a command of their own, not part of the start:
# `node db/migrate.mjs` (docs/self-hosting.md).
CMD ["node", "server.js"]
