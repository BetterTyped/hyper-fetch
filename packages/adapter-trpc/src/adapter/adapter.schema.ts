import type { ClientInstance, Request } from "@hyper-fetch/core";
import type {
  AnyTRPCProcedure,
  AnyTRPCRouter,
  TRPCRouterRecord,
  inferProcedureInput,
  inferTransformedProcedureOutput,
} from "@trpc/server";

import type { TrpcRequestPayload } from "./adapter.schema.utils";

/** `void` and `undefined` are left out, and the default is used when nothing else is left, like `RequestModel` does */
type TrpcDefined<Type, Default> = [Exclude<Type, void>] extends [never] ? Default : Exclude<Type, void>;

/**
 * The request is built directly, not through `RequestModel`: `RequestModel` drops `undefined` from the payload, while
 * an optional input keeps `undefined` and stays optional in `send()`.
 */
type TrpcProcedureModel<
  Router extends AnyTRPCRouter,
  Procedure extends AnyTRPCProcedure,
  ErrorShape,
  Endpoint extends string,
> = Request<
  TrpcDefined<inferTransformedProcedureOutput<Router, Procedure>, unknown>,
  TrpcRequestPayload<inferProcedureInput<Procedure>>,
  undefined,
  ErrorShape,
  Endpoint,
  ClientInstance,
  false,
  false,
  false,
  undefined
>;

type TrpcProcedureSchema<
  Router extends AnyTRPCRouter,
  Procedure extends AnyTRPCProcedure,
  ErrorShape,
  Endpoint extends string,
> = Procedure["_def"]["type"] extends "query"
  ? { $query: TrpcProcedureModel<Router, Procedure, ErrorShape, Endpoint> }
  : { $mutation: TrpcProcedureModel<Router, Procedure, ErrorShape, Endpoint> };

/** Subscriptions are not supported by the adapter, so they are not a part of the schema */
type TrpcRecordSchema<
  Router extends AnyTRPCRouter,
  Record extends TRPCRouterRecord,
  ErrorShape,
  Path extends string,
> = {
  [Key in keyof Record & string as Record[Key] extends { _def: { type: "subscription" } }
    ? never
    : Key]: Record[Key] extends AnyTRPCProcedure
    ? TrpcProcedureSchema<Router, Record[Key], ErrorShape, `${Path}/${Key}`>
    : Record[Key] extends TRPCRouterRecord
      ? TrpcRecordSchema<Router, Record[Key], ErrorShape, `${Path}/${Key}`>
      : never;
};

/**
 * Maps the type of a tRPC router to the schema understood by `createSdk`.
 *
 * @example
 * const api = createSdk<typeof client, TrpcSchema<AppRouter>>(client, { camelCaseToKebabCase: false });
 *
 * const { data } = await api.user.byId.$query.setPayload({ id: 1 }).send();
 */
export type TrpcSchema<Router extends AnyTRPCRouter> = TrpcRecordSchema<
  Router,
  Router["_def"]["record"],
  TrpcDefined<Router["_def"]["_config"]["$types"]["errorShape"], Error>,
  ""
>;
