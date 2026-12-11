import { useDidUpdate } from "@better-hooks/lifecycle";
import type {
  SocketInstance,
  ExtractSocketExtraType,
  SocketDisconnectedType,
  SocketReconnectingType,
} from "@hyper-fetch/sockets";
import type { UseSocketStateType, UseSocketStateProps } from "helpers";
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";

import { SocketReconnectFailedError } from "./use-socket-state.constants";

/**
 * Tracked socket state shared by the socket hooks. `extendedState` adds hook-specific fields (e.g. the listener
 * status) that are tracked the same way and changed with `actions.setExtendedState`.
 */
export const useSocketState = <
  DataType,
  Socket extends SocketInstance,
  ExtendedState extends Record<string, unknown> = Record<never, never>,
>(
  socket: Socket,
  {
    dependencyTracking,
    throwOnReconnectFailed,
    extendedState,
  }: UseSocketStateProps & { extendedState?: ExtendedState },
) => {
  type StateType = UseSocketStateType<Socket, DataType> & ExtendedState;
  const initialExtendedState = useRef(extendedState);
  const onDisconnectCallback = useRef<null | ((data: SocketDisconnectedType) => void)>(null);
  const onErrorCallback = useRef<null | ((event: any) => void)>(null);
  const onConnectedCallback = useRef<null | VoidFunction>(null);
  const onConnectingCallback = useRef<null | VoidFunction>(null);
  const onReconnectingCallback = useRef<null | ((data: SocketReconnectingType) => void)>(null);
  const onReconnectingFailedCallback = useRef<null | ((data: { attempts: number }) => void)>(null);

  const state = useRef<StateType>({
    ...initialExtendedState.current,
    data: null,
    extra: null,
    connected: socket.adapter.connected,
    connecting: socket.adapter.connecting,
    timestamp: null,
    reconnectionAttempts: socket.adapter.reconnectionAttempts,
    lastLoss: null,
    reconnectFailed: false,
  } as StateType);
  const renderKeys = useRef<(keyof StateType)[]>([]);

  // ******************
  // useSyncExternalStore
  // ******************

  const versionRef = useRef(0);
  const listenerRef = useRef<(() => void) | null>(null);

  const subscribe = useCallback((listener: () => void) => {
    listenerRef.current = listener;
    return () => {
      listenerRef.current = null;
    };
  }, []);

  const getSnapshot = useCallback(() => versionRef.current, []);

  useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  const emitChange = () => {
    versionRef.current += 1;
    listenerRef.current?.();
  };

  // ******************
  // Dependency Tracking
  // ******************

  const renderKeyTrigger = (keys: (keyof StateType)[]) => {
    const shouldRerender = renderKeys.current.some((renderKey) => keys.includes(renderKey));
    if (shouldRerender) {
      emitChange();
    }
  };

  const setRenderKey = (renderKey: keyof StateType) => {
    if (!renderKeys.current.includes(renderKey)) {
      renderKeys.current.push(renderKey);
    }
  };

  // ******************
  // Turn off dependency tracking
  // ******************

  useDidUpdate(
    () => {
      const handleDependencyTracking = () => {
        if (!dependencyTracking) {
          Object.keys(state.current).forEach((key) => setRenderKey(key as Parameters<typeof setRenderKey>[0]));
        }
      };

      handleDependencyTracking();
    },
    [dependencyTracking],
    true,
  );

  // ******************
  // Actions
  // ******************

  const actions = {
    setData: (data: DataType | null) => {
      state.current.data = data;
      renderKeyTrigger(["data"]);
    },
    setExtra: (extra: ExtractSocketExtraType<Socket> | null) => {
      state.current.extra = extra;
      renderKeyTrigger(["extra"]);
    },
    setConnected: (connected: boolean) => {
      state.current.connected = connected;
      renderKeyTrigger(["connected"]);
    },
    setConnecting: (connecting: boolean) => {
      state.current.connecting = connecting;
      renderKeyTrigger(["connecting"]);
    },
    setTimestamp: (timestamp: number | null) => {
      state.current.timestamp = timestamp;
      renderKeyTrigger(["timestamp"]);
    },
    setReconnectionAttempts: (reconnectionAttempts: number) => {
      if (state.current.reconnectionAttempts !== reconnectionAttempts) {
        state.current.reconnectionAttempts = reconnectionAttempts;
        renderKeyTrigger(["reconnectionAttempts"]);
      }
    },
    setLastLoss: (lastLoss: SocketDisconnectedType | null) => {
      state.current.lastLoss = lastLoss;
      renderKeyTrigger(["lastLoss"]);
    },
    setReconnectFailed: (reconnectFailed: boolean) => {
      if (state.current.reconnectFailed !== reconnectFailed) {
        state.current.reconnectFailed = reconnectFailed;
        renderKeyTrigger(["reconnectFailed"]);
      }
    },
    clearState: () => {
      state.current = {
        ...initialExtendedState.current,
        data: null,
        extra: null,
        connected: false,
        connecting: false,
        timestamp: null,
        reconnectionAttempts: 0,
        lastLoss: null,
        reconnectFailed: false,
      } as StateType;
      renderKeyTrigger(Object.keys(state.current) as (keyof StateType)[]);
    },
  };

  const callbacks = {
    onConnected: (callback: VoidFunction) => {
      onConnectedCallback.current = callback;
    },
    onDisconnected: (callback: (data: SocketDisconnectedType) => void) => {
      onDisconnectCallback.current = callback;
    },
    onError: <ErrorType = Event>(callback: (event: ErrorType) => void) => {
      onErrorCallback.current = callback;
    },
    onConnecting: (callback: VoidFunction) => {
      onConnectingCallback.current = callback;
    },
    onReconnecting: (callback: (data: SocketReconnectingType) => void) => {
      onReconnectingCallback.current = callback;
    },
    onReconnectingFailed: (callback: (data: { attempts: number }) => void) => {
      onReconnectingFailedCallback.current = callback;
    },
  };

  // ******************
  // Hook to events
  // ******************

  // Plain effect on purpose - StrictMode runs mount, cleanup and mount again,
  // so a mount-once guard would leave the hook without any subscriptions
  useEffect(() => {
    // Catch up with anything that happened between the render and the subscription
    if (state.current.connected !== socket.adapter.connected) {
      actions.setConnected(socket.adapter.connected);
    }
    if (state.current.connecting !== socket.adapter.connecting) {
      actions.setConnecting(socket.adapter.connecting);
    }
    actions.setReconnectionAttempts(socket.adapter.reconnectionAttempts);

    const umountOnError = socket.events.onError((event) => {
      onErrorCallback.current?.(event);
    });
    const umountOnConnecting = socket.events.onConnecting(({ connecting }) => {
      actions.setConnecting(connecting);
      // A new attempt - by hand or by the network coming back - leaves the failed state
      if (connecting) {
        actions.setReconnectFailed(false);
      }
      actions.setReconnectionAttempts(socket.adapter.reconnectionAttempts);
      onConnectingCallback.current?.();
    });
    const umountOnOpen = socket.events.onConnected(() => {
      actions.setConnected(true);
      actions.setReconnectFailed(false);
      actions.setReconnectionAttempts(socket.adapter.reconnectionAttempts);
      onConnectedCallback.current?.();
    });
    const umountOnClose = socket.events.onDisconnected((data) => {
      actions.setConnected(false);
      actions.setLastLoss(data);
      onDisconnectCallback.current?.(data);
    });
    const umountOnReconnecting = socket.events.onReconnecting((data) => {
      onReconnectingCallback.current?.(data);
    });
    const umountOnReconnectingFailed = socket.events.onReconnectingFailed(({ attempts }) => {
      actions.setReconnectionAttempts(attempts);
      actions.setReconnectFailed(true);
      onReconnectingFailedCallback.current?.({ attempts });
    });

    return () => {
      umountOnError();
      umountOnConnecting();
      umountOnOpen();
      umountOnClose();
      umountOnReconnecting();
      umountOnReconnectingFailed();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [socket]);

  // ******************
  // Error boundary
  // ******************

  if (throwOnReconnectFailed) {
    // Observed so the failure rerenders (and throws) even when the component does not read it
    setRenderKey("reconnectFailed");
    const { reconnectFailed, reconnectionAttempts: attempts, lastLoss } = state.current;
    if (reconnectFailed) {
      const failure = { attempts, lastLoss };
      if (typeof throwOnReconnectFailed === "function" ? throwOnReconnectFailed(failure) : throwOnReconnectFailed) {
        throw new SocketReconnectFailedError(failure);
      }
    }
  }

  const getState = () => state.current;

  /** Changes the hook-specific fields added with `extendedState` */
  const setExtendedState = (newState: Partial<ExtendedState>) => {
    Object.assign(state.current, newState);
    renderKeyTrigger(Object.keys(newState) as (keyof StateType)[]);
  };

  return [
    state.current,
    actions,
    callbacks,
    { setRenderKey, getState, rerender: emitChange, setExtendedState },
  ] as const;
};
