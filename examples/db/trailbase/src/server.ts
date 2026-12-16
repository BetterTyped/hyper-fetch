import type { ClientInstance } from "@hyper-fetch/core";

/**
 * A TrailBase record API in the browser, so the example runs without a server. `serveInBrowser` answers the client's
 * requests with `setMock`, and `subscriptionFetch` streams the changes the way TrailBase does, as a server-sent event
 * stream with a sequence number on each change. It knows the filters this page sends: `$eq`, `$is`, `$and` and `$or`.
 */
type Record = { id: number; title: string; done: number; created: number };
type Change = { Insert: Record } | { Update: Record } | { Delete: Record };

let records: Record[] = [
  { id: 1, title: "Create the todos record API", done: 1, created: 1 },
  { id: 2, title: "Enable subscriptions on it", done: 1, created: 2 },
  { id: 3, title: "Declare the collection", done: 0, created: 3 },
  { id: 4, title: "Ship the live list", done: 0, created: 4 },
];
let nextId = records.length + 1;

const logListeners = new Set<() => void>();
const history: string[] = [];

/** The latest requests and changes, newest first, such as `GET /api/records/v1/todos?filter[...]` */
export const getServerLog = () => [...history];

/** Calls `listener` after each request and change */
export const onServerLog = (listener: () => void) => {
  logListeners.add(listener);
  return () => {
    logListeners.delete(listener);
  };
};
const log = (line: string) => {
  history.unshift(line);
  history.splice(8);
  logListeners.forEach((listener) => listener());
};

/* ------------------------------------------------------------------------------------------------------------------ */
/* The subscription stream                                                                                            */
/* ------------------------------------------------------------------------------------------------------------------ */

type Stream = { write: (text: string) => void; seq: number };
const streams = new Set<Stream>();
let dropNext = false;

/** The next change is lost on its way, as when TrailBase drops events for a slow client. The next one shows the gap. */
export const dropNextEvent = () => {
  dropNext = true;
};

const publish = (change: Change) => {
  streams.forEach((stream) => {
    stream.seq += 1;
    if (!dropNext) {
      stream.write(
        `data: ${JSON.stringify({ ...change, seq: stream.seq })}\n\n`,
      );
    }
  });
  if (dropNext) {
    log("A change event was lost");
  }
  dropNext = false;
};

/** The `fetch` of the socket: answers `GET .../subscribe/*` with an event stream that stays open */
export const subscriptionFetch: typeof fetch = async (input, init) => {
  log(
    `GET ${decodeURIComponent(new URL(String(input)).pathname)}, the subscription`,
  );
  const encoder = new TextEncoder();
  let stream: Stream | undefined;
  const body = new ReadableStream<Uint8Array>({
    start: (controller) => {
      stream = {
        seq: 0,
        write: (text) => controller.enqueue(encoder.encode(text)),
      };
      streams.add(stream);
      controller.enqueue(encoder.encode(": ping\n\n"));
    },
    cancel: () => {
      streams.delete(stream!);
    },
  });
  init?.signal?.addEventListener("abort", () => streams.delete(stream!));
  return new Response(body, {
    headers: { "content-type": "text/event-stream" },
  });
};

/* ------------------------------------------------------------------------------------------------------------------ */
/* The record API                                                                                                     */
/* ------------------------------------------------------------------------------------------------------------------ */

type Filter = { [name: string]: Filter | string };

/** Reads `filter[$and][0][done][$eq]=0` into `{ $and: { 0: { done: { $eq: "0" } } } }` */
const readFilter = (query: URLSearchParams) => {
  const filter: Filter = {};
  query.forEach((value, name) => {
    if (!name.startsWith("filter[")) return;
    const path = [...name.matchAll(/\[([^\]]*)\]/g)].map((match) => match[1]);
    let node = filter;
    path.slice(0, -1).forEach((part) => {
      node[part] ??= {};
      node = node[part] as Filter;
    });
    node[path.at(-1)!] = value;
  });
  return filter;
};

const matches = (record: Record, filter: Filter): boolean =>
  Object.entries(filter).every(([name, node]) => {
    const children = Object.values(node as Filter) as Filter[];
    if (name === "$and")
      return children.every((child) => matches(record, child));
    if (name === "$or") return children.some((child) => matches(record, child));
    const cell = record[name as keyof Record];
    return Object.entries(node as Filter).every(([op, value]) => {
      if (op === "$is") return value === "NULL" ? cell === null : cell !== null;
      if (op === "$eq") return String(cell) === value;
      return true;
    });
  });

const sortBy = (order: string) => (left: Record, right: Record) => {
  for (const column of order.split(",")) {
    const field = column.replace(/^-/, "") as keyof Record;
    const sign = column.startsWith("-") ? -1 : 1;
    if (left[field] !== right[field])
      return (left[field] < right[field] ? -1 : 1) * sign;
  }
  return 0;
};

const answer = (
  method: string,
  endpoint: string,
  query: URLSearchParams,
  payload: unknown,
) => {
  const id = Number(endpoint.split("/").at(-1));
  const record = records.find((item) => item.id === id);

  if (method === "GET" && Number.isNaN(id)) {
    const filter = readFilter(query);
    const listed = records
      .filter((item) => matches(item, filter))
      .sort(sortBy(query.get("order") ?? "id"));
    return {
      data: { records: listed.slice(0, Number(query.get("limit") ?? 50)) },
      status: 200,
    };
  }
  if (method === "GET") {
    return record ? { data: record, status: 200 } : { data: null, status: 404 };
  }
  if (method === "POST") {
    const created: Record = {
      done: 0,
      created: Date.now(),
      ...(payload as Partial<Record>),
      id: nextId++,
    } as Record;
    records = [...records, created];
    publish({ Insert: created });
    // TrailBase answers with the ids, as text, and the change event brings the record
    return { data: { ids: [String(created.id)] }, status: 200 };
  }
  if (!record) {
    return { data: null, status: 404 };
  }
  if (method === "PATCH") {
    const updated = { ...record, ...(payload as Partial<Record>) };
    records = records.map((item) => (item.id === id ? updated : item));
    publish({ Update: updated });
    return { data: null, status: 200 };
  }
  records = records.filter((item) => item.id !== id);
  publish({ Delete: record });
  return { data: "deleted", status: 200 };
};

/** Answers every request of `client` like TrailBase's record API, and logs it as the server receives it */
export const serveInBrowser = (client: ClientInstance) => {
  client.onRequest((request) =>
    request.setMock(
      ({ request: sent }) => {
        const query = new URLSearchParams(
          typeof sent.queryParams === "string" ? sent.queryParams : "",
        );
        log(
          `${sent.method} ${sent.endpoint}${query.size ? `?${decodeURIComponent(query.toString())}` : ""}`,
        );
        return answer(sent.method, sent.endpoint, query, sent.payload);
      },
      // Slow enough to see a write on screen before the server answers
      { responseTime: 500 },
    ),
  );
};

/* ------------------------------------------------------------------------------------------------------------------ */
/* Another client                                                                                                     */
/* ------------------------------------------------------------------------------------------------------------------ */

/** Changes made by another client of the same TrailBase. This page hears of them only through the subscription. */
export const anotherClient = {
  add: () => {
    const title = `Added by another client #${nextId}`;
    answer("POST", "/api/records/v1/todos", new URLSearchParams(), {
      title,
      done: 0,
      created: Date.now(),
    });
    log(`Another client added "${title}"`);
  },
  completeFirstOpen: () => {
    const open = records.find((item) => item.done === 0);
    if (!open) return;
    answer("PATCH", `/api/records/v1/todos/${open.id}`, new URLSearchParams(), {
      done: 1,
    });
    log(`Another client completed "${open.title}"`);
  },
};
