import { createServer } from "node:http";
import type { ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/** Answers one request itself, for error responses, dropped connections or content that changes between requests */
export type FileHandler = (response: ServerResponse) => void;

/**
 * Serves fixed files over HTTP on a free local port, the way jsDelivr and GitHub serve the registry and the documents.
 * Paths without a file answer 404. `requests` records every path asked for.
 */
export const createFileServer = () => {
  let files: Record<string, string | FileHandler> = {};
  const requests: string[] = [];

  const server = createServer((request, response) => {
    const pathname = new URL(request.url ?? "/", "http://localhost").pathname;
    requests.push(pathname);
    const body = files[pathname];
    if (body === undefined) {
      response.writeHead(404, { "Content-Type": "text/plain" }).end("Not found");
      return;
    }
    if (typeof body === "function") {
      body(response);
      return;
    }
    response.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" }).end(body);
  });

  return {
    requests,
    /** Replaces the served files, keyed by path such as `/registry/index.json` */
    setFiles: (next: Record<string, string | FileHandler>) => {
      files = next;
      requests.length = 0;
    },
    start: () =>
      new Promise<string>((resolve) => {
        server.listen(0, "127.0.0.1", () => {
          resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
        });
      }),
    stop: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
};
