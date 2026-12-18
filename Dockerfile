# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS dependencies
WORKDIR /app
RUN npm install --global pnpm@12.26.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./

FROM dependencies AS build
RUN pnpm install --frozen-lockfile
COPY tsconfig.json ./
COPY src/ ./src/
COPY test/ ./test/
COPY public/ ./public/
COPY scripts/ ./scripts/
RUN pnpm lint && pnpm test

FROM dependencies AS production-dependencies
RUN pnpm install --prod --frozen-lockfile

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    DATABASE_PATH=/app/data/z-webhook.sqlite
RUN install -d -o node -g node -m 0700 /app/data \
    && install -o node -g node -m 0600 /dev/null /app/data/.volume

COPY --from=production-dependencies /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/public ./public
COPY scripts/healthcheck.cjs ./scripts/healthcheck.cjs

USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --start-period=15s --start-interval=2s --retries=3 \
  CMD ["node", "scripts/healthcheck.cjs"]
CMD ["node", "dist/main.js"]
