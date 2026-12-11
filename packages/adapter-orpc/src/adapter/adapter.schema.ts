import type {
  ClientInstance,
  Request,
  SdkReservedKey,
  SdkReservedKeyError,
  SdkSchemaBuilder,
  SdkSchemaWithBuilder,
} from "@hyper-fetch/core";
import type { ListenerModel } from "@hyper-fetch/sockets";
import type { Client, NestedClient, ORPCError } from "@orpc/client";
import type { AnyRouter, RouterClient } from "@orpc/server";

import type { OrpcErrorType } from "./adapter.types";

type OrpcHasNoInput<Input> = unknown extends Input ? true : [Input] extends [void | undefined] ? true : false;

/** Procedures without an input are sent without the payload */
type OrpcProcedurePayload<Input> = OrpcHasNoInput<Input> extends true ? undefined : Exclude<Input, void | undefined>;

/** An optional input doesn't have to be set before starting the subscription */
type OrpcProcedureHasPayload<Input> =
  OrpcHasNoInput<Input> extends true ? false : undefined extends Input ? true : false;

/**
 * Payload of a `$query` or `$mutation`. An optional input keeps `undefined`, so `send({ payload })` takes it and
 * `send()` leaves it out. Marking it as already set (`hasPayload`) would make `send()` refuse the payload instead.
 */
type OrpcRequestPayload<Input> =
  OrpcHasNoInput<Input> extends true
    ? undefined
    : undefined extends Input
      ? Exclude<Input, void | undefined> | undefined
      : Input;

/** Errors from the `.errors()` map keep their code and data, any other error is not defined by the procedure */
type OrpcProcedureError<Error> =
  | (Error extends ORPCError<infer Code, infer Data> ? OrpcErrorType<Code, Data> & { defined: true } : never)
  | (OrpcErrorType & { defined: false });

/** `void` and `undefined` are left out, and `unknown` is used when nothing else is left, like `RequestModel` does */
type OrpcResponse<Output> = [Exclude<Output, void>] extends [never] ? unknown : Exclude<Output, void>;

/**
 * The request is built directly, not through `RequestModel`: `RequestModel` drops `undefined` from the payload, while
 * an optional input keeps `undefined` and stays optional in `send()`.
 */
type OrpcProcedureModel<HfClient extends ClientInstance, Input, Output, Error, Endpoint extends string> = Request<
  OrpcResponse<Output>,
  OrpcRequestPayload<Input>,
  undefined,
  OrpcProcedureError<Error>,
  Endpoint,
  HfClient,
  false,
  false,
  false,
  undefined
>;

/** Every procedure can be read with `$query` and changed with `$mutation`, the same as in the oRPC query utils */
type OrpcProcedureSchema<HfClient extends ClientInstance, Input, Output, Error, Endpoint extends string> = {
  $query: OrpcProcedureModel<HfClient, Input, Output, Error, Endpoint>;
  $mutation: OrpcProcedureModel<HfClient, Input, Output, Error, Endpoint>;
};

type OrpcAnyClient = Client<any, any, any, any>;

/** `true` for an event iterator procedure. Procedures that only throw are not one. */
type OrpcIsIterator<Value> =
  Value extends Client<any, any, infer Output, any>
    ? [Output] extends [never]
      ? false
      : [Output] extends [{ [Symbol.asyncIterator]: unknown }]
        ? true
        : false
    : false;

/**
 * Event iterators are not supported by the adapter, so they are not a part of the schema. For the SDK, keys below the
 * top level that every request has are errors, like `createSdk` types them for other schemas.
 */
type OrpcClientSchema<HfClient extends ClientInstance, Record, Path extends string, ForSdk extends boolean> = {
  [Key in keyof Record & string as OrpcIsIterator<Record[Key]> extends true ? never : Key]: [
    ForSdk,
    Path,
    Key,
  ] extends [true, `/${string}`, SdkReservedKey]
    ? SdkReservedKeyError<Key>
    : Record[Key] extends Client<any, infer Input, infer Output, infer Error>
      ? OrpcProcedureSchema<HfClient, Input, Output, Error, `${Path}/${Key}`>
      : Record[Key] extends NestedClient<any>
        ? OrpcClientSchema<HfClient, Record[Key], `${Path}/${Key}`, ForSdk>
        : never;
};

type OrpcRouterClient<Router> = Router extends OrpcAnyClient
  ? never
  : Router extends NestedClient<any>
    ? Router
    : Router extends AnyRouter
      ? RouterClient<Router>
      : never;

/**
 * Maps the type of an oRPC router to the schema understood by `createSdk`.
 * It takes the router, or the client type, like `ContractRouterClient<typeof contract>` for contract-first APIs.
 *
 * @example
 * const api = createSdk<typeof client, OrpcSchema<typeof router>>(client, { camelCaseToKebabCase: false });
 *
 * const { data } = await api.planet.find.$query.setPayload({ id: 1 }).send();
 */
export type OrpcSchema<Router extends AnyRouter | NestedClient<any>> = OrpcClientSchema<
  ClientInstance,
  OrpcRouterClient<Router>,
  "",
  false
> &
  SdkSchemaWithBuilder<OrpcSchemaBuilder<Router>>;

/** Builds the requests of the router with the client of the SDK, so `createSdk` doesn't rebuild each of them */
interface OrpcSchemaBuilder<Router extends AnyRouter | NestedClient<any>> extends SdkSchemaBuilder {
  schema: OrpcClientSchema<Extract<this["client"], ClientInstance>, OrpcRouterClient<Router>, "", true>;
}

/** The yielded value of an event iterator output, `never` for any other output */
type OrpcIteratorValue<Output> = [Output] extends [never]
  ? never
  : [Output] extends [AsyncIterator<infer Value, any, any>]
    ? Value
    : never;

type OrpcTopic<Path extends string, Key extends string> = Path extends "" ? Key : `${Path}/${Key}`;

type OrpcListenerModel<Input, Output, Topic extends string> = ListenerModel<{
  response: OrpcIteratorValue<Output>;
  payload: OrpcProcedurePayload<Input>;
  hasPayload: OrpcProcedureHasPayload<Input>;
  topic: Topic;
}>;

/** `true` for an event iterator procedure, and for a nested router with at least one of them */
type OrpcHasIterator<Value> =
  Value extends Client<any, any, infer Output, any>
    ? [OrpcIteratorValue<Output>] extends [never]
      ? false
      : true
    : Value extends NestedClient<any>
      ? true extends { [Key in keyof Value]: OrpcHasIterator<Value[Key]> }[keyof Value]
        ? true
        : false
      : false;

type OrpcSocketClientSchema<Record, Path extends string> = {
  [Key in keyof Record & string as OrpcHasIterator<Record[Key]> extends true ? Key : never]: Record[Key] extends Client<
    any,
    infer Input,
    infer Output,
    any
  >
    ? { $listener: OrpcListenerModel<Input, Output, OrpcTopic<Path, Key>> }
    : OrpcSocketClientSchema<Record[Key], OrpcTopic<Path, Key>>;
};

/**
 * Maps the type of an oRPC router to the schema understood by `createSocketSdk`. Every event iterator procedure
 * becomes a `$listener` - the response is the yielded value, the payload is the input and the topic is the
 * procedure path. Other procedures are not a part of it, call them with `OrpcSchema` and `OrpcAdapter`.
 * It takes the router, or the client type, like `ContractRouterClient<typeof contract>` for contract-first APIs.
 *
 * @example
 * const socket = new Socket({ url: "http://localhost:3000/rpc", adapter: OrpcStreamAdapter() });
 * const sdk = createSocketSdk<typeof socket, OrpcSocketSchema<typeof router>>(socket, { camelCaseToKebabCase: false });
 *
 * sdk.planet.onUpdate.$listener.setPayload({ id: 1 }).listen(({ data }) => console.log(data));
 */
export type OrpcSocketSchema<Router extends AnyRouter | NestedClient<any>> = OrpcSocketClientSchema<
  OrpcRouterClient<Router>,
  ""
>;
