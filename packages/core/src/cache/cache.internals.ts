/**
 * Helpers the modules of the cache share. The index of the cache does not export them, so they are not part of the API
 * of the package.
 */

/** The one group all the events of a cache are counted in */
export const cacheEventsGroup = 0;

/**
 * Sorts the events for the emitter of a cache: all of them are in one group, so the emitter counts every listener of
 * the cache in one number.
 */
export const getCacheEventGroup = (): number => cacheEventsGroup;

/**
 * The data a response leaves in the cache: its own, or - for a failed response without data - the data cached before
 * it. Only missing data falls back to the previous one - falsy responses like `0`, `false` or `""` are valid data.
 */
export const getCacheDataValue = <Data>(
  previousResponse: { data: Data | null } | null | undefined,
  response: { data: Data | null; success: boolean },
): Data | null => {
  const { data, success } = response;
  const previousData = !success && previousResponse ? previousResponse.data : null;
  return data ?? previousData;
};
