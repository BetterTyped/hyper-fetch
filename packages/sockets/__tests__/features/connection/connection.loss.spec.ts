import { SocketAdapter } from "adapter";
import type { SocketDisconnectedType, SocketReconnectingType } from "socket";
import { Socket } from "socket";

import type { FakeAdapterType } from "../../utils/fake-transport";
import { FakeTransport, createFakeSocket, settle } from "../../utils/fake-transport";

const reconnectTime = 1000;
const maxReconnectTime = 30_000;
const connectionTimeout = 4000;
const minUptime = 5000;

type FakeSocketOptions = Parameters<typeof createFakeSocket>[0];

describe("Reconnection engine [ Loss details and drop ]", () => {
  const sockets: Socket<FakeAdapterType>[] = [];
  let random = vi.spyOn(Math, "random");

  const createSocket = (options?: FakeSocketOptions) => {
    const socket = createFakeSocket({ reconnectTime, maxReconnectTime, connectionTimeout, minUptime, ...options });
    socket.onError(() => null);
    sockets.push(socket);
    return socket;
  };

  const createConnectedSocket = async (options?: FakeSocketOptions) => {
    const socket = createSocket(options);
    await settle();
    FakeTransport.last.serverReady();
    return socket;
  };

  const trackDisconnected = (socket: Socket<FakeAdapterType>) => {
    const losses: SocketDisconnectedType[] = [];
    socket.events.onDisconnected((data) => losses.push(data));
    return losses;
  };

  const trackReconnecting = (socket: Socket<FakeAdapterType>) => {
    const attempts: SocketReconnectingType[] = [];
    socket.events.onReconnecting((data) => attempts.push(data));
    return attempts;
  };

  const advance = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
    await settle();
  };

  beforeEach(() => {
    FakeTransport.reset();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    random = vi.spyOn(Math, "random").mockReturnValue(0);
  });

  afterEach(async () => {
    await Promise.all(sockets.map((socket) => socket.destroy()));
    sockets.length = 0;
    random.mockRestore();
    vi.useRealTimers();
  });

  describe("When the connection ends", () => {
    it("should pass the close code, the reason and wasOpen to onDisconnected", async () => {
      const socket = await createConnectedSocket({ reconnect: 0 });
      const losses = trackDisconnected(socket);
      const callback = vi.fn();
      socket.onDisconnected(callback);

      FakeTransport.last.serverLost({ code: 4001, reason: "stream-failed" });

      expect(losses).toStrictEqual([{ code: 4001, reason: "stream-failed", wasOpen: true }]);
      expect(callback).toHaveBeenCalledExactlyOnceWith({ code: 4001, reason: "stream-failed", wasOpen: true });
    });

    it("should pass the error of a connection timeout", async () => {
      const socket = createSocket({ reconnect: 0 });
      const losses = trackDisconnected(socket);
      await settle();

      await advance(connectionTimeout);

      expect(losses).toHaveLength(1);
      expect(losses[0].wasOpen).toBeFalse();
      expect(losses[0].error).toBeInstanceOf(Error);
    });

    it("should tell a refused handshake from a lost open connection", async () => {
      const socket = createSocket({ reconnect: 1 });
      const losses = trackDisconnected(socket);
      await settle();

      FakeTransport.last.serverLost({ code: 1006 });
      await advance(reconnectTime);
      FakeTransport.last.serverReady();
      FakeTransport.last.serverLost({ code: 1006 });

      expect(losses).toStrictEqual([
        { code: 1006, wasOpen: false },
        { code: 1006, wasOpen: true },
      ]);
    });

    it("should report a close on purpose without a code", async () => {
      const socket = await createConnectedSocket();
      const losses = trackDisconnected(socket);

      await socket.disconnect();

      expect(losses).toStrictEqual([{ wasOpen: true }]);
    });

    it("should report going offline without a code", async () => {
      const socket = await createConnectedSocket();
      const losses = trackDisconnected(socket);

      socket.appManager.setOnline(false);

      expect(losses).toStrictEqual([{ wasOpen: true }]);
    });

    it("should report an interrupted connection as open", async () => {
      const socket = await createConnectedSocket();
      const losses = trackDisconnected(socket);

      FakeTransport.last.serverInterrupt();

      expect(losses).toStrictEqual([{ wasOpen: true }]);
    });

    it("should keep callbacks without arguments working", async () => {
      const socket = await createConnectedSocket({ reconnect: 0 });
      const callback = vi.fn(() => undefined);
      socket.onDisconnected(callback);

      FakeTransport.last.serverLost();

      expect(callback).toHaveBeenCalledOnce();
    });
  });

  describe("When a reconnection attempt starts", () => {
    it("should pass the loss that caused it", async () => {
      const socket = await createConnectedSocket();
      const attempts = trackReconnecting(socket);

      FakeTransport.last.serverLost({ code: 1011, reason: "restart" });
      await advance(reconnectTime);

      expect(attempts).toStrictEqual([{ attempts: 0, reason: { code: 1011, reason: "restart" } }]);
    });

    it("should keep the reason when the focus skips the delay", async () => {
      const socket = await createConnectedSocket({ reconnectTime: 20_000, maxReconnectTime: 20_000 });
      const attempts = trackReconnecting(socket);
      FakeTransport.last.serverLost({ code: 1012 });
      await advance(100);

      socket.appManager.setFocused(false);
      socket.appManager.setFocused(true);
      await settle();

      expect(attempts).toStrictEqual([{ attempts: 0, reason: { code: 1012 } }]);
    });

    it("should pass no reason to a reconnection by hand", async () => {
      const socket = await createConnectedSocket();
      const attempts = trackReconnecting(socket);

      socket.reconnect();
      await settle();

      expect(attempts).toStrictEqual([{ attempts: 0 }]);
    });
  });

  describe("When the connection is dropped", () => {
    it("should take the path of a lost connection: disconnected, then a counted attempt after the delay", async () => {
      const socket = await createConnectedSocket({ reconnect: 3 });
      const losses = trackDisconnected(socket);
      const attempts = trackReconnecting(socket);
      const dropped = FakeTransport.last;

      socket.drop({ code: 4000, reason: "stream-failed" });

      expect(dropped.closed).toBeTrue();
      expect(losses).toStrictEqual([{ code: 4000, reason: "stream-failed", wasOpen: true }]);
      expect(FakeTransport.instances).toHaveLength(1);

      await advance(reconnectTime);

      expect(attempts).toStrictEqual([{ attempts: 0, reason: { code: 4000, reason: "stream-failed" } }]);
      expect(FakeTransport.instances).toHaveLength(2);
      expect(socket.adapter.reconnectionAttempts).toBe(1);
    });

    it("should run out of attempts, unlike reconnect()", async () => {
      const socket = await createConnectedSocket({ reconnect: 1 });
      const failed = vi.fn();
      socket.events.onReconnectingFailed(failed);

      socket.drop();
      await advance(reconnectTime);
      FakeTransport.last.serverReady();
      socket.drop();
      await settle();

      expect(failed).toHaveBeenCalledExactlyOnceWith({ attempts: 1 });
      expect(FakeTransport.instances).toHaveLength(2);
    });

    it("should ask shouldReconnect and pass the reconnection delay the loss", async () => {
      const shouldReconnect = vi.fn(() => false);
      const reconnectDelay = vi.fn(() => 10);
      const socket = await createConnectedSocket({ shouldReconnect, reconnectDelay });

      socket.drop({ code: 4002 });
      await advance(reconnectTime);

      expect(shouldReconnect).toHaveBeenCalledExactlyOnceWith({ code: 4002 });
      expect(reconnectDelay).not.toHaveBeenCalled();
      expect(FakeTransport.instances).toHaveLength(1);
    });

    it("should do nothing while the connection is still opening", async () => {
      const socket = createSocket();
      const losses = trackDisconnected(socket);
      await settle();

      socket.drop();

      expect(losses).toStrictEqual([]);
      expect(FakeTransport.last.closed).toBeFalse();
    });

    it("should do nothing after disconnect()", async () => {
      const socket = await createConnectedSocket();
      await socket.disconnect();
      const losses = trackDisconnected(socket);

      socket.drop();
      await advance(maxReconnectTime * 2);

      expect(losses).toStrictEqual([]);
      expect(FakeTransport.instances).toHaveLength(1);
    });

    it("should do nothing for an adapter without a reconnection engine", async () => {
      const adapter = new SocketAdapter({ name: "custom" }).setConnector(() => ({
        connect: () => null,
        reconnect: () => null,
        disconnect: () => null,
        listen: () => () => null,
        emit: () => null,
      }));
      const socket = new Socket({ url: "custom://", adapter });

      expect(() => socket.drop({ code: 4000 })).not.toThrow();
    });
  });
});
