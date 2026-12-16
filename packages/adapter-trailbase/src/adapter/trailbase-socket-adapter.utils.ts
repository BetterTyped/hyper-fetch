import type { QueryParamsType } from "@hyper-fetch/core";
import { stringifyQueryParams } from "@hyper-fetch/core";

import type { TrailBaseChangeEvent, TrailBaseErrorEvent } from "./trailbase-socket-adapter.types";

/** Where TrailBase serves its record APIs */
export const recordApiPath = "/api/records/v1";

/**
 * The URL of a subscription. The topic is the name of a record API, `"todos"`, for changes to every record it shows,
 * or the name and a record id, `"todos/12"`, for changes to that record. Query params carry TrailBase's filters, such
 * as `{ "filter[done][$eq]": 0 }`.
 */
export const getSubscriptionUrl = (
  url: string,
  topic: string,
  queryParams: QueryParamsType | string | undefined,
): string => {
  const separator = topic.indexOf("/");
  const api = separator === -1 ? topic : topic.slice(0, separator);
  const record = separator === -1 ? "*" : topic.slice(separator + 1);
  const base = url.endsWith("/") ? url.slice(0, -1) : url;
  const path = `${recordApiPath}/${encodeURIComponent(api)}/subscribe/${encodeURIComponent(record)}`;
  return `${base}${path}${stringifyQueryParams(queryParams)}`;
};

/**
 * Reads the `data` of each event from a `text/event-stream` body fed in chunks of any size. Comments, such as the
 * `: ping` TrailBase sends to keep the stream open, are skipped.
 */
export const createEventStreamDecoder = (onData: (data: string) => void) => {
  let buffer = "";
  let data: string[] = [];
  let afterCarriageReturn = false;

  const readLine = (line: string) => {
    if (line === "") {
      if (data.length > 0) {
        const event = data.join("\n");
        data = [];
        onData(event);
      }
      return;
    }
    const colon = line.indexOf(":");
    if (colon === 0) {
      return;
    }
    const field = colon === -1 ? line : line.slice(0, colon);
    const value = colon === -1 ? "" : line.slice(colon + 1).replace(/^ /, "");
    if (field === "data") {
      data.push(value);
    }
  };

  return {
    feed: (chunk: string) => {
      if (chunk === "") {
        return;
      }
      // A chunk that ends with `\r` ends its line, and a `\n` that starts the next chunk is the rest of that `\r\n`
      const text = afterCarriageReturn && chunk.startsWith("\n") ? chunk.slice(1) : chunk;
      afterCarriageReturn = text.endsWith("\r");
      buffer += text;
      const lines = buffer.split(/\r\n|\r|\n/);
      buffer = lines.pop()!;
      lines.forEach(readLine);
    },
  };
};

export const isErrorEvent = (event: TrailBaseChangeEvent | TrailBaseErrorEvent): event is TrailBaseErrorEvent => {
  return "Error" in event;
};

/** The error of a subscription the server refused or ended, with the topic it was for */
export class TrailBaseSubscriptionError extends Error {
  readonly topic: string;
  /** The HTTP status of a refused subscription, `undefined` for one the server ended with an error event */
  readonly status: number | undefined;

  constructor({ topic, message, status }: { topic: string; message: string; status?: number }) {
    super(`The subscription to "${topic}" failed: ${message}`);
    this.name = "TrailBaseSubscriptionError";
    this.topic = topic;
    this.status = status;
  }
}
