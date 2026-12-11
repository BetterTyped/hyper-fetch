import type { UseLiveQueryOptionsType } from "./use-live-query.types";

export const useLiveQueryDefaultOptions = {
  throwOnError: false,
} satisfies Required<UseLiveQueryOptionsType>;
