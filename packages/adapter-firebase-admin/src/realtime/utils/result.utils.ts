import type { DataSnapshot } from "firebase-admin/database";

/**
 * A Realtime Database child as the adapter returns it. An object child is spread with its key as `__key`. A primitive
 * child (a number, string or boolean) cannot hold a key, so it comes back as `{ __key, __value }`.
 */
export const getRealtimeItem = (snapshot: DataSnapshot) => {
  const value = snapshot.val();
  if (value !== null && typeof value === "object") {
    return { ...value, __key: snapshot.key };
  }
  return { __key: snapshot.key, __value: value };
};

/** The children of a list query, in the query's order, each mapped by `getRealtimeItem`. `null` when there are none. */
export const getOrderedResultRealtime = (snapshot: DataSnapshot) => {
  const res: ReturnType<typeof getRealtimeItem>[] = [];
  snapshot.forEach((child) => {
    res.push(getRealtimeItem(child));
  });
  return res.length > 0 ? res : null;
};
