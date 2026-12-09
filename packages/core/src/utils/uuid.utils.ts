import type { RequestInstance } from "request";

/**
 * Tells this load of the library from every other one, so the ids of two page loads, tabs or processes never meet -
 * also the ids of the requests restored from a persistent dispatcher storage. Made once from the time and a random
 * number.
 */
const session = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
let created = 0;

/**
 * Default generator of the request ids: `<queryKey>_<load of the library>_<number of the id>`. Every call gives a
 * different id, whatever the clock and the random numbers do in between.
 */
export const getUniqueRequestId = (request: Pick<RequestInstance, "queryKey">) => {
  created += 1;
  return `${request.queryKey}_${session}_${created.toString(36)}`;
};
