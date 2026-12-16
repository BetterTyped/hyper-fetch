import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as path from "node:path";
import { inject } from "vitest";

import recording from "../trailbase/schemas.json";

/** The folder of the TrailBase depot the specs read, and of the answers recorded from it */
export const trailbaseFixtures = path.resolve(__dirname, "../trailbase");

/** The schema answers TrailBase 0.37.7 gave for the depot in `traildepot`, by path and query */
export const recordedAnswers: Record<string, { status: number; body: unknown }> = recording;

/**
 * The TrailBase server the reader specs read: the one `pnpm test:trailbase` starts in Docker with the depot, and
 * otherwise a server in the spec's process that replays the answers recorded from it, so `vitest run` needs no
 * Docker. `test:trailbase` checks that the recording still matches the server.
 */
export const startTrailbase = async () => {
  const url = inject("trailbaseUrl");
  if (url) {
    return { url, close: async () => {} };
  }

  const server = http.createServer((request, response) => {
    // TrailBase answers 405 for a record API it does not have
    const answer = recordedAnswers[request.url ?? ""] ?? { status: 405, body: null };
    response.writeHead(answer.status, answer.body ? { "content-type": "application/json" } : {});
    response.end(answer.body ? JSON.stringify(answer.body) : undefined);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
};
