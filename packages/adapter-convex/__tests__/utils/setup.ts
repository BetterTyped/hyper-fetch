import { createClient } from "@hyper-fetch/core";
import { Socket } from "@hyper-fetch/sockets";

import { api } from "../../__backend__/convex/_generated/api";
import { ConvexAdapter, ConvexSocketAdapter, createConvexSdk } from "../../src";
import { createFakeConvex } from "./fake-convex";

export const URL = "https://happy-otter-123.convex.cloud";

/** A client, a socket and the SDK on one fake `ConvexClient`, as a browser app sets them up on a real one */
export const createConvexSetup = () => {
  const fake = createFakeConvex();
  const client = createClient({ url: URL, mode: "client" }).setAdapter(ConvexAdapter(fake.convex));
  const socket = new Socket({
    url: URL,
    adapter: ConvexSocketAdapter(fake.convex),
  });
  const sdk = createConvexSdk(api, { client, socket });
  return { fake, client, socket, sdk };
};

/** A promise the spec resolves by hand, so a call stays in flight while the spec looks at it */
export const deferred = <T = void>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};
