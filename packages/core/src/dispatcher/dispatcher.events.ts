import type { QueueDataType, RunningRequestsChangeType } from "dispatcher";
import {
  getDispatcherChangeKey,
  getDispatcherChangeByKey,
  getDispatcherStatusKey,
  getDispatcherStatusByKey,
  getDispatcherDrainedKey,
  getDispatcherDrainedByKey,
  getDispatcherRunningKey,
  getDispatcherRunningByKey,
} from "dispatcher";
import type { EventEmitterLike } from "utils";
import type { RequestInstance } from "request";
import { EventEmitter as CountingEmitter } from "utils";

/** The one group all the events of a dispatcher are counted in */
const dispatcherEventsGroup = 0;

/**
 * @internal Sorts the events for the emitter of a dispatcher: all of them are in one group, so the emitter counts
 * every listener of the dispatcher in one number.
 */
export const getDispatcherEventGroup = (): number => dispatcherEventsGroup;

export const getDispatcherEvents = (emitter: EventEmitterLike) => {
  // The emitter of a dispatcher counts its listeners. Any other emitter gets every event.
  const counts = emitter instanceof CountingEmitter && emitter.getGroup === getDispatcherEventGroup ? emitter : null;

  /**
   * Whether the events have to be emitted: something listens for one of them, or observes every event (devtools).
   * A request of a client nothing listens to emits ten of them, each with a name to build and to look up.
   */
  const isHeard = () => {
    return !counts || counts.emitCallbacks.length > 0 || counts.groupListenerCount(dispatcherEventsGroup) > 0;
  };

  return {
    emitDrained: <Request extends RequestInstance>(
      values: QueueDataType<Request>,
      isTriggeredExternally?: boolean,
    ): void => {
      if (!isHeard()) {
        return;
      }
      emitter.emit(getDispatcherDrainedKey(), values, isTriggeredExternally);
      emitter.emit(getDispatcherDrainedByKey(values.queryKey), values, isTriggeredExternally);
    },
    emitQueueStatusChanged: <Request extends RequestInstance>(
      values: QueueDataType<Request>,
      isTriggeredExternally?: boolean,
    ): void => {
      if (!isHeard()) {
        return;
      }
      emitter.emit(getDispatcherStatusKey(), values, isTriggeredExternally);
      emitter.emit(getDispatcherStatusByKey(values.queryKey), values, isTriggeredExternally);
    },
    emitQueueChanged: <Request extends RequestInstance>(
      values: QueueDataType<Request>,
      isTriggeredExternally?: boolean,
    ): void => {
      if (!isHeard()) {
        return;
      }
      emitter.emit(getDispatcherChangeKey(), values, isTriggeredExternally);
      emitter.emit(getDispatcherChangeByKey(values.queryKey), values, isTriggeredExternally);
    },
    emitRunningRequestsChanged: (values: RunningRequestsChangeType, isTriggeredExternally?: boolean): void => {
      if (!isHeard()) {
        return;
      }
      emitter.emit(getDispatcherRunningKey(), values, isTriggeredExternally);
      emitter.emit(getDispatcherRunningByKey(values.queryKey), values, isTriggeredExternally);
    },
    /**
     * When queue becomes empty
     * @param callback
     * @returns
     */
    onDrained: <Request extends RequestInstance>(callback: (values: QueueDataType<Request>) => void): VoidFunction => {
      emitter.on(getDispatcherDrainedKey(), callback);
      return () => emitter.removeListener(getDispatcherDrainedKey(), callback);
    },
    /**
     * When queue becomes empty
     * @param queryKey
     * @param callback
     * @returns
     */
    onDrainedByKey: <Request extends RequestInstance>(
      queryKey: string,
      callback: (values: QueueDataType<Request>) => void,
    ): VoidFunction => {
      emitter.on(getDispatcherDrainedByKey(queryKey), callback);
      return () => emitter.removeListener(getDispatcherDrainedByKey(queryKey), callback);
    },
    /**
     * When queue status change from enabled to paused or vice versa
     * @param callback
     * @returns
     */
    onQueueStatusChange: <Request extends RequestInstance>(
      callback: (values: QueueDataType<Request>) => void,
    ): VoidFunction => {
      emitter.on(getDispatcherStatusKey(), callback);
      return () => emitter.removeListener(getDispatcherStatusKey(), callback);
    },
    /**
     * When queue status change from enabled to paused or vice versa
     * @param queryKey
     * @param callback
     * @returns
     */
    onQueueStatusChangeByKey: <Request extends RequestInstance>(
      queryKey: string,
      callback: (values: QueueDataType<Request>) => void,
    ): VoidFunction => {
      emitter.on(getDispatcherStatusByKey(queryKey), callback);
      return () => emitter.removeListener(getDispatcherStatusByKey(queryKey), callback);
    },
    /**
     * When new elements are added or removed from the queue
     * @param queryKey
     * @param callback
     * @returns
     */
    onQueueChange: <Request extends RequestInstance>(
      callback: (values: QueueDataType<Request>) => void,
    ): VoidFunction => {
      emitter.on(getDispatcherChangeKey(), callback);
      return () => emitter.removeListener(getDispatcherChangeKey(), callback);
    },
    /**
     * When new elements are added or removed from the queue
     * @param queryKey
     * @param callback
     * @returns
     */
    onQueueChangeByKey: <Request extends RequestInstance>(
      queryKey: string,
      callback: (values: QueueDataType<Request>) => void,
    ): VoidFunction => {
      emitter.on(getDispatcherChangeByKey(queryKey), callback);
      return () => emitter.removeListener(getDispatcherChangeByKey(queryKey), callback);
    },
    /**
     * When requests start or stop running (sent, finished, canceled or cleared)
     * @param callback
     * @returns
     */
    onRunningRequestsChange: (callback: (values: RunningRequestsChangeType) => void): VoidFunction => {
      emitter.on(getDispatcherRunningKey(), callback);
      return () => emitter.removeListener(getDispatcherRunningKey(), callback);
    },
    /**
     * When requests start or stop running (sent, finished, canceled or cleared) for given queryKey
     * @param queryKey
     * @param callback
     * @returns
     */
    onRunningRequestsChangeByKey: (
      queryKey: string,
      callback: (values: RunningRequestsChangeType) => void,
    ): VoidFunction => {
      emitter.on(getDispatcherRunningByKey(queryKey), callback);
      return () => emitter.removeListener(getDispatcherRunningByKey(queryKey), callback);
    },
  };
};
