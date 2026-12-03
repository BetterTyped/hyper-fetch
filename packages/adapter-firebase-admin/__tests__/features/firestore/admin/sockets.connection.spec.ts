/**
 * @vitest-environment node
 */

import { Socket } from "@hyper-fetch/sockets";
import { FirebaseSocketsAdminAdapter } from "adapter";
import { $where } from "constraints";
import waitForExpect from "wait-for-expect";

import { openFirestoreAdmin } from "../../../utils/initialize.firestore.admin";

type Note = { text: string; __key: string };

let testId = 0;

describe("Firestore Admin [ Socket connection ]", () => {
  let connection: ReturnType<typeof openFirestoreAdmin>;
  let writer: ReturnType<typeof openFirestoreAdmin>;
  let collectionPath: string;

  // The listening connection never writes itself - outside changes come from a second connection
  beforeEach(() => {
    testId += 1;
    collectionPath = `socket-connection-${Date.now()}-${testId}`;
    connection = openFirestoreAdmin();
    writer = openFirestoreAdmin();
  });

  afterEach(async () => {
    await writer.db.recursiveDelete(writer.db.collection(collectionPath));
    await Promise.all([connection.close(), writer.close()]);
  });

  const createSocket = () =>
    new Socket({ url: `${collectionPath}/`, adapter: FirebaseSocketsAdminAdapter(connection.db) });

  const writeNote = (id: string, text: string) => writer.db.collection(collectionPath).doc(id).set({ text });

  it("should reject connecting, disconnecting and reconnecting", async () => {
    const socket = createSocket();

    await expect(socket.connect()).rejects.toThrow("Connect function is not implemented for Firestore Admin socket.");
    await expect(socket.disconnect()).rejects.toThrow("Cannot disconnect from Firestore database socket.");
    await expect(socket.reconnect()).rejects.toThrow("Cannot disconnect from Firestore database socket.");
    expect(socket.adapter.connected).toBe(true);
  });

  it("should report listener errors through the socket", async () => {
    const socket = createSocket();
    const onError = vi.fn();
    socket.onError(onError);
    const callback = vi.fn();
    const tooManyValues = Array.from({ length: 31 }, (_, index) => index);

    const unmount = socket
      .createListener<Note[]>()({ topic: "" })
      .setQueryParams([$where("text", "in", tooManyValues)])
      .listen(callback);

    await waitForExpect(() => {
      expect(onError).toHaveBeenCalledTimes(1);
    });
    expect(onError).toHaveBeenCalledWith({
      error: expect.objectContaining({ message: expect.stringContaining("30") }),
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

  it("should not group the changes of a snapshot without changes", async () => {
    const socket = createSocket();
    const received: unknown[] = [];

    const unmount = socket
      .createListener<Note[]>()({ topic: "", options: { groupByChangeType: true } })
      .listen(({ extra }) => {
        received.push(extra.groupedResult);
      });

    await waitForExpect(() => {
      expect(received).toStrictEqual([null]);
    });

    await writeNote("1", "first change");
    await waitForExpect(() => {
      expect(received.at(-1)).toStrictEqual({ added: [{ text: "first change" }], modified: [], removed: [] });
    });

    unmount();
  });

  it("should stop a subscription with the function the adapter's listen returns", async () => {
    const socket = createSocket();
    const listener = socket.createListener<Note[]>()({ topic: "" });
    const callback = vi.fn();
    const received: Note[][] = [];

    const stop = socket.adapter.listen(listener, callback);
    // A second socket with an adapter of its own sees the same changes
    const unmount = createSocket()
      .createListener<Note[]>()({ topic: "" })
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
      expect(onError).toHaveBeenCalledWith({ error: new Error("Cannot emit from Firestore database socket.") });
    });
  });
});
