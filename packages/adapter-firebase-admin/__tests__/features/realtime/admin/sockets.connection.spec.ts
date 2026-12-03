/**
 * @vitest-environment node
 */

import { Socket } from "@hyper-fetch/sockets";
import type { RealtimeAdminSocketAdapterType } from "adapter";
import { FirebaseSocketsAdminAdapter } from "adapter";
import type { Database } from "firebase-admin/database";
import waitForExpect from "wait-for-expect";

import { openRealtimeAdmin } from "../../../utils";

type Note = { text: string; __key: string };

let testId = 0;

describe("Realtime Database Admin [ Socket connection ]", () => {
  let connection: Database;
  let writer: Database;
  let path: string;

  // The listening connection never writes itself - outside changes come from a second connection
  beforeEach(async () => {
    testId += 1;
    path = `socket-connection-${Date.now()}-${testId}`;
    connection = await openRealtimeAdmin(`listener-${testId}`);
    writer = await openRealtimeAdmin(`writer-${testId}`);
  });

  afterEach(async () => {
    await writer.ref(path).set(null);
    await Promise.all([connection.app.delete(), writer.app.delete()]);
  });

  const createSocket = (url = `${path}/`) =>
    new Socket({ url, adapter: FirebaseSocketsAdminAdapter(connection) as RealtimeAdminSocketAdapterType });

  const writeNote = (id: string, text: string) => writer.ref(`${path}/${id}`).set({ text });

  it("should go offline on disconnect and deliver the changes it missed after connect", async () => {
    const socket = createSocket();
    const onConnected = vi.fn();
    const onDisconnected = vi.fn();
    socket.onConnected(onConnected).onDisconnected(onDisconnected);

    const received: (Note[] | null)[] = [];
    const unmount = socket
      .createListener<Note[] | null>()({ topic: "" })
      .listen(({ data }) => {
        received.push(data);
      });
    await waitForExpect(() => {
      expect(received).toStrictEqual([null]);
    });

    await socket.disconnect();
    expect(socket.adapter.connected).toBe(false);
    expect(onDisconnected).toHaveBeenCalledTimes(1);

    await writeNote("1", "written while offline");
    await socket.connect();

    expect(socket.adapter.connected).toBe(true);
    expect(onConnected).toHaveBeenCalledTimes(1);
    await waitForExpect(() => {
      expect(received.at(-1)).toStrictEqual([{ text: "written while offline", __key: "1" }]);
    });

    unmount();
  });

  it("should not connect again while it is connected", async () => {
    const socket = createSocket();
    const onConnected = vi.fn();
    socket.onConnected(onConnected);

    await socket.connect();

    expect(socket.adapter.connected).toBe(true);
    expect(onConnected).not.toHaveBeenCalled();
  });

  it("should reconnect and keep delivering changes", async () => {
    const socket = createSocket();
    const onReconnect = vi.fn();
    const onConnected = vi.fn();
    socket.onReconnect(onReconnect).onConnected(onConnected);

    const received: (Note[] | null)[] = [];
    const unmount = socket
      .createListener<Note[] | null>()({ topic: "" })
      .listen(({ data }) => {
        received.push(data);
      });
    await waitForExpect(() => {
      expect(received).toStrictEqual([null]);
    });

    await socket.reconnect();

    await waitForExpect(() => {
      expect(onConnected).toHaveBeenCalledTimes(1);
    });
    expect(onReconnect).toHaveBeenCalledTimes(1);
    expect(socket.adapter.connected).toBe(true);

    await writeNote("1", "written after reconnect");
    await waitForExpect(() => {
      expect(received.at(-1)).toStrictEqual([{ text: "written after reconnect", __key: "1" }]);
    });

    unmount();
  });

  it("should report listener errors through the socket", async () => {
    const socket = createSocket("forbidden/");
    const onError = vi.fn();
    socket.onError(onError);
    const callback = vi.fn();

    const unmount = socket.createListener<Note[]>()({ topic: "" }).listen(callback);

    await waitForExpect(() => {
      expect(onError).toHaveBeenCalledTimes(1);
    });
    expect(onError).toHaveBeenCalledWith({
      error: expect.objectContaining({ message: expect.stringContaining("permission_denied") }),
    });
    expect(callback).not.toHaveBeenCalled();

    unmount();
  });

  it("should deliver null for a missing document", async () => {
    const socket = createSocket();
    const received: { data: Note | null; status: string }[] = [];

    const unmount = socket
      .createListener<Note | null>()({ topic: "missing" })
      .listen(({ data, extra }) => {
        received.push({ data, status: extra.status });
      });

    await waitForExpect(() => {
      expect(received).toStrictEqual([{ data: null, status: "emptyResource" }]);
    });

    unmount();
  });

  it("should stop a subscription with the function the adapter's listen returns", async () => {
    const socket = createSocket();
    const listener = socket.createListener<Note[] | null>()({ topic: "" });
    const callback = vi.fn();
    const received: (Note[] | null)[] = [];

    const stop = socket.adapter.listen(listener, callback);
    // A second socket with an adapter of its own sees the same changes
    const unmount = createSocket()
      .createListener<Note[] | null>()({ topic: "" })
      .listen(({ data }) => {
        received.push(data);
      });
    await waitForExpect(() => {
      expect(callback).toHaveBeenCalledTimes(1);
      expect(received).toHaveLength(1);
    });

    stop();
    expect(socket.adapter.listeners.get("")?.has(callback)).toBe(false);

    await writeNote("1", "written after stop");
    await waitForExpect(() => {
      expect(received.at(-1)).toStrictEqual([{ text: "written after stop", __key: "1" }]);
    });
    expect(callback).toHaveBeenCalledTimes(1);

    unmount();
  });

  it("should report that it cannot emit", async () => {
    const socket = createSocket();
    const onError = vi.fn();
    socket.onError(onError);

    socket
      .createEmitter<Note>()({ topic: "" })
      .emit({ payload: { text: "hello", __key: "1" } });

    await waitForExpect(() => {
      expect(onError).toHaveBeenCalledWith({ error: new Error("Cannot emit from Realtime database socket.") });
    });
  });
});
