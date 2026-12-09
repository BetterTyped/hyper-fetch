import type { QueueDataType, RunningRequestsChangeType } from "dispatcher";
import {
  getDispatcherChangeByKey,
  getDispatcherChangeKey,
  getDispatcherDrainedByKey,
  getDispatcherDrainedKey,
  getDispatcherEvents,
  getDispatcherRunningByKey,
  getDispatcherRunningKey,
} from "dispatcher";
import { Plugin } from "plugin";
import { EventEmitter } from "utils";

import { createControlledClient, flushPromises } from "../../utils/controlled-adapter.utils";

/**
 * The dispatcher builds its events and the payloads of its plugin hooks only when something receives them. Whoever
 * starts to observe it - before a request or while one is in flight - gets everything from that moment on.
 */
describe("Dispatcher [ Observers ]", () => {
  const setup = () => {
    const { client, calls } = createControlledClient();
    const request = client.createRequest<{ response: unknown }>()({ endpoint: "/users" });
    const dispatcher = client.fetchDispatcher;
    const { queryKey } = request;

    const queueIds = (queue: QueueDataType) => queue.requests.map((item) => item.requestId);
    const runningIds = (change: RunningRequestsChangeType) => change.runningRequests.map((item) => item.requestId);

    /** Listens for every event of the dispatcher, the global ones and the ones of the queue */
    const listen = () => {
      const events: [string, string[]][] = [];
      const unmounts = [
        dispatcher.events.onQueueChange((queue) => events.push(["change", queueIds(queue)])),
        dispatcher.events.onQueueChangeByKey(queryKey, (queue) => events.push(["changeByKey", queueIds(queue)])),
        dispatcher.events.onRunningRequestsChange((change) => events.push(["running", runningIds(change)])),
        dispatcher.events.onRunningRequestsChangeByKey(queryKey, (change) =>
          events.push(["runningByKey", runningIds(change)]),
        ),
        dispatcher.events.onDrained((queue) => events.push(["drained", queueIds(queue)])),
        dispatcher.events.onDrainedByKey(queryKey, (queue) => events.push(["drainedByKey", queueIds(queue)])),
      ];
      return { events, unmount: () => unmounts.forEach((unmount) => unmount()) };
    };

    /** Plugin recording every dispatcher hook with the requests of the queue it was given */
    const createPlugin = () => {
      const hooks: [string, string[], string?][] = [];
      const plugin = new Plugin({ name: "observer" })
        .onDispatcherItemAdded(({ queue, queueItem }) => hooks.push(["added", queueIds(queue), queueItem.requestId]))
        .onDispatcherQueueCreated(({ queue }) => hooks.push(["created", queueIds(queue)]))
        .onDispatcherItemDeleted(({ queue, queueItem }) =>
          hooks.push(["deleted", queueIds(queue), queueItem.requestId]),
        )
        .onDispatcherQueueDrained(({ queue }) => hooks.push(["drained", queueIds(queue)]));
      return { hooks, plugin };
    };

    return { client, calls, request, dispatcher, queryKey, listen, createPlugin };
  };

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("When nothing observes the dispatcher", () => {
    it("should send the request and empty the queue", async () => {
      const { calls, request, dispatcher, queryKey } = setup();

      const sent = request.send();
      await flushPromises();
      expect(dispatcher.getRunningRequests(queryKey)).toHaveLength(1);
      await calls[0].succeed();
      const response = await sent;

      expect(response.success).toBeTrue();
      expect(dispatcher.getQueue(queryKey).requests).toHaveLength(0);
      expect(dispatcher.getAllRunningRequests()).toHaveLength(0);
    });

    it("should still call the emit methods of the events, so a spy on one of them sees every change", async () => {
      const { calls, request, dispatcher } = setup();
      const changed = vi.spyOn(dispatcher.events, "emitQueueChanged");
      const running = vi.spyOn(dispatcher.events, "emitRunningRequestsChanged");
      const drained = vi.spyOn(dispatcher.events, "emitDrained");

      const sent = request.send();
      await flushPromises();
      await calls[0].succeed();
      await sent;

      expect(changed).toHaveBeenCalledTimes(2);
      expect(running).toHaveBeenCalledTimes(2);
      expect(drained).toHaveBeenCalledTimes(1);
    });

    it("should emit to the listeners of an emitter which does not count them", () => {
      const { dispatcher, queryKey } = setup();
      const emitter = new EventEmitter();
      const events = getDispatcherEvents(emitter as unknown as Parameters<typeof getDispatcherEvents>[0]);
      const spy = vi.fn();
      emitter.on(getDispatcherChangeKey(), spy);

      const queue = dispatcher.getQueue(queryKey);
      events.emitQueueChanged(queue);

      expect(spy).toHaveBeenCalledExactlyOnceWith(queue);
    });
  });

  describe("When listeners are added before the request", () => {
    it("should emit every event of the request in order", async () => {
      const { calls, request, listen } = setup();
      const { events } = listen();

      const sent = request.send();
      await flushPromises();
      const id = calls[0].requestId;
      expect(events).toStrictEqual([
        ["change", [id]],
        ["changeByKey", [id]],
        ["running", [id]],
        ["runningByKey", [id]],
      ]);

      await calls[0].succeed();
      await sent;
      expect(events.slice(4)).toStrictEqual([
        ["running", []],
        ["runningByKey", []],
        ["change", []],
        ["changeByKey", []],
        ["drained", []],
        ["drainedByKey", []],
      ]);
    });

    it("should emit the running request with its id, instance and timestamp", async () => {
      const { calls, request, dispatcher, queryKey } = setup();
      const changes: RunningRequestsChangeType[] = [];
      dispatcher.events.onRunningRequestsChange((change) => changes.push(change));

      const sent = request.send();
      await flushPromises();
      await calls[0].succeed();
      await sent;

      expect(changes).toStrictEqual([
        {
          queryKey,
          runningRequests: [
            { requestId: calls[0].requestId, request: calls[0].request, timestamp: expect.toBeNumber() },
          ],
        },
        { queryKey, runningRequests: [] },
      ]);
    });

    it("should emit the queue with its key, requests and status", async () => {
      const { calls, request, dispatcher, queryKey } = setup();
      const queues: QueueDataType[] = [];
      dispatcher.events.onQueueChangeByKey(queryKey, (queue) => queues.push(queue));

      const sent = request.send();
      await flushPromises();
      await calls[0].succeed();
      await sent;

      expect(queues).toStrictEqual([
        {
          queryKey,
          stopped: false,
          requests: [
            {
              requestId: calls[0].requestId,
              request: calls[0].request,
              timestamp: expect.toBeNumber(),
              retries: 0,
              stopped: false,
              resolved: true,
            },
          ],
        },
        { queryKey, stopped: false, requests: [] },
      ]);
    });

    it("should stop emitting to the removed listeners", async () => {
      const { calls, request, listen } = setup();
      const { events, unmount } = listen();

      const sent = request.send();
      await flushPromises();
      unmount();
      await calls[0].succeed();
      await sent;

      expect(events).toHaveLength(4);
    });

    it("should not emit the events of another queue to the listeners of a queue", async () => {
      const { client, calls, dispatcher, queryKey } = setup();
      const other = client.createRequest<{ response: unknown }>()({ endpoint: "/posts" });
      const events: string[] = [];
      dispatcher.events.onQueueChangeByKey(queryKey, () => events.push("change"));
      dispatcher.events.onRunningRequestsChangeByKey(queryKey, () => events.push("running"));
      dispatcher.events.onDrainedByKey(queryKey, () => events.push("drained"));

      const sent = other.send();
      await flushPromises();
      await calls[0].succeed();
      await sent;

      expect(events).toStrictEqual([]);
    });
  });

  describe("When listeners are added while the request is in flight", () => {
    it("should emit every event which follows", async () => {
      const { calls, request, listen } = setup();

      const sent = request.send();
      await flushPromises();
      const { events } = listen();
      await calls[0].succeed();
      await sent;

      expect(events).toStrictEqual([
        ["running", []],
        ["runningByKey", []],
        ["change", []],
        ["changeByKey", []],
        ["drained", []],
        ["drainedByKey", []],
      ]);
    });

    it("should emit the events of the next request as well", async () => {
      const { calls, request, listen } = setup();

      const first = request.send();
      await flushPromises();
      const { events } = listen();
      await calls[0].succeed();
      await first;
      events.length = 0;

      const second = request.send();
      await flushPromises();
      await calls[1].succeed();
      await second;

      const id = calls[1].requestId;
      expect(events).toStrictEqual([
        ["change", [id]],
        ["changeByKey", [id]],
        ["running", [id]],
        ["runningByKey", [id]],
        ["running", []],
        ["runningByKey", []],
        ["change", []],
        ["changeByKey", []],
        ["drained", []],
        ["drainedByKey", []],
      ]);
    });
  });

  describe("When the emitter is observed", () => {
    it("should pass every event of the request to an observer added before it", async () => {
      const { calls, request, dispatcher, queryKey } = setup();
      const names: string[] = [];
      dispatcher.emitter.onEmit((name) => names.push(name));

      const sent = request.send();
      await flushPromises();
      await calls[0].succeed();
      await sent;

      expect(names).toStrictEqual([
        getDispatcherChangeKey(),
        getDispatcherChangeByKey(queryKey),
        getDispatcherRunningKey(),
        getDispatcherRunningByKey(queryKey),
        getDispatcherRunningKey(),
        getDispatcherRunningByKey(queryKey),
        getDispatcherChangeKey(),
        getDispatcherChangeByKey(queryKey),
        getDispatcherDrainedKey(),
        getDispatcherDrainedByKey(queryKey),
      ]);
    });

    it("should pass every event which follows to an observer added while the request is in flight", async () => {
      const { calls, request, dispatcher, queryKey } = setup();
      const emitted: [string, unknown][] = [];

      const sent = request.send();
      await flushPromises();
      dispatcher.emitter.onEmit((name, data) => emitted.push([name, data]));
      await calls[0].succeed();
      await sent;

      const queue = { queryKey, stopped: false, requests: [] };
      expect(emitted).toStrictEqual([
        [getDispatcherRunningKey(), { queryKey, runningRequests: [] }],
        [getDispatcherRunningByKey(queryKey), { queryKey, runningRequests: [] }],
        [getDispatcherChangeKey(), queue],
        [getDispatcherChangeByKey(queryKey), queue],
        [getDispatcherDrainedKey(), queue],
        [getDispatcherDrainedByKey(queryKey), queue],
      ]);
    });

    it("should stop passing the events to the removed observer", async () => {
      const { calls, request, dispatcher } = setup();
      const names: string[] = [];
      const unmount = dispatcher.emitter.onEmit((name) => names.push(name));

      const sent = request.send();
      await flushPromises();
      unmount();
      await calls[0].succeed();
      await sent;

      expect(names).toHaveLength(4);
    });
  });

  describe("When the client has a plugin", () => {
    it("should trigger every dispatcher hook of a plugin added before the request", async () => {
      const { client, calls, request, dispatcher, createPlugin } = setup();
      const { hooks, plugin } = createPlugin();
      const dispatchers: unknown[] = [];
      plugin.onDispatcherQueueCreated(({ dispatcher: given, queue }) => {
        dispatchers.push(given);
        hooks.push(["created", queue.requests.map((item) => item.requestId)]);
      });
      client.addPlugin(plugin);

      const sent = request.send();
      await flushPromises();
      const id = calls[0].requestId;
      expect(hooks).toStrictEqual([
        ["added", [id], id],
        ["created", [id]],
      ]);

      await calls[0].succeed();
      await sent;
      expect(hooks.slice(2)).toStrictEqual([
        ["deleted", [], id],
        ["drained", []],
      ]);
      expect(dispatchers).toStrictEqual([dispatcher]);
    });

    it("should trigger the hooks which follow for a plugin added while the request is in flight", async () => {
      const { client, calls, request, createPlugin } = setup();
      const { hooks, plugin } = createPlugin();

      const sent = request.send();
      await flushPromises();
      client.addPlugin(plugin);
      await calls[0].succeed();
      await sent;

      expect(hooks).toStrictEqual([
        ["deleted", [], calls[0].requestId],
        ["drained", []],
      ]);
    });

    it("should not trigger the hooks of the removed plugin", async () => {
      const { client, calls, request, createPlugin } = setup();
      const { hooks, plugin } = createPlugin();
      client.addPlugin(plugin);

      const sent = request.send();
      await flushPromises();
      client.removePlugin(plugin);
      await calls[0].succeed();
      await sent;

      expect(hooks).toHaveLength(2);
    });

    it("should call triggerPlugins of a client without plugins, so a replaced one sees every hook", async () => {
      const { client, calls, request } = setup();
      const spy = vi.fn();
      client.triggerPlugins = spy;

      const sent = request.send();
      await flushPromises();
      await calls[0].succeed();
      await sent;

      const hooks = spy.mock.calls.map(([hook]) => hook).filter((hook) => String(hook).startsWith("onDispatcher"));
      expect(hooks).toStrictEqual([
        "onDispatcherItemAdded",
        "onDispatcherQueueCreated",
        "onDispatcherItemDeleted",
        "onDispatcherQueueDrained",
      ]);
    });

    it("should give the plugin and the listeners the same queue", async () => {
      const { client, calls, request, dispatcher } = setup();
      const fromPlugin: QueueDataType[] = [];
      const fromListener: QueueDataType[] = [];
      client.addPlugin(
        new Plugin({ name: "observer" })
          .onDispatcherQueueCreated(({ queue }) => fromPlugin.push(queue))
          .onDispatcherItemDeleted(({ queue }) => fromPlugin.push(queue)),
      );
      dispatcher.events.onQueueChange((queue) => fromListener.push(queue));

      const sent = request.send();
      await flushPromises();
      await calls[0].succeed();
      await sent;

      expect(fromPlugin).toHaveLength(2);
      expect(fromListener[0]).toBe(fromPlugin[0]);
      expect(fromListener[1]).toBe(fromPlugin[1]);
    });
  });
});
