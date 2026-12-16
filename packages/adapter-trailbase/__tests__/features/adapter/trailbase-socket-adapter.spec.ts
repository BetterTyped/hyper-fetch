import { Socket } from "@hyper-fetch/sockets";

import type { TrailBaseChangeEvent, TrailBaseSocketAdapterOptionsType } from "../../../src";
import { TrailBaseSocketAdapter, TrailBaseSubscriptionError } from "../../../src";
import { createControlledFetch, flushPromises } from "../../utils/controlled-fetch";

type Todo = { id: number; title: string };

const url = "http://localhost:4000";

describe("TrailBaseSocketAdapter", () => {
  let server = createControlledFetch();

  const setup = ({
    adapterOptions,
    reconnectTime = 100,
  }: { adapterOptions?: TrailBaseSocketAdapterOptionsType; reconnectTime?: number } = {}) => {
    const socket = new Socket({
      url,
      adapter: TrailBaseSocketAdapter(),
      adapterOptions: { fetch: server.fetch, ...adapterOptions },
      reconnectTime,
      // No jitter, so the spec knows when the socket reconnects
      reconnectDelay: () => reconnectTime,
    });
    const errors: Error[] = [];
    socket.events.onError(({ error }) => {
      errors.push(error as Error);
    });
    const onTodo = socket.createListener<TrailBaseChangeEvent<Todo>>()({ topic: "todos" });
    return { socket, errors, onTodo };
  };

  let context = setup();

  const advance = async (ms: number) => {
    vi.advanceTimersByTime(ms);
    await flushPromises();
  };

  beforeEach(async () => {
    vi.useFakeTimers();
    server = createControlledFetch();
    context = setup();
    await flushPromises();
  });

  afterEach(async () => {
    await context.socket.destroy();
    vi.useRealTimers();
  });

  describe("when subscribing", () => {
    it("should request the record API's subscription stream and start when the server opens it", async () => {
      const onStart = vi.fn();
      context.onTodo.listen(vi.fn(), { onStart });
      await flushPromises();

      expect(server.calls).toHaveLength(1);
      expect(server.last().url).toBe(`${url}/api/records/v1/todos/subscribe/*`);
      expect(server.last().headers).toStrictEqual({ accept: "text/event-stream" });
      expect(onStart).not.toHaveBeenCalled();

      server.last().open();
      await flushPromises();
      expect(onStart).toHaveBeenCalledExactlyOnceWith({ topic: "todos" });
    });

    it("should subscribe to one record, with filters as query params", async () => {
      context.socket.createListener<TrailBaseChangeEvent<Todo>>()({ topic: "todos/12" }).listen(vi.fn());
      context.socket
        .createListener<TrailBaseChangeEvent<Todo>>()({ topic: "todos", queryParams: { "filter[done][$eq]": 0 } })
        .listen(vi.fn());
      await flushPromises();

      expect(server.calls.map((call) => call.url)).toStrictEqual([
        `${url}/api/records/v1/todos/subscribe/12`,
        `${url}/api/records/v1/todos/subscribe/*?filter%5Bdone%5D%5B%24eq%5D=0`,
      ]);
    });

    it("should send the headers and fetch options of the adapter options", async () => {
      await context.socket.destroy();
      context = setup({
        adapterOptions: { headers: { authorization: "Bearer token" }, fetchOptions: { credentials: "include" } },
      });
      context.onTodo.listen(vi.fn());
      await flushPromises();

      expect(server.last().headers).toStrictEqual({ accept: "text/event-stream", authorization: "Bearer token" });
      expect(server.last().init).toMatchObject({ method: "GET", credentials: "include" });
    });

    it("should share one stream between listeners of the same topic and query params", async () => {
      const first = vi.fn();
      const second = vi.fn();
      const onStart = vi.fn();
      context.onTodo.listen(first);
      await flushPromises();
      server.last().open();
      await flushPromises();
      context.onTodo.listen(second, { onStart });
      await flushPromises();

      server.last().send({ Insert: { id: 1, title: "One" }, seq: 1 });
      await flushPromises();

      expect(server.calls).toHaveLength(1);
      expect(onStart).toHaveBeenCalledExactlyOnceWith({ topic: "todos" });
      expect(first).toHaveBeenCalledOnce();
      expect(second).toHaveBeenCalledOnce();
    });

    it("should stop the stream when the last listener unsubscribes", async () => {
      const stopFirst = context.onTodo.listen(vi.fn());
      const stopSecond = context.onTodo.listen(vi.fn());
      await flushPromises();
      server.last().open();
      await flushPromises();

      stopFirst();
      expect(server.last().aborted).toBeFalse();
      stopSecond();
      await flushPromises();
      expect(server.last().aborted).toBeTrue();
      expect(context.errors).toStrictEqual([]);
    });

    it("should start the streams on connect when it listened before", async () => {
      await context.socket.destroy();
      context = setup({ adapterOptions: { autoConnect: false } });
      const onStart = vi.fn();
      context.onTodo.listen(vi.fn(), { onStart });
      await flushPromises();
      expect(server.calls).toHaveLength(0);

      await context.socket.connect();
      await flushPromises();
      server.last().open();
      await flushPromises();
      expect(onStart).toHaveBeenCalledOnce();
    });
  });

  describe("when the server sends changes", () => {
    it("should deliver each change with its sequence number", async () => {
      const callback = vi.fn();
      context.onTodo.listen(callback);
      await flushPromises();
      server.last().open();
      server.last().write(": ping\n\n");
      server.last().write("");
      server.last().send({ Insert: { id: 1, title: "One" }, seq: 1 });
      server.last().send({ Update: { id: 1, title: "Changed" }, seq: 2 });
      server.last().send({ Delete: { id: 1, title: "Changed" }, seq: 3 });
      await flushPromises();

      expect(callback.mock.calls.map(([response]) => [response.data, response.extra])).toStrictEqual([
        [{ Insert: { id: 1, title: "One" }, seq: 1 }, { seq: 1 }],
        [{ Update: { id: 1, title: "Changed" }, seq: 2 }, { seq: 2 }],
        [{ Delete: { id: 1, title: "Changed" }, seq: 3 }, { seq: 3 }],
      ]);
    });

    it("should read events split across chunks of any size, with any line ending", async () => {
      const callback = vi.fn();
      context.onTodo.listen(callback);
      await flushPromises();
      server.last().open();
      const text = 'data: {"Insert":{"id":1,"title":"One"},\r\ndata: "seq":1}\r\n\r\ndata: {"Delete":{"id":1},"seq":2}\r\r';
      [...text].forEach((character) => server.last().write(character));
      await flushPromises(200);

      expect(callback.mock.calls.map(([response]) => response.data)).toStrictEqual([
        { Insert: { id: 1, title: "One" }, seq: 1 },
        { Delete: { id: 1 }, seq: 2 },
      ]);
    });

    it("should read a data line without a value as an empty line of the event", async () => {
      const callback = vi.fn();
      context.onTodo.listen(callback);
      await flushPromises();
      server.last().open();
      server.last().write('data: {"Insert":\ndata\ndata: {"id":1},"seq":1}\n\n');
      await flushPromises();

      expect(callback.mock.calls.map(([response]) => response.data)).toStrictEqual([{ Insert: { id: 1 }, seq: 1 }]);
    });

    it("should deliver changes of servers without sequence numbers", async () => {
      const callback = vi.fn();
      context.onTodo.listen(callback);
      await flushPromises();
      server.last().open();
      server.last().send({ Insert: { id: 1, title: "One" } });
      server.last().send({ Insert: { id: 2, title: "Two" } });
      await flushPromises();

      expect(callback.mock.calls.map(([response]) => response.extra)).toStrictEqual([
        { seq: undefined },
        { seq: undefined },
      ]);
      expect(server.calls).toHaveLength(1);
    });

    it("should report a failing listener and keep delivering to the others", async () => {
      const failing = vi.fn(() => {
        throw new Error("listener failed");
      });
      const callback = vi.fn();
      context.onTodo.listen(failing);
      context.onTodo.listen(callback);
      await flushPromises();
      server.last().open();
      server.last().send({ Insert: { id: 1, title: "One" }, seq: 1 });
      server.last().send({ Insert: { id: 2, title: "Two" }, seq: 2 });
      await flushPromises();

      expect(callback).toHaveBeenCalledTimes(2);
      expect(server.calls).toHaveLength(1);
      expect(context.errors.map(({ message }) => message)).toStrictEqual(["listener failed", "listener failed"]);
    });

    it("should report a listener that throws something other than an error", async () => {
      context.onTodo.listen(() => {
        // oxlint-disable-next-line no-throw-literal -- what a listener may throw
        throw "listener failed";
      });
      await flushPromises();
      server.last().open();
      server.last().send({ Insert: { id: 1, title: "One" }, seq: 1 });
      await flushPromises();

      expect(context.errors).toStrictEqual([new Error("listener failed")]);
    });
  });

  describe("when events may be missing", () => {
    const listening = async () => {
      const callback = vi.fn();
      const onEnd = vi.fn();
      const onReconnected = vi.fn();
      context.socket.events.onConnected(onReconnected);
      context.onTodo.listen(callback, { onEnd });
      await flushPromises();
      server.last().open();
      server.last().send({ Insert: { id: 1, title: "One" }, seq: 1 });
      await flushPromises();
      return { callback, onEnd, onReconnected };
    };

    const expectReconnected = async ({ callback, onEnd, onReconnected }: Awaited<ReturnType<typeof listening>>) => {
      const lost = server.calls[0];
      expect(lost.aborted || lost.responded).toBeTrue();
      expect(server.active().filter((call) => call !== lost)).toHaveLength(0);
      await advance(100);
      expect(server.calls).toHaveLength(2);
      expect(onReconnected).toHaveBeenCalledOnce();
      server.last().open();
      server.last().send({ Insert: { id: 2, title: "Two" }, seq: 1 });
      await flushPromises();
      expect(callback.mock.calls.map(([response]) => response.data)).toStrictEqual([
        { Insert: { id: 1, title: "One" }, seq: 1 },
        { Insert: { id: 2, title: "Two" }, seq: 1 },
      ]);
      expect(onEnd).not.toHaveBeenCalled();
    };

    it("should reconnect on a gap in the sequence numbers, without delivering past it", async () => {
      const listener = await listening();
      server.last().send({ Insert: { id: 3, title: "Three" }, seq: 3 });
      await flushPromises();

      expect(server.calls[0].aborted).toBeTrue();
      expect(context.errors.map(({ message }) => message)).toStrictEqual([
        'The subscription to "todos" failed: missed events 2 to 2',
      ]);
      await expectReconnected(listener);
    });

    it("should deliver nothing past a gap, also in the same chunk", async () => {
      const callback = vi.fn();
      context.onTodo.listen(callback);
      await flushPromises();
      server.last().open();
      server.last().write(
        [{ Insert: { id: 1 }, seq: 1 }, { Insert: { id: 3 }, seq: 3 }, { Insert: { id: 4 }, seq: 4 }]
          .map((event) => `data: ${JSON.stringify(event)}\n\n`)
          .join(""),
      );
      await flushPromises();

      expect(callback.mock.calls.map(([response]) => response.data)).toStrictEqual([{ Insert: { id: 1 }, seq: 1 }]);
    });

    it("should reconnect when the first event is not the stream's first", async () => {
      const callback = vi.fn();
      context.onTodo.listen(callback);
      await flushPromises();
      server.last().open();
      server.last().send({ Insert: { id: 2, title: "Two" }, seq: 2 });
      await flushPromises();

      expect(callback).not.toHaveBeenCalled();
      expect(context.errors.map(({ message }) => message)).toStrictEqual([
        'The subscription to "todos" failed: missed events 1 to 1',
      ]);
      await advance(100);
      expect(server.calls).toHaveLength(2);
    });

    it("should reconnect when the server reports lost events", async () => {
      const listener = await listening();
      server.last().send({ Error: { status: 2, message: "lagged" }, seq: 2 });
      await flushPromises();

      expect(context.errors.map(({ message }) => message)).toStrictEqual([
        'The subscription to "todos" failed: lagged',
      ]);
      await expectReconnected(listener);
    });

    it("should reconnect when the stream closes", async () => {
      const listener = await listening();
      server.last().close();
      await flushPromises();

      expect(context.errors.map(({ message }) => message)).toStrictEqual([
        'The subscription to "todos" failed: the server closed the stream',
      ]);
      await expectReconnected(listener);
    });

    it("should reconnect when the stream breaks", async () => {
      const listener = await listening();
      server.last().break();
      await flushPromises();

      expect(context.errors.map(({ message }) => message)).toStrictEqual(["terminated"]);
      await expectReconnected(listener);
    });

    it("should reconnect when the server fails to answer", async () => {
      const onReconnected = vi.fn();
      context.socket.events.onConnected(onReconnected);
      const onStart = vi.fn();
      context.onTodo.listen(vi.fn(), { onStart });
      await flushPromises();
      server.last().respond({ status: 503, body: "unavailable" });
      await flushPromises();
      expect(context.errors).toStrictEqual([
        new TrailBaseSubscriptionError({ topic: "todos", status: 503, message: "unavailable" }),
      ]);

      await advance(100);
      server.last().fail();
      await flushPromises();
      expect(context.errors.map(({ message }) => message)).toContain("fetch failed");

      await advance(100);
      server.last().open();
      await flushPromises();
      expect(onStart).toHaveBeenCalledOnce();
      expect(server.calls).toHaveLength(3);
    });
  });

  describe("when the server refuses or ends a subscription", () => {
    it("should ignore the answer of a subscription the last listener left meanwhile", async () => {
      const onEnd = vi.fn();
      const stop = context.onTodo.listen(vi.fn(), { onEnd });
      await flushPromises();
      server.last().respond({ status: 403, body: "forbidden" });
      stop();
      await flushPromises();

      expect(onEnd).not.toHaveBeenCalled();
      expect(context.errors).toStrictEqual([]);
    });

    it("should end the listeners of a refused subscription with the server's answer", async () => {
      const onEnd = vi.fn();
      const other = vi.fn();
      context.onTodo.listen(vi.fn(), { onEnd });
      context.socket.createListener<TrailBaseChangeEvent<Todo>>()({ topic: "notes" }).listen(other);
      await flushPromises();
      server.calls[0].respond({ status: 403, body: "" });
      await flushPromises();

      const error = onEnd.mock.calls[0][0].error as TrailBaseSubscriptionError;
      expect(error).toBeInstanceOf(TrailBaseSubscriptionError);
      expect(error).toMatchObject({ topic: "todos", status: 403 });
      expect(error.message).toBe('The subscription to "todos" failed: the server answered with status 403');
      // The connection and the other subscriptions stay
      expect(server.calls[1].aborted).toBeFalse();
      await advance(1000);
      expect(server.calls).toHaveLength(2);
    });

    it("should end the subscription on a forbidden error event, and subscribe again on a later listen", async () => {
      const onEnd = vi.fn();
      context.onTodo.listen(vi.fn(), { onEnd });
      await flushPromises();
      server.last().open();
      server.last().send({ Error: { status: 1, message: null }, seq: 1 });
      await flushPromises();

      expect(onEnd).toHaveBeenCalledExactlyOnceWith({
        topic: "todos",
        error: new TrailBaseSubscriptionError({
          topic: "todos",
          message: "the server sent an error event with status 1",
        }),
      });
      expect(server.last().aborted).toBeTrue();

      context.onTodo.listen(vi.fn());
      await flushPromises();
      expect(server.calls).toHaveLength(2);
    });
  });

  describe("when disconnecting", () => {
    it("should stop every stream and start them again on connect", async () => {
      const onStart = vi.fn();
      context.onTodo.listen(vi.fn(), { onStart });
      await flushPromises();
      server.last().open();
      await flushPromises();

      await context.socket.disconnect();
      await flushPromises();
      expect(server.active()).toHaveLength(0);
      expect(context.errors).toStrictEqual([]);

      await context.socket.connect();
      await flushPromises();
      server.last().open();
      await flushPromises();
      expect(server.calls).toHaveLength(2);
      expect(onStart).toHaveBeenCalledTimes(2);
    });

    it("should stop every stream when destroyed", async () => {
      context.onTodo.listen(vi.fn());
      await flushPromises();
      server.last().open();
      await flushPromises();

      await context.socket.destroy();
      await advance(1000);
      expect(server.active()).toHaveLength(0);
      expect(server.calls).toHaveLength(1);
    });
  });

  it("should refuse to emit, since subscriptions only receive", () => {
    const emitter = context.socket.createEmitter<Todo>()({ topic: "todos" });
    expect(() => emitter.emit({ payload: { id: 1, title: "One" } })).toThrow(
      "Cannot emit events with the TrailBase socket adapter, it only receives record changes",
    );
  });

  it("should use the global fetch without the fetch option, and a url ending with a slash", async () => {
    await context.socket.destroy();
    vi.stubGlobal("fetch", server.fetch);
    const socket = new Socket({ url: `${url}/`, adapter: TrailBaseSocketAdapter() });
    socket.createListener<TrailBaseChangeEvent<Todo>>()({ topic: "todos" }).listen(vi.fn());
    await flushPromises();
    vi.unstubAllGlobals();

    expect(server.last().url).toBe(`${url}/api/records/v1/todos/subscribe/*`);
    await socket.destroy();
  });

  it("should fail to connect where fetch is missing", async () => {
    await context.socket.destroy();
    vi.stubGlobal("fetch", null);
    const socket = new Socket({ url, adapter: TrailBaseSocketAdapter() });
    const errors: unknown[] = [];
    socket.events.onError(({ error }) => errors.push(error));
    await flushPromises();
    vi.unstubAllGlobals();

    expect(socket.adapter.connected).toBeFalse();
    expect(errors).toStrictEqual([new Error("fetch is not available in this environment")]);
    await socket.destroy();
  });
});
