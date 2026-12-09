/**
 * A complete cache entry for `client.cache.set`. HyperFetch has no one-call "put this data in the cache" for a key that
 * is not cached yet (`cache.update` skips missing keys), so inserting needs every response detail.
 */
export const cacheEntry = <Data, Extra>(data: Data, extra: Extra) => {
  const now = Date.now();
  return {
    data,
    error: null,
    status: 200,
    success: true as const,
    extra,
    retries: 0,
    isCanceled: false,
    isOffline: false,
    willRetry: false,
    addedTimestamp: now,
    triggerTimestamp: now,
    requestTimestamp: now,
    responseTimestamp: now,
  };
};
