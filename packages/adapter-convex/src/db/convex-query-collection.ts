import type {
  Collection,
  CollectionOptions,
  DescribeSnapshot,
  InferInsert,
  InferRow,
  Inferred,
  IsExactRow,
  KeyFieldOf,
  OptionsMismatch,
  RowMismatch,
  RowsContext,
  SchemaOrRowType,
  SnapshotRows,
  SyncMessage,
} from "@hyper-fetch/db";
import { collection } from "@hyper-fetch/db";
import type { ExtractListenerPayloadType, ListenerInstance } from "@hyper-fetch/sockets";

/** The arguments of the query function behind a listener */
type ArgsOf<Listener> = NonNullable<ExtractListenerPayloadType<Listener>>;

/**
 * The arguments a row field's values can be sent as: those that accept every value of the field. An `Id<"channels">`
 * argument takes a field typed as `Id<"channels">`, not one typed as any `string`.
 */
type ArgsFor<Value, Args> = {
  [Arg in keyof Args & string]-?: [NonNullable<Value>] extends [NonNullable<Args[Arg]>] ? Arg : never;
}[keyof Args & string];

/** Row fields mapped to the query function's arguments of the same values */
export type ConvexWhere<Row, Args> = {
  [Field in keyof Row & string]?: ArgsFor<Row[Field], Args>;
};

/** The arguments a call of the query function cannot leave out */
type RequiredArgs<Args> = {
  [Arg in keyof Args & string]-?: {} extends Pick<Args, Arg> ? never : Arg;
}[keyof Args & string];

export type ConvexQueryCollectionOptions<Row, KeyField extends string, Listener, Where, Mapped> = CollectionOptions<
  Row,
  KeyField
> & {
  /**
   * The query function's listener, `sdk.<path>.$listener` from `createConvexSdk`. Every result it pushes holds all
   * rows of its arguments.
   */
  query: Listener;
  /**
   * Row fields that are arguments of the query function, by argument name: `{ channelId: "channelId" }` sends a
   * query's `eq(message.channelId, id)` as the `channelId` argument. Queries must set every mapped field with `eq`,
   * and each set of values has its own subscription. Every argument the function requires must be mapped.
   */
  where?: Where & ConvexWhere<Row, ArgsOf<Listener>>;
  /**
   * Reads the rows from the query's result, for a function that returns more than a list of rows. Its second argument
   * holds the values of the `where` fields, as `where`, for rows that come without them.
   */
  rows?: (result: SyncMessage<Listener>, context: RowsContext<Row>) => readonly Mapped[];
};

/** What `convexQueryCollection` returns: the collection, or the reason its options cannot work */
export type ConvexQueryCollection<Row, Input, KeyField extends KeyFieldOf<Row>, Listener, Where, Mapped> = [
  Exclude<RequiredArgs<ArgsOf<Listener>>, Inferred<Where, {}>[keyof Inferred<Where, {}>]>,
] extends [never]
  ? IsExactRow<Inferred<Mapped, SnapshotRows<SyncMessage<Listener>>>, Row> extends true
    ? Collection<Row, Input, KeyField, DescribeSnapshot<keyof Inferred<Where, {}> & string, KeyField>, {}>
    : RowMismatch<Inferred<Mapped, SnapshotRows<SyncMessage<Listener>>>, Row>
  : OptionsMismatch<`The query function requires the argument "${Exclude<
      RequiredArgs<ArgsOf<Listener>>,
      Inferred<Where, {}>[keyof Inferred<Where, {}>]
    >}", so map a row field to it in \`where\``>;

/**
 * A `@hyper-fetch/db` collection whose rows come from one Convex query function. The query's subscription is a
 * snapshot sync: each result it pushes replaces the rows of its arguments, so a query needs no loader and stays live.
 * The function's arguments are required `where` filters, and every other condition and order runs on the rows the db
 * holds. The types check the function's rows against the schema and every `where` field against its argument.
 *
 * Writes are declared with `.mutate()` on mutation functions. Convex's client has no optimistic layer and no durable
 * offline queue, so the db's optimistic layer and outbox apply. A mutation that returns the written row needs nothing
 * else, and one that does not sets `onSuccess: "sync"`, so the write is confirmed by the query's next result.
 *
 * Rows are declared with a Standard Schema, or with `rowType<Doc<"messages">>()` from `@hyper-fetch/db`, which reuses
 * the types Convex generates and validates nothing. Its second type argument types what `insert` accepts.
 *
 * Import it from `@hyper-fetch/convex/db`. The main entry never loads `@hyper-fetch/db`.
 *
 * @example
 * import { convexQueryCollection } from "@hyper-fetch/convex/db";
 *
 * const Message = convexQueryCollection(MessageSchema, {
 *   query: sdk.messages.list.$listener,
 *   where: { channelId: "channelId" },
 *   key: "_id",
 * }).mutate({
 *   insert: {
 *     request: sdk.messages.send.$mutation,
 *     map: ({ channelId, body }) => ({ payload: { channelId, body } }),
 *     onSuccess: "sync",
 *   },
 * });
 *
 * const db = createDb({ message: Message });
 * db.message.where((message) => eq(message.channelId, channelId));
 */
export const convexQueryCollection = <
  Schema extends SchemaOrRowType,
  KeyField extends KeyFieldOf<InferRow<Schema>>,
  Listener extends ListenerInstance,
  Where extends Partial<Record<keyof InferRow<Schema> & string, string>> = {},
  Mapped = unknown,
>(
  schema: Schema,
  options: ConvexQueryCollectionOptions<InferRow<Schema>, KeyField, Listener, Where, Mapped>,
): ConvexQueryCollection<InferRow<Schema>, InferInsert<Schema>, KeyField, Listener, Where, Mapped> => {
  const { query, where, rows, ...collectionOptions } = options;
  const syncWhere = Object.fromEntries(
    Object.entries(where ?? {}).map(([field, arg]) => [
      field,
      { eq: (value: unknown) => ({ payload: { [arg as string]: value } }) },
    ]),
  );
  // The return type checks the options. Inside, the collection is erased, as its row type is still a parameter.
  const declared: SchemaOrRowType = schema;
  const erased = collectionOptions as CollectionOptions<any, string>;
  const base = ("~standard" in declared ? collection(declared, erased) : collection(declared, erased)) as Collection<
    any,
    any,
    any
  >;
  return base.sync(query, { type: "snapshot", where: syncWhere, rows }) as never;
};
