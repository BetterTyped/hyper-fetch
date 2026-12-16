import type { DefaultMapperType } from "@hyper-fetch/core";
import type { SocketAdapter } from "@hyper-fetch/sockets";

/** What a Convex listener event carries next to the query result */
export type ConvexSocketExtraType = {
  /** The arguments the query function runs with */
  args: Record<string, unknown>;
};

export type ConvexSocketAdapterType = SocketAdapter<
  ConvexSocketExtraType,
  undefined,
  undefined,
  undefined,
  undefined,
  DefaultMapperType,
  undefined
>;
