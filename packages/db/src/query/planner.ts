import type {
  AnyRequestPatch,
  CollectionConfig,
  LoaderConfig,
  RowKey,
  SortDirection,
} from "../collection/collection.types";
import type { DbNotation } from "../db/db.types";
import type { ComparisonNode, ExpressionNode, SendableNode } from "../operators/operators.types";
import { getExpressionFields, splitAnd, stableStringify } from "../operators/operators.utils";
import type { QueryDefinition } from "./query.types";

export type ListPlan = {
  kind: "list";
  loaderIndex: number;
  /** Conditions sent to the backend */
  sent: SendableNode[];
  /** Conditions evaluated on the rows the db holds */
  local: ExpressionNode[];
  /** Whether the query's order is sent to the backend */
  sendOrder: boolean;
  /** Whether the query's limit is sent to the backend */
  sendLimit: boolean;
  paginated: boolean;
  /** Whether the query filters or sorts by a field the backend compares differently, so it is never answered locally */
  serverOnly: boolean;
  subsetId: string;
};

export type OnePlan = {
  kind: "one";
  key: RowKey;
  loaderIndex: number | undefined;
  /** Without a key loader: the plan of the snapshot sync that holds every row, which then loads the row */
  source?: ListPlan;
};

/**
 * A query that sets a required filter with `inArray` on a loader that takes one value at a time. It is served as one
 * loaded subset per value, so each value shares its subset, request and sync subscription with the queries that ask
 * for that value alone.
 */
export type UnionPlan = {
  kind: "union";
  loaderIndex: number;
  /** One plan per value, each with the value as an `eq` condition */
  parts: ListPlan[];
  /** Conditions evaluated on the rows the db holds, the split `inArray` among them */
  local: ExpressionNode[];
};

export type LocalPlan = { kind: "local" };

export type ErrorPlan = { kind: "error"; error: Error };

export type QueryPlan = ListPlan | UnionPlan | OnePlan | LocalPlan | ErrorPlan;

export const isPaginatedLoader = (loader: LoaderConfig) => Boolean(loader.cursor || loader.limit);

/**
 * Whether a query can hold only the first `limit` rows of its result and take the next ones from its collection's
 * index: it lists rows by an order of fields, without joins, which load rows for every member, or pages, which hold
 * what the backend returned
 */
export const canWindow = (plan: QueryPlan, definition: QueryDefinition) => {
  const lists = plan.kind === "list" || plan.kind === "union" || plan.kind === "local";
  const paginated = plan.kind === "list" && plan.paginated;
  return (
    lists && !paginated && definition.orderBy.length > 0 && definition.limit !== undefined && !definition.joins?.length
  );
};

/**
 * How a loader sends a comparison: its own mapping, the db-wide notation for one declared with `true`, or the loader's
 * adapter notation for any field. `undefined` when it cannot send it.
 */
export const getWhereMapping = (
  loader: LoaderConfig,
  node: SendableNode,
  notation: DbNotation | undefined,
): ((value: unknown) => AnyRequestPatch) | undefined => {
  if (node.op === "server") {
    // Server-only operators have no notation, so the loader maps them itself
    const declaration = (loader.where?.[node.field] as Record<string, unknown> | undefined)?.[node.name];
    return typeof declaration === "function" ? (declaration as (value: unknown) => AnyRequestPatch) : undefined;
  }
  const declaration = loader.where?.[node.field]?.[node.op];
  if (typeof declaration === "function") {
    return declaration as (value: unknown) => AnyRequestPatch;
  }
  const shared = declaration === true ? notation?.where?.[node.op] : loader.notation?.where?.[node.op];
  return shared && ((value) => shared(node.field, value));
};

/** How a loader sends an order, resolved like `getWhereMapping` */
export const getOrderMapping = (
  loader: LoaderConfig,
  field: string,
  notation: DbNotation | undefined,
): ((direction: SortDirection) => AnyRequestPatch) | undefined => {
  const declaration = loader.orderBy?.[field];
  if (typeof declaration === "function") {
    return declaration as (direction: SortDirection) => AnyRequestPatch;
  }
  const shared = declaration === true ? notation?.orderBy : loader.notation?.orderBy;
  return shared && ((direction) => shared(field, direction));
};

/** Whether an expression uses a server-only operator anywhere */
const containsServerNode = (node: ExpressionNode): boolean => {
  if (node.op === "and" || node.op === "or") {
    return node.items.some(containsServerNode);
  }
  if (node.op === "not") {
    return containsServerNode(node.item);
  }
  return node.op === "server";
};

/** Whether a loader can send a condition. `and`, `or` and `not` run on the client. */
export const canSend = (loader: LoaderConfig, node: ExpressionNode, notation: DbNotation | undefined): boolean => {
  if (node.op === "and" || node.op === "or" || node.op === "not") {
    return false;
  }
  return Boolean(getWhereMapping(loader, node, notation));
};

const canSendOrder = (loader: LoaderConfig, field: string, notation: DbNotation | undefined) =>
  Boolean(getOrderMapping(loader, field, notation));

/** Builds the id of the loaded subset that serves a plan, shared by every query with the same backend request */
export const getSubsetId = (
  collectionName: string,
  plan: Omit<ListPlan, "subsetId">,
  definition: Pick<QueryDefinition, "orderBy" | "limit">,
): string => {
  const sent = plan.sent.map((node) => stableStringify(node)).toSorted();
  return stableStringify([
    collectionName,
    plan.loaderIndex,
    sent,
    plan.sendOrder ? definition.orderBy : null,
    plan.sendLimit ? definition.limit : null,
  ]);
};

/** A subset that sends no order and no limit takes neither from the query that made it */
export const SOURCE_DEFINITION: Pick<QueryDefinition, "orderBy" | "limit"> = { orderBy: [] };

/** The plan of a snapshot sync's subset: the one that holds every row, or the one of the `eq` values it is sent */
export const getSourcePlan = (collectionName: string, loaderIndex: number, sent: SendableNode[] = []): ListPlan => {
  const plan: Omit<ListPlan, "subsetId"> = {
    kind: "list",
    loaderIndex,
    sent,
    local: [],
    sendOrder: false,
    sendLimit: false,
    paginated: false,
    serverOnly: false,
  };
  return { ...plan, subsetId: getSubsetId(collectionName, plan, SOURCE_DEFINITION) };
};

/**
 * The plan of the first snapshot sync that loads a row by its key: one without `where`, whose subset holds every row,
 * or one whose only `where` field is the collection's key, whose subset holds that row. Its subset loads the row of
 * `findOne` and of joins when no loader reads by key.
 */
export const getSnapshotPlan = (
  collectionName: string,
  config: CollectionConfig,
  key: RowKey,
): ListPlan | undefined => {
  const loaderIndex = config.loaders.findIndex((loader) => {
    const fields = loader.sync ? Object.keys(loader.where) : undefined;
    return fields && (fields.length === 0 || (fields.length === 1 && fields[0] === config.key));
  });
  if (loaderIndex === -1) {
    return undefined;
  }
  const scoped = Object.keys(config.loaders[loaderIndex].where!).length > 0;
  return getSourcePlan(collectionName, loaderIndex, scoped ? [{ op: "eq", field: config.key, value: key }] : []);
};

type PlanInput = {
  collectionName: string;
  config: CollectionConfig;
  definition: QueryDefinition;
  notation: DbNotation | undefined;
};

/**
 * How one list loader would serve a set of top-level conditions, or `undefined` when it cannot: a paginated loader has
 * to send every condition and order, because filtering one page on the client is wrong, and a loader has to send every
 * server-only operator, because the client cannot evaluate it.
 */
const describeLoader = (
  { config, notation }: PlanInput,
  loaderIndex: number,
  { conditions, orderBy, limit }: { conditions: ExpressionNode[] } & Pick<QueryDefinition, "orderBy" | "limit">,
): Omit<ListPlan, "subsetId"> | undefined => {
  const loader = config.loaders[loaderIndex];
  const sent = conditions.filter((node): node is SendableNode => canSend(loader, node, notation));
  const local = conditions.filter((node) => !canSend(loader, node, notation));
  const ordersSendable = orderBy.every((order) => canSendOrder(loader, order.field, notation));
  const paginated = isPaginatedLoader(loader);
  if (paginated && (local.length > 0 || !ordersSendable)) {
    return undefined;
  }
  if (local.some((node) => containsServerNode(node))) {
    return undefined;
  }
  const serverOnly = new Set(loader.serverOnly);
  const readFields = [
    ...conditions.flatMap((node) => getExpressionFields(node)),
    ...orderBy.map((order) => order.field),
  ];
  return {
    kind: "list",
    loaderIndex,
    sent,
    local,
    sendOrder: ordersSendable && orderBy.length > 0,
    sendLimit: Boolean(loader.limit && limit !== undefined),
    paginated,
    serverOnly: readFields.some((field) => serverOnly.has(field)) || sent.some((node) => node.op === "server"),
  };
};

/** Every way to pick one value from each list, in order */
const combine = (lists: unknown[][]): unknown[][] => {
  return lists.reduce<unknown[][]>(
    (combinations, list) => combinations.flatMap((combination) => list.map((value) => [...combination, value])),
    [[]],
  );
};

const unique = (values: readonly unknown[]): unknown[] => {
  return [...new Map(values.map((value) => [stableStringify(value), value])).values()];
};

/**
 * Picks how the db serves a query. Among the list loaders whose required filters the query sets, it picks the one that
 * can send the most of the query's top-level conditions; ties go to the loader declared first. A paginated loader is a
 * candidate only when it can send every condition and order, because filtering one page on the client is wrong.
 *
 * A required filter is set by `eq`, or by an `inArray` the loader sends as it is. When no loader takes the query that
 * way, an `inArray` on a required filter is split: a loader that sends `eq` on the field and is not paginated serves
 * one subset per value.
 */
export const planQuery = (input: PlanInput): QueryPlan => {
  const { collectionName, config, definition, notation } = input;
  if (definition.one) {
    const { key } = definition.one;
    if (definition.local) {
      return { kind: "one", key, loaderIndex: undefined };
    }
    const index = config.loaders.findIndex((loader) => loader.kind === "byKeys");
    const byKey = config.loaders.findIndex((loader) => loader.kind === "byKey");
    const loaderIndex = index === -1 ? byKey : index;
    if (loaderIndex !== -1) {
      return { kind: "one", key, loaderIndex };
    }
    const source = getSnapshotPlan(collectionName, config, key);
    if (source) {
      return { kind: "one", key, loaderIndex: undefined, source };
    }
    return {
      kind: "error",
      error: new Error(
        `No loader of "${collectionName}" reads a row by key, so \`findOne\` cannot load it. ` +
          "Add a loader with `byKey` or `byKeys`, or read the rows the db holds with `.local()`.",
      ),
    };
  }

  if (definition.local) {
    if (definition.where && containsServerNode(definition.where)) {
      return { kind: "error", error: new Error("A local query cannot use a server-only operator") };
    }
    return { kind: "local" };
  }

  const conditions = splitAnd(definition.where);
  const eqFields = new Set(
    conditions.filter((node): node is ComparisonNode => node.op === "eq").map((node) => node.field),
  );
  /** The first top-level `inArray` on each field, which can set a required filter */
  const inNodes = new Map<string, ComparisonNode>();
  conditions.forEach((node) => {
    if (node.op === "inArray" && !inNodes.has(node.field)) {
      inNodes.set(node.field, node);
    }
  });

  let best: Omit<ListPlan, "subsetId"> | undefined;
  /** The best loader that serves the query one value at a time, with the required filters it splits */
  let split: { fields: string[]; part: Omit<ListPlan, "subsetId"> } | undefined;
  const toPartConditions = (fields: string[], values: unknown[]): ExpressionNode[] => {
    return conditions.map((node) => {
      const index = fields.findIndex((field) => inNodes.get(field) === node);
      return index === -1 ? node : { op: "eq", field: fields[index], value: values[index] };
    });
  };

  config.loaders.forEach((loader, loaderIndex) => {
    if (loader.kind !== "list") {
      return;
    }
    const required = Object.keys(loader.where ?? {}).filter((field) => loader.where?.[field]?.required);
    const unset = required.filter((field) => {
      const node = inNodes.get(field);
      return !eqFields.has(field) && !(node && canSend(loader, node, notation));
    });
    if (unset.length === 0) {
      const { orderBy, limit } = definition;
      const plan = describeLoader(input, loaderIndex, { conditions, orderBy, limit });
      if (plan && !(best && best.sent.length >= plan.sent.length)) {
        best = plan;
      }
      return;
    }
    // Each value becomes an `eq` the loader sends, so the loader has to map `eq`, and pages of several values cannot
    // be merged into one order
    const splittable = unset.every((field) => {
      return inNodes.has(field) && canSend(loader, { op: "eq", field, value: undefined }, notation);
    });
    if (!splittable || isPaginatedLoader(loader)) {
      return;
    }
    // Every part differs only in its values, so one part without values tells whether the loader serves them all
    const part = describeLoader(input, loaderIndex, { conditions: toPartConditions(unset, []), ...SOURCE_DEFINITION });
    if (part && !(split && split.part.sent.length >= part.sent.length)) {
      split = { fields: unset, part };
    }
  });

  if (best) {
    return { ...best, subsetId: getSubsetId(collectionName, best, definition) };
  }

  if (split) {
    const { fields, part } = split;
    const values = combine(fields.map((field) => unique(inNodes.get(field)!.value as unknown[])));
    const parts = values.map((combination) => {
      // The probe proved the loader serves every part: they differ only in the values
      const partConditions = toPartConditions(fields, combination);
      const plan = describeLoader(input, part.loaderIndex, { conditions: partConditions, ...SOURCE_DEFINITION })!;
      return { ...plan, subsetId: getSubsetId(collectionName, plan, SOURCE_DEFINITION) };
    });
    const local = [...fields.map((field) => inNodes.get(field)!), ...part.local];
    return { kind: "union", loaderIndex: part.loaderIndex, parts, local };
  }

  return {
    kind: "error",
    error: new Error(
      `No loader of "${collectionName}" can serve this query. Set its required filters, or read the rows the db ` +
        "holds with `.local()`.",
    ),
  };
};
