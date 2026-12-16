#!/usr/bin/env bash
# Starts a self-hosted Convex backend in Docker and deploys the test functions in __backend__/convex to it.
# Run it from anywhere; the backend specs then run with `pnpm --filter @hyper-fetch/convex test:backend`.
set -euo pipefail

IMAGE="ghcr.io/convex/convex-backend:fa68909b90cbb3d19f59ba9155bc9b86dbc54008"
CONTAINER="${CONVEX_CONTAINER:-hf-convex-backend}"
URL="http://127.0.0.1:3210"

cd "$(dirname "$0")/.."

if [ -z "$(docker ps --quiet --filter "name=^${CONTAINER}$")" ]; then
  docker rm --force "$CONTAINER" >/dev/null 2>&1 || true
  docker run --detach --name "$CONTAINER" --publish 3210:3210 --publish 3211:3211 "$IMAGE" >/dev/null
fi

for _ in $(seq 1 60); do
  if curl --silent --fail "$URL/version" >/dev/null; then
    break
  fi
  sleep 1
done
curl --silent --fail "$URL/version" >/dev/null

ADMIN_KEY="$(docker exec "$CONTAINER" ./generate_admin_key.sh | tail -n 1)"
if [ -n "${GITHUB_ACTIONS:-}" ]; then
  echo "::add-mask::$ADMIN_KEY"
fi

CONVEX_SELF_HOSTED_URL="$URL" CONVEX_SELF_HOSTED_ADMIN_KEY="$ADMIN_KEY" \
  pnpm exec convex deploy --yes --typecheck disable

echo "Convex backend ready at $URL (container $CONTAINER). Stop it with: docker rm --force $CONTAINER"
