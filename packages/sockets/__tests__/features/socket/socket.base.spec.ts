import { createWebsocketMockingServer, waitForConnection } from "@hyper-fetch/testing";
import { waitFor } from "@testing-library/dom";
import { Emitter } from "emitter";
import { Socket, createSocketClient } from "socket";

import { createEmitter } from "../../utils/emitter.utils";
import { createSocket } from "../../utils/socket.utils";

type DataType = {
  test: string;
};

describe("Socket [ Base ]", () => {
  const { getServer, startServer, stopServer, emitListenerEvent } = createWebsocketMockingServer();
  let server = getServer();
  let socket: ReturnType<typeof createSocket>;
  let emitter: ReturnType<typeof createEmitter<DataType>>;

  beforeEach(async () => {
    startServer();
    server = getServer();
    socket = createSocket();
    emitter = createEmitter<DataType>(socket);
    vi.resetAllMocks();
    await waitForConnection(socket);
  });

  it("should initialize Socket", async () => {
    const s = new Socket({ url: "ws://localhost:8080" });
    expect(s).toBeDefined();
  });

  it("should create a websocket socket with createSocketClient", async () => {
    const created = createSocketClient({ url: "ws://localhost:8080", adapterOptions: { autoConnect: false } });

    expect(created).toBeInstanceOf(Socket);
    expect(created.url).toBe("ws://localhost:8080");
    expect(created.adapter.name).toBe("websockets");
    expect(created.adapter.connecting).toBeFalse();
  });

  it("should initialize with autoConnect", async () => {
    const s = new Socket({ url: "ws://localhost:8080", adapterOptions: { autoConnect: true } });
    expect(s.options.adapterOptions?.autoConnect).toBeTrue();
  });

  it("should emit message", async () => {
    const message: DataType = { test: "Maciej" };

    const emitterInstance = emitter.setPayload(message);
    emitterInstance.emit();

    expect(server).toReceiveMessage(
      JSON.stringify({
        topic: emitter.topic,
        data: message,
      }),
    );
  });
  it("should not throw on message without name", async () => {
    const spy = vi.fn().mockImplementation((res) => res);
    socket.onMessage(spy);
    socket.adapter.listeners.get = vi.fn();
    server.send(undefined as any);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(socket.adapter.listeners.get).toHaveBeenCalledWith(undefined);
  });
  it("should allow to connect", async () => {
    const spy = vi.fn();
    const newSocket = createSocket({ adapterOptions: { autoConnect: false } });
    newSocket.events.onConnected(spy);
    newSocket.adapter.connect();
    await waitFor(() => {
      expect(spy).toHaveBeenCalledTimes(1);
    });
  });
  it("should keep the connection when connect is called on a connected socket", async () => {
    const spy = vi.fn();
    socket.events.onConnected(spy);
    await expect(socket.adapter.connect()).resolves.toBe(true);
    expect(spy).toHaveBeenCalledTimes(0);
    expect(socket.adapter.connected).toBe(true);
  });
  it("should allow to disconnect", async () => {
    const spy = vi.fn();
    socket.events.onDisconnected(spy);
    socket.adapter.disconnect();
    await waitFor(() => {
      expect(spy).toHaveBeenCalledTimes(1);
    });
  });
  it("should handle errors and trigger error callbacks", async () => {
    const errorSpy = vi.fn();

    socket.onError(errorSpy);

    stopServer({
      code: 1000,
      reason: "Test reason",
      wasClean: false,
    });

    await waitFor(() => {
      expect(errorSpy).toHaveBeenCalledTimes(1);
    });
  });
  it("should handle message callbacks with data and extra info", async () => {
    const messageSpy = vi.fn();
    const testData = { topic: "message", data: "test" };

    const messageListener = socket.createListener<{ data: any; extra: any }>()({ topic: "message" });
    socket.onMessage(({ event }) => {
      messageSpy(event);

      return event;
    });
    emitListenerEvent(messageListener, testData);

    await waitFor(() => {
      expect(messageSpy).toHaveBeenCalledTimes(1);
      expect(messageSpy).toHaveBeenCalledWith(testData);
    });
  });
  it("should handle send callbacks", async () => {
    const sendSpy = vi.fn();
    const message: DataType = { test: "test" };

    socket.onSend(({ emitter: e }) => {
      sendSpy(e);
      expect(e).toBeInstanceOf(Emitter);
      return e;
    });
    const emitterInstance = emitter.setPayload(message);
    emitterInstance.emit();

    await waitFor(() => {
      expect(sendSpy).toHaveBeenCalledTimes(1);
      expect(sendSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          payload: message,
        }),
      );
    });
  });
  it("should set query params and allow chaining", () => {
    const queryParams = { token: "test-token" };
    const setQueryParamsSpy = vi.spyOn(socket.adapter, "setQueryParams");

    const result = socket.setQueryParams(queryParams);

    expect(setQueryParamsSpy).toHaveBeenCalledWith(queryParams);
    expect(result).toBe(socket);
  });
  it("should allow to reconnect", async () => {
    const spy = vi.fn();
    socket.events.onConnected(spy);

    await socket.reconnect();

    await waitFor(() => {
      expect(spy).toHaveBeenCalledTimes(1);
    });
  });
  it("should call adapter connect method", async () => {
    const connectSpy = vi.spyOn(socket.adapter, "connect");

    await socket.connect();

    expect(connectSpy).toHaveBeenCalledTimes(1);
  });
});
