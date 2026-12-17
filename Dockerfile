# syntax=docker/dockerfile:1
#
# Optional: Coolify keeps building with Nixpacks until its build pack is
# changed to «Dockerfile». See docs/deploy/coolify.md, «Imagen propia».
#
#   docker build --build-arg NEXT_PUBLIC_SUPABASE_URL=… \
#     --build-arg NEXT_PUBLIC_SUPABASE_ANON_KEY=… -t crm .
#   docker run --env-file .env.production -p 3000:3000 crm
#
# The digest fixes the exact image; Dependabot proposes the next one.
FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
RUN corepack enable

FROM base AS deps
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

FROM deps AS build
COPY . .
# `next build` writes these into the browser code: they are not secrets, and
# changing one means building again.
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY
ARG NEXT_PUBLIC_SITE_URL
ARG NEXT_PUBLIC_APP_LOCALE
ARG NEXT_PUBLIC_AUTH_TRACE
RUN test -n "$NEXT_PUBLIC_SUPABASE_URL" && test -n "$NEXT_PUBLIC_SUPABASE_ANON_KEY" \
  || { echo 'Missing build arguments: NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY'; exit 1; }
RUN pnpm build && rm -rf .next/cache && pnpm prune --prod --ignore-scripts

FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json /app/next.config.ts ./
COPY --from=build /app/public ./public
COPY --from=build /app/src/i18n ./src/i18n
COPY --from=build /app/messages ./messages
# Only their names are read: which schema this build expects.
COPY --from=build /app/supabase/migrations ./supabase/migrations
COPY --from=build --chown=node:node /app/.next ./.next
USER node
EXPOSE 3000
# Not ready while a migration is missing: the previous version keeps serving.
HEALTHCHECK --interval=30s --timeout=10s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/api/health`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
# Node directly, not through pnpm: it has to receive SIGTERM to finish what it
# is doing before a redeploy.
CMD ["node", "node_modules/next/dist/bin/next", "start"]
