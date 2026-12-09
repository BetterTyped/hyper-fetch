import { createHttpMockingServer } from "@hyper-fetch/testing";
import { getAdapterHeaders, getAdapterPayload, getErrorMessage } from "adapter";
import { createClient } from "client";
import { parseResponse, parseErrorResponse, handleResponse, getResponseHeaders } from "http-adapter";

const { resetMocks, startServer, stopServer } = createHttpMockingServer();

describe("Adapter [ Utils ]", () => {
  beforeAll(() => {
    startServer();
  });

  beforeEach(() => {
    resetMocks();
  });

  afterAll(() => {
    stopServer();
  });

  describe("When using getAdapterHeaders util", () => {
    it("should allow to stringify payload", async () => {
      const request = createClient({ url: "" }).createRequest<{ response: any; payload: FormData }>()({
        endpoint: "shared-base-endpoint",
      });

      expect(() => getAdapterHeaders(request)).not.toThrow();
    });
  });

  describe("When using getAdapterPayload util", () => {
    it("should not create a body without a payload", () => {
      expect(getAdapterPayload(undefined)).toBeUndefined();
    });
    it.each([
      [0, "0"],
      [false, "false"],
      ["", '""'],
    ])("should create a body for the %j payload", (payload, body) => {
      expect(getAdapterPayload(payload)).toBe(body);
    });
    it("should allow to stringify payload", async () => {
      const data = { data: [] };

      expect(() => getAdapterPayload(data)).not.toThrow();
    });
  });

  describe("When the payload and headers are plain data", () => {
    /**
     * Node defines these globals lazily: the first read of `FormData` or `Headers` loads its bundled undici, which
     * takes about 20 ms. Plain objects, arrays and primitives can never be one of them, so the first request of a
     * process with such a payload must not pay for it.
     */
    const lazyGlobals = ["FormData", "Headers", "ReadableStream"] as const;
    const reads: string[] = [];
    const descriptors = new Map<string, PropertyDescriptor | undefined>();

    beforeEach(() => {
      reads.length = 0;
      lazyGlobals.forEach((name) => {
        const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
        const value: unknown = descriptor?.get ? descriptor.get.call(globalThis) : descriptor?.value;
        descriptors.set(name, descriptor);
        Object.defineProperty(globalThis, name, {
          configurable: true,
          get: () => {
            reads.push(name);
            return value;
          },
        });
      });
    });

    afterEach(() => {
      descriptors.forEach((descriptor, name) => {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      });
    });

    it.each([
      ["object", { title: "x", tags: ["a"] }],
      ["object without a prototype", Object.assign(Object.create(null), { title: "x" })],
      ["array", [{ id: 1 }]],
      ["string", "text"],
      ["number", 1],
      ["null", null],
    ])("should not read the lazy globals for a %s payload", (_, payload) => {
      const request = createClient({ url: "" })
        .createRequest<{ response: unknown; payload: unknown }>()({ endpoint: "/issues/:id", method: "PATCH" })
        .setPayload(payload)
        .setHeaders({ Authorization: "Bearer token" });

      getAdapterHeaders(request);
      getAdapterPayload(payload);

      expect(reads).toStrictEqual([]);
    });

    it("should not read the lazy globals for headers given as pairs", () => {
      const request = createClient({ url: "" })
        .createRequest<{ response: unknown; payload: { title: string } }>()({ endpoint: "/issues", method: "POST" })
        .setPayload({ title: "x" })
        .setHeaders([["Authorization", "Bearer token"]]);

      expect(getAdapterHeaders(request)).toStrictEqual({
        "Content-Type": "application/json",
        Authorization: "Bearer token",
      });
      expect(reads).toStrictEqual([]);
    });

    it("should keep the JSON content type and body for plain payloads", () => {
      const payload = { title: "x" };
      const request = createClient({ url: "" })
        .createRequest<{ response: unknown; payload: { title: string } }>()({ endpoint: "/issues", method: "POST" })
        .setPayload(payload);

      expect(getAdapterHeaders(request)).toStrictEqual({ "Content-Type": "application/json" });
      expect(getAdapterPayload(payload)).toBe('{"title":"x"}');
    });

    it("should still send a FormData payload as it is", () => {
      const payload = new FormData();
      const request = createClient({ url: "" })
        .createRequest<{ response: unknown; payload: FormData }>()({ endpoint: "/files", method: "POST" })
        .setPayload(payload);

      expect(getAdapterHeaders(request)).toStrictEqual({});
      expect(getAdapterPayload(payload)).toBe(payload);
    });
  });

  describe("When getErrorMessage util get triggered", () => {
    it("should return abort error", async () => {
      const error = getErrorMessage("abort");
      expect(error.message).toBe("Request aborted");
    });
    it("should return timeout error", async () => {
      const error = getErrorMessage("timeout");
      expect(error.message).toBe("Request timeout");
    });
    it("should return unexpected error", async () => {
      const error = getErrorMessage();
      expect(error.message).toBe("Unexpected error");
      const error2 = getErrorMessage("unexpected");
      expect(error2.message).toBe("Unexpected error");
    });
    it("should return deleted error", async () => {
      const error = getErrorMessage("deleted");
      expect(error.message).toBe("Request deleted");
    });
    it("should return processing error", async () => {
      const error = getErrorMessage("processing");
      expect(error.message).toBe("Request processing error");
    });
  });

  describe("When getResponseHeaders util get triggered", () => {
    it("should return headers", async () => {
      const headersString = "Content-Type: application/json\nAuthorization: Bearer token";
      const headers = getResponseHeaders(headersString);
      expect(headers).toEqual({
        "Content-Type": "application/json",
        Authorization: "Bearer token",
      });
    });

    it("should return empty headers", async () => {
      const headersString = "";
      const headers = getResponseHeaders(headersString);
      expect(headers).toEqual({});
    });

    it("should handle header values containing colons", async () => {
      const headersString = "Content-Type: application/json\nData: key: value: with: colons";
      const headers = getResponseHeaders(headersString);
      expect(headers).toEqual({
        "Content-Type": "application/json",
        Data: "key: value: with: colons",
      });
    });

    it("should ignore malformed header lines", async () => {
      const headersString =
        "Content-Type: application/json\nmalformed-line-without-separator\nAuthorization: Bearer token";
      const headers = getResponseHeaders(headersString);
      expect(headers).toEqual({
        "Content-Type": "application/json",
        Authorization: "Bearer token",
        "malformed-line-without-separator": "",
      });
    });
  });

  describe("When parseResponse util get triggered", () => {
    it("should return parsed response json", async () => {
      const response = { something: 123 };
      const parsed = parseResponse(JSON.stringify(response));
      expect(parsed).toEqual(response);
    });
    it("should return invalid original on parsing error", async () => {
      const invalidResponse = () => null;
      const parsed = parseResponse(invalidResponse);
      expect(parsed).toBe(invalidResponse);
    });
  });

  describe("When parseErrorResponse util get triggered", () => {
    it("should return parsed error json", async () => {
      const response = { something: 123 };
      const parsed = parseErrorResponse(JSON.stringify(response));
      expect(parsed).toEqual(response);
    });
    it("should return unexpected error when no response is passed", async () => {
      const parsed = parseErrorResponse(null);
      expect(parsed?.message).toBe("Unexpected error");
    });
  });

  describe("When handleResponse util gets triggered", () => {
    it("should return Buffer for arraybuffer response type", () => {
      const chunks = [Buffer.from("Hello"), Buffer.from("World")];
      const result = handleResponse(chunks, "arraybuffer", "utf8");

      expect(Buffer.isBuffer(result)).toBe(true);
      expect(result.toString()).toBe("HelloWorld");
    });

    it("should parse JSON response type", () => {
      const data = { message: "test" };
      const chunks = [Buffer.from(JSON.stringify(data))];
      const result = handleResponse(chunks, "json", "utf8");

      expect(result).toEqual(data);
    });

    it("should return string for default response type", () => {
      const chunks = [Buffer.from("Hello"), Buffer.from("World")];
      const result = handleResponse(chunks, "text", "utf8");

      expect(typeof result).toBe("string");
      expect(result).toBe("HelloWorld");
    });

    it("should handle empty chunks", () => {
      const chunks: Buffer[] = [];
      const result = handleResponse(chunks, "text", "utf8");

      expect(result).toBe("");
    });

    it("should handle invalid JSON for json response type", () => {
      const chunks = [Buffer.from("invalid json")];
      const result = handleResponse(chunks, "json", "utf8");

      expect(result).toBe("invalid json");
    });
  });
});
