import { describeServer, readRecordApis, readTrailbase } from "codegen/readers/trailbase/trailbase.reader";
import * as http from "node:http";
import type { AddressInfo } from "node:net";

const schema = { type: "object", properties: { id: { type: "integer" } }, required: ["id"] };

describe("Codegen [ TrailBase reader ]", () => {
  let server: http.Server;
  let url: string;
  let answer: { status: number; body: string };
  let requests: http.IncomingMessage[];

  beforeAll(async () => {
    server = http.createServer((request, response) => {
      requests.push(request);
      response.writeHead(answer.status, { "content-type": "application/json" });
      response.end(answer.body);
    });
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", resolve);
    });
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  beforeEach(() => {
    answer = { status: 200, body: JSON.stringify(schema) };
    requests = [];
  });

  afterAll(() => {
    server.close();
  });

  it.each([
    ["http://user:secret@localhost:4000/", "http://localhost:4000"],
    ["https://trail.example.com/base", "https://trail.example.com/base"],
    ["not a url", "the server"],
  ])("should describe %s without credentials", (input, expected) => {
    expect(describeServer(input)).toBe(expected);
  });

  describe("when the config is read", () => {
    it("should list the record APIs with whether they enable subscriptions", () => {
      const config = `record_apis: [{ name: "a" enable_subscriptions: true }, { name: "b" enable_subscriptions: false }]
        record_apis { table_name: "no-name" }`;

      expect(readRecordApis(config, "config.textproto")).toStrictEqual([
        { name: "a", live: true },
        { name: "b", live: false },
      ]);
    });

    it("should name the config it cannot parse", () => {
      expect(() => readRecordApis(`record_apis {`, "traildepot/config.textproto")).toThrow(
        'Cannot parse traildepot/config.textproto: Expected "}" before the end of the file',
      );
    });

    it("should fail when the config lists no record APIs", async () => {
      await expect(readTrailbase({ url, config: `server {}`, configPath: "config.textproto" })).rejects.toThrow(
        "config.textproto lists no record APIs. Add them to its record_apis.",
      );
    });
  });

  describe("when the server is asked", () => {
    it("should read every schema in Select and Insert mode, with the headers", async () => {
      const { model } = await readTrailbase({
        url: `${url}/`,
        config: `record_apis { name: "todos" }`,
        configPath: "config.textproto",
        headers: { Authorization: "Bearer token" },
      });

      expect(requests.map((request) => request.url).toSorted()).toStrictEqual([
        "/api/records/v1/todos/schema?mode=Insert",
        "/api/records/v1/todos/schema?mode=Select",
      ]);
      expect(requests.map((request) => request.headers.authorization)).toStrictEqual(["Bearer token", "Bearer token"]);
      expect(model.tables).toStrictEqual([
        {
          name: "todos",
          kind: "table",
          live: false,
          columns: [{ name: "id", type: { kind: "number" }, nullable: false, hasDefault: false, readOnly: false }],
        },
      ]);
    });

    it("should fail with the status and the server's message", async () => {
      answer = { status: 500, body: JSON.stringify({ message: "database is locked" }) };

      await expect(
        readTrailbase({ url, config: `record_apis { name: "todos" }`, configPath: "config.textproto" }),
      ).rejects.toThrow(`Cannot read the schema of record API "todos" from ${url}: status 500, database is locked.`);
    });

    it("should fail with what to check when the connection is refused", async () => {
      const closed = http.createServer();
      await new Promise<void>((resolve) => {
        closed.listen(0, "127.0.0.1", resolve);
      });
      const closedUrl = `http://127.0.0.1:${(closed.address() as AddressInfo).port}`;
      await new Promise<void>((resolve) => {
        closed.close(() => resolve());
      });

      await expect(
        readTrailbase({ url: closedUrl, config: `record_apis { name: "todos" }`, configPath: "config.textproto" }),
      ).rejects.toThrow(
        `Cannot read the record APIs of ${closedUrl}: the connection was refused. Is the server running?`,
      );
    });
  });
});
