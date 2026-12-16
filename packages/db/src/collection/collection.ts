import type { ExtractResponseType, RequestInstance } from "@hyper-fetch/core";
import type { ListenerInstance } from "@hyper-fetch/sockets";

import type { InferSchemaInput, InferSchemaOutput, StandardSchemaV1 } from "../schema/schema.types";
import type {
  AnyRequestPatch,
  ChangesListenMismatch,
  CollectionConfig,
  CollectionOptions,
  DefaultRows,
  DeleteMutation,
  DescribeChangesSnapshot,
  DescribeLoader,
  DescribeMutations,
  DescribeSnapshot,
  Inferred,
  IngestConfig,
  IngestOptions,
  IngestType,
  InsertMutation,
  IsExactRow,
  IsIngestRow,
  IsPartialRow,
  IsSnapshotRow,
  IsSyncRow,
  IsWriteHandled,
  KeyFieldOf,
  ListenMismatch,
  LoaderConfig,
  LoaderDescriptor,
  LoaderOptions,
  MutationConfig,
  MutationDescriptor,
  RequestLoaderConfig,
  RowMismatch,
  SnapshotRows,
  SnapshotSyncOptions,
  SyncChangesOptions,
  SyncConfig,
  SyncMessage,
  SyncOptions,
  SyncType,
  UpdateMutation,
} from "./collection.types";
import type {
  IsResourceValid,
  ResourceListOptions,
  ResourceLoaders,
  ResourceMutations,
  ResourceOptions,
} from "./resource.types";

/**
 * A typed set of complete rows, defined by a schema and a key. It declares how its backend loads rows (`load`), keeps
 * them live (`sync`), feeds them from other responses (`ingest`) and changes them (`mutate`). A collection is
 * immutable: every method returns a new collection, so it is defined in one chain and passed to `createDb`.
 *
 * When rows a method reads do not match the row type, it returns a `RowMismatch` instead of a collection, so the chain
 * and `createDb` do not compile.
 */
export class Collection<
  Row,
  Input = Row,
  KeyField extends KeyFieldOf<Row> = KeyFieldOf<Row>,
  Loaders extends LoaderDescriptor = never,
  Mutations extends MutationDescriptor = {},
> {
  /** Type-only carrier of the collection's generics, never set at runtime */
  declare readonly __types?: { row: Row; input: Input; key: KeyField; loaders: Loaders; mutations: Mutations };

  constructor(readonly config: CollectionConfig) {}

  /**
   * Adds a loader: a request plus the way to read complete rows from its response. A list loader declares the filters
   * and orders it can send and whether it is paginated. A loader with `byKey` or `byKeys` reads rows by key.
   */
  load<Req extends RequestInstance, Mapped, Where, Order, Cursor, Limit, ByKey, ByKeys, LoaderNotation>(
    request: Req,
    options?: LoaderOptions<
      Row,
      NonNullable<Row[KeyField]>,
      Req,
      Mapped,
      Where,
      Order,
      Cursor,
      Limit,
      ByKey,
      ByKeys,
      LoaderNotation
    >,
  ): IsExactRow<Inferred<Mapped, DefaultRows<Req>>, Row> extends true
    ? Collection<
        Row,
        Input,
        KeyField,
        Loaders | DescribeLoader<Row, Where, Order, Cursor, Limit, ByKey, ByKeys, LoaderNotation>,
        Mutations
      >
    : RowMismatch<Inferred<Mapped, DefaultRows<Req>>, Row> {
    const loaderOptions = (options ?? {}) as Omit<RequestLoaderConfig, "kind" | "request">;
    let kind: RequestLoaderConfig["kind"] = "list";
    if (loaderOptions.byKey) {
      kind = "byKey";
    } else if (loaderOptions.byKeys) {
      kind = "byKeys";
    }
    const loader: LoaderConfig = { ...loaderOptions, kind, request };
    return new Collection({ ...this.config, loaders: [...this.config.loaders, loader] }) as never;
  }

  /**
   * Derives loaders and mutations from an SDK resource that follows REST conventions: `$get` lists, `item.$get` reads
   * by key, `$post` inserts, `item.$patch` or `item.$put` updates and `item.$delete` deletes. Path params of the list
   * endpoint become required `eq` filters, and the query params listed in `list.where` become `eq` filters.
   *
   * @example
   * collection(PostSchema, { key: "id" }).resource(sdk.posts, { item: "$postId" });
   */
  resource<Node, Item, Mapped, Filters, Cursor, InsertSuccess, UpdateSuccess, ListOption>(
    node: Node,
    options: ResourceOptions<Row, Node, Item, Mapped, Filters, Cursor, InsertSuccess, UpdateSuccess> & {
      list?: ListOption;
    },
  ): IsResourceValid<
    Row,
    KeyField,
    Node,
    Item,
    Mapped,
    ListOption extends false ? false : true,
    InsertSuccess,
    UpdateSuccess
  > extends true
    ? Collection<
        Row,
        Input,
        KeyField,
        Loaders | ResourceLoaders<Row, Node, Item, Filters, Cursor, ListOption extends false ? false : true>,
        Mutations & ResourceMutations<Input, Row, Node, Item>
      >
    : RowMismatch<unknown, Row> {
    type Endpoint = Record<string, RequestInstance & Record<string, unknown>>;
    const resourceNode = node as unknown as Endpoint;
    const itemKey = options.item as string;
    const itemParam = itemKey.slice(1);
    const itemNode = resourceNode[itemKey] as unknown as Endpoint;
    const toKeyPatch = (key: unknown): AnyRequestPatch => ({ params: { [itemParam]: key } });
    const loaders: LoaderConfig[] = [];
    const list =
      options.list === false
        ? undefined
        : ((options.list as ResourceListOptions<Row, Node, Mapped, Filters, Cursor> | undefined) ?? {});
    if (list) {
      const listRequest = resourceNode.$get;
      const endpoint = String(listRequest.requestOptions.endpoint);
      const pathParams = [...endpoint.matchAll(/:([A-Za-z0-9_]+)/g)].map((match) => match[1]);
      const where: NonNullable<RequestLoaderConfig["where"]> = {};
      pathParams.forEach((param) => {
        where[param] = { eq: (value: unknown) => ({ params: { [param]: value } }), required: true };
      });
      (list.where ?? []).forEach((field) => {
        where[field as string] = { eq: (value: unknown) => ({ queryParams: { [field as string]: value } }) };
      });
      loaders.push({
        kind: "list",
        request: listRequest,
        rows: list.rows as RequestLoaderConfig["rows"],
        where,
        cursor: list.cursor as RequestLoaderConfig["cursor"],
        page: list.page as RequestLoaderConfig["page"],
      });
    }
    loaders.push({ kind: "byKey", request: itemNode.$get, byKey: toKeyPatch });
    return new Collection({
      ...this.config,
      loaders: [...this.config.loaders, ...loaders],
      mutations: {
        ...this.config.mutations,
        insert: {
          request: resourceNode.$post,
          map: (row: unknown) => ({ payload: row }),
          onSuccess: options.insert?.onSuccess,
        },
        update: {
          request: itemNode[options.update?.method ?? "$patch"],
          map: (key: unknown, changes: unknown) => ({ ...toKeyPatch(key), payload: changes }),
          onSuccess: options.update?.onSuccess,
        },
        delete: { request: itemNode.$delete, map: (key: unknown) => toKeyPatch(key), onSuccess: "keep" },
      },
    }) as never;
  }

  /**
   * Keeps rows current from a listener. `insert` messages carry complete rows, `update` messages the key and some
   * fields, and `delete` messages the key. One listener can sync several collections.
   *
   * A `snapshot` sync loads the collection instead: every message carries all rows of the sync's filters, so queries
   * need no loader. They are `loading` until the first snapshot, and each snapshot replaces the rows of the one before.
   *
   * @example
   * collection(PositionSchema, { key: "id" })
   *   .sync(onSnapshot, { type: "snapshot", rows: (message) => message.items, listen: "always" })
   *   .sync(onPositionChanged, { type: "update" });
   */
  sync<Listener extends ListenerInstance, Type extends SyncType, Mapped>(
    listener: Listener,
    options: SyncOptions<Row, KeyField, Listener, Type, Mapped>,
  ): IsSyncRow<Row, KeyField, Type, Inferred<Mapped, SyncMessage<Listener>>> extends true
    ? Collection<Row, Input, KeyField, Loaders, Mutations>
    : RowMismatch<Inferred<Mapped, SyncMessage<Listener>>, Row>;
  sync<Listener extends ListenerInstance, Mapped, Fields extends keyof Row & string = never, Listen = unknown>(
    listener: Listener,
    options: SnapshotSyncOptions<Row, Listener, Mapped, Fields, Listen>,
  ): IsExactRow<Inferred<Mapped, SnapshotRows<SyncMessage<Listener>>>, Row> extends true
    ? [ListenMismatch<Listen, Fields, true>] extends [never]
      ? Collection<Row, Input, KeyField, Loaders | DescribeSnapshot<Fields, KeyField>, Mutations>
      : ListenMismatch<Listen, Fields, true>
    : RowMismatch<Inferred<Mapped, SnapshotRows<SyncMessage<Listener>>>, Row>;
  sync(listener: ListenerInstance, options: object): unknown {
    const sync = { ...options, listener } as SyncConfig;
    return new Collection(addSync(this.config, sync));
  }

  /**
   * Writes the rows nested in this collection's rows into another collection, for example the author of a post into
   * the `user` collection. It runs on every complete write from the server: loads, inserts, ingested responses and
   * mutation responses. The target is the collection itself, so renaming or removing it breaks the build.
   *
   * @example
   * collection(PostSchema, { key: "id" }).normalize(User, (post) => (post.author ? [post.author] : []));
   */
  normalize<TargetRow, Mapped>(
    target: { readonly config: CollectionConfig; readonly __types?: { row: TargetRow } },
    extract: (row: Row) => readonly Mapped[],
  ): ([Mapped] extends [never] ? true : IsExactRow<Mapped, TargetRow>) extends true
    ? Collection<Row, Input, KeyField, Loaders, Mutations>
    : RowMismatch<Mapped, TargetRow> {
    const normalize = [...(this.config.normalize ?? []), { target: target.config, extract: extract as never }];
    return new Collection({ ...this.config, normalize }) as never;
  }

  /**
   * Keeps rows current from a listener whose events carry several changes at once, such as a Firestore snapshot.
   * `changes` reads the complete rows to write and the keys to delete. With `notation`, the sync covers every subset
   * by sending its conditions to the listener. Adapter presets such as `firestoreCollection` use it.
   *
   * With `snapshot`, the sync also loads the collection: the events that carry all rows, such as the first event of
   * a subscription, replace the rows, so queries need no loader.
   *
   * @example
   * collection(PositionSchema, { key: "id" }).syncChanges(onPositions, {
   *   snapshot: ({ data }) => (data.type === "snapshot" ? data.items : undefined),
   *   changes: ({ data }) => ({
   *     upsert: data.type === "upsert" ? [data.item] : [],
   *     delete: data.type === "delete" ? [data.id] : [],
   *   }),
   * });
   */
  syncChanges<
    Listener extends ListenerInstance,
    Mapped,
    Snapshot,
    Fields extends keyof Row & string = never,
    Listen = unknown,
  >(
    listener: Listener,
    options: SyncChangesOptions<Row, KeyField, Listener, Mapped, Snapshot, Fields, Listen>,
  ): ([Mapped] extends [never] ? true : IsExactRow<Mapped, Row>) extends true
    ? IsSnapshotRow<Snapshot, Row> extends true
      ? [ChangesListenMismatch<Listen, Fields, Snapshot>] extends [never]
        ? Collection<Row, Input, KeyField, Loaders | DescribeChangesSnapshot<Snapshot, Fields, KeyField>, Mutations>
        : ChangesListenMismatch<Listen, Fields, Snapshot>
      : RowMismatch<Snapshot, Row>
    : RowMismatch<Mapped, Row> {
    const sync = { ...options, type: "changes", listener } as SyncConfig;
    return new Collection(addSync(this.config, sync)) as never;
  }

  /**
   * Writes the rows of another request's responses into the collection, for example a search endpoint or a
   * `useSubmit` whose response is the changed row. The request does not become a loader.
   */
  ingest<Req extends RequestInstance, Mapped, Type>(
    request: Req,
    options?: IngestOptions<Req, Mapped, Type>,
  ): IsIngestRow<Row, KeyField, Inferred<Type, "insert"> & IngestType, Inferred<Mapped, DefaultRows<Req>>> extends true
    ? Collection<Row, Input, KeyField, Loaders, Mutations>
    : RowMismatch<Inferred<Mapped, DefaultRows<Req>>, Row> {
    const ingestOptions = (options ?? {}) as Partial<IngestConfig>;
    const ingest: IngestConfig = { ...ingestOptions, request, type: ingestOptions.type ?? "insert" };
    return new Collection({ ...this.config, ingests: [...this.config.ingests, ingest] }) as never;
  }

  /**
   * Declares how inserts, updates and deletes reach the backend. Each `map` turns the write into the request's params,
   * query params and payload. A response that is not the row needs `onSuccess`.
   */
  mutate<InsertReq, UpdateReq, DeleteReq, InsertMapped, UpdateMapped, InsertSuccess, UpdateSuccess>(mutations: {
    insert?: InsertMutation<Row, InsertReq, InsertMapped, InsertSuccess>;
    update?: UpdateMutation<Row, KeyField, UpdateReq, UpdateMapped, UpdateSuccess>;
    delete?: DeleteMutation<Row, KeyField, DeleteReq>;
  }): [
    IsWriteHandled<InsertReq, IsExactRow<Inferred<InsertMapped, ExtractResponseType<InsertReq>>, Row>, InsertSuccess>,
    IsWriteHandled<
      UpdateReq,
      IsPartialRow<Inferred<UpdateMapped, ExtractResponseType<UpdateReq>>, Row, KeyField>,
      UpdateSuccess
    >,
  ] extends [true, true]
    ? Collection<
        Row,
        Input,
        KeyField,
        Loaders,
        Mutations & DescribeMutations<Input, Row, InsertReq, UpdateReq, DeleteReq>
      >
    : RowMismatch<ExtractResponseType<InsertReq> | ExtractResponseType<UpdateReq>, Row> {
    const config = mutations as Record<"insert" | "update" | "delete", MutationConfig | undefined>;
    return new Collection({
      ...this.config,
      mutations: {
        ...this.config.mutations,
        ...(config.insert ? { insert: config.insert } : {}),
        ...(config.update ? { update: config.update } : {}),
        ...(config.delete ? { delete: config.delete } : {}),
      },
    }) as never;
  }
}

/** Any collection, whatever its row type */
export type CollectionInstance = {
  readonly config: CollectionConfig;
  readonly __types?: { row: any; input: any; key: any; loaders: any; mutations: any };
};

/**
 * Adds a sync to a collection's config. One that delivers snapshots also becomes a source of rows among the loaders,
 * at its place in the chain. Options that cannot work together fail here, when the collection is defined.
 */
const addSync = (config: CollectionConfig, sync: SyncConfig): CollectionConfig => {
  const { topic } = sync.listener;
  const fields = Object.keys(sync.where ?? {});
  const loadsRows = sync.type === "snapshot" || Boolean(sync.snapshot);
  if (sync.notation && fields.length > 0) {
    throw new Error(`The sync on "${topic}" has \`where\` and \`notation\`. Both pick its subscription, so use one.`);
  }
  if (sync.snapshot && (sync.notation || sync.byKey)) {
    throw new Error(
      `The sync on "${topic}" has \`snapshot\` with \`notation\` or \`byKey\`. A snapshot holds all rows of the ` +
        `sync's \`where\` filters, so it cannot be read for other conditions or for one row.`,
    );
  }
  if (sync.listen === "always" && !loadsRows) {
    throw new Error(`The sync on "${topic}" always listens, so it needs \`snapshot\` to load rows.`);
  }
  if (sync.listen === "always" && fields.length > 0) {
    throw new Error(
      `The sync on "${topic}" always listens, so it cannot have \`where\`: no query gives it the values.`,
    );
  }
  const syncs = [...config.syncs, sync];
  if (!loadsRows) {
    return { ...config, syncs };
  }
  const where = Object.fromEntries(
    fields.map((field) => [field, { eq: sync.where![field].eq, required: true as const }]),
  );
  return { ...config, syncs, loaders: [...config.loaders, { kind: "list", sync, where }] };
};

const emptyConfig = (options: CollectionOptions<any, string>, schema?: StandardSchemaV1): CollectionConfig => ({
  schema,
  key: options.key,
  version: options.version,
  validate: options.validate ?? "client",
  gcTime: options.gcTime,
  persist: options.persist,
  compare: options.compare,
  loaders: [],
  syncs: [],
  ingests: [],
  mutations: {},
});

/**
 * A row type without a schema, for `collection(rowType<Post>(), { key: "id" })`. `Row` types the rows the collection
 * holds and queries return, and `Insert` types what `insert` accepts. Rows are not validated.
 */
export type RowType<Row, Insert = Row> = {
  readonly kind: "row-type";
  readonly __row?: Row;
  readonly __insert?: Insert;
};

/**
 * Declares a collection's row type without a schema, so rows are not validated. `Row` types the rows the collection
 * holds, and `Insert` types what `insert` accepts, the way a schema's input type does. `Insert` defaults to `Row`. Give
 * it to let inserts leave out the columns the backend fills in, such as a generated key or a column with a default.
 *
 * @example
 * collection(rowType<Post>(), { key: "id" });
 * collection(rowType<typeof posts.$inferSelect, typeof posts.$inferInsert>(), { key: "id" });
 */
export const rowType = <Row, Insert = Row>(): RowType<Row, Insert> => ({ kind: "row-type" });

/** What a collection's rows are declared with: a Standard Schema, or `rowType<Row, Insert>()` */
export type SchemaOrRowType = StandardSchemaV1<any, any> | RowType<any, any>;

/** The rows a schema or row type declares: the schema's output type, or `Row` of `rowType<Row, Insert>()` */
export type InferRow<Declared> = Declared extends StandardSchemaV1
  ? InferSchemaOutput<Declared>
  : Declared extends RowType<infer Row, any>
    ? Row
    : never;

/** What `insert` accepts for a schema or row type: the schema's input type, or `Insert` of `rowType<Row, Insert>()` */
export type InferInsert<Declared> = Declared extends StandardSchemaV1
  ? InferSchemaInput<Declared>
  : Declared extends RowType<any, infer Insert>
    ? Insert
    : never;

/** The schema rows are validated with, or `undefined` for `rowType<Row, Insert>()`, whose rows are not validated */
export const schemaOf = (declared: SchemaOrRowType): StandardSchemaV1 | undefined =>
  "~standard" in declared ? declared : undefined;

/**
 * Creates a collection from a Standard Schema, such as a Zod, Valibot or ArkType schema, or from `rowType<Row>()`.
 * With a schema, `insert` accepts the schema's input type. With `rowType<Row, Insert>()`, it accepts `Insert`, and rows
 * are not validated.
 *
 * @example
 * const Post = collection(PostSchema, { key: "id", version: "updatedAt" });
 * const Draft = collection(rowType<Draft, NewDraft>(), { key: "id" });
 */
export function collection<Schema extends StandardSchemaV1, KeyField extends KeyFieldOf<InferSchemaOutput<Schema>>>(
  schema: Schema,
  options: CollectionOptions<InferSchemaOutput<Schema>, KeyField>,
): Collection<InferSchemaOutput<Schema>, InferSchemaInput<Schema>, KeyField>;
export function collection<Row, Insert, KeyField extends KeyFieldOf<Row>>(
  type: RowType<Row, Insert>,
  options: CollectionOptions<Row, KeyField>,
): Collection<Row, Insert, KeyField>;
export function collection(
  schemaOrType: StandardSchemaV1 | RowType<unknown, unknown>,
  options: CollectionOptions<any, string>,
): CollectionInstance {
  return new Collection(emptyConfig(options, schemaOf(schemaOrType)));
}
