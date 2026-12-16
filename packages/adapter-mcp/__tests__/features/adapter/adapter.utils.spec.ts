import {
  encodeMcpHeaderValue,
  encodeMcpParam,
  getMcpArgumentHeaders,
  getMcpCall,
  getMcpProgress,
} from "../../../src/adapter/adapter.utils";

describe("McpAdapter [ Utils ]", () => {
  describe("when reading the call from an endpoint", () => {
    it.each([
      { endpoint: "tools/get_weather", call: { method: "tools/call", name: "get_weather" } },
      { endpoint: "/tools/a.b-c", call: { method: "tools/call", name: "a.b-c" } },
      { endpoint: "resources/file:///a/b.md", call: { method: "resources/read", uri: "file:///a/b.md" } },
      { endpoint: "/resources/github://repos/x/y", call: { method: "resources/read", uri: "github://repos/x/y" } },
    ])("should read $endpoint", ({ endpoint, call }) => {
      expect(getMcpCall(endpoint)).toStrictEqual(call);
    });

    it.each(["tools/", "/resources/", "prompts/greeting", "", "toolsy/a"])("should reject %j", (endpoint) => {
      expect(getMcpCall(endpoint)).toBeNull();
    });
  });

  describe("when encoding header values", () => {
    it.each([
      { value: "get_weather", encoded: "get_weather" },
      { value: "file:///a b.md", encoded: "file:///a b.md" },
      { value: "Hello, 世界", encoded: "=?base64?SGVsbG8sIOS4lueVjA==?=" },
      { value: " padded", encoded: "=?base64?IHBhZGRlZA==?=" },
      { value: "line\nbreak", encoded: "=?base64?bGluZQpicmVhaw==?=" },
      { value: "=?base64?abc?=", encoded: "=?base64?PT9iYXNlNjQ/YWJjPz0=?=" },
      { value: "", encoded: "=?base64??=" },
    ])("should encode $value as $encoded", ({ value, encoded }) => {
      expect(encodeMcpHeaderValue(value)).toBe(encoded);
    });
  });

  describe("when mapping arguments to headers", () => {
    it("should send strings, numbers and booleans, and skip missing values and other types", () => {
      const headers = getMcpArgumentHeaders(
        { region: "EU", limit: 20, dryRun: false, missing: null, nested: { a: 1 } },
        { region: "Region", limit: "Limit", dryRun: "Dry-Run", missing: "Missing", nested: "Nested", absent: "Absent" },
      );

      expect(headers).toStrictEqual({
        "Mcp-Param-Region": "EU",
        "Mcp-Param-Limit": "20",
        "Mcp-Param-Dry-Run": "false",
      });
    });

    it.each([undefined, "text"])("should send no headers for the payload %j", (payload) => {
      expect(getMcpArgumentHeaders(payload, { region: "Region" })).toStrictEqual({});
    });

    it("should send no headers without a mapping", () => {
      expect(getMcpArgumentHeaders({ region: "EU" })).toStrictEqual({});
    });
  });

  describe("when encoding template params", () => {
    it("should percent-encode everything except the unreserved characters", () => {
      expect(encodeMcpParam("a b/c!'()*~._-")).toBe("a%20b%2Fc%21%27%28%29%2A~._-");
      expect(encodeMcpParam(12)).toBe("12");
    });
  });

  describe("when reading progress", () => {
    it("should read the progress of the call", () => {
      const message = { method: "notifications/progress", params: { progressToken: "1", progress: 2, total: 4 } };

      expect(getMcpProgress(message, "1")).toStrictEqual({ loaded: 2, total: 4 });
    });

    it("should leave the total out when the server doesn't know it", () => {
      const message = { method: "notifications/progress", params: { progressToken: "1", progress: 2 } };

      expect(getMcpProgress(message, "1")).toStrictEqual({ loaded: 2, total: undefined });
    });

    it.each([
      null,
      [],
      { method: "notifications/message", params: {} },
      { method: "notifications/progress" },
      { method: "notifications/progress", params: { progressToken: "2", progress: 1 } },
      { method: "notifications/progress", params: { progressToken: "1", progress: "1" } },
    ])("should ignore %j", (message) => {
      expect(getMcpProgress(message, "1")).toBeNull();
    });
  });
});
