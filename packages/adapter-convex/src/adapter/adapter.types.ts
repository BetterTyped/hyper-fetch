import type { Adapter, DefaultMapperType, EmptyTypes } from "@hyper-fetch/core";

import type { ConvexMethods } from "./adapter.constants";

export type ConvexMethod = (typeof ConvexMethods)[keyof typeof ConvexMethods];

/** Convex functions have no status codes: a call succeeds or fails */
export type ConvexStatus = "success" | "error";

/** Convex responses carry nothing next to the function's return value */
export type ConvexExtraType = Record<string, never>;

export type ConvexAdapterType = Adapter<
  undefined,
  ConvexMethod,
  ConvexStatus,
  ConvexExtraType,
  EmptyTypes,
  undefined,
  string,
  (endpoint: string) => string,
  DefaultMapperType,
  DefaultMapperType,
  DefaultMapperType
>;
