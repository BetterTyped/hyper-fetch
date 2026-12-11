import { createSocketClient } from "@hyper-fetch/sockets";
import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { SocketReconnectFailedDataType } from "helpers";
import { SocketReconnectFailedError, useSocketState } from "helpers";
import { useEmitter } from "hooks/use-emitter";
import { useListener } from "hooks/use-listener";
import type { ReactNode } from "react";
import { Component, StrictMode } from "react";

/** A WebSocket the test drives: it plays the server and decides when the connection opens or closes */
class FakeWebSocket extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: FakeWebSocket[] = [];

  readyState = FakeWebSocket.CONNECTING;

  constructor(
    public url: string,
    public protocols?: string | string[],
  ) {
    super();
    FakeWebSocket.instances.push(this);
  }

  static get last() {
    return FakeWebSocket.instances[FakeWebSocket.instances.length - 1];
  }

  send() {}

  close(code = 1000, reason = "") {
    this.serverClose(code, reason);
  }

  serverOpen() {
    this.readyState = FakeWebSocket.OPEN;
    this.dispatchEvent(new Event("open"));
  }

  serverClose(code: number, reason = "") {
    if (this.readyState === FakeWebSocket.CLOSED) return;
    this.readyState = FakeWebSocket.CLOSED;
    this.dispatchEvent(Object.assign(new Event("close"), { code, reason }));
  }
}

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    const { error } = this.state;
    const { children } = this.props;
    return error ? <div data-testid="error-boundary">{`${error.name}: ${error.message}`}</div> : children;
  }
}

describe("useSocketState [ Reconnection ]", () => {
  let sockets: ReturnType<typeof createSocketClient>[] = [];

  const createSocket = ({ reconnect = 3, reconnectTime = 10 }: { reconnect?: number; reconnectTime?: number } = {}) => {
    const socket = createSocketClient({
      url: "ws://localhost:3000",
      reconnect,
      reconnectTime,
      maxReconnectTime: reconnectTime,
      adapterOptions: { WebSocket: FakeWebSocket as unknown as typeof WebSocket },
    });
    socket.onError(() => undefined);
    sockets.push(socket);
    return socket;
  };

  const createConnectedSocket = async (options?: Parameters<typeof createSocket>[0]) => {
    const socket = createSocket(options);
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    act(() => FakeWebSocket.last.serverOpen());
    await waitFor(() => expect(socket.adapter.connected).toBe(true));
    return socket;
  };

  afterEach(async () => {
    await Promise.all(sockets.map((socket) => socket.disconnect()));
    sockets = [];
    FakeWebSocket.instances = [];
  });

  describe("When the connection is lost", () => {
    it("should return the attempt number while reconnecting", async () => {
      const socket = await createConnectedSocket({ reconnect: 3 });
      const { result } = renderHook(() => useSocketState(socket, { dependencyTracking: false }));
      expect(result.current[0].reconnectionAttempts).toBe(0);

      act(() => FakeWebSocket.last.serverClose(1006));

      await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2));
      await waitFor(() => expect(result.current[0].reconnectionAttempts).toBe(1));

      act(() => FakeWebSocket.last.serverClose(1006));

      await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(3));
      await waitFor(() => expect(result.current[0].reconnectionAttempts).toBe(2));
    });

    it("should return the last loss", async () => {
      const socket = await createConnectedSocket({ reconnect: 0 });
      const { result } = renderHook(() => useSocketState(socket, { dependencyTracking: false }));
      expect(result.current[0].lastLoss).toBeNull();

      act(() => FakeWebSocket.last.serverClose(4001, "stream-failed"));

      await waitFor(() =>
        expect(result.current[0].lastLoss).toStrictEqual({ code: 4001, reason: "stream-failed", wasOpen: true }),
      );
    });

    it("should pass the loss to the onDisconnected callback and the reason to onReconnecting", async () => {
      const socket = await createConnectedSocket({ reconnect: 1 });
      const onDisconnected = vi.fn();
      const onReconnecting = vi.fn();
      const { result } = renderHook(() => useSocketState(socket, { dependencyTracking: false }));
      act(() => {
        result.current[2].onDisconnected(onDisconnected);
        result.current[2].onReconnecting(onReconnecting);
      });

      act(() => FakeWebSocket.last.serverClose(4002, "restart"));

      await waitFor(() => expect(onReconnecting).toHaveBeenCalled());
      expect(onDisconnected).toHaveBeenCalledWith({ code: 4002, reason: "restart", wasOpen: true });
      expect(onReconnecting).toHaveBeenCalledWith({ attempts: 0, reason: { code: 4002, reason: "restart" } });
    });
  });

  describe("When the socket stops reconnecting", () => {
    it("should report a spent reconnect budget", async () => {
      const socket = await createConnectedSocket({ reconnect: 0 });
      const onReconnectingFailed = vi.fn();
      socket.events.onReconnectingFailed(onReconnectingFailed);
      const { result } = renderHook(() => useSocketState(socket, { dependencyTracking: false }));

      act(() => FakeWebSocket.last.serverClose(1006));

      await waitFor(() => expect(onReconnectingFailed).toHaveBeenCalled());
      expect(result.current[0].reconnectFailed).toBe(true);
      expect(result.current[0].reconnectionAttempts).toBe(0);
    });

    it("should hold the number of attempts made", async () => {
      const socket = await createConnectedSocket({ reconnect: 1 });
      const { result } = renderHook(() => useSocketState(socket, { dependencyTracking: false }));

      act(() => FakeWebSocket.last.serverClose(1006));
      await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2));
      act(() => FakeWebSocket.last.serverClose(1006));

      await waitFor(() => expect(result.current[0].reconnectFailed).toBe(true));
      expect(result.current[0].reconnectionAttempts).toBe(1);
    });

    it("should leave the failed state on the next connection attempt", async () => {
      const socket = await createConnectedSocket({ reconnect: 0 });
      const { result } = renderHook(() => useSocketState(socket, { dependencyTracking: false }));
      act(() => FakeWebSocket.last.serverClose(1006));
      await waitFor(() => expect(result.current[0].reconnectFailed).toBe(true));

      act(() => {
        socket.reconnect();
      });

      await waitFor(() => expect(result.current[0].reconnectFailed).toBe(false));
      expect(result.current[0].connecting).toBe(true);
    });

    it("should rerender a component that reads reconnectFailed", async () => {
      const socket = await createConnectedSocket({ reconnect: 0 });
      const listener = socket.createListener<{ value: number }>()({ topic: "updates" });
      const { result } = renderHook(() => useListener(listener));
      expect(result.current.reconnectFailed).toBe(false);

      act(() => FakeWebSocket.last.serverClose(1006));

      await waitFor(() => expect(result.current.reconnectFailed).toBe(true));
    });

    it("should expose the reconnection state on useEmitter", async () => {
      const socket = await createConnectedSocket({ reconnect: 0 });
      const emitter = socket.createEmitter<{ value: number }>()({ topic: "updates" });
      const { result } = renderHook(() => useEmitter(emitter));
      // Read once, like a component does - the hook rerenders only for the state it was asked for
      expect(result.current.reconnectFailed).toBe(false);
      expect(result.current.lastLoss).toBeNull();
      expect(result.current.reconnectionAttempts).toBe(0);

      act(() => FakeWebSocket.last.serverClose(1006));

      await waitFor(() => expect(result.current.reconnectFailed).toBe(true));
      expect(result.current.lastLoss).toStrictEqual({ code: 1006, wasOpen: true });
      expect(result.current.reconnectionAttempts).toBe(0);
    });
  });

  describe("When throwOnReconnectFailed is set", () => {
    const renderListenerPage = (
      socket: ReturnType<typeof createSocket>,
      throwOnReconnectFailed: boolean | ((data: SocketReconnectFailedDataType) => boolean),
      { strict = false }: { strict?: boolean } = {},
    ) => {
      const listener = socket.createListener<{ value: number }>()({ topic: "updates" });
      const Page = () => {
        const { connected } = useListener(listener, { throwOnReconnectFailed });
        return <div data-testid="page">{connected ? "online" : "offline"}</div>;
      };
      const tree = (
        <ErrorBoundary>
          <Page />
        </ErrorBoundary>
      );
      return render(strict ? <StrictMode>{tree}</StrictMode> : tree);
    };

    it("should throw a SocketReconnectFailedError to the error boundary", async () => {
      const socket = await createConnectedSocket({ reconnect: 0 });
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      renderListenerPage(socket, true);

      act(() => FakeWebSocket.last.serverClose(1006));

      await waitFor(() =>
        expect(screen.getByTestId("error-boundary").textContent).toBe(
          "SocketReconnectFailedError: The socket stopped reconnecting after 0 attempts",
        ),
      );
    });

    it("should throw in StrictMode", async () => {
      const socket = await createConnectedSocket({ reconnect: 0 });
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      renderListenerPage(socket, true, { strict: true });

      act(() => FakeWebSocket.last.serverClose(1006));

      await waitFor(() => expect(screen.getByTestId("error-boundary")).toBeDefined());
    });

    it("should let a function decide with the attempts and the last loss", async () => {
      const socket = await createConnectedSocket({ reconnect: 0 });
      const decide = vi.fn(() => false);
      renderListenerPage(socket, decide);

      act(() => FakeWebSocket.last.serverClose(4003, "fatal"));

      await waitFor(() =>
        expect(decide).toHaveBeenCalledWith({
          attempts: 0,
          lastLoss: { code: 4003, reason: "fatal", wasOpen: true },
        }),
      );
      expect(screen.queryByTestId("error-boundary")).toBeNull();
      expect(screen.getByTestId("page").textContent).toBe("offline");
    });

    it("should carry the attempts and the last loss on the error", () => {
      const lastLoss = { code: 1006, wasOpen: true, error: new Error("gone") };

      const error = new SocketReconnectFailedError({ attempts: 3, lastLoss });

      expect(error).toBeInstanceOf(Error);
      expect(error.attempts).toBe(3);
      expect(error.lastLoss).toBe(lastLoss);
      expect(error.cause).toBe(lastLoss.error);
    });

    it("should not throw while the socket keeps reconnecting", async () => {
      const socket = await createConnectedSocket({ reconnect: 3 });
      renderListenerPage(socket, true);

      act(() => FakeWebSocket.last.serverClose(1006));

      await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2));
      expect(screen.queryByTestId("error-boundary")).toBeNull();
    });
  });

  describe("When the hook unmounts", () => {
    it("should stop following the socket", async () => {
      const socket = await createConnectedSocket({ reconnect: 0 });
      const onRender = vi.fn();
      const { unmount } = renderHook(() => {
        onRender();
        return useSocketState(socket, { dependencyTracking: false });
      });
      const renders = onRender.mock.calls.length;
      unmount();

      act(() => FakeWebSocket.last.serverClose(1006));
      await waitFor(() => expect(socket.adapter.connected).toBe(false));

      expect(onRender).toHaveBeenCalledTimes(renders);
    });
  });
});
