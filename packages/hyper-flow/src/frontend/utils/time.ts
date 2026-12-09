import { format } from "date-fns";

/** A time HyperFlow can show. Snapshots come from apps as data, so a time may be missing or not a number. */
export const isTimestamp = (timestamp: unknown): timestamp is number =>
  typeof timestamp === "number" && Number.isFinite(timestamp);

const formatTimestamp = (timestamp: unknown, pattern: string) =>
  isTimestamp(timestamp) ? format(new Date(timestamp), pattern) : "–";

/** The time of day to the millisecond, `–` when there is no valid time */
export const formatClock = (timestamp: unknown) => formatTimestamp(timestamp, "HH:mm:ss.SSS");

/** The full date and time, `–` when there is no valid time */
export const formatDate = (timestamp: unknown) => formatTimestamp(timestamp, "yyyy-MM-dd HH:mm:ss.SSS");
