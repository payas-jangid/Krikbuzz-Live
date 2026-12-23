#!/bin/sh
set -eu

# Run PostgreSQL migrations automatically on container boot when DATABASE_URL is set.
if [ -n "${DATABASE_URL:-}" ]; then
  echo "[entrypoint] Running prisma migrate deploy..."
  npx --workspace=@krikbuzz/server prisma migrate deploy
fi

echo "[entrypoint] Starting Krikbuzz Live server..."
exec node apps/server/dist/index.js
