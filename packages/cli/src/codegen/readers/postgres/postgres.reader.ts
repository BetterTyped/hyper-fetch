import postgres from "postgres";

import type { DatabaseModel, EnumModel, TableModel } from "../../emitters/presets/table-model.types";
import { getEnumName, toColumnType } from "./postgres.type-map";
import type { CatalogColumn, CatalogRelation, CatalogType, ReadPostgresOptions } from "./postgres.types";

/** Relation kinds read as tables: tables, partitioned tables and foreign tables */
const tableKinds = new Set(["r", "p", "f"]);

/**
 * A connection string without its password, safe to print: `postgres://user@host:port/database`. A string that is not
 * a URL is printed as `the database`, so a malformed one never reaches the terminal.
 */
export const describeConnection = (connectionString: string) => {
  try {
    const url = new URL(connectionString);
    const user = url.username ? `${decodeURIComponent(url.username)}@` : "";
    return `${url.protocol}//${user}${url.host}${url.pathname}`;
  } catch {
    return "the database";
  }
};

type Sql = ReturnType<typeof postgres>;

const readRelations = (sql: Sql, schema: string) => sql<CatalogRelation[]>`
  select c.oid::text as id, c.relname as name, c.relkind::text as kind, obj_description(c.oid, 'pg_class') as description
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = ${schema} and c.relkind in ('r', 'p', 'f', 'v', 'm') and not c.relispartition
  order by c.relname
`;

const readColumns = (sql: Sql, relationIds: string[]) => sql<CatalogColumn[]>`
  select
    a.attrelid::text as relation,
    a.attname as name,
    a.attnotnull as "notNull",
    a.atthasdef and a.attgenerated = '' as "hasDefault",
    a.attidentity::text as identity,
    a.attgenerated::text as generated,
    a.atttypid::text as "typeId",
    col_description(a.attrelid, a.attnum) as description
  from pg_attribute a
  where a.attrelid::text = any(${relationIds}) and a.attnum > 0 and not a.attisdropped
  order by a.attrelid, a.attnum
`;

const readPrimaryKeys = (sql: Sql, relationIds: string[]) => sql<{ relation: string; columns: string[] }[]>`
  select con.conrelid::text as relation, array_agg(a.attname order by k.position) as columns
  from pg_constraint con
  cross join unnest(con.conkey) with ordinality as k(attnum, position)
  join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.attnum
  where con.contype = 'p' and con.conrelid::text = any(${relationIds})
  group by con.conrelid
`;

const readTypes = (sql: Sql, typeIds: string[]) => sql<CatalogType[]>`
  select
    t.oid::text as id,
    t.typname as name,
    n.nspname as schema,
    t.typtype::text as kind,
    t.typelem::text as "elementId",
    t.typbasetype::text as "baseId"
  from pg_type t
  join pg_namespace n on n.oid = t.typnamespace
  where t.oid::text = any(${typeIds})
`;

const readEnumLabels = (sql: Sql, typeIds: string[]) => sql<{ typeId: string; label: string }[]>`
  select enumtypid::text as "typeId", enumlabel as label
  from pg_enum
  where enumtypid::text = any(${typeIds})
  order by enumtypid, enumsortorder
`;

/** Reads the types the columns use, and the types those are built on: array elements and domain bases */
const readTypesOf = async (sql: Sql, columns: CatalogColumn[]) => {
  const types = new Map<string, CatalogType>();
  let pending = [...new Set(columns.map((column) => column.typeId))];
  while (pending.length > 0) {
    // oxlint-disable-next-line no-await-in-loop -- each round reads the types the previous round pointed to
    const found = await readTypes(sql, pending);
    found.forEach((type) => types.set(type.id, type));
    pending = [
      ...new Set(found.flatMap((type) => [type.elementId, type.baseId]).filter((id) => id !== "0" && !types.has(id))),
    ];
  }
  return types;
};

/**
 * Reads the tables and views of one schema from the Postgres catalog: columns, types, nullability, defaults, identity
 * and generated columns, primary keys, enums and comments. It reads `pg_catalog` only, never the rows of a table, so a
 * role that can only connect is enough.
 */
export const readPostgres = async ({ connectionString, schema }: ReadPostgresOptions): Promise<DatabaseModel> => {
  const source = describeConnection(connectionString);
  const sql = postgres(connectionString, {
    max: 1,
    connect_timeout: 10,
    // Poolers in transaction mode, such as Supavisor and PgBouncer, do not keep prepared statements
    prepare: false,
    onnotice: () => {},
  });

  try {
    const relations = await readRelations(sql, schema);
    if (relations.length === 0) {
      throw new Error("it has no tables or views. Check the schema's name.");
    }
    const relationIds = relations.map((relation) => relation.id);
    const [columns, primaryKeys] = await Promise.all([
      readColumns(sql, relationIds),
      readPrimaryKeys(sql, relationIds),
    ]);
    const types = await readTypesOf(sql, columns);
    const enumTypes = [...types.values()].filter((type) => type.kind === "e");
    const labels = await readEnumLabels(
      sql,
      enumTypes.map((type) => type.id),
    );

    const enums: EnumModel[] = enumTypes
      .map((type) => ({
        name: getEnumName(type, schema),
        values: labels.filter((label) => label.typeId === type.id).map((label) => label.label),
      }))
      .toSorted((a, b) => a.name.localeCompare(b.name));

    const tables = relations.map(
      (relation): TableModel => ({
        name: relation.name,
        kind: tableKinds.has(relation.kind) ? "table" : "view",
        primaryKey: primaryKeys.find((key) => key.relation === relation.id)?.columns ?? [],
        description: relation.description ?? undefined,
        columns: columns
          .filter((column) => column.relation === relation.id)
          .map((column) => ({
            name: column.name,
            type: toColumnType(column.typeId, types, schema),
            nullable: !column.notNull,
            hasDefault: column.hasDefault || column.identity !== "",
            readOnly: column.identity === "a" || column.generated !== "",
            description: column.description ?? undefined,
          })),
      }),
    );

    return { source: `schema "${schema}" of ${source}`, tables, enums };
  } catch (error) {
    throw new Error(`Cannot read schema "${schema}" of ${source}: ${getErrorMessage(error)}`, { cause: error });
  } finally {
    await sql.end({ timeout: 5 });
  }
};

/** The message of a driver error. A refused connection has no message of its own, only a code. */
const getErrorMessage = (error: unknown) => {
  if (error instanceof Error && "code" in error && error.code === "ECONNREFUSED") {
    return "the connection was refused. Is the database running?";
  }
  return error instanceof Error ? error.message : String(error);
};
