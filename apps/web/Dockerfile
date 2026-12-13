# syntax=docker/dockerfile:1

FROM node:24-alpine AS base
WORKDIR /app
RUN apk add --no-cache libc6-compat

FROM base AS deps
ENV HUSKY=0
COPY package.json package-lock.json ./
COPY apps/admin/package.json ./apps/admin/package.json
COPY apps/backend/package.json ./apps/backend/package.json
COPY apps/miniprogram/package.json ./apps/miniprogram/package.json
COPY apps/web/package.json ./apps/web/package.json
COPY e2e/package.json ./e2e/package.json
COPY packages/eslint-config/package.json ./packages/eslint-config/package.json
RUN npm ci --workspace=@pet-sitting/web --workspace=@pet-sitting/backend

FROM deps AS builder
COPY tsconfig.base.json ./tsconfig.base.json
COPY apps/backend/api-spec ./apps/backend/api-spec
COPY apps/web ./apps/web

# Baked into the client bundle at build time (marketing site & self-hosted Convex API origins).
ARG NEXT_PUBLIC_SITE_URL=https://www.homepet.app
ARG NEXT_PUBLIC_CONVEX_URL=https://api.homepet.cn
ENV NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL
ENV NEXT_PUBLIC_CONVEX_URL=$NEXT_PUBLIC_CONVEX_URL
ENV NEXT_TELEMETRY_DISABLED=1

RUN npm run build --workspace=@pet-sitting/web

FROM base AS runner
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

RUN addgroup -S -g 1001 nodejs \
  && adduser -S -u 1001 -G nodejs nextjs

COPY --from=builder /app/apps/web/public ./apps/web/public
COPY --from=builder --chown=nextjs:nodejs /app/apps/web/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/apps/web/.next/static ./apps/web/.next/static

USER nextjs
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
