import type { EventEmitterLike } from "@hyper-fetch/core";
import type { SocketAdapterInstance } from "adapter";
import type { EmitterInstance } from "emitter";
import type { ListenerInstance } from "listener";
import {
  getErrorKey,
  getCloseKey,
  getConnectingKey,
  getListenerEventKey,
  getOpenKey,
  getReconnectingKey,
  getReconnectingFailedKey,
  getListenerEventByTopicKey,
  getListenerRemoveKey,
  getListenerRemoveByTopicKey,
  getListenerStartKey,
  getListenerStartByTopicKey,
  getListenerEndKey,
  getListenerEndByTopicKey,
  getEmitterStartEventKey,
  getEmitterStartEventByTopicKey,
  getEmitterErrorKey,
  getEmitterErrorByTopicKey,
} from "socket";
import type { SocketDisconnectedType, SocketReconnectingType } from "socket";
import type { ExtractAdapterExtraType } from "types";

export const getSocketEvents = <Adapter extends SocketAdapterInstance>(eventEmitter: EventEmitterLike) =>
  ({
    emitError: <ResponseType>({ error }: { error: ResponseType }): void => {
      eventEmitter.emit(getErrorKey(), { error });
    },
    emitConnected: (): void => {
      eventEmitter.emit(getOpenKey());
    },
    /** Without details the event reports an attempt that ended before the connection opened */
    emitDisconnected: (data: SocketDisconnectedType = { wasOpen: false }): void => {
      eventEmitter.emit(getCloseKey(), data);
    },
    emitConnecting: ({ connecting }: { connecting: boolean }): void => {
      eventEmitter.emit(getConnectingKey(), { connecting });
    },
    emitReconnecting: (data: SocketReconnectingType): void => {
      eventEmitter.emit(getReconnectingKey(), data);
    },
    emitReconnectingFailed: ({ attempts }: { attempts: number }): void => {
      eventEmitter.emit(getReconnectingFailedKey(), { attempts });
    },
    emitListenerEvent: <ResponseType>({
      topic,
      data,
      extra,
    }: {
      topic: string;
      data: ResponseType;
      extra: ExtractAdapterExtraType<Adapter>;
    }): void => {
      eventEmitter.emit(getListenerEventKey(), { topic, data, extra });
      eventEmitter.emit(getListenerEventByTopicKey(topic), { topic, data, extra });
    },
    emitListenerRemoveEvent: ({ topic }: { topic: string }): void => {
      eventEmitter.emit(getListenerRemoveKey(), { topic });
      eventEmitter.emit(getListenerRemoveByTopicKey(topic), { topic });
    },
    /** The server confirmed a subscription of the topic - it was accepted and messages may arrive */
    emitListenerStartEvent: ({ topic }: { topic: string }): void => {
      eventEmitter.emit(getListenerStartKey(), { topic });
      eventEmitter.emit(getListenerStartByTopicKey(topic), { topic });
    },
    /** The server ended a subscription of the topic - `error` is `null` when it finished without an error */
    emitListenerEndEvent: ({ topic, error }: { topic: string; error: Error | null }): void => {
      eventEmitter.emit(getListenerEndKey(), { topic, error });
      eventEmitter.emit(getListenerEndByTopicKey(topic), { topic, error });
    },
    emitEmitterStartEvent: <EmitterType extends EmitterInstance>({ emitter }: { emitter: EmitterType }): void => {
      eventEmitter.emit(getEmitterStartEventKey(), { emitter });
      eventEmitter.emit(getEmitterStartEventByTopicKey(emitter.topic), { emitter });
    },
    emitEmitterError: <EmitterType extends EmitterInstance>({
      error,
      emitter,
    }: {
      error: Error;
      emitter: EmitterType;
    }): void => {
      eventEmitter.emit(getEmitterErrorKey(), { error, emitter });
      eventEmitter.emit(getEmitterErrorByTopicKey(emitter.topic), { error, emitter });
    },
    onError: (callback: <ResponseType>({ error }: { error: ResponseType }) => void): VoidFunction => {
      eventEmitter.on(getErrorKey(), callback);
      return () => eventEmitter.removeListener(getErrorKey(), callback);
    },
    onConnected: (callback: () => void): VoidFunction => {
      eventEmitter.on(getOpenKey(), callback);
      return () => eventEmitter.removeListener(getOpenKey(), callback);
    },
    /** The connection or an attempt ended - with the `code`, `reason` and `error` of the loss and `wasOpen` */
    onDisconnected: (callback: (data: SocketDisconnectedType) => void): VoidFunction => {
      eventEmitter.on(getCloseKey(), callback);
      return () => eventEmitter.removeListener(getCloseKey(), callback);
    },
    onConnecting: (callback: ({ connecting }: { connecting: boolean }) => void): VoidFunction => {
      eventEmitter.on(getConnectingKey(), callback);
      return () => eventEmitter.removeListener(getConnectingKey(), callback);
    },
    /** A reconnection attempt starts - `reason` is the loss that caused it, none for `reconnect()` by hand */
    onReconnecting: (callback: (data: SocketReconnectingType) => void): VoidFunction => {
      eventEmitter.on(getReconnectingKey(), callback);
      return () => eventEmitter.removeListener(getReconnectingKey(), callback);
    },
    onReconnectingFailed: (callback: ({ attempts }: { attempts: number }) => void): VoidFunction => {
      eventEmitter.on(getReconnectingFailedKey(), callback);
      return () => eventEmitter.removeListener(getReconnectingFailedKey(), callback);
    },
    // Emitters
    onEmitterStartEvent: <EmitterType extends EmitterInstance>(
      callback: ({ emitter }: { emitter: EmitterType }) => void,
    ): VoidFunction => {
      eventEmitter.on(getEmitterStartEventKey(), callback);
      return () => eventEmitter.removeListener(getEmitterStartEventKey(), callback);
    },
    onEmitterStartEventByTopic: <EmitterType extends EmitterInstance>(
      emitter: Pick<EmitterType, "topic">,
      callback: ({ emitter }: { emitter: EmitterType }) => void,
    ): VoidFunction => {
      eventEmitter.on(getEmitterStartEventByTopicKey(emitter.topic), callback);
      return () => eventEmitter.removeListener(getEmitterStartEventByTopicKey(emitter.topic), callback);
    },
    onEmitterError: <EmitterType extends EmitterInstance>(
      callback: ({ error, emitter }: { error: Error; emitter: EmitterType }) => void,
    ): VoidFunction => {
      eventEmitter.on(getEmitterErrorKey(), callback);
      return () => eventEmitter.removeListener(getEmitterErrorKey(), callback);
    },
    onEmitterErrorByTopic: <EmitterType extends EmitterInstance>(
      emitter: Pick<EmitterType, "topic">,
      callback: ({ error, emitter }: { error: Error; emitter: EmitterType }) => void,
    ): VoidFunction => {
      eventEmitter.on(getEmitterErrorByTopicKey(emitter.topic), callback);
      return () => eventEmitter.removeListener(getEmitterErrorByTopicKey(emitter.topic), callback);
    },
    // Listeners
    onListenerEvent: <ResponseType = Event>(
      callback: ({
        topic,
        data,
        extra,
      }: {
        topic: string;
        data: ResponseType;
        extra: ExtractAdapterExtraType<Adapter>;
      }) => void,
    ): VoidFunction => {
      eventEmitter.on(getListenerEventKey(), callback);
      return () => eventEmitter.removeListener(getListenerEventKey(), callback);
    },
    onListenerEventByTopic: <ListenerType extends ListenerInstance>(
      listener: Pick<ListenerType, "topic">,
      callback: ({
        topic,
        data,
        extra,
      }: {
        topic: string;
        data: ResponseType;
        extra: ExtractAdapterExtraType<Adapter>;
      }) => void,
    ): VoidFunction => {
      eventEmitter.on(getListenerEventByTopicKey(listener.topic), callback);
      return () => eventEmitter.removeListener(getListenerEventByTopicKey(listener.topic), callback);
    },
    onListenerRemove: (callback: ({ topic }: { topic: string }) => void): VoidFunction => {
      eventEmitter.on(getListenerRemoveKey(), callback);
      return () => eventEmitter.removeListener(getListenerRemoveKey(), callback);
    },
    onListenerStart: (callback: ({ topic }: { topic: string }) => void): VoidFunction => {
      eventEmitter.on(getListenerStartKey(), callback);
      return () => eventEmitter.removeListener(getListenerStartKey(), callback);
    },
    onListenerStartByTopic: <ListenerType extends ListenerInstance>(
      listener: Pick<ListenerType, "topic">,
      callback: ({ topic }: { topic: string }) => void,
    ): VoidFunction => {
      eventEmitter.on(getListenerStartByTopicKey(listener.topic), callback);
      return () => eventEmitter.removeListener(getListenerStartByTopicKey(listener.topic), callback);
    },
    onListenerEnd: (callback: ({ topic, error }: { topic: string; error: Error | null }) => void): VoidFunction => {
      eventEmitter.on(getListenerEndKey(), callback);
      return () => eventEmitter.removeListener(getListenerEndKey(), callback);
    },
    onListenerEndByTopic: <ListenerType extends ListenerInstance>(
      listener: Pick<ListenerType, "topic">,
      callback: ({ topic, error }: { topic: string; error: Error | null }) => void,
    ): VoidFunction => {
      eventEmitter.on(getListenerEndByTopicKey(listener.topic), callback);
      return () => eventEmitter.removeListener(getListenerEndByTopicKey(listener.topic), callback);
    },
    onListenerRemoveByTopic: <ListenerType extends ListenerInstance>(
      listener: Pick<ListenerType, "topic">,
      callback: ({ topic }: { topic: string }) => void,
    ): VoidFunction => {
      eventEmitter.on(getListenerRemoveByTopicKey(listener.topic), callback);
      return () => eventEmitter.removeListener(getListenerRemoveByTopicKey(listener.topic), callback);
    },
  }) as const;
