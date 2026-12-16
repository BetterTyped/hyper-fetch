import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as path from "node:path";
import { inject } from "vitest";

import records from "../trailbase/records.json";
import recording from "../trailbase/schemas.json";

/** The folder of the TrailBase depot the specs read, and of the answers recorded from it */
export const trailbaseFixtures = path.resolve(__dirname, "../trailbase");

/** The schema answers TrailBase 0.37.7 gave for the depot in `traildepot`, by path and query */
export const recordedAnswers: Record<string, { status: number; body: unknown }> = recording;

/** The `kitchen` records TrailBase 0.37.7 lists, in id order, once the specs created `createdRecords` */
export const recordedRecords: Record<string, unknown>[] = records;

/** The records the specs create in `kitchen`: every column set, the required ones alone, and a number in `ANY` */
export const createdRecords = [
  {
    id: 1,
    title: "Full",
    body: "Body",
    score: 1.5,
    count: 2,
    flag: 1,
    data: "AQI=",
    meta: '{"a":[1,null]}',
    anything: "text",
  },
  { id: 2, title: "Minimal" },
  { id: 3, title: "Any number", anything: 3.5 },
];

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
    // The records the specs create, and the list TrailBase answers with once they are created
    if (request.url === "/api/records/v1/kitchen" && request.method === "POST") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ ids: [] }));
      return;
    }
    if (request.url === "/api/records/v1/kitchen?order=id") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ cursor: "recorded", records: recordedRecords }));
      return;
    }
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
