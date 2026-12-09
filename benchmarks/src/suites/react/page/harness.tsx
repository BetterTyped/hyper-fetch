/**
 * Runs inside the browser page. Every library provides the same pieces (see `ReactLib`), and this file drives the
 * scenarios and times them. Puppeteer calls `window.bench.*`.
 */
import { type FC, type ReactNode, useLayoutEffect } from "react";
import { flushSync } from "react-dom";
import { type Root, createRoot } from "react-dom/client";

import { type User, route, user as makeUser } from "../../../shared/fixtures";

export type UserProps = { id: number; index: number };

export type ReactLib = {
  /** Providers the library needs around the tree */
  Root: FC<{ children: ReactNode }>;
  /** Reads user `id` with the library's hook and renders it with `<UserView>` */
  User: FC<UserProps>;
  /** Refetch every mounted query from the server */
  refetchAll: () => void | Promise<unknown>;
  /** Put a new version of a user into the cache, as an optimistic update or a websocket push does */
  writeCache?: (user: User) => void;
};

/* ------------------------------------------------------------------------------------------------------------------ */
/* Network stub                                                                                                       */
/* ------------------------------------------------------------------------------------------------------------------ */

const network = { calls: 0, version: 0 };

/** Every library calls `fetch`; it answers after a macrotask with the same bodies as the Node server */
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  network.calls += 1;
  const request = input instanceof Request ? input : undefined;
  const url = request ? request.url : String(input);
  const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
  let body: string | undefined;
  if (typeof init?.body === "string") body = init.body;
  else if (request && method !== "GET") body = await request.text();
  const version = network.version;
  await new Promise((resolve) => setTimeout(resolve, 0));
  return new Response(JSON.stringify(route(method, url, body, version)), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
};

/* ------------------------------------------------------------------------------------------------------------------ */
/* Tracking                                                                                                           */
/* ------------------------------------------------------------------------------------------------------------------ */

const tracker = {
  renders: 0,
  expected: 0,
  version: 0,
  seen: new Set<number>(),
  done: undefined as undefined | ((time: number) => void),
};

const waitFor = (expected: number, version: number) => {
  tracker.expected = expected;
  tracker.version = version;
  tracker.seen = new Set();
  return new Promise<number>((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error(`Only ${tracker.seen.size} of ${expected} components got version ${version}`)),
      20_000,
    );
    tracker.done = (time) => {
      clearTimeout(timeout);
      resolve(time);
    };
  });
};

/**
 * Every library renders its data through this component. It counts its own renders by writing to the tracker during
 * render, which React Compiler refuses to compile, so in the compiled pages it stays as it is: the compiler works on
 * the component of each library that calls the hook.
 */
export const UserView = ({ index, user }: { index: number; user: User | undefined | null }) => {
  "use no memo";

  tracker.renders += 1;
  useLayoutEffect(() => {
    if (!user || user.version !== tracker.version || tracker.seen.has(index)) return;
    tracker.seen.add(index);
    if (tracker.seen.size === tracker.expected) tracker.done?.(performance.now());
  }, [user, index]);
  return (
    <div>
      {user ? user.name : "Loading"} {user?.version}
    </div>
  );
};

/* ------------------------------------------------------------------------------------------------------------------ */
/* Scenarios                                                                                                          */
/* ------------------------------------------------------------------------------------------------------------------ */

const nextFrame = () => new Promise((resolve) => setTimeout(resolve, 0));

export const install = (lib: ReactLib) => {
  let root: Root | undefined;
  const container = document.getElementById("root")!;

  const mount = async (ids: number[]) => {
    root ??= createRoot(container);
    tracker.renders = 0;
    network.calls = 0;
    const done = waitFor(ids.length, network.version);
    const start = performance.now();
    root.render(
      <lib.Root>
        {ids.map((id, index) => (
          <lib.User key={index} id={id} index={index} />
        ))}
      </lib.Root>,
    );
    const end = await done;
    await nextFrame();
    return { ms: end - start, calls: network.calls, rendersPerComponent: tracker.renders / ids.length };
  };

  const unmount = async () => {
    const start = performance.now();
    flushSync(() => root?.unmount());
    const ms = performance.now() - start;
    root = undefined;
    await nextFrame();
    return { ms };
  };

  const bench = {
    shared: (count: number) => mount(Array.from({ length: count }, () => 1)),
    distinct: (count: number) => mount(Array.from({ length: count }, (_, i) => i + 1)),

    /** All mounted components show newer data from the server */
    refetch: async () => {
      network.version += 1;
      network.calls = 0;
      tracker.renders = 0;
      const done = waitFor(tracker.expected, network.version);
      const start = performance.now();
      await lib.refetchAll();
      const end = await done;
      await nextFrame();
      return { ms: end - start, calls: network.calls, rendersPerComponent: tracker.renders / tracker.expected };
    },

    /** All mounted components show data written into the cache by hand */
    cacheWrite: async (id: number) => {
      if (!lib.writeCache) return null;
      network.version += 1;
      tracker.renders = 0;
      const done = waitFor(tracker.expected, network.version);
      const start = performance.now();
      lib.writeCache(makeUser(id, network.version));
      const end = await done;
      await nextFrame();
      return { ms: end - start, rendersPerComponent: tracker.renders / tracker.expected };
    },

    unmount,
    supportsCacheWrite: () => Boolean(lib.writeCache),
  };

  (window as unknown as { bench: typeof bench }).bench = bench;
  document.title = "ready";
};
