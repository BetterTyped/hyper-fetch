import type {
  ClientInstance,
  Request,
  SdkReservedKey,
  SdkReservedKeyError,
  SdkSchemaBuilder,
  SdkSchemaWithBuilder,
} from "@hyper-fetch/core";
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
  Client extends ClientInstance,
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
  Client,
  false,
  false,
  false,
  undefined
>;

type TrpcProcedureSchema<
  Client extends ClientInstance,
  Router extends AnyTRPCRouter,
  Procedure extends AnyTRPCProcedure,
  ErrorShape,
  Endpoint extends string,
> = Procedure["_def"]["type"] extends "query"
  ? { $query: TrpcProcedureModel<Client, Router, Procedure, ErrorShape, Endpoint> }
  : { $mutation: TrpcProcedureModel<Client, Router, Procedure, ErrorShape, Endpoint> };

/**
 * Subscriptions are not supported by the adapter, so they are not a part of the schema. For the SDK, keys below the top
 * level that every request has are errors, like `createSdk` types them for other schemas.
 */
type TrpcRecordSchema<
  Client extends ClientInstance,
  Router extends AnyTRPCRouter,
  Record extends TRPCRouterRecord,
  ErrorShape,
  Path extends string,
  ForSdk extends boolean,
> = {
  [Key in keyof Record & string as Record[Key] extends { _def: { type: "subscription" } } ? never : Key]: [
    ForSdk,
    Path,
    Key,
  ] extends [true, `/${string}`, SdkReservedKey]
    ? SdkReservedKeyError<Key>
    : Record[Key] extends AnyTRPCProcedure
      ? TrpcProcedureSchema<Client, Router, Record[Key], ErrorShape, `${Path}/${Key}`>
      : Record[Key] extends TRPCRouterRecord
        ? TrpcRecordSchema<Client, Router, Record[Key], ErrorShape, `${Path}/${Key}`, ForSdk>
        : never;
};

type TrpcErrorShape<Router extends AnyTRPCRouter> = TrpcDefined<
  Router["_def"]["_config"]["$types"]["errorShape"],
  Error
>;

/** Builds the requests of the router with the client of the SDK, so `createSdk` doesn't rebuild each of them */
interface TrpcSchemaBuilder<Router extends AnyTRPCRouter> extends SdkSchemaBuilder {
  schema: TrpcRecordSchema<
    Extract<this["client"], ClientInstance>,
    Router,
    Router["_def"]["record"],
    TrpcErrorShape<Router>,
    "",
    true
  >;
}

/**
 * Maps the type of a tRPC router to the schema understood by `createSdk`.
 *
 * @example
 * const api = createSdk<typeof client, TrpcSchema<AppRouter>>(client, { camelCaseToKebabCase: false });
 *
 * const { data } = await api.user.byId.$query.setPayload({ id: 1 }).send();
 */
export type TrpcSchema<Router extends AnyTRPCRouter> = TrpcRecordSchema<
  ClientInstance,
  Router,
  Router["_def"]["record"],
  TrpcErrorShape<Router>,
  "",
  false
> &
  SdkSchemaWithBuilder<TrpcSchemaBuilder<Router>>;
