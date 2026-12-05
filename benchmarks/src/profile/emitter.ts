/**
 * The HyperFetch emitter against a Map of Sets with the same behavior (count events on subscribe, every listener
 * called even when one throws). Shows what the listener bookkeeping costs as subscribers of one key grow, which is
 * what 1000 components reading the same request do.
 *
 *   pnpm exec tsx src/profile/emitter.ts
 */
import { EventEmitter } from "@hyper-fetch/core";

type Listener = (data: unknown) => void;

/** The candidate: subscribe and unsubscribe are O(1), an event nobody listens to costs one Map lookup */
class SetEmitter {
  private events = new Map<string, Set<Listener>>();
  private counters = new Map<string, Set<(count: number) => void>>();

  on(event: string, listener: Listener) {
    let listeners = this.events.get(event);
    if (!listeners) this.events.set(event, (listeners = new Set()));
    listeners.add(listener);
    this.count(event, listeners.size);
  }

  off(event: string, listener: Listener) {
    const listeners = this.events.get(event);
    if (!listeners) return;
    listeners.delete(listener);
    if (!listeners.size) this.events.delete(event);
    this.count(event, listeners.size);
  }

  emit(event: string, data: unknown) {
    const listeners = this.events.get(event);
    if (!listeners) return false;
    for (const listener of [...listeners]) {
      try {
        listener(data);
      } catch {
        /* A throwing listener can not keep the event from the ones added after it */
      }
    }
    return true;
  }

  private count(event: string, size: number) {
    const counters = this.counters.get(event);
    if (counters) for (const counter of counters) counter(size);
  }
}

type Emitter = {
  on: (event: string, listener: Listener) => unknown;
  off: (event: string, listener: Listener) => unknown;
  emit: (event: string, data: unknown, external: boolean) => unknown;
};

const scenarios: Record<string, (emitter: Emitter, size: number) => void> = {
  /* N components subscribe to one key, one event reaches them, all unmount */
  "subscribe + emit + unsubscribe, one key": (emitter, size) => {
    const listeners = Array.from({ length: size }, () => () => {});
    for (const listener of listeners) emitter.on("key", listener);
    emitter.emit("key", 1, false);
    for (const listener of listeners) emitter.off("key", listener);
  },
  /* What one request does today: 7 listeners on its own keys, 44 events of which 37 reach nobody */
  "one request (7 listeners, 44 events)": (emitter, size) => {
    for (let request = 0; request < size; request += 1) {
      const listeners = Array.from({ length: 7 }, () => () => {});
      listeners.forEach((listener, index) => emitter.on(`request-${request}-${index}`, listener));
      for (let event = 0; event < 37; event += 1) emitter.emit(`unheard-${event}`, 1, false);
      listeners.forEach((_, index) => emitter.emit(`request-${request}-${index}`, 1, false));
      listeners.forEach((listener, index) => emitter.off(`request-${request}-${index}`, listener));
    }
  },
};

const time = (run: () => void) => {
  let best = Infinity;
  for (let round = 0; round < 15; round += 1) {
    const start = performance.now();
    run();
    best = Math.min(best, performance.now() - start);
  }
  return best;
};

for (const [name, scenario] of Object.entries(scenarios)) {
  console.log(`\n${name}`);
  for (const size of [100, 1000, 10000]) {
    const today = new EventEmitter();
    today.setMaxListeners(0);
    const current = time(() => scenario(today as unknown as Emitter, size));
    const candidate = time(() => scenario(new SetEmitter() as unknown as Emitter, size));
    console.log(
      `  ${String(size).padStart(6)}   today ${current.toFixed(3).padStart(9)} ms   Map of Sets ${candidate.toFixed(3).padStart(8)} ms   ${(current / candidate).toFixed(1)}x`,
    );
  }
}
