import { getCacheEvents } from "cache";
import { Client } from "client";
import { getDispatcherEvents } from "dispatcher";
import type NodeEventEmitter from "events";
import { getAppManagerEvents, getRequestManagerEvents } from "managers";
import type { EventEmitterLike } from "utils";
import { EventEmitter } from "utils";

/**
 * Type-only tests: the emitter of the library has to stay usable wherever the Node.js one was accepted.
 */
describe("EventEmitter [ Types ]", () => {
  const client = new Client({ url: "shared-base-url" });

  it("should be assignable to the Node.js emitter", () => {
    expectTypeOf<EventEmitter>().toExtend<NodeEventEmitter>();
    expectTypeOf(client.requestManager.emitter).toExtend<NodeEventEmitter>();
    expectTypeOf(client.cache.emitter).toExtend<NodeEventEmitter>();
    expectTypeOf(client.fetchDispatcher.emitter).toExtend<NodeEventEmitter>();
    expectTypeOf(client.appManager.emitter).toExtend<NodeEventEmitter>();
    expectTypeOf(client.loggerManager.emitter).toExtend<NodeEventEmitter>();
    expect(true).toBe(true);
  });

  it("should be accepted by the event factories together with the Node.js emitter", () => {
    expectTypeOf(getRequestManagerEvents).toBeCallableWith(new EventEmitter());
    expectTypeOf(getCacheEvents).toBeCallableWith(new EventEmitter());
    expectTypeOf(getDispatcherEvents).toBeCallableWith(new EventEmitter());
    expectTypeOf(getAppManagerEvents).toBeCallableWith(new EventEmitter());
    expectTypeOf(getRequestManagerEvents).parameter(0).toEqualTypeOf<EventEmitterLike>();
    expectTypeOf(getCacheEvents).parameter(0).toEqualTypeOf<EventEmitterLike>();
    expectTypeOf(getDispatcherEvents).parameter(0).toEqualTypeOf<EventEmitterLike>();
    expectTypeOf(getAppManagerEvents).parameter(0).toEqualTypeOf<EventEmitterLike>();
    expectTypeOf<NodeEventEmitter>().toExtend<EventEmitterLike>();
    expect(true).toBe(true);
  });

  it("should keep the methods of the emitter chainable and typed", () => {
    const emitter = new EventEmitter();

    expectTypeOf(emitter.on("event", () => {})).toEqualTypeOf<EventEmitter>();
    expectTypeOf(emitter.off("event", () => {})).toEqualTypeOf<EventEmitter>();
    expectTypeOf(emitter.once("event", () => {})).toEqualTypeOf<EventEmitter>();
    expectTypeOf(emitter.removeAllListeners()).toEqualTypeOf<EventEmitter>();
    expectTypeOf(emitter.setMaxListeners(20)).toEqualTypeOf<EventEmitter>();
    expectTypeOf(emitter.emit("event", "data")).toEqualTypeOf<boolean>();
    expectTypeOf(emitter.listenerCount("event")).toEqualTypeOf<number>();
    expectTypeOf(emitter.eventNames()).toEqualTypeOf<(string | symbol)[]>();
    expectTypeOf(emitter.onEmit(() => {})).toEqualTypeOf<() => void>();
    expectTypeOf(emitter.onListener("event", () => {})).toEqualTypeOf<() => void>();
    expectTypeOf(emitter.onListener).parameter(1).toEqualTypeOf<(count: number) => void>();
    expect(true).toBe(true);
  });
});
