# 0008 - Backend schema readers and collection preset emitters

- Status: proposed
- Date: 2026-12-16
- Area: `packages/cli` (ADR 0005 pipeline), `@hyper-fetch/db` (`rowType`), the collection presets in
  `@hyper-fetch/postgrest`, `@hyper-fetch/supabase`, `@hyper-fetch/trailbase`, `@hyper-fetch/convex` and
  `@hyper-fetch/firebase`

API names in this record are working names. The rules behind them are the decision.

## Context

The collection presets from ADR 0004 are on `main`: `postgrestCollection`, `supabaseCollection`, `trailbaseCollection`,
`convexQueryCollection` and `firestoreCollection`. Each takes a row schema and a few options:

```ts
const Post = supabaseCollection(PostSchema, { client, socket, table: "posts", key: "id", stable: ["team_id"] });
```

The row schema is written by hand, usually in Zod, and repeats what the backend already knows. After a migration it
drifts from the table until a write fails or a field reads as `undefined`. Inserts are worse: the PostgREST README asks
users to write `PostSchema.partial({ id: true, likes: true })` so columns with defaults can be left out, and nothing
checks that list against the table.

What each backend can tell a generator:

- **Postgres** (behind PostgREST, Supabase, Neon's Data API and Electric) knows every table's columns, types,
  nullability, defaults, identity and generated columns, primary keys, unique constraints, foreign keys and enums.
- **PostgREST** serves a Swagger 2.0 document of the exposed tables, views and functions at its root path
  (`openapi-mode`, on by default). SQL comments become descriptions. How precisely it marks keys, defaults and enums has
  to be checked against a real server.
- **Supabase** users already run `supabase gen types`, which writes a `Database` type with `Row`, `Insert` and `Update`
  types per table. It has no primary keys. On hosted projects the OpenAPI root (`GET /rest/v1/`) accepts only secret
  keys, and a publishable key gets a 401.
- **TrailBase** serves `GET /api/records/v1/{name}/schema`, the JSON Schema of a record API. What it holds (required
  columns, the key) has to be checked. Record APIs are declared in TrailBase's config.
- **Convex** generates its own types: `convex/_generated/api` types every function and `convex/_generated/dataModel` has
  `Doc<"messages">` for every table. The Convex adapter already reads them.
- **Firestore** has no schema. Security rules can check fields, but they are not a schema a generator can read, and a
  schema guessed from sample documents is wrong for every document that differs.

One more gap: the presets accept only a Standard Schema. `collection` also accepts `rowType<Row>()`, but its input type
is the row type, so it cannot say that inserts may leave out columns with defaults.

## Decision

Add readers for the backends that have a schema, a **preset emitter** that writes collections with the backend's own
preset, and a `rowType` that carries an insert type, accepted by every preset. Convex and Firebase get no reader.

### `rowType` with an insert type, in every preset

```ts
rowType<Row, Insert = Row>();

postgrestCollection(rowType<PostRow, PostInsert>(), { client, table: "posts", key: "id" });
```

- `Insert` is the type `insert` accepts, the way a schema's input type is today. It defaults to `Row`, so every existing
  `rowType<Row>()` keeps its meaning.
- `postgrestCollection`, `supabaseCollection`, `trailbaseCollection`, `convexQueryCollection` and `firestoreCollection`
  accept a `RowType` wherever they accept a schema, with the same overloads `collection` has. Rows are then not
  validated. Firestore collections validate incoming data by default, so their docs say what is given up.
- This is useful without any generator. Convex users write `rowType<Doc<"messages">>()` instead of repeating the table
  in Zod, and Drizzle users write `rowType<typeof posts.$inferSelect, typeof posts.$inferInsert>()`.
- `rowType` is the choice of someone who already has trusted types. Generated collections validate by default (see
  "Generated schemas or `rowType`" below).

### The `postgres` reader

```ts
// hyper-fetch.config.ts
export default defineConfig({
  sdks: [
    {
      name: "app",
      reader: "postgres",
      source: process.env.DATABASE_URL,
      schemas: ["public"],
      output: "src/db",
      emit: { collections: { preset: "supabase" } },
    },
  ],
});
```

- It reads the catalog over a connection string: tables, columns, types, nullability, defaults, identity and generated
  columns, primary keys, unique constraints, foreign keys, enums and domains. Local Supabase prints its connection
  string in `supabase status`.
- Each table becomes a **table model** in the ADR 0005 API model: its name and schema, its key, and three types. `Row`
  has every column. `Insert` leaves out generated columns and makes columns with defaults, identity columns and nullable
  columns optional. `Update` makes every column optional.
- Postgres types map to TypeScript **the way `supabase gen types` maps them**, so a table has the same types whichever
  tool wrote them. `jsonb` and `json` become a `Json` type, enums become unions of their labels, and arrays become
  arrays.
- A table needs a primary key. One with a single-column key is emitted. Tables without one, and views, are listed as
  skipped with the reason, unless the config names their key.
- Row level security is invisible to types. The generated collection reads what the user's policies allow, as any
  PostgREST request does.
- Postgres functions (PostgREST's `/rpc/...`) are not part of this record.

### Supabase: reuse the `Database` type

```ts
emit: { collections: { preset: "supabase", types: { supabase: "./database.types" } } }
```

- With `types.supabase`, the emitter imports `Database` from that file and types each table with
  `Database["public"]["Tables"]["posts"]["Row"]` and `["Insert"]` instead of printing its own types: the generated
  schema's output and input types, or `rowType<Row, Insert>()` with `validate: false`. The project keeps one source of
  row types.
- Keys still come from the catalog, because `Database` has none.

### The `trailbase` reader

- It lists the record APIs from TrailBase's config and reads each one's JSON Schema from
  `/api/records/v1/{name}/schema`.
- The key is the record API's primary key column, which TrailBase requires to be an `INTEGER` or a UUID. Where the JSON
  Schema does not mark it, the spike decides between reading the SQLite table and taking it from the config.
- Rows are validated or typed as for Postgres. The record API's insert schema, if it has one, gives `Insert`.

### The preset emitter

`app.db.ts` holds one collection per table, made with the backend's preset:

```ts
import { supabaseCollection } from "@hyper-fetch/supabase/db";
import type { ClientInstance } from "@hyper-fetch/core";
import type { SocketInstance } from "@hyper-fetch/sockets";
import { postsSchema, teamsSchema } from "./app.schemas";

export const createCollections = ({ client, socket }: { client: ClientInstance; socket: SocketInstance }) => ({
  posts: supabaseCollection(postsSchema, { client, socket, table: "posts", key: "id" }),
  teams: supabaseCollection(teamsSchema, { client, socket, table: "teams", key: "id" }),
});
```

```ts
const db = createDb(createCollections({ client, socket }));
```

- `preset` picks `postgrest`, `supabase` or `trailbase`. The emitter writes `table` or `api` and `key` from the schema.
- **Options that need knowledge of the app are never inferred.** `version`, `stable`, `select`, `compare`, `gcTime` and
  `pageSize` come from the config, per table:

```ts
collections: { preset: "supabase", tables: { posts: { version: "updated_at", stable: ["team_id"] } } }
```

- `include` and `exclude` take table names or globs. By default every table with a key in the listed schemas is emitted.
- Names on the returned object are the table names, as in the database, so `db.posts` matches `posts` in SQL.
- The emitter writes only what the preset accepts. When a preset gains an option, the config and the emitter follow.

### Generated schemas or `rowType`

Amended 2026-12-16: the user chooses per entry whether generated collections validate rows.

```ts
collections: { preset: "supabase", validate: true } // default: app.schemas.ts with one generated schema per table
collections: { preset: "supabase", validate: false } // rowType<Row, Insert>() per table, no runtime checks
```

- With `validate: true` (the default) the emitter writes a generated schema per table with ADR 0005's shared schema
  emitter: the table model becomes a JSON Schema (column types, nullability, enums, defaults), and the printed
  `validate` checks it. Its output type is `Row` and its input type `Insert`.
- With `validate: false` it writes `rowType<Row, Insert>()`. The database still enforces column types on the server, so
  this is a reasonable choice for Postgres and TrailBase, and the docs say what it gives up.
- Neither choice adds a dependency to the generated project.

### PostgREST's document as a second source

- `reader: "postgrest"` reads the Swagger 2.0 document a PostgREST server serves, through the Swagger reader from ADR
  0005, for projects that cannot reach the database.
- It is less precise than the catalog. Whatever the document does not say about keys and defaults is taken from the
  config. On hosted Supabase it needs a secret key, so it is not the default there.

### `diff` and the Vite plugin

- **Breaking:** a dropped table or column, a changed column type, a column that became `NOT NULL` without a default, a
  changed key.
- **Non-breaking:** a new table, a new nullable column or one with a default.
- A database is not a file the Vite plugin can watch. `watch: "supabase/migrations/**"` reads the catalog again when a
  migration changes, and `hyper-fetch generate` does it on demand.
- The model the files were made from is written as `app.schema.json` next to them, like the MCP snapshot in ADR 0007, so
  builds without a database, CI and `diff --base` work from the committed file.

### Convex and Firebase

- **Convex:** no reader. Its own codegen already types functions and tables, and which query loads which table is the
  app's choice. Docs show `convexQueryCollection(rowType<Doc<"messages">>(), ...)` with `_id` as the key.
- **Firebase:** no reader. The row schema users write stays the source of truth, and docs say why. Firebase Data Connect
  generates its own SDKs and is not what the adapter covers.

## Consequences

### Positive

- Collections for a whole database come from one command, and stay current after each migration.
- Insert types match the table, so columns with defaults are optional without hand-written `.partial()` lists.
- Supabase projects keep one source of row types.
- `rowType` with an insert type helps Convex, Drizzle and hand-written types without any generator.
- One Postgres reader serves PostgREST, Supabase and later Electric and Neon.

### Negative

- The CLI needs a Postgres driver. Dynamic imports are not allowed in `packages/*/src`, so it is a regular dependency of
  the CLI.
- Generated schemas are code the CLI prints, so the CLI owns their checks and error messages, and the files are larger
  than with `rowType`.
- The CLI connects to a database, so its docs have to say which role to use: a read-only role is enough for the catalog.
- Type mapping has to keep up with `supabase gen types`, or the two tools give different types for one table.

## Rejected alternatives

- **Emitting Zod schemas.** It would add a validation library to every generated project. Generated schemas are
  dependency-free Standard Schema objects instead (ADR 0005, "Generated schemas").
- **Reading the `Database` type alone.** It has no keys, and reading TypeScript to find tables is more fragile than
  reading the catalog.
- **Inferring `version` from a column named `updated_at`, or `stable` from foreign keys.** A wrong guess loses writes or
  misses changes without any error. These stay explicit.
- **A reader for Firestore from sample documents.** Its types would be wrong whenever a document differs.
- **A reader for Convex's `schema.ts`.** Convex already generates the types, and nothing in the schema says which query
  loads a table.
- **Drizzle and Prisma schema readers.** Their row types are already in TypeScript, so `rowType` covers them without
  codegen.

## Plan

Every phase ships with specs, TSDoc, docs and an update to the matching skill in `skills/`. Phase 1 needs nothing else.
Phases 2 to 5 need ADR 0005 phase 1 (pipeline and config).

### Phase 0: spikes

- Pick the Postgres driver: pure JavaScript, no native build, small.
- Run the PostgREST `docker-compose.yml` from `packages/adapter-postgrest` and record what its root document says about
  keys, defaults, nullability and enums.
- Run TrailBase and record what `/api/records/v1/{name}/schema` returns, whether it marks the key, and how record APIs
  can be listed.
- Generate `supabase gen types` for a fixture database and compare its types with the planned mapping, column by column.

### Phase 1: `rowType` with an insert type

- `rowType<Row, Insert = Row>()` in `@hyper-fetch/db`, and `RowType` overloads in all five presets.
- Type specs for each preset, and docs for Convex (`Doc<>`) and Drizzle (`$inferSelect`, `$inferInsert`).
- This is a `feat` in published packages, so it releases on its own.

### Phase 2: `postgres` reader and preset emitter

- Catalog queries, the table model, the type mapping, skip reasons, and the `postgrest` and `supabase` presets.
- Specs against the Postgres the PostgREST and Supabase backend specs already start: generate, type-check the output,
  and run list, insert, update and delete through the generated collections.

### Phase 3: Supabase types, `diff` and watching

- `types.supabase`, the `diff` rules for tables, `app.schema.json`, and `watch` for migrations in the Vite plugin.

### Phase 4: `trailbase` reader

- Built on what the phase 0 spike found.

### Phase 5: PostgREST document

- `reader: "postgrest"` with config for what the document leaves out.

## Open questions

- Should the emitter write one collection per table even for join tables of many-to-many relations, or skip tables whose
  key is made of foreign keys only?
- Composite primary keys: the db keys rows by one field. Skip these tables, or add composite keys to the db?
- `bigint` and `numeric`: `supabase gen types` types them as `number`, which loses precision past 2^53. Follow it for
  parity, or type them as `string` and add a `compare`?
- Should the emitter write `Database`-style types for PostgREST projects too, so moving to Supabase later changes
  nothing?
