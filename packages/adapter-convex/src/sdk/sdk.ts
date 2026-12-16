import type { ClientInstance } from "@hyper-fetch/core";
import type { SocketInstance } from "@hyper-fetch/sockets";

import { ConvexMethods } from "../adapter/adapter.constants";
import type { ConvexSdk, ConvexSdkOptions } from "./sdk.types";

const methods: Record<string, string> = {
  $query: ConvexMethods.QUERY,
  $mutation: ConvexMethods.MUTATION,
  $action: ConvexMethods.ACTION,
};

const createNode = (path: string[], options: ConvexSdkOptions<ClientInstance, SocketInstance | undefined>): unknown =>
  new Proxy(
    {},
    {
      get: (_target, key) => {
        // Symbols and `then` are read by runtimes and promises, never by a path: the SDK stays a plain value
        if (typeof key === "symbol" || key === "then") {
          return;
        }
        const method = methods[key];
        if (method) {
          return options.client.createRequest()({
            endpoint: `/${path.join("/")}`,
            method,
          });
        }
        if (key === "$listener") {
          return options.socket?.createListener()({ topic: path.join("/") });
        }
        return createNode([...path, key], options);
      },
    },
  );

/**
 * Builds requests and listeners for the functions of a Convex `api` object. Every path of the generated `api` leads to
 * `$query` and `$listener` for a query function, `$mutation` for a mutation and `$action` for an action, typed with the
 * function's arguments and return value. Function names stay as they are, also names such as `send` that are methods
 * of a request.
 *
 * The `api` object only types the SDK: requests run on `client` through the `ConvexAdapter` and listeners on `socket`
 * through the `ConvexSocketAdapter`. Each access builds a new request or listener.
 *
 * @param api - The `api` object Convex generates in `convex/_generated/api`
 * @example
 * import { api } from "../convex/_generated/api";
 *
 * const sdk = createConvexSdk(api, { client, socket });
 *
 * const { data } = useFetch(sdk.messages.list.$query.setPayload({ channelId }));
 * const { submit } = useSubmit(sdk.messages.send.$mutation);
 * useListener(sdk.messages.list.$listener.setPayload({ channelId }), { onEvent: ({ data }) => {} });
 */
export const createConvexSdk = <
  Api,
  Client extends ClientInstance,
  Socket extends SocketInstance | undefined = undefined,
>(
  // The value is never read: the SDK builds paths, and `ConvexClient` resolves them to functions
  _api: Api,
  options: ConvexSdkOptions<Client, Socket>,
): ConvexSdk<Api, Client, Socket> => createNode([], options) as ConvexSdk<Api, Client, Socket>;
