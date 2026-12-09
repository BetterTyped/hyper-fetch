import { Client } from "@hyper-fetch/core";
import type { InternalAxiosRequestConfig } from "axios";
import axios from "axios";
import http from "http";
import type { AddressInfo } from "net";

import { AxiosAdapter } from "../../../src/adapter/adapter";

type ExchangeType = { res: http.ServerResponse; body: string };

/** A real HTTP server that answers only when the test tells it to */
const createGatedServer = () => {
  const pending: ExchangeType[] = [];
  const waiters: ((exchange: ExchangeType) => void)[] = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk: string) => {
      body += chunk;
    });
    req.on("end", () => {
      const exchange: ExchangeType = { res, body };
      const waiter = waiters.shift();
      if (waiter) {
        waiter(exchange);
      } else {
        pending.push(exchange);
      }
    });
  });

  return {
    start: () =>
      new Promise<string>((resolve) => {
        server.listen(0, "127.0.0.1", () => {
          resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
        });
      }),
    stop: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
    next: () =>
      new Promise<ExchangeType>((resolve) => {
        const exchange = pending.shift();
        if (exchange) {
          resolve(exchange);
        } else {
          waiters.push(resolve);
        }
      }),
    reset: () => {
      pending.length = 0;
      waiters.length = 0;
    },
  };
};

const write = (res: http.ServerResponse, chunk: string) =>
  new Promise<void>((resolve) => {
    res.write(chunk, () => resolve());
  });

/**
 * Progress callbacks make axios follow every chunk of a transfer, so the adapter gives them to axios only for the
 * requests whose progress is listened for.
 */
describe("Axios Adapter [ Progress ]", () => {
  const server = createGatedServer();
  let baseUrl = "";
  let configs: InternalAxiosRequestConfig[] = [];
  let interceptorId = 0;

  const setup = () => {
    const client = new Client({ url: baseUrl }).setAdapter(AxiosAdapter);
    const request = client.createRequest<{ response: string; payload: { text: string } }>()({
      endpoint: "/progress",
      method: "POST",
    });
    return { client, request };
  };

  /** Answers the request with a body and gives back the options axios got for it */
  const respond = async () => {
    const exchange = await server.next();
    exchange.res.writeHead(200, { "Content-Type": "text/plain", "Content-Length": "10" });
    exchange.res.end("1234567890");
    return exchange;
  };

  beforeAll(async () => {
    baseUrl = await server.start();
  });

  beforeEach(() => {
    configs = [];
    interceptorId = axios.interceptors.request.use((config) => {
      configs.push(config);
      return config;
    });
  });

  afterEach(() => {
    axios.interceptors.request.eject(interceptorId);
    server.reset();
  });

  afterAll(async () => {
    await server.stop();
  });

  describe("when nothing listens for the progress", () => {
    it("should not give progress callbacks to axios", async () => {
      const { request } = setup();

      const sent = request.send({ payload: { text: "hello" } });
      await respond();
      const response = await sent;

      expect(response.data).toBe(1_234_567_890);
      expect(configs).toHaveLength(1);
      expect(configs[0].onUploadProgress).toBeUndefined();
      expect(configs[0].onDownloadProgress).toBeUndefined();
    });

    it("should still announce the start of the request and the response to the plugins and events", async () => {
      const { client, request } = setup();
      const order: string[] = [];
      client.requestManager.events.onRequestStart(() => order.push("request start"));
      client.requestManager.events.onResponse(() => order.push("response"));

      const sent = request.send({ payload: { text: "hello" } });
      await respond();
      await sent;

      expect(order).toStrictEqual(["request start", "response"]);
      expect(configs[0].onDownloadProgress).toBeUndefined();
    });
  });

  describe("when the upload progress is listened for", () => {
    it("should report the upload up to the full size of the payload", async () => {
      const { request } = setup();
      const uploads: { loaded: number; total: number }[] = [];

      const sent = request.send({
        payload: { text: "x".repeat(2000) },
        onUploadProgress: ({ loaded, total }) => uploads.push({ loaded, total }),
      });
      const exchange = await respond();
      await sent;

      expect(exchange.body.length).toBeGreaterThan(2000);
      expect(configs[0].onUploadProgress).toBeTypeOf("function");
      expect(uploads.at(-1)?.loaded).toBe(uploads.at(-1)?.total);
    });

    it("should follow the download too, which is how the end of the upload is learned", async () => {
      const { request } = setup();

      const sent = request.send({ payload: { text: "hello" }, onUploadProgress: () => {} });
      await respond();
      await sent;

      expect(configs[0].onDownloadProgress).toBeTypeOf("function");
    });

    it("should follow the upload for a hook of the request", async () => {
      const { request } = setup();
      const hook = vi.fn();
      request.$hooks.onUploadProgress(hook);

      const sent = request.send({ payload: { text: "hello" } });
      await respond();
      await sent;

      expect(configs[0].onUploadProgress).toBeTypeOf("function");
      expect(hook).toHaveBeenCalled();
    });

    it("should follow the upload for a listener of the queue", async () => {
      const { client, request } = setup();
      const listener = vi.fn();
      client.requestManager.events.onUploadProgressByQueue(request.queryKey, listener);

      const sent = request.send({ payload: { text: "hello" } });
      await respond();
      await sent;

      expect(configs[0].onUploadProgress).toBeTypeOf("function");
      expect(listener).toHaveBeenCalled();
    });
  });

  describe("when the download progress is listened for", () => {
    it("should report the download and leave the upload alone", async () => {
      const { request } = setup();
      const downloads: { loaded: number; total: number }[] = [];

      const sent = request.send({
        payload: { text: "hello" },
        onDownloadProgress: ({ loaded, total }) => downloads.push({ loaded, total }),
      });
      await respond();
      await sent;

      expect(configs[0].onDownloadProgress).toBeTypeOf("function");
      expect(configs[0].onUploadProgress).toBeUndefined();
      expect(downloads.at(-1)).toStrictEqual({ loaded: 10, total: 10 });
    });

    it("should follow the download for a listener of every request", async () => {
      const { client, request } = setup();
      const listener = vi.fn();
      client.requestManager.events.onDownloadProgress(listener);

      const sent = request.send({ payload: { text: "hello" } });
      await respond();
      await sent;

      expect(configs[0].onDownloadProgress).toBeTypeOf("function");
      expect(listener).toHaveBeenCalled();
    });
  });

  /** Axios was not asked to follow the transfer, so its size is unknown: the last event still tells it is done */
  describe("when a listener is added while the request runs", () => {
    it("should end the download it did not follow as complete", async () => {
      const { client, request } = setup();
      const downloads: { loaded: number; total: number; progress: number }[] = [];

      // The adapter has chosen what axios follows by the time the request starts
      client.requestManager.events.onRequestStart(() => {
        client.requestManager.events.onDownloadProgress(({ loaded, total, progress }) =>
          downloads.push({ loaded, total, progress }),
        );
      });
      const sent = request.send({ payload: { text: "hello" } });
      await respond();
      await sent;

      expect(configs[0].onDownloadProgress).toBeUndefined();
      expect(downloads.at(-1)).toStrictEqual({ loaded: 1, total: 1, progress: 100 });
    });

    it("should end the upload it did not follow as complete", async () => {
      const { client, request } = setup();
      const uploads: { loaded: number; total: number; progress: number }[] = [];

      // The adapter has chosen what axios follows by the time the request starts
      client.requestManager.events.onRequestStart(() => {
        client.requestManager.events.onUploadProgress(({ loaded, total, progress }) =>
          uploads.push({ loaded, total, progress }),
        );
      });
      const sent = request.send({ payload: { text: "hello" } });
      await respond();
      await sent;

      expect(configs[0].onUploadProgress).toBeUndefined();
      expect(uploads.at(-1)).toStrictEqual({ loaded: 1, total: 1, progress: 100 });
    });
  });

  describe("when the response start is listened for", () => {
    it("should announce it with the first piece of the body, before the response ends", async () => {
      const { request } = setup();
      let started = () => {};
      const responseStart = new Promise<void>((resolve) => {
        started = resolve;
      });
      const onResponse = vi.fn();

      const sent = request.send({
        payload: { text: "hello" },
        onResponseStart: () => started(),
        onResponse,
      });
      const exchange = await server.next();
      exchange.res.writeHead(200, { "Content-Type": "text/plain", "Content-Length": "10" });
      await write(exchange.res, "12345");
      await responseStart;

      expect(onResponse).not.toHaveBeenCalled();
      expect(configs[0].onDownloadProgress).toBeTypeOf("function");
      expect(configs[0].onUploadProgress).toBeUndefined();

      exchange.res.end("67890");
      const response = await sent;

      expect(response.data).toBe(1_234_567_890);
    });
  });

  describe("when every event of the client is observed", () => {
    it("should follow the upload and the download", async () => {
      const { client, request } = setup();
      const events: string[] = [];
      client.requestManager.emitter.onEmit((event) => events.push(event));

      const sent = request.send({ payload: { text: "hello" } });
      await respond();
      await sent;

      expect(configs[0].onUploadProgress).toBeTypeOf("function");
      expect(configs[0].onDownloadProgress).toBeTypeOf("function");
      expect(events.some((event) => event.includes("response-progress"))).toBe(true);
    });
  });
});
