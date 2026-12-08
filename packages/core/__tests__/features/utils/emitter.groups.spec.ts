import { EventEmitter } from "utils";

/** Events named `a:*` are group 0, `b:*` group 1, the rest belongs to no group */
const getGroup = (event: string | symbol) => {
  const name = String(event);
  if (name.startsWith("a:")) {
    return 0;
  }
  if (name.startsWith("b:")) {
    return 1;
  }
  return -1;
};

describe("EventEmitter [ Groups ]", () => {
  let emitter = new EventEmitter({ getGroup });

  beforeEach(() => {
    emitter = new EventEmitter({ getGroup });
  });

  describe("When the events are sorted into groups", () => {
    it("should count the listeners of every event of a group together", () => {
      const listener = () => {};

      emitter.on("a:first", listener);
      emitter.on("a:second", listener);
      emitter.on("b:first", listener);

      expect(emitter.groupListenerCount(0)).toBe(2);
      expect(emitter.groupListenerCount(1)).toBe(1);
    });

    it("should count down when the listeners are removed", () => {
      const first = () => {};
      const second = () => {};
      emitter.on("a:event", first);
      emitter.on("a:event", second);
      emitter.on("a:other", first);

      emitter.off("a:event", first);
      expect(emitter.groupListenerCount(0)).toBe(2);

      emitter.off("a:event", second);
      emitter.off("a:other", first);
      expect(emitter.groupListenerCount(0)).toBe(0);
    });

    it("should count the listeners added and removed with the aliases and at the front", () => {
      const listener = () => {};

      emitter.addListener("a:event", listener);
      emitter.prependListener("a:event", () => {});
      emitter.prependOnceListener("a:event", () => {});
      expect(emitter.groupListenerCount(0)).toBe(3);

      emitter.removeListener("a:event", listener);
      expect(emitter.groupListenerCount(0)).toBe(2);
    });

    it("should count a function added twice to an event twice", () => {
      const listener = () => {};

      emitter.on("a:event", listener);
      emitter.on("a:event", listener);
      expect(emitter.groupListenerCount(0)).toBe(2);

      emitter.off("a:event", listener);
      expect(emitter.groupListenerCount(0)).toBe(1);
    });

    it("should not count the removal of a listener which was not there", () => {
      const listener = () => {};
      emitter.on("a:event", listener);

      emitter.off("a:event", () => {});
      emitter.off("a:missing", listener);
      emitter.off("a:event", listener);
      emitter.off("a:event", listener);

      expect(emitter.groupListenerCount(0)).toBe(0);

      emitter.on("a:event", listener);
      expect(emitter.groupListenerCount(0)).toBe(1);
    });

    it("should count a listener added with once until it was called", () => {
      const spy = vi.fn();
      emitter.once("a:event", spy);
      expect(emitter.groupListenerCount(0)).toBe(1);

      emitter.emit("a:event", "data");

      expect(spy).toHaveBeenCalledTimes(1);
      expect(emitter.groupListenerCount(0)).toBe(0);
    });

    it("should count a listener added with once and removed by its function", () => {
      const listener = () => {};
      emitter.once("a:event", listener);
      emitter.once("a:event", () => {});

      emitter.off("a:event", listener);

      expect(emitter.groupListenerCount(0)).toBe(1);
    });

    it("should count down by all the listeners of an event removed at once", () => {
      emitter.on("a:event", () => {});
      emitter.on("a:event", () => {});
      emitter.on("a:other", () => {});
      emitter.on("b:event", () => {});

      emitter.removeAllListeners("a:event");

      expect(emitter.groupListenerCount(0)).toBe(1);
      expect(emitter.groupListenerCount(1)).toBe(1);

      emitter.removeAllListeners("a:missing");
      expect(emitter.groupListenerCount(0)).toBe(1);
    });

    it("should count from zero after every listener was removed", () => {
      emitter.on("a:event", () => {});
      emitter.on("b:event", () => {});

      emitter.removeAllListeners();

      expect(emitter.groupListenerCount(0)).toBe(0);
      expect(emitter.groupListenerCount(1)).toBe(0);

      emitter.on("b:event", () => {});
      expect(emitter.groupListenerCount(1)).toBe(1);
    });

    it("should keep the count equal to the listeners of the events through any order of changes", () => {
      const listeners = [() => {}, () => {}, () => {}];
      const names = ["a:one", "a:two", "b:one", "other"];
      const total = (prefix: string) =>
        emitter
          .eventNames()
          .filter((name) => String(name).startsWith(prefix))
          .reduce((sum, name) => sum + emitter.listenerCount(name), 0);

      // A fixed, mixed sequence of every way to add and remove a listener
      for (let step = 0; step < 400; step += 1) {
        const name = names[step % names.length];
        const listener = listeners[(step * 7) % listeners.length];
        const action = (step * 5) % 6;

        if (action === 0) {
          emitter.on(name, listener);
        }
        if (action === 1) {
          emitter.off(name, listener);
        }
        if (action === 2) {
          emitter.once(name, listener);
        }
        if (action === 3) {
          emitter.prependListener(name, listener);
        }
        if (action === 4) {
          emitter.emit(name, step);
        }
        if (action === 5 && step % 30 === 5) {
          emitter.removeAllListeners(name);
        }

        expect(emitter.groupListenerCount(0)).toBe(total("a:"));
        expect(emitter.groupListenerCount(1)).toBe(total("b:"));
      }
    });

    it("should not count the events of no group", () => {
      emitter.on("other", () => {});

      expect(emitter.groupListenerCount(0)).toBe(0);
      expect(emitter.groupListenerCount(1)).toBe(0);
      expect(emitter.groupListenerCount(-1)).toBe(0);
    });

    it("should deliver the events as an emitter without groups does", () => {
      const spy = vi.fn();
      emitter.on("a:event", spy);
      emitter.on("other", spy);

      emitter.emit("a:event", 1);
      emitter.emit("other", 2);

      expect(spy.mock.calls).toStrictEqual([[1], [2]]);
    });
  });

  describe("When the events are not sorted into groups", () => {
    it("should report no listeners for any group", () => {
      const plain = new EventEmitter();

      plain.on("a:event", () => {});

      expect(plain.getGroup).toBeUndefined();
      expect(plain.groupListenerCount(0)).toBe(0);
    });

    it("should expose the function which sorts the events", () => {
      expect(emitter.getGroup).toBe(getGroup);
    });
  });
});
