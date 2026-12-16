import * as http from "node:http";
import type { AddressInfo } from "node:net";

import recording from "../backend/postgrest.document.json";
import { startDatabase } from "./database";

/** The root document PostgREST 16.8 serves for the `codegen` schema of `fixture.sql` */
export const recordedDocument: unknown = recording;

/** PostgREST serves the document of its first schema, and of another one for this header */
export const postgrestHeaders = { "Accept-Profile": "codegen" };

/** Waits until PostgREST's schema cache has the fixture, which it reloads after `fixture.sql` notifies it */
const waitForSchema = async (url: string) => {
  await vi.waitFor(
    async () => {
      const response = await fetch(url, { headers: postgrestHeaders });
      const document = (await response.json()) as { definitions?: Record<string, unknown> };
      expect(Object.keys(document.definitions ?? {})).toContain("tasks");
    },
    { timeout: 10_000, interval: 100 },
  );
};

/**
 * The PostgREST server the reader specs read: the one `pnpm test:backend` starts in Docker when `POSTGREST_URL` is set,
 * after loading `fixture.sql` into its database, and otherwise a server in the spec's process that serves the document
 * recorded from it, so `vitest run` needs no Docker. `test:backend` checks that the recording still matches the server.
 */
export const startPostgrest = async () => {
  const url = process.env.POSTGREST_URL;
  if (url) {
    const database = await startDatabase();
    await database.close();
    await waitForSchema(url);
    return { url, close: async () => {} };
  }

  const server = http.createServer((request, response) => {
    // The recording is the document of `codegen` only, so another schema gets the answer of one PostgREST does not expose
    if (request.headers["accept-profile"] !== postgrestHeaders["Accept-Profile"]) {
      response.writeHead(406, { "content-type": "application/json" });
      response.end(JSON.stringify({ message: "Invalid schema" }));
      return;
    }
    response.writeHead(200, { "content-type": "application/openapi+json" });
    response.end(JSON.stringify(recordedDocument));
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
