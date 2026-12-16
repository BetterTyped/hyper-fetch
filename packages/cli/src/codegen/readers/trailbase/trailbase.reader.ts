import { createClient } from "@hyper-fetch/core";

import type { ColumnModel, DatabaseModel, TableModel } from "../../emitters/presets/table-model.types";
import { parseTextproto } from "./textproto";
import type { TextprotoMessage, TextprotoValue } from "./textproto";
import { toColumnType } from "./trailbase.type-map";
import type { JsonSchema, ReadTrailbaseOptions, RecordApi, UnreadApi } from "./trailbase.types";

const isMessage = (value: TextprotoValue | undefined): value is TextprotoMessage =>
  typeof value === "object" && value !== null;

/**
 * The record APIs a TrailBase config lists in `record_apis`, in its order. No endpoint of the server lists them, so
 * the reader takes them from the config the server runs with.
 */
export const readRecordApis = (config: string, configPath: string): RecordApi[] => {
  let parsed: TextprotoMessage;
  try {
    parsed = parseTextproto(config);
  } catch (error) {
    throw new Error(`Cannot parse ${configPath}: ${(error as Error).message}`, { cause: error });
  }
  return (parsed.record_apis ?? []).filter(isMessage).flatMap((api) => {
    const [name] = api.name ?? [];
    return typeof name === "string" ? [{ name, live: api.enable_subscriptions?.[0] === "true" }] : [];
  });
};

/** The server's URL without a user or password, for messages and the header of the generated files */
export const describeServer = (url: string) => {
  try {
    const parsed = new URL(url);
    parsed.username = "";
    parsed.password = "";
    return parsed.toString().replace(/\/$/, "");
  } catch {
    return "the server";
  }
};

type SchemaError = { message?: string; cause?: { code?: string } };

/** Reads the schema of one record API in one mode: `Select` types a record, `Insert` says what an insert needs */
const fetchSchema = async (
  client: ReturnType<typeof createClient<{ error: SchemaError }>>,
  { api, mode, headers }: { api: string; mode: "Select" | "Insert"; headers?: Record<string, string> },
) => {
  const request = client
    .createRequest<{ response: JsonSchema; queryParams: { mode: string } }>()({
      endpoint: "/api/records/v1/:api/schema",
    })
    .setParams({ api })
    .setQueryParams({ mode });
  return (headers ? request.setHeaders(headers) : request).send();
};

/** A table model from the `Select` and `Insert` schemas of a record API */
const toTableModel = (api: RecordApi, select: JsonSchema, insert: JsonSchema): TableModel => {
  const defs = select.$defs ?? {};
  const insertRequired = new Set(insert.required);
  const columns = Object.entries(select.properties ?? {})
    .map(([name, property]): ColumnModel => {
      const { type, nullable } = toColumnType(property, defs);
      return {
        name,
        type,
        nullable,
        // An insert may leave out what it does not require: a default, a nullable column or the integer key
        hasDefault: !insertRequired.has(name),
        readOnly: false,
        ...(property.description ? { description: property.description } : {}),
      };
    })
    .toSorted((a, b) => a.name.localeCompare(b.name));
  return { name: api.name, kind: "table", live: api.live, columns };
};

/**
 * Reads the record APIs of a TrailBase server: their names from the config, and their columns from
 * `/api/records/v1/<api>/schema` in `Select` and `Insert` mode. A record API hands out its schema only when its ACL
 * grants `SCHEMA` to the request, so an API that refuses is returned in `unread` with what to change. The schema does
 * not mark the key, so every table model leaves `primaryKey` unset.
 */
export const readTrailbase = async ({
  url,
  config,
  configPath,
  headers,
}: ReadTrailbaseOptions): Promise<{ model: DatabaseModel; unread: UnreadApi[] }> => {
  const apis = readRecordApis(config, configPath);
  const server = describeServer(url);
  if (apis.length === 0) {
    throw new Error(`${configPath} lists no record APIs. Add them to its record_apis.`);
  }

  // The fetch adapter rejects with `TypeError("fetch failed")`, the network error code is on its `cause`
  const client = createClient<{ error: SchemaError }>({ url: url.replace(/\/+$/, "") });
  const unread: UnreadApi[] = [];
  const tables: TableModel[] = [];

  const results = await Promise.all(
    apis.map(async (api) => {
      const [select, insert] = await Promise.all([
        fetchSchema(client, { api: api.name, mode: "Select", headers }),
        fetchSchema(client, { api: api.name, mode: "Insert", headers }),
      ]);
      return { api, select, insert };
    }),
  );
  results.forEach(({ api, select, insert }) => {
    const failed = select.data ? insert : select;
    if (select.data && insert.data) {
      tables.push(toTableModel(api, select.data, insert.data));
      return;
    }
    if (failed.error?.cause?.code === "ECONNREFUSED") {
      throw new Error(`Cannot read the record APIs of ${server}: the connection was refused. Is the server running?`);
    }
    if (failed.status === 401 || failed.status === 403) {
      unread.push({
        table: api.name,
        reason: `the server refused to hand out its schema. Add SCHEMA to its acl_world in ${configPath}, or to its acl_authenticated and send a user's Authorization in headers.`,
      });
      return;
    }
    if (failed.status === 404 || failed.status === 405) {
      unread.push({
        table: api.name,
        reason: `the server has no such record API. Is ${configPath} the config the server runs with?`,
      });
      return;
    }
    // A JSON error body is an object, a text one a string, and a failed connection an error without a status
    const message = typeof failed.error === "string" ? failed.error : failed.error?.message;
    throw new Error(
      `Cannot read the schema of record API "${api.name}" from ${server}: ${failed.status ? `status ${failed.status}` : "no answer"}, ${message}.`,
    );
  });

  if (tables.length === 0) {
    throw new Error(
      `Cannot read the record APIs of ${server}: none of them handed out its schema.\n${unread.map(({ table, reason }) => `${table}: ${reason}`).join("\n")}`,
    );
  }
  return { model: { source: server, tables, enums: [] }, unread };
};
