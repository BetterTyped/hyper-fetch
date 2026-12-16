import * as fs from "fs-extra";
import * as path from "node:path";
import postgres from "postgres";

import { startPglite } from "./pglite-server";

/** The folder of `fixture.sql`, `fixture.database.types.ts` and the Docker stack of `pnpm test:backend` */
export const fixtures = path.resolve(__dirname, "../backend");

/**
 * The database the reader specs read: the Postgres server `pnpm test:backend` starts in Docker when `POSTGRES_URL`
 * is set, and otherwise Postgres compiled to WebAssembly in the spec's process, so `vitest run` needs no Docker. Both
 * get the tables of `fixture.sql` in the `codegen` schema.
 */
export const startDatabase = async () => {
  const database = process.env.POSTGRES_URL
    ? { url: process.env.POSTGRES_URL, close: async () => {} }
    : await startPglite();
  const sql = postgres(database.url, { max: 1, onnotice: () => {} });
  await sql.unsafe(fs.readFileSync(path.join(fixtures, "fixture.sql"), "utf8"));
  await sql.end();
  return { url: database.url, close: database.close };
};
