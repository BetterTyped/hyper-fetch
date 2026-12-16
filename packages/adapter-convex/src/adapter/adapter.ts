import { Adapter, defaultMapper } from "@hyper-fetch/core";
import type { DefaultMapperType, EmptyTypes } from "@hyper-fetch/core";
import type { ConvexClient } from "convex/browser";

import { ConvexMethods } from "./adapter.constants";
import type { ConvexAdapterType, ConvexExtraType, ConvexMethod, ConvexStatus } from "./adapter.types";
import { getConvexFunctionName, getConvexRequestKey, toError, toFunctionReference } from "./adapter.utils";

const extra: ConvexExtraType = {};

/** Runs one call with the matching `ConvexClient` method */
const callConvex = (
  convex: ConvexClient,
  { method, name, args }: { method: string; name: string; args: unknown },
): Promise<unknown> => {
  switch (method) {
    case ConvexMethods.QUERY: {
      return convex.query(toFunctionReference<"query">(name), args);
    }
    case ConvexMethods.MUTATION: {
      return convex.mutation(toFunctionReference<"mutation">(name), args);
    }
    case ConvexMethods.ACTION: {
      return convex.action(toFunctionReference<"action">(name), args);
    }
    default: {
      return Promise.reject(new Error(`Convex has no "${method}" functions. Use QUERY, MUTATION or ACTION.`));
    }
  }
};

/**
 * Request adapter for Convex query, mutation and action functions, on a `ConvexClient` the app creates. The endpoint
 * is the function's path in the generated `api` object (`/messages/list` calls `messages:list`), the method is
 * `QUERY`, `MUTATION` or `ACTION`, and the payload is the function's arguments. A call with other arguments has its
 * own cache key, and queries are deduplicated.
 *
 * A function that throws resolves the request with the error as Convex rejected it, a `ConvexError` for errors thrown
 * on purpose. `send()` never rejects.
 *
 * Convex cannot cancel a call it has sent: an aborted mutation can still be applied. Send the mutation context's `id`
 * as an argument to make a mutation idempotent.
 *
 * @param convex - The app's `ConvexClient`, which keeps the connection and the authentication
 * @example
 * const convex = new ConvexClient(import.meta.env.VITE_CONVEX_URL);
 * const client = createClient({ url: import.meta.env.VITE_CONVEX_URL }).setAdapter(ConvexAdapter(convex));
 * const sdk = createConvexSdk(api, { client });
 *
 * const { data } = await sdk.messages.list.$query.send({ payload: { channelId } });
 */
export const ConvexAdapter = (convex: ConvexClient): ConvexAdapterType =>
  new Adapter<
    undefined,
    ConvexMethod,
    ConvexStatus,
    ConvexExtraType,
    EmptyTypes,
    undefined,
    string,
    DefaultMapperType,
    DefaultMapperType,
    DefaultMapperType,
    DefaultMapperType
  >({
    name: "convex",
    defaultMethod: ConvexMethods.QUERY,
    defaultExtra: extra,
    systemErrorStatus: "error",
    systemErrorExtra: extra,
  })
    .onInitialize(({ client }) => {
      client.setCacheKeyMapper(getConvexRequestKey);
      client.setQueryKeyMapper(getConvexRequestKey);
    })
    // Queries only read, the same as GET in the HttpAdapter. Core passes the method resolved to the default
    .setBaseRequestDefaults((options) => (options.method === ConvexMethods.QUERY ? { deduplicate: true } : {}))
    .setDevtoolsEndpointGetter(getConvexFunctionName)
    .setEndpointMapper(getConvexFunctionName)
    // Arguments go to Convex as they are, so `bigint` and `ArrayBuffer` values keep their types
    .setPayloadMapper(defaultMapper)
    .setFetcher(
      async ({
        request,
        endpoint,
        payload,
        createAbortListener,
        onBeforeRequest,
        onRequestStart,
        onRequestEnd,
        onResponseStart,
        onResponseEnd,
        onSuccess,
        onError,
      }) => {
        let aborted = false;
        const unmountListener = createAbortListener({
          status: "error",
          extra,
          onAbort: () => {
            aborted = true;
          },
        });
        if (aborted) {
          return;
        }

        onBeforeRequest();
        onRequestStart();
        let outcome: { data: unknown } | { error: Error };
        try {
          outcome = {
            data: await callConvex(convex, {
              method: request.method,
              name: endpoint,
              args: payload ?? {},
            }),
          };
        } catch (error) {
          outcome = { error: toError(error) };
        }
        unmountListener();
        // The abort already resolved the request
        if (aborted) {
          return;
        }
        onRequestEnd();
        onResponseStart();
        onResponseEnd();
        if ("error" in outcome) {
          onError({ error: outcome.error, status: "error", extra });
          return;
        }
        // Convex sends `null` for a function that returns nothing
        onSuccess({ data: outcome.data ?? null, status: "success", extra });
      },
    );
