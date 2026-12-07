import { EventEmitter } from "utils";

import { getThrownErrors } from "../../utils/fixtures.utils";

describe("EventEmitter [ Semantics ]", () => {
  let emitter = new EventEmitter();

  beforeEach(() => {
    emitter = new EventEmitter();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("When the listeners change during an emit", () => {
    it("should not call a listener added during the emit until the next one", () => {
      const late = vi.fn();
      emitter.on("event", () => emitter.on("event", late));

      emitter.emit("event", "data");

      expect(late).not.toHaveBeenCalled();

      emitter.emit("event", "data");

      expect(late).toHaveBeenCalledTimes(1);
    });

    it("should still call a listener removed by an earlier listener of the same emit", () => {
      const removed = vi.fn();
      emitter.on("event", () => emitter.off("event", removed));
      emitter.on("event", removed);

      emitter.emit("event", "data");
      emitter.emit("event", "data");

      expect(removed).toHaveBeenCalledTimes(1);
    });

    it("should call a listener once per emit when it subscribes itself again", () => {
      let calls = 0;
      const resubscribing = () => {
        calls += 1;
        emitter.off("event", resubscribing);
        emitter.on("event", resubscribing);
      };
      emitter.on("event", resubscribing);

      emitter.emit("event", "data");
      emitter.emit("event", "data");

      expect(calls).toBe(2);
      expect(emitter.listenerCount("event")).toBe(1);
    });

    it("should let a listener emit another event", () => {
      const order: string[] = [];
      emitter.on("first", () => {
        order.push("first");
        emitter.emit("second", "data");
      });
      emitter.on("second", () => order.push("second"));

      emitter.emit("first", "data");

      expect(order).toStrictEqual(["first", "second"]);
    });
  });

  describe("When a listener is added more than once", () => {
    it("should call it once for every time it was added", () => {
      const listener = vi.fn();
      emitter.on("event", listener);
      emitter.on("event", listener);

      emitter.emit("event", "data");

      expect(listener).toHaveBeenCalledTimes(2);
      expect(emitter.listenerCount("event")).toBe(2);
    });

    it("should remove one of them with every off call", () => {
      const listener = vi.fn();
      emitter.on("event", listener);
      emitter.on("event", listener);

      emitter.off("event", listener);
      emitter.emit("event", "data");

      expect(listener).toHaveBeenCalledTimes(1);
      expect(emitter.listenerCount("event")).toBe(1);

      emitter.off("event", listener);

      expect(emitter.listenerCount("event")).toBe(0);
    });

    it("should ignore the removal of a listener which was never added", () => {
      const listener = vi.fn();
      emitter.on("event", listener);

      emitter.off("event", () => {});
      emitter.off("other", listener);
      emitter.emit("event", "data");

      expect(listener).toHaveBeenCalledTimes(1);
    });
  });

  describe("When a listener is added for one call", () => {
    it("should pass the data and remove it after the first event", () => {
      const listener = vi.fn();
      emitter.once("event", listener);

      emitter.emit("event", "first");
      emitter.emit("event", "second");

      expect(listener).toHaveBeenCalledExactlyOnceWith("first");
      expect(emitter.listenerCount("event")).toBe(0);
    });

    it("should be removable with the function which was passed", () => {
      const listener = vi.fn();
      emitter.once("event", listener);

      emitter.off("event", listener);
      emitter.emit("event", "data");

      expect(listener).not.toHaveBeenCalled();
      expect(emitter.listenerCount("event")).toBe(0);
    });

    it("should list the function which was passed, not its wrapper", () => {
      const listener = () => {};
      emitter.once("event", listener);

      expect(emitter.listeners("event")).toStrictEqual([listener]);
      expect(emitter.rawListeners("event")[0]).not.toBe(listener);
    });

    it("should call it before the others when it is prepended", () => {
      const order: string[] = [];
      emitter.on("event", () => order.push("regular"));
      emitter.prependOnceListener("event", () => order.push("prepended once"));
      emitter.prependListener("event", () => order.push("prepended"));

      emitter.emit("event", "data");
      emitter.emit("event", "data");

      expect(order).toStrictEqual(["prepended", "prepended once", "regular", "prepended", "regular"]);
    });
  });

  describe("When the listeners are listed", () => {
    it("should forget the event when its last listener is removed", () => {
      const first = () => {};
      const second = () => {};
      emitter.on("event", first);
      emitter.on("event", second);

      emitter.off("event", first);

      expect(emitter.eventNames()).toStrictEqual(["event"]);

      emitter.off("event", second);

      expect(emitter.eventNames()).toStrictEqual([]);
      expect(emitter.listeners("event")).toStrictEqual([]);
    });

    it("should return a copy of the listeners", () => {
      const listener = () => {};
      emitter.on("event", listener);

      emitter.listeners("event").pop();
      emitter.rawListeners("event").pop();

      expect(emitter.listenerCount("event")).toBe(1);
    });

    it("should remove the listeners of one event only", () => {
      const kept = vi.fn();
      const removed = vi.fn();
      emitter.on("kept", kept);
      emitter.on("removed", removed);
      emitter.on("removed", removed);

      expect(emitter.removeAllListeners("removed")).toBe(emitter);
      emitter.emit("kept", "data");
      emitter.emit("removed", "data");

      expect(kept).toHaveBeenCalledTimes(1);
      expect(removed).not.toHaveBeenCalled();
      expect(emitter.eventNames()).toStrictEqual(["kept"]);
    });

    it("should use symbols as event names", () => {
      const name = Symbol("event");
      const listener = vi.fn();
      const counts: number[] = [];
      emitter.onListener(String(name), (count) => counts.push(count));

      emitter.on(name, listener);
      emitter.emit(name, "data");
      emitter.off(name, listener);

      expect(listener).toHaveBeenCalledExactlyOnceWith("data");
      expect(counts).toStrictEqual([1, 0]);
      expect(emitter.eventNames()).toHaveLength(1);
    });
  });

  describe("When there are many listeners", () => {
    it("should not warn about the number of the listeners", () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      const emitWarning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
      const listener = vi.fn();

      for (let index = 0; index < 1001; index += 1) {
        emitter.on("event", () => listener());
      }
      emitter.emit("event", "data");

      expect(listener).toHaveBeenCalledTimes(1001);
      expect(warn).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
      expect(emitWarning).not.toHaveBeenCalled();
    });

    it("should keep the limit which was set", () => {
      expect(emitter.setMaxListeners(1000)).toBe(emitter);
      expect(emitter.getMaxListeners()).toBe(1000);
    });
  });

  describe("When a listener throws", () => {
    it("should call the listeners added after it and throw the error outside of the emit", async () => {
      const listenerError = new Error("Broken listener");
      const next = vi.fn();
      emitter.on("event", () => {
        throw listenerError;
      });
      emitter.on("event", next);
      let hadListeners = false;

      const errors = await getThrownErrors(() => {
        hadListeners = emitter.emit("event", "data");
      });

      expect(errors).toStrictEqual([listenerError]);
      expect(next).toHaveBeenCalledExactlyOnceWith("data");
      expect(hadListeners).toBeTrue();
    });

    it("should call the listeners when an emit observer throws", async () => {
      const observerError = new Error("Broken observer");
      const listener = vi.fn();
      emitter.onEmit(() => {
        throw observerError;
      });
      emitter.on("event", listener);

      const errors = await getThrownErrors(() => {
        emitter.emit("event", "data");
      });

      expect(errors).toStrictEqual([observerError]);
      expect(listener).toHaveBeenCalledTimes(1);
    });
  });

  describe("When the listener is called", () => {
    it("should bind it to the emitter", () => {
      const listener = vi.fn();
      emitter.on("event", listener);

      emitter.emit("event", "data");

      expect(listener.mock.contexts).toStrictEqual([emitter]);
    });

    it("should emit an event without data", () => {
      const listener = vi.fn();
      emitter.on("event", listener);

      expect(emitter.emit("event")).toBeTrue();
      expect(listener).toHaveBeenCalledExactlyOnceWith(undefined);
    });
  });

  describe("When the listeners are observed", () => {
    it("should stop reporting to the observers after every listener is removed", () => {
      const observer = vi.fn();
      emitter.onListener("event", observer);

      emitter.removeAllListeners();
      emitter.on("event", () => {});

      expect(observer).not.toHaveBeenCalled();
    });

    it("should keep the other observers when one of them is removed", () => {
      const counts: number[] = [];
      const removed = vi.fn();
      const unsubscribe = emitter.onListener("event", removed);
      emitter.onListener("event", (count) => counts.push(count));

      unsubscribe();
      unsubscribe();
      emitter.on("event", () => {});

      expect(removed).not.toHaveBeenCalled();
      expect(counts).toStrictEqual([1]);
    });
  });
});
