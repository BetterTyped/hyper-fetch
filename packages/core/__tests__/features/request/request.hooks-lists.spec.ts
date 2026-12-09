import { Client } from "client";

/**
 * A request is created by every setter and every `send()`, and most requests never get a listener. The lists of the
 * `$hooks` are made by the first listener of a hook, so everything which reads them has to work on a request
 * without any.
 */
describe("Request [ $hooks lists ]", () => {
  const names = [
    "onBeforeSent",
    "onRequestStart",
    "onResponseStart",
    "onUploadProgress",
    "onDownloadProgress",
    "onResponse",
    "onRetry",
    "onRemove",
  ] as const;

  let client = new Client({ url: "http://localhost:3000" });
  const create = () => client.createRequest<{ response: { name: string } }>()({ endpoint: "/users/:userId" });

  beforeEach(() => {
    client = new Client({ url: "http://localhost:3000" });
  });

  describe("When the request has no listeners", () => {
    it("should keep every subscriber and helper as its own property", () => {
      const { $hooks } = create();

      expect(Object.keys($hooks)).toStrictEqual([...names, "__emit", "__has", "__hasAny", "__snapshot"]);
      Object.values($hooks).forEach((member) => {
        expect(member).toBeFunction();
      });
    });

    it("should tell that no hook has a listener", () => {
      const { $hooks } = create();

      expect($hooks.__hasAny()).toBeFalse();
      names.forEach((name) => {
        expect($hooks.__has(name)).toBeFalse();
      });
    });

    it("should give an empty list for every hook in the snapshot", () => {
      const { $hooks } = create();

      const snapshot = $hooks.__snapshot();

      expect(Object.keys(snapshot)).toStrictEqual([...names]);
      names.forEach((name) => {
        expect(snapshot[name]).toStrictEqual([]);
      });
    });

    it("should emit to nobody without failing", () => {
      const { $hooks } = create();

      names.forEach((name) => {
        expect(() => $hooks.__emit(name, { requestId: "1" })).not.toThrow();
      });
      expect($hooks.__hasAny()).toBeFalse();
    });
  });

  describe.each(names)("When %s gets a listener", (name) => {
    it("should tell that only this hook has a listener", () => {
      const { $hooks } = create();

      $hooks[name](vi.fn());

      expect($hooks.__hasAny()).toBeTrue();
      names.forEach((other) => {
        expect($hooks.__has(other)).toBe(other === name);
      });
    });

    it("should call the listener with the data of the event", () => {
      const { $hooks } = create();
      const listener = vi.fn();
      const data = { requestId: "1" };
      $hooks[name](listener);

      $hooks.__emit(name, data);

      expect(listener).toHaveBeenCalledOnce();
      expect(listener).toHaveBeenCalledWith(data);
    });

    it("should not call the listener for the other hooks", () => {
      const { $hooks } = create();
      const listener = vi.fn();
      $hooks[name](listener);

      names.filter((other) => other !== name).forEach((other) => $hooks.__emit(other, { requestId: "1" }));

      expect(listener).not.toHaveBeenCalled();
    });

    it("should have no listeners again once it is unsubscribed", () => {
      const { $hooks } = create();
      const listener = vi.fn();
      const unsubscribe = $hooks[name](listener);

      unsubscribe();
      $hooks.__emit(name, { requestId: "1" });

      expect(listener).not.toHaveBeenCalled();
      expect($hooks.__has(name)).toBeFalse();
      expect($hooks.__hasAny()).toBeFalse();
      expect($hooks.__snapshot()[name]).toStrictEqual([]);
    });

    it("should put only this listener in the snapshot", () => {
      const { $hooks } = create();
      const listener = vi.fn();
      $hooks[name](listener);

      const snapshot = $hooks.__snapshot();

      names.forEach((other) => {
        expect(snapshot[other]).toStrictEqual(other === name ? [listener] : []);
      });
    });
  });

  describe("When listeners are added and removed", () => {
    it("should call the listeners in the order they were added", () => {
      const { $hooks } = create();
      const order: string[] = [];
      $hooks.onResponse(() => order.push("first"));
      $hooks.onResponse(() => order.push("second"));
      $hooks.onResponse(() => order.push("third"));

      $hooks.__emit("onResponse", {});

      expect(order).toStrictEqual(["first", "second", "third"]);
    });

    it("should work with a subscriber taken out of the hooks", () => {
      const request = create();
      const { onResponse, __emit, __has } = request.$hooks;
      const listener = vi.fn();

      const unsubscribe = onResponse(listener);
      __emit("onResponse", {});
      unsubscribe();
      __emit("onResponse", {});

      expect(listener).toHaveBeenCalledOnce();
      expect(__has("onResponse")).toBeFalse();
    });

    it("should not call a listener added by another one for the same event", () => {
      const { $hooks } = create();
      const late = vi.fn();
      $hooks.onResponse(() => {
        $hooks.onResponse(late);
      });

      $hooks.__emit("onResponse", {});
      expect(late).not.toHaveBeenCalled();

      $hooks.__emit("onResponse", {});
      expect(late).toHaveBeenCalledOnce();
    });

    it("should keep the listener of a hook when the first listener of another hook is added", () => {
      const { $hooks } = create();
      const onResponse = vi.fn();
      $hooks.onResponse(onResponse);

      $hooks.onRetry(vi.fn());
      $hooks.__emit("onResponse", {});

      expect(onResponse).toHaveBeenCalledOnce();
    });

    it("should let an unsubscribed listener be added again", () => {
      const { $hooks } = create();
      const listener = vi.fn();
      $hooks.onResponse(listener)();

      $hooks.onResponse(listener);
      $hooks.__emit("onResponse", {});

      expect(listener).toHaveBeenCalledOnce();
    });

    it("should remove one of two equal listeners with one unsubscribe", () => {
      const { $hooks } = create();
      const listener = vi.fn();
      const unsubscribe = $hooks.onResponse(listener);
      $hooks.onResponse(listener);

      unsubscribe();
      $hooks.__emit("onResponse", {});

      expect(listener).toHaveBeenCalledOnce();
      expect($hooks.__has("onResponse")).toBeTrue();
    });
  });

  describe("When requests are made from each other", () => {
    it("should give every request lists of its own", () => {
      const first = create();
      const second = create();
      const listener = vi.fn();

      first.$hooks.onResponse(listener);
      second.$hooks.__emit("onResponse", {});

      expect(listener).not.toHaveBeenCalled();
      expect(second.$hooks.__hasAny()).toBeFalse();
    });

    it("should give a request made from one without listeners no listeners", () => {
      const request = create();

      const variant = request.setParams({ userId: 1 });

      expect(variant.$hooks).not.toBe(request.$hooks);
      expect(variant.$hooks.__hasAny()).toBeFalse();
    });

    it("should not give the listeners added later to the requests made before", () => {
      const request = create();
      const variant = request.setParams({ userId: 1 });
      const listener = vi.fn();

      request.$hooks.onResponse(listener);
      variant.$hooks.__emit("onResponse", {});

      expect(listener).not.toHaveBeenCalled();
    });

    it("should copy only the hooks which have listeners", () => {
      const request = create();
      const listener = vi.fn();
      request.$hooks.onRetry(listener);

      const variant = request.setParams({ userId: 1 });

      expect(variant.$hooks.__has("onRetry")).toBeTrue();
      names
        .filter((name) => name !== "onRetry")
        .forEach((name) => {
          expect(variant.$hooks.__has(name)).toBeFalse();
        });
      expect(variant.$hooks.__snapshot().onRetry).toStrictEqual([listener]);
    });

    it("should keep the listeners of the copy apart from the ones it was copied from", () => {
      const request = create();
      const inherited = vi.fn();
      const added = vi.fn();
      const unsubscribe = request.$hooks.onResponse(inherited);
      const variant = request.setParams({ userId: 1 });

      variant.$hooks.onResponse(added);
      unsubscribe();
      request.$hooks.__emit("onResponse", {});
      variant.$hooks.__emit("onResponse", {});

      expect(added).toHaveBeenCalledOnce();
      expect(inherited).toHaveBeenCalledOnce();
      expect(request.$hooks.__hasAny()).toBeFalse();
    });

    it("should not copy a hook whose only listener was unsubscribed", () => {
      const request = create();
      request.$hooks.onResponse(vi.fn())();

      const variant = request.setParams({ userId: 1 });

      expect(variant.$hooks.__hasAny()).toBeFalse();
      expect(variant.$hooks.__snapshot().onResponse).toStrictEqual([]);
    });
  });
});
