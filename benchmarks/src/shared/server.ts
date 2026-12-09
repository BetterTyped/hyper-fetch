/**
 * Local HTTP + GraphQL server for the benches. It runs in its own process, so its work never shares the event loop
 * with the library being measured.
 *
 *   tsx src/shared/server.ts [port] [staticDir]
 *
 * Prints `READY <port>` once it listens. `GET /__hits` returns how many requests reached it since `POST /__reset`.
 */
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";

import { route } from "./fixtures";

const port = Number(process.argv[2] ?? 0);
const staticDir = process.argv[3];

const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
};

/** Bodies are cached per request, so the server answers in microseconds and never becomes the bottleneck */
const cache = new Map<string, string>();
let hits = 0;

const server = createServer((req, res) => {
  const url = req.url ?? "/";
  const method = req.method ?? "GET";

  if (url === "/__hits") {
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ hits }));
    return;
  }
  if (url === "/__reset") {
    hits = 0;
    res.writeHead(200, { "content-type": "application/json" }).end("{}");
    return;
  }
  if (staticDir && url.startsWith("/static/")) {
    const file = normalize(join(staticDir, url.slice("/static/".length).split("?")[0]));
    if (!file.startsWith(staticDir) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" });
    createReadStream(file).pipe(res);
    return;
  }

  const chunks: Buffer[] = [];
  req.on("data", (chunk: Buffer) => chunks.push(chunk));
  req.on("end", () => {
    hits += 1;
    const body = Buffer.concat(chunks).toString();
    const key = `${method} ${url} ${body}`;
    let json = cache.get(key);
    if (!json) {
      json = JSON.stringify(route(method, url, body));
      if (cache.size < 50_000) cache.set(key, json);
    }
    res.writeHead(200, {
      "content-type": "application/json",
      "content-length": Buffer.byteLength(json),
      "access-control-allow-origin": "*",
    });
    res.end(json);
  });
});

server.keepAliveTimeout = 60_000;
server.listen(port, "127.0.0.1", () => {
  const address = server.address();
  const actual = typeof address === "object" && address ? address.port : port;
  process.stdout.write(`READY ${actual}\n`);
});
