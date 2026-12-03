import { createSseMockingServer, sleep } from "@hyper-fetch/testing";
/* eslint-disable max-classes-per-file */
import { waitFor } from "@testing-library/dom";
import type { ServerSentEventsAdapterType } from "adapter-sse/sse-adapter";
import { ServerSentEventsAdapter } from "adapter-sse/sse-adapter";

import { EventSourceReadyState, getServerSentEventsAdapter } from "../../../src/adapter-sse/sse-adapter.utils";
import { createSocket } from "../../utils/socket.utils";

const socketOptions: Parameters<typeof createSocket>[0] = {
  adapter: ServerSentEventsAdapter,
  adapterOptions: { eventSourceInit: { withCredentials: true } },
};

describe("Socket Adapter [ SSE ]", () => {
  // The lower end of the reconnection jitter - every delay is exactly `reconnectTime`
  let random = vi.spyOn(Math, "random");
  beforeEach(() => {
    random = vi.spyOn(Math, "random").mockReturnValue(0);
  });
  afterEach(() => {
    random.mockRestore();
  });

  const { startServer, emitError, getSource } = createSseMockingServer();
  let socket = createSocket<ServerSentEventsAdapterType>(socketOptions);
  let originalEventSource: typeof EventSource;

  beforeEach(async () => {
    socket = createSocket<ServerSentEventsAdapterType>(socketOptions);
    originalEventSource = window.EventSource;
    vi.resetAllMocks();
  });

  afterEach(() => {
    window.EventSource = originalEventSource;
  });

  it("should emit event on disconnect", async () => {
    await startServer();

    const spy = vi.fn();
    socket.onDisconnected(spy);
    expect(socket.adapter.connected).toBe(true);
    socket.adapter.disconnect();
    await waitFor(() => {
      expect(spy).toHaveBeenCalledTimes(1);
    });
  });

  it("should throw error when emitting", async () => {
    await startServer();

    expect(() => socket.adapter.emit({} as any)).toThrow("Cannot emit events in SSE adapter");
  });

  it("should reconnect when going online", async () => {
    const spy = vi.fn();
    socket.events.onConnected(spy);

    startServer();

    // Wait for initial connection
    await waitFor(() => {
      expect(spy).toHaveBeenCalledTimes(1);
    });

    // The network goes down and the stream fails for good
    socket.appManager.setOnline(false);
    getSource().readyState = 2;
    emitError({ code: 1006, reason: "Network lost", wasClean: false });

    await waitFor(() => {
      expect(socket.adapter.connected).toBe(false);
    });

    // Simulate going back online
    socket.appManager.setOnline(true);
    startServer();

    // Should reconnect automatically
    await waitFor(() => {
      expect(spy).toHaveBeenCalledTimes(2);
      expect(socket.adapter.connected).toBe(true);
    });
  });

  it("should stay disconnected when going online after a manual disconnect", async () => {
    const connectingSpy = vi.fn();
    await startServer();
    await socket.disconnect();
    socket.events.onConnecting(connectingSpy);

    socket.appManager.setOnline(false);
    socket.appManager.setOnline(true);

    expect(connectingSpy).not.toHaveBeenCalled();
    expect(socket.adapter.connecting).toBe(false);
    expect(socket.adapter.connected).toBe(false);
  });

  it("should not reconnect when connection is open", async () => {
    const spy = vi.fn();

    socket.events.onConnected(spy);

    await startServer();

    await waitFor(() => {
      expect(spy).toHaveBeenCalledTimes(1);
    });
    const source = getSource();

    socket.appManager.setOnline(true);
    // A repeated open event of the same stream is not a new connection
    await startServer();

    expect(getSource()).toBe(source);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(socket.adapter.connected).toBeTrue();
  });

  it("should not connect again when connection is open", async () => {
    const spy = vi.fn();

    socket.events.onConnected(spy);
    startServer();
    socket.adapter.connect();

    await waitFor(() => {
      expect(spy).toHaveBeenCalledTimes(1);
    });

    await socket.adapter.connect();

    await waitFor(() => {
      expect(spy).toHaveBeenCalledTimes(1);
    });
  });

  it("should emit and receive error event", async () => {
    const spy = vi.fn();
    socket.events.onError(spy);
    emitError({
      code: 1000,
      reason: "Test error",
      wasClean: false,
    });

    await waitFor(() => {
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy).toHaveBeenCalledWith({
        error: new Error(
          "Normal closure, meaning that the purpose for which the connection was established has been fulfilled.",
        ),
      });
    });
  });

  it("should handle missing EventSource gracefully", async () => {
    const eventSource = window.EventSource;
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-expect-error-error
    window.EventSource = undefined;

    const spy = vi.fn();
    const newSocket = createSocket<ServerSentEventsAdapterType>(socketOptions);
    newSocket.events.onConnected(spy);

    const promise = await newSocket.adapter.connect();

    expect(promise).toBe(false);

    await waitFor(() => {
      expect(spy).not.toHaveBeenCalled();
      expect(newSocket.adapter.connected).toBe(false);
    });

    window.EventSource = eventSource;
  });

  it("should handle disconnect before connection is established gracefully", async () => {
    const spy = vi.fn();
    const newSocket = createSocket<ServerSentEventsAdapterType>({
      adapter: ServerSentEventsAdapter(),
      adapterOptions: {
        autoConnect: false,
      },
    });
    newSocket.events.onConnected(spy);

    await expect(newSocket.adapter.disconnect()).resolves.toBe(true);
  });

  it("should resolve immediately when EventSource is already in OPEN state", async () => {
    class OpenEventSource extends EventSource {
      constructor(url: string, eventSourceInitDict?: EventSourceInit) {
        super(url, eventSourceInitDict);
        Object.defineProperty(this, "readyState", {
          get: () => EventSourceReadyState.OPEN,
        });
      }
    }
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-expect-error-error
    window.EventSource = OpenEventSource;

    const newSocket = createSocket<ServerSentEventsAdapterType>({
      ...socketOptions,
      adapterOptions: { autoConnect: false },
    });

    const result = await newSocket.adapter.connect();

    expect(result).toBe(true);
    expect(newSocket.adapter.connected).toBe(true);
    expect(newSocket.adapter.connecting).toBe(false);
  });

  it("should resolve immediately when EventSource is already in CLOSED state", async () => {
    class OpenEventSource extends EventSource {
      constructor(url: string, eventSourceInitDict?: EventSourceInit) {
        super(url, eventSourceInitDict);
        Object.defineProperty(this, "readyState", {
          get: () => EventSourceReadyState.CLOSED,
          set: () => {},
        });
      }
    }
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-expect-error-error
    window.EventSource = OpenEventSource;

    const newSocket = createSocket<ServerSentEventsAdapterType>(socketOptions);

    const result = await newSocket.adapter.disconnect();

    expect(result).toBe(true);
    expect(newSocket.adapter.connected).toBe(false);
    expect(newSocket.adapter.connecting).toBe(false);
  });

  it("should respect autoConnect setting when going online", async () => {
    const spy = vi.fn();
    const socketWithoutAutoConnect = createSocket<ServerSentEventsAdapterType>({
      adapter: ServerSentEventsAdapter,
      adapterOptions: {
        eventSourceInit: { withCredentials: true },
        autoConnect: false,
      },
    });

    socketWithoutAutoConnect.events.onConnected(spy);
    startServer();

    // Simulate offline/online cycle
    socketWithoutAutoConnect.appManager.setOnline(false);
    socketWithoutAutoConnect.adapter.disconnect();
    socketWithoutAutoConnect.appManager.setOnline(true);

    // Give it some time to potentially reconnect
    await new Promise((resolve) => {
      setTimeout(resolve, 100);
    });

    expect(spy).not.toHaveBeenCalled();
    expect(socketWithoutAutoConnect.adapter.connected).toBe(false);
  });

  it("should remove only the listeners without disableCleanup on clearListeners", () => {
    class TestEventSource extends EventTarget {
      constructor(readonly target: string) {
        super();
      }
    }
    const eventSource = getServerSentEventsAdapter("http://localhost:1234", {
      EventSource: TestEventSource as unknown as typeof EventSource,
    });
    const removed = vi.fn();
    const kept = vi.fn();
    eventSource?.addEventListener("message", removed);
    eventSource?.addEventListener("message", kept, { disableCleanup: true });

    eventSource?.clearListeners();
    eventSource?.dispatchEvent(new MessageEvent("message", { data: "1" }));

    expect(removed).not.toHaveBeenCalled();
    expect(kept).toHaveBeenCalledOnce();
    expect([...(eventSource?.registeredHandlers.keys() ?? [])]).toStrictEqual([kept]);
  });

  it("should return null from getServerSentEventsAdapter when the runtime has no EventSource", () => {
    const original = globalThis.EventSource;
    globalThis.EventSource = undefined as unknown as typeof EventSource;

    const result = getServerSentEventsAdapter("http://localhost:1234", {});

    globalThis.EventSource = original;
    expect(result).toBeNull();
  });

  it("should properly clean up error event listeners on disconnect", async () => {
    const errorSpy = vi.fn();
    socket.events.onError(errorSpy);

    // Disconnect and verify cleanup
    socket.adapter.disconnect();

    // Emit error after disconnect
    emitError({
      code: 1000,
      reason: "Test error",
      wasClean: false,
    });

    // Give time for any potential error events
    await sleep(10);

    expect(errorSpy).not.toHaveBeenCalled();
    expect(socket.adapter.connected).toBe(false);
  });

  it("should use connection details returned from onConnect interceptors", async () => {
    const newUrl = "http://localhost:4321/events";
    const { startServer: startNewServer, getServer: getNewServer } = createSseMockingServer(`${newUrl}?token=B`);
    const connectSpy = vi.fn();

    const newSocket = createSocket<ServerSentEventsAdapterType>({
      adapter: ServerSentEventsAdapter,
      queryParams: { token: "A" },
      adapterOptions: { autoConnect: false, eventSourceInit: { withCredentials: false } },
    }).onConnect(({ connection, attempt }) => {
      connectSpy({ connection, attempt });
      return {
        url: newUrl,
        queryParams: { token: "B" },
        adapterOptions: { ...connection.adapterOptions, eventSourceInit: { withCredentials: true } },
      };
    });

    const connectPromise = newSocket.adapter.connect();
    await startNewServer();
    await expect(connectPromise).resolves.toBe(true);

    expect(connectSpy).toHaveBeenCalledWith({
      connection: {
        url: "ws://localhost:1234",
        queryParams: { token: "A" },
        adapterOptions: { autoConnect: false, eventSourceInit: { withCredentials: false } },
      },
      attempt: 0,
    });
    expect(getNewServer().url).toBe(`${newUrl}?token=B`);
    expect(getNewServer().withCredentials).toBe(true);
  });
});
