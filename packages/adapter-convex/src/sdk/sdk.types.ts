import type { ClientInstance, Request } from "@hyper-fetch/core";
import type { ListenerModel, SocketInstance } from "@hyper-fetch/sockets";
import type { FunctionArgs, FunctionReference, FunctionReturnType } from "convex/server";

type AnyFunctionReference = FunctionReference<any, any, any, any>;

/** Convex sends `null` for a function that returns nothing. A function that only throws returns `unknown`. */
type ConvexValue<Value> = [Value] extends [never] ? unknown : Value extends void | undefined ? null : Value;

/** What a call of the function resolves with */
export type ConvexResponse<Reference extends AnyFunctionReference> = ConvexValue<
  Awaited<FunctionReturnType<Reference>>
>;

/** Whether every argument of the function is optional, so a call may leave them out */
type ArgsAreOptional<Args> = {} extends Args ? true : false;

/**
 * Arguments of a request. A function whose arguments are all optional keeps `undefined`, so `send()` leaves them out
 * and `send({ payload })` takes them.
 */
type ConvexRequestPayload<Args> = ArgsAreOptional<Args> extends true ? Args | undefined : Args;

/** A call of a Convex function: its return value, arguments and the `Error` Convex rejects with */
export type ConvexRequest<
  Reference extends AnyFunctionReference,
  Client extends ClientInstance,
  Endpoint extends string,
> = Request<
  ConvexResponse<Reference>,
  ConvexRequestPayload<FunctionArgs<Reference>>,
  undefined,
  Error,
  Endpoint,
  Client,
  false,
  false,
  false,
  undefined
>;

/** A live query: each event is the query's whole result, and the payload is its arguments */
export type ConvexListener<
  Reference extends AnyFunctionReference,
  Socket extends SocketInstance,
  Topic extends string,
> = ListenerModel<{
  response: ConvexResponse<Reference>;
  payload: FunctionArgs<Reference>;
  // Arguments that are all optional do not have to be set before listening
  hasPayload: ArgsAreOptional<FunctionArgs<Reference>>;
  topic: Topic;
  socket: Socket;
}>;

type WithoutLeadingSlash<Path extends string> = Path extends `/${infer Rest}` ? Rest : Path;

/** The leaves of one function: `$query` and `$listener` for a query, `$mutation` and `$action` for the others */
type ConvexFunctionSdk<
  Reference extends AnyFunctionReference,
  Client extends ClientInstance,
  Socket extends SocketInstance | undefined,
  Path extends string,
> = Reference["_type"] extends "query"
  ? {
      $query: ConvexRequest<Reference, Client, Path>;
    } & (Socket extends SocketInstance
      ? {
          $listener: ConvexListener<Reference, Socket, WithoutLeadingSlash<Path>>;
        }
      : {})
  : Reference["_type"] extends "mutation"
    ? { $mutation: ConvexRequest<Reference, Client, Path> }
    : { $action: ConvexRequest<Reference, Client, Path> };

type ConvexSdkNode<
  Node,
  Client extends ClientInstance,
  Socket extends SocketInstance | undefined,
  Path extends string,
> = {
  [Key in keyof Node & string]: Node[Key] extends AnyFunctionReference
    ? ConvexFunctionSdk<Node[Key], Client, Socket, `${Path}/${Key}`>
    : ConvexSdkNode<Node[Key], Client, Socket, `${Path}/${Key}`>;
};

/**
 * The SDK of a Convex `api` object: every function path leads to its requests, and every query also to its listener
 * when the SDK has a socket.
 *
 * @example
 * type Sdk = ConvexSdk<typeof api, typeof client, typeof socket>;
 * // Sdk["messages"]["list"]["$query"], Sdk["messages"]["list"]["$listener"], Sdk["messages"]["send"]["$mutation"]
 */
export type ConvexSdk<
  Api,
  Client extends ClientInstance,
  Socket extends SocketInstance | undefined = undefined,
> = ConvexSdkNode<Api, Client, Socket, "">;

export type ConvexSdkOptions<Client extends ClientInstance, Socket extends SocketInstance | undefined> = {
  /** A client whose adapter is `ConvexAdapter` */
  client: Client;
  /** A socket whose adapter is `ConvexSocketAdapter`. Without it, queries have no `$listener`. */
  socket?: Socket;
};
