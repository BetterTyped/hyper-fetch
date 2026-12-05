/**
 * Replaces the global `fetch` with an in-memory one that answers on the next microtask with the same bodies as the
 * local server. It takes the network out of the measurement, so what is left is the library's own work: building the
 * request, interceptors, parsing, caching and bookkeeping.
 *
 * Import it before the library under test: some clients capture `fetch` when they are created.
 */
import { route } from "./fixtures";

const bodies = new Map<string, string>();
export const stubStats = { calls: 0 };

const stub = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  stubStats.calls += 1;
  const request = input instanceof Request ? input : undefined;
  const url = request ? request.url : String(input);
  const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
  let body: string | undefined;
  if (typeof init?.body === "string") body = init.body;
  else if (request && method !== "GET") body = await request.text();
  else if (init?.body) body = await new Response(init.body).text();

  const key = `${method} ${url} ${body ?? ""}`;
  let json = bodies.get(key);
  if (!json) {
    json = JSON.stringify(route(method, url, body));
    bodies.set(key, json);
  }
  return new Response(json, { status: 200, headers: { "content-type": "application/json" } });
};

export const installStubFetch = () => {
  globalThis.fetch = stub as typeof fetch;
};
