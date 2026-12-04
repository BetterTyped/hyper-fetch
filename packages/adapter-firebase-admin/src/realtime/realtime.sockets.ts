import { SocketAdapter } from "@hyper-fetch/sockets";
import type { RealtimeAdminOnValueMethodExtra, RealtimeAdminSocketAdapterType } from "adapter";
import type { Database, DataSnapshot } from "firebase-admin/database";
import { getStatus, isDocOrQuery } from "utils";

import { createRealtimeConstraints, getConstraints, resolveConstraints } from "../constraints";
import type { RealtimePermittedMethods } from "../constraints";
import { applyRealtimeAdminConstraints, getOrderedResultRealtime, getRealtimeItem } from "./utils";

export const realtimeSocketsAdmin = (database: Database) => {
  return (
    new SocketAdapter({
      name: "firebase-admin-realtime",
      defaultConnected: true,
    }) as unknown as RealtimeAdminSocketAdapterType
  )
    .setListenerQueryParamsResolver(resolveConstraints(createRealtimeConstraints))
    .setConnector(
      ({ socket, onReconnect, onConnect, onConnected, onDisconnect, onDisconnected, onListen, onEvent, onError }) => {
        const connect = async () => {
          const connection = await onConnect();

          if (connection) {
            database.goOnline();
            onConnected();
          }
        };

        const disconnect = async () => {
          database.goOffline();
          onDisconnect();
          onDisconnected();
        };

        const reconnect = () => {
          onReconnect({ disconnect, connect });
        };

        const listen: RealtimeAdminSocketAdapterType["listen"] = (listener, callback) => {
          const fullUrl = socket.url + listener.topic;
          const path = database.ref(fullUrl);
          const { options } = listener;
          const onlyOnce = options?.onlyOnce || false;
          // `options.constraints` is the deprecated place for constraints, kept working in v10
          const q = applyRealtimeAdminConstraints(
            path,
            getConstraints<RealtimePermittedMethods>(listener.queryParams ?? options?.constraints),
          );
          const method = onlyOnce === true ? "once" : "on";
          const onValue = (snapshot: DataSnapshot) => {
            const getSnapshotData = (s: DataSnapshot) => (s.exists() ? getRealtimeItem(s) : null);
            const response =
              isDocOrQuery(fullUrl) === "doc" ? getSnapshotData(snapshot) : getOrderedResultRealtime(snapshot);
            const status = getStatus(response);
            const extra: RealtimeAdminOnValueMethodExtra = { ref: path, snapshot, status };
            onEvent({ topic: listener.topic, data: response, extra });
          };
          q[method]("value", onValue, (error) => {
            onError({ error });
          });
          // Detach only this listener's callback, other subscriptions on the same path keep receiving updates
          const unsubscribe = () => q.off("value", onValue);
          const unmount = onListen({ listener, callback, onUnmount: unsubscribe });

          const clearListeners = () => {
            unsubscribe();
            unmount();
          };

          return clearListeners;
        };

        const emit = async () => {
          throw new Error("Cannot emit from Realtime database socket.");
        };

        return {
          connect,
          reconnect,
          disconnect,
          listen,
          emit,
        };
      },
    );
};
