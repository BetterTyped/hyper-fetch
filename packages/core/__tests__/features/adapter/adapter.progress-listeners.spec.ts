import { getAdapterBindings } from "adapter";
import { Client } from "client";

/**
 * Progress is counted for the listeners: a request nobody watches does not build the progress data or emit it. The
 * check is made with every event, so a listener added during the transfer gets the next one.
 */
describe("Adapter [ Progress listeners ]", () => {
  const requestId = "progress-listeners-test";

  const setup = async () => {
    const client = new Client({ url: "http://localhost:9000" });
    const request = client.createRequest<{ response: string; payload: string }>()({ endpoint: "/progress" });
    const bindings = await getAdapterBindings({
      request,
      requestId,
      resolve: () => null,
      onStartTime: () => null,
      internalErrorMapping: (error) => error,
    });
    const emitUpload = vi.spyOn(client.requestManager.events, "emitUploadProgress");
    const emitDownload = vi.spyOn(client.requestManager.events, "emitDownloadProgress");

    return { ...bindings, client, request, emitUpload, emitDownload };
  };

  const upload = (bindings: Awaited<ReturnType<typeof setup>>) => {
    bindings.onRequestStart();
    bindings.onRequestProgress({ total: 100, loaded: 50 });
    bindings.onRequestEnd();
  };

  const download = (bindings: Awaited<ReturnType<typeof setup>>) => {
    bindings.onResponseStart();
    bindings.onResponseProgress({ total: 100, loaded: 50 });
    bindings.onResponseEnd();
  };

  describe("When nobody listens for the progress", () => {
    it("should not emit the upload progress", async () => {
      const bindings = await setup();

      upload(bindings);

      expect(bindings.emitUpload).not.toHaveBeenCalled();
    });

    it("should not emit the download progress", async () => {
      const bindings = await setup();

      download(bindings);

      expect(bindings.emitDownload).not.toHaveBeenCalled();
    });

    it("should still announce the start of the request and of the response", async () => {
      const bindings = await setup();
      const onRequestStart = vi.fn();
      const onResponseStart = vi.fn();
      bindings.client.requestManager.events.onRequestStartById(requestId, onRequestStart);
      bindings.client.requestManager.events.onResponseStartById(requestId, onResponseStart);

      upload(bindings);
      download(bindings);

      expect(onRequestStart).toHaveBeenCalledTimes(1);
      expect(onResponseStart).toHaveBeenCalledTimes(1);
    });

    it("should still give the timestamps of the progress", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(5000);
      const bindings = await setup();

      expect(bindings.onRequestStart()).toBe(5000);
      expect(bindings.onRequestProgress({ total: 100, loaded: 50 })).toBe(5000);
      expect(bindings.onRequestEnd()).toBe(5000);
      expect(bindings.onResponseStart()).toBe(5000);
      expect(bindings.onResponseProgress({ total: 100, loaded: 50 })).toBe(5000);
      expect(bindings.onResponseEnd()).toBe(5000);

      vi.useRealTimers();
    });
  });

  describe("When the upload progress has a listener", () => {
    it("should emit it for a listener of the request id", async () => {
      const bindings = await setup();
      const loaded: number[] = [];
      bindings.client.requestManager.events.onUploadProgressById(requestId, (data) => loaded.push(data.loaded));

      upload(bindings);

      expect(loaded).toStrictEqual([0, 50, 100]);
    });

    it("should emit it for a listener of the query key", async () => {
      const bindings = await setup();
      const loaded: number[] = [];
      bindings.client.requestManager.events.onUploadProgressByQueue(bindings.request.queryKey, (data) =>
        loaded.push(data.loaded),
      );

      upload(bindings);

      expect(loaded).toStrictEqual([0, 50, 100]);
    });

    it("should emit it for a listener of every request", async () => {
      const bindings = await setup();
      const loaded: number[] = [];
      bindings.client.requestManager.events.onUploadProgress((data) => loaded.push(data.loaded));

      upload(bindings);

      expect(loaded).toStrictEqual([0, 50, 100]);
    });

    it("should emit it for an observer of every event", async () => {
      const bindings = await setup();
      const events: string[] = [];
      bindings.client.requestManager.emitter.onEmit((event) => events.push(event));

      upload(bindings);

      expect(bindings.emitUpload).toHaveBeenCalledTimes(3);
      expect(events.some((event) => event.includes(requestId))).toBeTrue();
    });

    it("should not count the download progress for it", async () => {
      const bindings = await setup();
      bindings.client.requestManager.events.onUploadProgressById(requestId, () => {});

      download(bindings);

      expect(bindings.emitDownload).not.toHaveBeenCalled();
    });

    it("should give the next progress to a listener added during the upload", async () => {
      const bindings = await setup();
      const loaded: number[] = [];

      bindings.onRequestStart();
      bindings.onRequestProgress({ total: 100, loaded: 25 });
      const unsubscribe = bindings.client.requestManager.events.onUploadProgressById(requestId, (data) =>
        loaded.push(data.loaded),
      );
      bindings.onRequestProgress({ total: 100, loaded: 50 });
      unsubscribe();
      bindings.onRequestProgress({ total: 100, loaded: 75 });
      bindings.onRequestEnd();

      expect(loaded).toStrictEqual([50]);
      expect(bindings.emitUpload).toHaveBeenCalledTimes(1);
    });
  });

  describe("When the download progress has a listener", () => {
    it("should emit it for a listener of the request id", async () => {
      const bindings = await setup();
      const loaded: number[] = [];
      bindings.client.requestManager.events.onDownloadProgressById(requestId, (data) => loaded.push(data.loaded));

      download(bindings);

      expect(loaded).toStrictEqual([0, 50, 100]);
    });

    it("should emit it for a listener of the query key", async () => {
      const bindings = await setup();
      const loaded: number[] = [];
      bindings.client.requestManager.events.onDownloadProgressByQueue(bindings.request.queryKey, (data) =>
        loaded.push(data.loaded),
      );

      download(bindings);

      expect(loaded).toStrictEqual([0, 50, 100]);
    });

    it("should emit it for a listener of every request", async () => {
      const bindings = await setup();
      const loaded: number[] = [];
      bindings.client.requestManager.events.onDownloadProgress((data) => loaded.push(data.loaded));

      download(bindings);

      expect(loaded).toStrictEqual([0, 50, 100]);
    });

    it("should emit it for an observer of every event", async () => {
      const bindings = await setup();
      bindings.client.requestManager.emitter.onEmit(() => {});

      download(bindings);

      expect(bindings.emitDownload).toHaveBeenCalledTimes(3);
    });

    it("should give the same progress again to a listener which missed it", async () => {
      const bindings = await setup();
      const loaded: number[] = [];

      bindings.onResponseStart();
      bindings.onResponseProgress({ total: 100, loaded: 50 });
      bindings.client.requestManager.events.onDownloadProgressById(requestId, (data) => loaded.push(data.loaded));
      bindings.onResponseProgress({ total: 100, loaded: 50 });
      bindings.onResponseProgress({ total: 100, loaded: 50 });

      expect(loaded).toStrictEqual([50]);
    });
  });
});
