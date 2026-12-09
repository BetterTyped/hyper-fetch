import type { LoggerArgs } from "managers";
import { LoggerManager } from "managers";

import { createControlledClient, flushPromises } from "../../../utils/controlled-adapter.utils";

/**
 * The entries of the logs are built only in the debug mode. The mode can be turned on at any moment - also while a
 * request is in flight - and every log from that moment on is written.
 */
describe("Logger [ Request ]", () => {
  const setup = () => {
    const { client, calls } = createControlledClient();
    const logs: LoggerArgs[] = [];
    client.setLogger(() => new LoggerManager({ logger: (log) => logs.push(log), level: "debug" }));
    const request = client.createRequest<{ response: { id: number } }>()({ endpoint: "/users" });
    const titles = () => logs.map((log) => `${log.module}: ${log.title}`);

    return { client, calls, request, logs, titles };
  };

  /** Everything logged once the adapter has the answer of a successful request */
  const responseLogs = [
    "Adapter: Response success",
    "Cache: Processing cache response",
    "Cache: Saving response to cache storage",
    "Cache: Emitting cache response",
    "Dispatcher: Dispatcher processing response",
    "Dispatcher: Deleting request",
    "Dispatcher: Successful response, removing request from queue.",
  ];

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("When the debug mode is on before the request", () => {
    it("should log every step of a successful request in order", async () => {
      const { client, calls, request, titles } = setup();
      client.setDebug(true);

      const sent = request.send();
      await flushPromises();
      expect(titles()).toStrictEqual([
        "Dispatcher: Adding request to queue",
        "Dispatcher: Performing request",
        "Adapter: Running middleware callbacks",
        "Adapter: Mounted adapter bindings",
        "Adapter: Request about to be sent",
        "Adapter: Request start",
      ]);

      await calls[0].succeed({ id: 1 });
      await sent;
      expect(titles().slice(6)).toStrictEqual(responseLogs);
    });

    it("should log the request, its id and the response", async () => {
      const { client, calls, request, logs } = setup();
      client.setDebug(true);

      const sent = request.send();
      await flushPromises();
      await calls[0].succeed({ id: 1 });
      const response = await sent;

      const { requestId, request: sentRequest } = calls[0];
      const find = (title: string) => logs.find((log) => log.title === title);
      expect(find("Performing request")).toStrictEqual({
        title: "Performing request",
        type: "system",
        level: "debug",
        module: "Dispatcher",
        extra: { request: sentRequest, requestId },
      });
      expect(find("Request start")).toStrictEqual({
        title: "Request start",
        type: "request",
        level: "info",
        module: "Adapter",
        extra: { request: sentRequest, requestId },
      });
      expect(find("Response success")).toStrictEqual({
        title: "Response success",
        type: "response",
        level: "info",
        module: "Adapter",
        extra: { request: sentRequest, requestId, response: expect.objectContaining({ data: response.data }) },
      });
      expect(find("Deleting request")?.extra).toStrictEqual({
        queryKey: request.queryKey,
        requestId,
        abortKey: request.abortKey,
      });
    });
  });

  describe("When the debug mode is turned on while the request is in flight", () => {
    it("should log every step which follows", async () => {
      const { client, calls, request, titles } = setup();

      const sent = request.send();
      await flushPromises();
      expect(titles()).toStrictEqual([]);

      client.setDebug(true);
      await calls[0].succeed({ id: 1 });
      await sent;

      expect(titles()).toStrictEqual(responseLogs);
    });
  });

  describe("When the debug mode is turned off while the request is in flight", () => {
    it("should not log the steps which follow", async () => {
      const { client, calls, request, titles } = setup();
      client.setDebug(true);

      const sent = request.send();
      await flushPromises();
      client.setDebug(false);
      await calls[0].succeed({ id: 1 });
      await sent;

      expect(titles()).toHaveLength(6);
    });
  });

  describe("When the debug mode is off", () => {
    it("should log nothing for a successful request", async () => {
      const { calls, request, titles } = setup();

      const sent = request.send();
      await flushPromises();
      await calls[0].succeed({ id: 1 });
      await sent;

      expect(titles()).toStrictEqual([]);
    });
  });
});
