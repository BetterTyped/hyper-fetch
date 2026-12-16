import type { ConvexClient } from "convex/browser";

type Handler = (args: Record<string, unknown>) => unknown;

type FakeSubscription = {
  name: string;
  args: Record<string, unknown>;
  onResult: (result: unknown) => unknown;
  onError?: (error: Error) => unknown;
};

/**
 * Stands in for `ConvexClient` at the edge of the adapters: functions answer from handlers the spec sets, and live
 * queries receive what the spec pushes. The adapters only call `query`, `mutation`, `action` and `onUpdate`.
 */
export const createFakeConvex = () => {
  const handlers = new Map<string, Handler>();
  const calls: {
    method: "query" | "mutation" | "action";
    name: string;
    args: Record<string, unknown>;
  }[] = [];
  const subscriptions = new Set<FakeSubscription>();

  const call =
    (method: "query" | "mutation" | "action") =>
    async (name: string, args: Record<string, unknown>): Promise<unknown> => {
      calls.push({ method, name, args });
      const handler = handlers.get(name);
      if (!handler) {
        throw new Error(`No handler for ${name}`);
      }
      return handler(args);
    };

  const convex = {
    query: call("query"),
    mutation: call("mutation"),
    action: call("action"),
    // oxlint-disable-next-line max-params -- the same parameters as ConvexClient.onUpdate
    onUpdate: (
      name: string,
      args: Record<string, unknown>,
      onResult: (result: unknown) => unknown,
      onError?: (error: Error) => unknown,
    ) => {
      const subscription: FakeSubscription = { name, args, onResult, onError };
      subscriptions.add(subscription);
      const unsubscribe = () => {
        subscriptions.delete(subscription);
      };
      return Object.assign(unsubscribe, {
        unsubscribe,
        getCurrentValue: () => {},
        getQueryLogs: () => {},
      });
    },
  };

  const matching = (name: string, args?: Record<string, unknown>) =>
    [...subscriptions].filter(
      (subscription) =>
        subscription.name === name && (!args || JSON.stringify(subscription.args) === JSON.stringify(args)),
    );

  return {
    convex: convex as unknown as ConvexClient,
    calls,
    subscriptions,
    /** Answers calls of a function */
    handle: (name: string, handler: Handler) => {
      handlers.set(name, handler);
    },
    /** Pushes a query's new result to its subscriptions, those with `args` only when given */
    push: (name: string, result: unknown, args?: Record<string, unknown>) => {
      matching(name, args).forEach((subscription) => subscription.onResult(result));
    },
    /** Fails a query's subscriptions, as when the query function throws */
    fail: (name: string, error: Error, args?: Record<string, unknown>) => {
      matching(name, args).forEach((subscription) => subscription.onError?.(error));
    },
    /** The live subscriptions of a function */
    subscribed: (name: string) => matching(name).map((subscription) => subscription.args),
  };
};

export type FakeConvex = ReturnType<typeof createFakeConvex>;
