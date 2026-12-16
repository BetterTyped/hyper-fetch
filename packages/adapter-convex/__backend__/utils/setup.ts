import { createClient } from "@hyper-fetch/core";
import { Socket } from "@hyper-fetch/sockets";
import { ConvexClient } from "convex/browser";

import { ConvexAdapter, ConvexSocketAdapter, createConvexSdk } from "../../src";
import { api } from "../convex/_generated/api";

/** The self-hosted backend CI starts in Docker, see `README.md` */
export const CONVEX_URL = process.env.CONVEX_URL ?? "http://127.0.0.1:3210";

/** A client, a socket and the SDK on one `ConvexClient`, as an app sets them up */
export const createConvexApp = () => {
  const convex = new ConvexClient(CONVEX_URL);
  const client = createClient({ url: CONVEX_URL, mode: "client" }).setAdapter(ConvexAdapter(convex));
  const socket = new Socket({
    url: CONVEX_URL,
    adapter: ConvexSocketAdapter(convex),
  });
  const sdk = createConvexSdk(api, { client, socket });
  const close = async () => {
    socket.destroy();
    await convex.close();
  };
  return { convex, client, socket, sdk, close };
};

/**
 * Another app on its own connection, for writes the db did not make. Every spec writes to a channel of its own, so
 * specs never see each other's rows.
 */
export const createWriter = () => {
  const convex = new ConvexClient(CONVEX_URL);
  const createChannel = (name = "public") => convex.mutation(api.channels.create, { name });
  return { convex, createChannel, close: () => convex.close() };
};
