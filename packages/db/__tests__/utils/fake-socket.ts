type EndData = { topic: string; error: Error | null };
type Lifecycle = { onStart?: (data: { topic: string }) => void; onEnd?: (data: EndData) => void };
type Callback = (event: { data: unknown }) => void;
type Listening = { topic: string; callback: Callback; lifecycle: Lifecycle };

/**
 * A socket a spec drives by hand: it connects, disconnects, delivers messages and ends listeners when told to, so
 * timeouts and orderings are exact. Like the WebSocket adapter, a listener starts right after `listen()`.
 */
export const createFakeSocket = ({ connected = true }: { connected?: boolean } = {}) => {
  const listening = new Set<Listening>();
  const connectedListeners = new Set<() => void>();
  const disconnectedListeners = new Set<() => void>();
  const adapter = { connected };
  const subscribeTo = (listeners: Set<() => void>) => (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  const socket = {
    adapter,
    events: { onConnected: subscribeTo(connectedListeners), onDisconnected: subscribeTo(disconnectedListeners) },
  };
  const on = (topic: string) => [...listening].filter((item) => item.topic === topic);

  const build = (template: string, params: Record<string, unknown>) => {
    const topic = template.replaceAll(/:([A-Za-z]+)/g, (match, name: string) => String(params[name] ?? match));
    return {
      topic,
      params,
      socket,
      setParams: (next: Record<string, unknown>) => build(template, next),
      listen: (callback: Callback, lifecycle: Lifecycle = {}) => {
        const item = { topic, callback, lifecycle };
        listening.add(item);
        lifecycle.onStart?.({ topic });
        return () => {
          listening.delete(item);
        };
      },
    };
  };

  return {
    /** A listener of this socket, typed as the real listener it stands for */
    createListener: <Listener>(topic: string) => build(topic, {}) as unknown as Listener,
    /** Delivers a message to every listener of a topic */
    send: (topic: string, data: unknown) => on(topic).forEach((item) => item.callback({ data })),
    /** The server ends every listener of a topic, with an error when it failed */
    end: (topic: string, error: Error | null = null) => {
      on(topic).forEach((item) => {
        listening.delete(item);
        item.lifecycle.onEnd?.({ topic, error });
      });
    },
    connect: () => {
      adapter.connected = true;
      connectedListeners.forEach((listener) => listener());
    },
    disconnect: () => {
      adapter.connected = false;
      disconnectedListeners.forEach((listener) => listener());
    },
    /** How many listeners are on a topic */
    count: (topic: string) => on(topic).length,
  };
};

export type FakeSocket = ReturnType<typeof createFakeSocket>;
