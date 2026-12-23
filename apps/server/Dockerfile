# Multi-stage production Dockerfile for @krikbuzz/server
# Build context: repository root (supports npm workspaces cleanly)
#   docker build -f apps/server/Dockerfile -t krikbuzz-server .

FROM node:22-alpine AS builder
WORKDIR /app

# OpenSSL is required by Prisma's query engine on Alpine Linux.
RUN apk add --no-cache openssl

# Copy workspace manifests first for better Docker layer caching.
COPY package.json package-lock.json tsconfig.base.json ./
COPY apps/server/package.json ./apps/server/package.json
COPY apps/server/tsconfig.json ./apps/server/tsconfig.json
COPY apps/server/prisma ./apps/server/prisma
COPY apps/server/src ./apps/server/src

RUN npm ci --workspace=@krikbuzz/server --include-workspace-root
RUN npm run build -w @krikbuzz/server

FROM node:22-alpine AS runner
WORKDIR /app

RUN apk add --no-cache openssl
ENV NODE_ENV=production

# Copy compiled server, Prisma schema/migrations, and workspace node_modules
# (includes Prisma CLI so docker-entrypoint.sh can run `prisma migrate deploy`).
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/apps/server/package.json ./apps/server/package.json
COPY --from=builder /app/apps/server/prisma ./apps/server/prisma
COPY --from=builder /app/apps/server/dist ./apps/server/dist
COPY apps/server/docker-entrypoint.sh ./apps/server/docker-entrypoint.sh

RUN chmod +x ./apps/server/docker-entrypoint.sh

EXPOSE 4000
ENTRYPOINT ["./apps/server/docker-entrypoint.sh"]
