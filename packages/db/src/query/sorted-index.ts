import type { RowKey, SortDirection } from "../collection/collection.types";
import type { CollectionRuntime } from "../db/collection.runtime";
import { compareValues, getFieldCompare } from "../operators/operators.utils";

/** Past this many moved rows, and an eighth of the index, one sort costs less than moving each row on its own */
const RESORT_AT = 64;

/** Where the keys that sort after `key` start in ordered keys: where `key` goes, or the position after it */
export const upperBound = (
  ordered: readonly RowKey[],
  key: RowKey,
  compare: (left: RowKey, right: RowKey) => number,
) => {
  let low = 0;
  let high = ordered.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (compare(ordered[middle], key) <= 0) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
};

/**
 * Every row a collection holds, in one order, shared by the live queries that show the first rows of it. A query walks
 * it from the start and stops once its window is full, so it neither sorts nor holds the rows past its window, and a
 * change moves only the rows whose sort values changed. Each row's sort values are kept as the order placed it, so a
 * changed row is found again by binary search.
 */
export class SortedIndex {
  /** The keys of every row the collection holds, in order */
  keys: RowKey[] = [];
  /** How many live queries read the index */
  users = 0;
  /** The sort value that placed each key: the field's value, or the values of the fields of an order by several */
  private values = new Map<RowKey, unknown>();
  private orders: { field: string; descending: boolean; compare: (left: unknown, right: unknown) => number }[];

  constructor(
    private collection: CollectionRuntime,
    orderBy: readonly { field: string; direction: SortDirection }[],
  ) {
    this.orders = orderBy.map(({ field, direction }) => ({
      field,
      descending: direction === "desc",
      compare: getFieldCompare(collection.config.compare, field),
    }));
    const keys = this.collection.store.keys();
    keys.forEach((key) => this.values.set(key, this.read(key)));
    this.keys = keys.toSorted(this.compare);
  }

  /** Orders two keys of the index by their sort values, then by key */
  compare = (left: RowKey, right: RowKey): number => {
    const leftValue = this.values.get(left);
    const rightValue = this.values.get(right);
    const single = this.orders.length === 1;
    for (let index = 0; index < this.orders.length; index += 1) {
      const { descending, compare } = this.orders[index];
      const result = single
        ? compare(leftValue, rightValue)
        : compare((leftValue as unknown[])[index], (rightValue as unknown[])[index]);
      if (result !== 0) {
        return descending ? -result : result;
      }
    }
    return compareValues(left, right);
  };

  /** Where the keys after a key start, or the start without one */
  positionAfter = (key: RowKey | undefined): number =>
    key === undefined ? 0 : upperBound(this.keys, key, this.compare);

  /**
   * The keys from a position on that `accept` takes, at most `size` of them, and whether the walk reached the end, so
   * that they are every such key from that position on
   */
  collect = (from: number, size: number, accept: (key: RowKey) => boolean) => {
    const keys: RowKey[] = [];
    for (let position = from; position < this.keys.length; position += 1) {
      if (keys.length >= size) {
        return { keys, complete: false };
      }
      if (accept(this.keys[position])) {
        keys.push(this.keys[position]);
      }
    }
    return { keys, complete: true };
  };

  /** Moves the rows whose sort values changed, adds new rows and drops removed ones */
  update = (changed: Iterable<RowKey>) => {
    const moved: RowKey[] = [];
    for (const key of changed) {
      // Most writes change fields the order does not read, and leave the row where it is
      if (!this.values.has(key) || !this.collection.store.get(key) || !this.isPlaced(key)) {
        moved.push(key);
      }
    }
    if (moved.length > RESORT_AT && moved.length * 8 > this.keys.length) {
      moved.forEach((key) => this.place(key));
      this.keys = [...this.values.keys()].toSorted(this.compare);
      return;
    }
    // Every moved row leaves first, found by the values that placed it, while the rest still match their places
    moved.forEach((key) => {
      if (this.values.has(key)) {
        this.keys.splice(upperBound(this.keys, key, this.compare) - 1, 1);
      }
    });
    moved.forEach((key) => {
      if (this.place(key)) {
        // Not among the keys yet, so the keys after it start where it goes
        this.keys.splice(this.positionAfter(key), 0, key);
      }
    });
  };

  /** Stores the sort value of a row, or forgets a removed one. Returns whether the row is there. */
  private place = (key: RowKey): boolean => {
    if (!this.collection.store.get(key)) {
      this.values.delete(key);
      return false;
    }
    this.values.set(key, this.read(key));
    return true;
  };

  /** Whether a row's sort values are the ones that placed it */
  private isPlaced = (key: RowKey): boolean => {
    const placed = this.values.get(key);
    const current = this.read(key);
    if (this.orders.length === 1) {
      return Object.is(placed, current);
    }
    return (placed as unknown[]).every((value, index) => Object.is(value, (current as unknown[])[index]));
  };

  private read = (key: RowKey): unknown => {
    const row = this.collection.store.get(key)!;
    return this.orders.length === 1 ? row[this.orders[0].field] : this.orders.map(({ field }) => row[field]);
  };
}
