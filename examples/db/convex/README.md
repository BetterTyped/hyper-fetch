# DB Convex chat

A chat whose channels are live Convex queries in a HyperFetch db collection. Sends, likes and deletes show at once and
go through Convex mutation functions.

- [Read the walkthrough](https://hyperfetch.bettertyped.com/examples/db/convex)
- [Open in StackBlitz](https://stackblitz.com/github/BetterTyped/hyper-fetch/tree/main/examples/db/convex)
- [Open in CodeSandbox](https://codesandbox.io/s/github/BetterTyped/hyper-fetch/tree/main/examples/db/convex)

## Run it locally

The app talks to a Convex deployment of the functions in `convex/`. It reads the deployment's URL from `VITE_CONVEX_URL`
and shows these steps until it is set.

```bash
npx tiged BetterTyped/hyper-fetch/examples/db/convex hyper-fetch-db-convex
cd hyper-fetch-db-convex
npm install
```

Create a deployment and push the functions. `npx convex dev` asks you to log in or to start a local deployment, then
writes `VITE_CONVEX_URL` to `.env.local` and keeps the functions in sync while it runs:

```bash
npx convex dev
```

In a second terminal:

```bash
npm run dev
```

To use a deployment you already have, put its URL in `.env.local` instead:

```bash
echo "VITE_CONVEX_URL=https://your-deployment.convex.cloud" > .env.local
```

In StackBlitz or CodeSandbox, add `VITE_CONVEX_URL` as an environment variable of the sandbox and restart it.
