import { createClient } from "@hyper-fetch/core";
import { createHttpMockingServer } from "@hyper-fetch/testing";
import { act } from "@testing-library/react";

import { renderUseRequestEvents } from "../../../utils";

const { resetMocks, startServer, stopServer } = createHttpMockingServer();

describe("useRequestEvents [ Base ]", () => {
  let client = createClient({
    url: "http://localhost:3000",
  });

  let request = client.createRequest()({
    endpoint: "/shared-endpoint",
  });

  beforeAll(() => {
    startServer();
  });

  afterEach(() => {
    resetMocks();
  });

  afterAll(() => {
    stopServer();
  });

  beforeEach(() => {
    client = createClient({
      url: "http://localhost:3000",
    });
    request = client.createRequest()({
      endpoint: "/shared-endpoint",
    });

    vi.resetModules();
  });

  describe("When using the useRequestEvents", () => {
    it("should initialize with default state", async () => {
      const { result } = renderUseRequestEvents(request);
      expect(result.current).toBeDefined();
    });

    it("should not change loading state during cache processing", async () => {
      const spy = vi.fn();
      const { result, rerender } = renderUseRequestEvents(request, {
        actions: { setLoading: spy },
        getIsDataProcessing: () => false,
      });

      act(() => {
        result.current[1].addCacheDataListener(request);
        request.client.requestManager.events.emitLoading({
          request,
          requestId: "1",
          loading: true,
          isRetry: false,
          isOffline: false,
        });
      });

      expect(spy).toHaveBeenCalledTimes(1);

      rerender({
        getIsDataProcessing: () => true,
      });

      act(() => {
        result.current[1].addCacheDataListener(request);
        request.client.requestManager.events.emitLoading({
          request,
          requestId: "1",
          loading: true,
          isRetry: false,
          isOffline: false,
        });
      });

      // No record of the new call
      expect(spy).toHaveBeenCalledTimes(1);
    });

    it("should abort requests with matching abort key", async () => {
      const { result } = renderUseRequestEvents(request);

      // Create a spy on the dispatcher's delete method
      const deleteSpy = vi.spyOn(request.client.fetchDispatcher, "delete");

      act(() => {
        request.client.fetchDispatcher.addRunningRequest(request.queryKey, "1", request);
        result.current[0].abort();
      });

      expect(deleteSpy).toHaveBeenCalled();
    });

    it("should not abort requests if abort key does not match", async () => {
      const { result } = renderUseRequestEvents(request);

      // Create a spy on the dispatcher's delete method
      const deleteSpy = vi.spyOn(request.client.fetchDispatcher, "delete");
      const clone = request.clone().setAbortKey("completely-different-key");

      act(() => {
        request.client.fetchDispatcher.addRunningRequest(clone.queryKey, "1234", clone);
        result.current[0].abort();
      });

      expect(deleteSpy).not.toHaveBeenCalled();
    });
  });

  describe("When listeners are attached after unmount", () => {
    const countListeners = () => {
      const { requestManager, cache } = request.client;
      const count = (emitter: typeof cache.emitter | typeof requestManager.emitter) =>
        emitter.eventNames().reduce((sum, name) => sum + emitter.listenerCount(name), 0);
      return count(requestManager.emitter) + count(cache.emitter);
    };

    it("should not attach cache data listeners and return a no-op cleanup", () => {
      const { result, unmount } = renderUseRequestEvents(request);
      unmount();
      const listeners = countListeners();

      const stop = result.current[1].addCacheDataListener(request);

      expect(countListeners()).toBe(listeners);
      expect(() => stop()).not.toThrow();
      expect(countListeners()).toBe(listeners);
    });

    it("should not attach lifecycle listeners and return a no-op cleanup", () => {
      const { result, unmount } = renderUseRequestEvents(request);
      unmount();
      const listeners = countListeners();

      const stopQueue = result.current[1].addLifecycleListeners(request);
      const stopRequest = result.current[1].addLifecycleListeners(request, "request-id");

      expect(countListeners()).toBe(listeners);
      expect(() => stopQueue()).not.toThrow();
      expect(() => stopRequest()).not.toThrow();
      expect(countListeners()).toBe(listeners);
    });
  });
});
