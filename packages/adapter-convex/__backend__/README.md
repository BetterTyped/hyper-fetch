# Convex backend specs

These specs run the adapters, the SDK and `convexQueryCollection` against a real Convex backend: the self-hosted
`ghcr.io/convex/convex-backend` image in Docker, with the functions in `convex/` deployed to it. They live outside
`__tests__`, so `pnpm test` and `nx affected` skip them, and CI runs them in the `convex-tests` job.

They need Docker. From the repo root:

```bash
packages/adapter-convex/__backend__/start.sh
```

```bash
pnpm test:convex
```

`start.sh` starts the container `hf-convex-backend` on ports 3210 and 3211 unless it is running, makes an admin key with
the image's `generate_admin_key.sh` and deploys `convex/` with the Convex CLI. Run it again after changing a function.
The deploy also rewrites `convex/_generated`, which the unit specs read for their types, so commit it with the change.

The specs connect to `CONVEX_URL`, `http://127.0.0.1:3210` by default. Stop the backend with
`docker rm --force hf-convex-backend`.
