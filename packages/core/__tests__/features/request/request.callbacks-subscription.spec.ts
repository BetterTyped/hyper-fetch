import type { ClientInstance } from "client";

import { createControlledClient, flushPromises } from "../../utils/controlled-adapter.utils";

/**
 * A call listens only for the events somebody asked for: every `send()` needs its response and its removal from the
 * queue, the rest of the lifecycle is subscribed when a callback or a `$hooks` listener exists for it.
 */
describe("Request [ Callbacks subscription ]", () => {
  const lifecycleCallbacks = ["onRequestStart", "onResponseStart", "onUploadProgress", "onDownloadProgress"] as const;

  const setup = () => {
    const { client, calls } = createControlledClient();
    const request = client.createRequest<{ response: any; payload: any; error: any }>()({
      endpoint: "/subscription",
      method: "POST",
    });

    return { client, calls, request };
  };

  const countListeners = (client: ClientInstance) => {
    const { emitter } = client.requestManager;
    return emitter.eventNames().reduce((sum, name) => sum + emitter.listenerCount(name), 0);
  };

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("When the request is sent without callbacks", () => {
    it("should listen only for the response and the removal", async () => {
      const { client, request, calls } = setup();

      const sent = request.send();
      await flushPromises();

      expect(countListeners(client)).toBe(2);

      await calls[0].succeed("done");

      await expect(sent).resolves.toHaveProperty("data", "done");
      expect(countListeners(client)).toBe(0);
    });

    it("should add one listener for the settlement of an optimistic update", async () => {
      const { client, request, calls } = setup();

      const sent = request.send({ optimistic: () => ({}) });
      await flushPromises();

      expect(countListeners(client)).toBe(3);

      await calls[0].succeed("done");
      await sent;

      expect(countListeners(client)).toBe(0);
    });

    it("should not listen for anything with exec", async () => {
      const { client, request, calls } = setup();

      const sent = request.exec();
      await flushPromises();

      expect(countListeners(client)).toBe(0);

      await calls[0].succeed("done");

      await expect(sent).resolves.toHaveProperty("data", "done");
    });
  });

  describe.each(["send", "exec"] as const)("When callbacks are given to %s", (method) => {
    const baseListeners = method === "send" ? 2 : 0;

    it.each(lifecycleCallbacks)("should add one listener for %s and call it", async (name) => {
      const { client, request, calls } = setup();
      const callback = vi.fn();

      const sent = request[method]({ [name]: callback });
      await flushPromises();

      expect(countListeners(client)).toBe(baseListeners + 1);

      await calls[0].succeed("done");
      await sent;

      expect(callback).toHaveBeenCalled();
      expect(countListeners(client)).toBe(0);
    });

    it("should add one listener for onRetry", async () => {
      const { client, request, calls } = setup();

      const sent = request[method]({ onRetry: () => {} });
      await flushPromises();

      expect(countListeners(client)).toBe(baseListeners + 1);

      await calls[0].succeed("done");
      await sent;

      expect(countListeners(client)).toBe(0);
    });

    it("should listen for every callback which was given", async () => {
      const { client, request, calls } = setup();
      const callbacks = {
        onRequestStart: vi.fn(),
        onResponseStart: vi.fn(),
        onUploadProgress: vi.fn(),
        onDownloadProgress: vi.fn(),
        onRetry: vi.fn(),
      };

      const sent = request[method](callbacks);
      await flushPromises();

      expect(countListeners(client)).toBe(baseListeners + 5);

      await calls[0].succeed("done");
      await sent;

      expect(callbacks.onRequestStart).toHaveBeenCalledTimes(1);
      expect(callbacks.onResponseStart).toHaveBeenCalledTimes(1);
      expect(callbacks.onUploadProgress).toHaveBeenCalled();
      expect(callbacks.onDownloadProgress).toHaveBeenCalled();
      expect(countListeners(client)).toBe(0);
    });
  });

  describe.each(["send", "exec"] as const)("When the request has hooks and is sent with %s", (method) => {
    const baseListeners = method === "send" ? 2 : 0;

    it.each(lifecycleCallbacks)("should add one listener for the %s hook and call it", async (name) => {
      const { client, request, calls } = setup();
      const hook = vi.fn();
      request.$hooks[name](hook);

      const sent = request[method]();
      await flushPromises();

      expect(countListeners(client)).toBe(baseListeners + 1);

      await calls[0].succeed("done");
      await sent;

      expect(hook).toHaveBeenCalled();
      expect(countListeners(client)).toBe(0);
    });

    it("should stop listening for a hook which was removed before the request was sent", async () => {
      const { client, request, calls } = setup();
      const hook = vi.fn();
      const removeHook = request.$hooks.onRequestStart(hook);
      removeHook();

      const sent = request[method]();
      await flushPromises();

      expect(countListeners(client)).toBe(baseListeners);

      await calls[0].succeed("done");
      await sent;

      expect(hook).not.toHaveBeenCalled();
    });

    it.each(lifecycleCallbacks)("should hear the %s hook added to the sent request in onBeforeSent", async (name) => {
      const { client, request, calls } = setup();
      const hook = vi.fn();

      const sent = request[method]({
        onBeforeSent: ({ request: sentRequest }) => {
          sentRequest.$hooks[name](hook);
        },
      });
      await flushPromises();

      expect(countListeners(client)).toBe(baseListeners + 1);

      await calls[0].succeed("done");
      await sent;

      expect(hook).toHaveBeenCalled();
      expect(countListeners(client)).toBe(0);
    });

    it("should hear a hook added by the onBeforeSent hook of the request", async () => {
      const { request, calls } = setup();
      const hook = vi.fn();
      request.$hooks.onBeforeSent(({ request: sentRequest }) => {
        sentRequest.$hooks.onResponseStart(hook);
      });

      const sent = request[method]();
      await flushPromises();
      await calls[0].succeed("done");
      await sent;

      expect(hook).toHaveBeenCalledTimes(1);
    });
  });

  describe("When a failed request is retried", () => {
    it("should call the onRetry callback and hook of a send", async () => {
      const { request, calls } = setup();
      const onRetry = vi.fn();
      const hook = vi.fn();
      const retried = request.setRetry(1).setRetryTime(0);
      retried.$hooks.onRetry(hook);

      const sent = retried.send({ onRetry });
      await flushPromises();
      await calls[0].fail({ message: "Failed" }, 500);
      await flushPromises();
      await calls[1].succeed("done");

      await expect(sent).resolves.toHaveProperty("data", "done");
      expect(onRetry).toHaveBeenCalledTimes(1);
      expect(hook).toHaveBeenCalledTimes(1);
    });

    it("should keep only the base listeners between the attempts of a send without callbacks", async () => {
      const { client, request, calls } = setup();

      const sent = request.setRetry(1).setRetryTime(0).send();
      await flushPromises();
      await calls[0].fail({ message: "Failed" }, 500);
      await flushPromises();

      expect(countListeners(client)).toBe(2);

      await calls[1].succeed("done");
      await sent;

      expect(countListeners(client)).toBe(0);
    });
  });
});
