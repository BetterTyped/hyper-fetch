import { EventEmitter } from "@hyper-fetch/core";

import { createSocket } from "../../utils/socket.utils";

/** Names of the events which got a listener while the callback was running */
const getEventNames = (socket: ReturnType<typeof createSocket>, subscribe: () => () => void) => {
  const before = new Set(socket.emitter.eventNames());
  const unsubscribe = subscribe();
  const names = socket.emitter.eventNames().filter((name) => !before.has(name));
  unsubscribe();
  return names;
};

describe("Socket [ Emitter ]", () => {
  let socket = createSocket();

  beforeEach(() => {
    socket = createSocket();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("should use the emitter of the core package", () => {
    expect(socket.emitter).toBeInstanceOf(EventEmitter);
    expect(socket.loggerManager.emitter).toBeInstanceOf(EventEmitter);
  });

  it("should let every event of the socket be observed", () => {
    const events: string[] = [];
    const unsubscribe = socket.emitter.onEmit((event) => events.push(event));

    socket.events.emitConnected();
    socket.events.emitDisconnected();
    unsubscribe();
    socket.events.emitConnected();

    expect(events).toHaveLength(2);
    expect(new Set(events).size).toBe(2);
  });

  it("should report the number of the listeners of an event", () => {
    const counts: number[] = [];
    const [connected] = getEventNames(socket, () => socket.events.onConnected(() => {}));
    socket.emitter.onListener(String(connected), (count) => counts.push(count));

    const unsubscribeFirst = socket.events.onConnected(() => {});
    const unsubscribeSecond = socket.events.onConnected(() => {});
    unsubscribeFirst();
    unsubscribeSecond();

    expect(counts).toStrictEqual([1, 2, 1, 0]);
  });

  it("should forget an event when its last listener is removed", () => {
    const unsubscribe = socket.events.onConnected(() => {});

    expect(socket.emitter.eventNames()).toHaveLength(1);

    unsubscribe();

    expect(socket.emitter.eventNames()).toStrictEqual([]);
  });

  it("should not warn about many listeners of one event", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const emitWarning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
    const listener = vi.fn();

    for (let index = 0; index < 1001; index += 1) {
      socket.events.onConnected(() => listener());
    }
    socket.events.emitConnected();

    expect(listener).toHaveBeenCalledTimes(1001);
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(emitWarning).not.toHaveBeenCalled();
  });
});
