# DB TrailBase todos

A live todo list on a TrailBase record API: filters run on the server, changes from other clients arrive over the
subscription, and a lost event reloads the list.

- [Read the walkthrough](https://hyperfetch.bettertyped.com/examples/db/trailbase)
- [Open in StackBlitz](https://stackblitz.com/github/BetterTyped/hyper-fetch/tree/main/examples/db/trailbase)
- [Open in CodeSandbox](https://codesandbox.io/s/github/BetterTyped/hyper-fetch/tree/main/examples/db/trailbase)

## Run it locally

```bash
npx tiged BetterTyped/hyper-fetch/examples/db/trailbase hyper-fetch-db-trailbase
cd hyper-fetch-db-trailbase
npm install
npm run dev
```

## Use your own TrailBase

Without a URL, `src/server.ts` answers in the browser. To run against TrailBase, add this migration to
`traildepot/migrations/main/U1765900000__create_todos.sql`:

```sql
CREATE TABLE todos (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  done INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL
) STRICT;
```

Expose it in `traildepot/config.textproto`, here to everyone for the demo:

```
record_apis: [
  {
    name: "todos"
    table_name: "todos"
    acl_world: [CREATE, READ, UPDATE, DELETE]
    enable_subscriptions: true
  }
]
```

Then start TrailBase and the example:

```bash
docker run -p 4000:4000 -v $PWD/traildepot:/app/traildepot trailbase/trailbase:0.37.7
VITE_TRAILBASE_URL=http://localhost:4000 npm run dev
```
