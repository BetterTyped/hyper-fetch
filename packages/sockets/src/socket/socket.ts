import type { LogLevel } from "@hyper-fetch/core";
import { LoggerManager, AppManager, Time, EventEmitter } from "@hyper-fetch/core";
import type { SocketAdapterInstance } from "adapter";
import type { WebsocketAdapterType } from "adapter-websockets/websocket-adapter";
import { WebsocketAdapter } from "adapter-websockets/websocket-adapter";
import type { ConnectionLossType, ReconnectDelayType, ShouldReconnectType } from "connection";
import type { ListenerDeliveryType, ResolveDeliveredType } from "delivery";
import type { EmitterInstance, EmitterOptionsType } from "emitter";
import { Emitter } from "emitter";
import type { ListenerOptionsType, ResolveListenerPayloadType, ResolveListenerResponseType } from "listener";
import { Listener } from "listener";
import type {
  SocketOptionsType,
  ConnectCallbackType,
  SocketConnectionType,
  ReconnectCallbackType,
  ReconnectFailedCallbackType,
  OpenCallbackType,
  CloseCallbackType,
  MessageCallbackType,
  SendCallbackType,
  ErrorCallbackType,
} from "socket";
import { getSocketEvents, interceptListener, interceptEmitter, interceptConnection } from "socket";
import type { ExtractAdapterExtraType, ExtractAdapterListenerOptionsType, ExtractAdapterQueryParamsType } from "types";

export class Socket<Adapter extends SocketAdapterInstance = WebsocketAdapterType> {
  public emitter = new EventEmitter();
  public events = getSocketEvents(this.emitter);

  url: string;
  reconnectAttempts: number;
  reconnectTime: number;
  maxReconnectTime: number;
  minUptime: number;
  reconnectDelay: ReconnectDelayType | undefined;
  shouldReconnect: ShouldReconnectType | undefined;
  connectionTimeout: number;
  debug: boolean;
  autoConnect: boolean;

  // Callbacks
  unstable_onConnectCallbacks: ConnectCallbackType<Adapter>[] = [];
  unstable_onConnectedCallbacks: OpenCallbackType[] = [];
  unstable_onDisconnectCallbacks: CloseCallbackType[] = [];
  unstable_onReconnectCallbacks: ReconnectCallbackType[] = [];
  unstable_onReconnectFailedCallbacks: ReconnectFailedCallbackType[] = [];
  unstable_onMessageCallbacks: MessageCallbackType<any, any>[] = [];
  unstable_onSendCallbacks: SendCallbackType<EmitterInstance>[] = [];
  unstable_onErrorCallbacks: ErrorCallbackType<any>[] = [];

  // Config
  adapter: Adapter;
  loggerManager = new LoggerManager();
  appManager: AppManager;

  // Logger
  logger = this.loggerManager.initialize(this, "Socket");

  constructor(public options: SocketOptionsType<Adapter>) {
    const {
      url,
      adapter,
      reconnect,
      reconnectTime,
      maxReconnectTime,
      minUptime,
      reconnectDelay,
      shouldReconnect,
      connectionTimeout,
      queryParams,
      appManager,
    } = this.options;
    this.emitter?.setMaxListeners(1000);
    this.url = url;
    this.debug = false;
    this.reconnectAttempts = reconnect ?? Infinity;
    this.reconnectTime = reconnectTime ?? Time.SEC;
    this.maxReconnectTime = maxReconnectTime ?? Time.SEC * 30;
    this.minUptime = minUptime ?? Time.SEC * 5;
    this.reconnectDelay = reconnectDelay;
    this.shouldReconnect = shouldReconnect;
    this.connectionTimeout = connectionTimeout ?? Time.SEC * 5;
    this.autoConnect = true;

    // App manager must be initialized before the adapter - it may connect right away and checks the network state
    this.appManager = appManager?.() || new AppManager();
    this.appManager.initialize();

    // Adapter must be initialized at the end
    const instanceOfAdapter = typeof adapter === "function" ? adapter() : adapter;
    this.adapter = instanceOfAdapter || (WebsocketAdapter() as unknown as Adapter);
    if (queryParams) {
      this.adapter.setQueryParams(queryParams);
    }
    this.adapter.initialize(this);
  }

  /**
   * This method connects the socket to the server
   */
  connect = async () => {
    await this.adapter.connect();
  };

  /**
   * This method disconnects the socket from the server
   */
  disconnect = async () => {
    await this.adapter.disconnect();
  };

  /**
   * Disconnects the socket and removes everything it subscribed to - the adapter's app manager subscriptions and the
   * app manager it created itself. An app manager passed in the options is left mounted, it can be shared.
   * Use it when the socket is not needed anymore, e.g. on logout or when switching tenants.
   */
  destroy = async () => {
    await this.adapter.disconnect();
    this.adapter.dispose();
    if (!this.options.appManager) {
      this.appManager.unmount();
    }
  };

  /**
   * This method reconnect the socket to the server
   */
  reconnect = async () => {
    await this.adapter.reconnect();
  };

  /**
   * Ends the open connection as lost, e.g. when the server says over it that the stream failed. It takes the path of a
   * loss reported by the transport: `onDisconnected` with the given `code`, `reason` and `error`, `shouldReconnect`,
   * the reconnection delay with jitter and the attempt counter - so `reconnect` still bounds it, unlike `reconnect()`.
   * Does nothing when the socket is not connected or was disconnected on purpose, and for adapters without a
   * reconnection engine (e.g. Firebase).
   */
  drop = (loss: ConnectionLossType = {}) => {
    this.adapter.drop(loss);
  };

  /**
   * Set the url used by the next connection attempts - e.g. when switching tenants, regions or environments at runtime.
   * Call `reconnect()` to apply it to a live connection, or use `onConnect` to resolve it per attempt.
   * Listeners stay registered, so they keep receiving events after reconnecting.
   */
  setUrl = (url: string) => {
    this.url = url;
    return this;
  };

  /**
   * Set the default query params used by the next connection attempts.
   * Call `reconnect()` to apply them to a live connection, or use `onConnect` to resolve them per attempt.
   */
  setQueryParams = (queryParams: ExtractAdapterQueryParamsType<Adapter>) => {
    this.adapter.setQueryParams(queryParams);
    return this;
  };

  /**
   * This method enables the logger usage and display the logs in console
   */
  setDebug = (enabled: boolean) => {
    this.debug = enabled;
    return this;
  };

  /**
   * Set the logger severity of the messages displayed to the console
   */
  setLogLevel = (level: LogLevel) => {
    this.loggerManager.setSeverity(level);
    return this;
  };

  /**
   * Set the new logger instance to the socket
   */
  setLogger = (callback: (socket: Socket<Adapter>) => LoggerManager) => {
    this.loggerManager = callback(this);
    return this;
  };

  /**
   * Callbacks
   */

  /**
   * Triggered before every connection attempt (initial, automatic and manual reconnect).
   * Receives the connection details (`url`, `queryParams`, `adapterOptions`) and must return them, optionally
   * modified. Use it to resolve values that change over time - like auth tokens - right when they are needed.
   * @param callback
   * @returns
   */
  onConnect(callback: ConnectCallbackType<Adapter>) {
    this.unstable_onConnectCallbacks.push(callback);
    return this;
  }

  /**
   * Triggered when connection is opened
   * @param callback
   * @returns
   */
  onConnected(callback: OpenCallbackType) {
    this.unstable_onConnectedCallbacks.push(callback);
    return this;
  }
  /**
   * Triggered when connection is closed
   * @param callback
   * @returns
   */
  onDisconnected(callback: CloseCallbackType) {
    this.unstable_onDisconnectCallbacks.push(callback);
    return this;
  }

  /**
   * Triggered when connection is getting reconnected
   * @param callback
   * @returns
   */
  onReconnect(callback: ReconnectCallbackType) {
    this.unstable_onReconnectCallbacks.push(callback);
    return this;
  }

  /**
   * Triggered when connection attempts are stopped
   * @param callback
   * @returns
   */
  onReconnectFailed(callback: ReconnectFailedCallbackType) {
    this.unstable_onReconnectFailedCallbacks.push(callback);
    return this;
  }

  /**
   * Triggered when any message is received
   * @param callback
   * @returns
   */
  onMessage<Event>(callback: MessageCallbackType<Event, ExtractAdapterExtraType<Adapter>>) {
    this.unstable_onMessageCallbacks.push(callback);
    return this;
  }

  /**
   * Triggered when any event is emitted
   * @param callback
   * @returns
   */
  onSend(callback: SendCallbackType<EmitterInstance>) {
    this.unstable_onSendCallbacks.push(callback);
    return this;
  }

  /**
   * Triggered when we receive error
   * @param callback
   * @returns
   */
  onError<Event>(callback: ErrorCallbackType<Event>) {
    this.unstable_onErrorCallbacks.push(callback);
    return this;
  }

  /**
   * ********************
   * Interceptors
   * ********************
   */

  unstable__modifyConnection = (data: { connection: SocketConnectionType<Adapter>; attempt: number }) => {
    return interceptConnection(this.unstable_onConnectCallbacks, data);
  };

  unstable__modifySend = (emitter: EmitterInstance) => {
    return interceptEmitter(this.unstable_onSendCallbacks, emitter);
  };

  unstable__modifyResponse = (data: { data: any; extra: ExtractAdapterExtraType<Adapter>; topic: string }) => {
    return interceptListener(this.unstable_onMessageCallbacks, data);
  };

  /**
   * ********************
   * Creators
   * ********************
   */

  /**
   * Create a listener factory. `Response` is the message type, `Payload` is what the server needs to start
   * the subscription (e.g. the input of a tRPC subscription or the variables of a GraphQL one), set later with
   * `setPayload()`.
   *
   * A typed document in the listener options - a `TypedDocumentNode` from graphql-codegen or a gql.tada document -
   * fills the `Response` and the `Payload` the generics leave out.
   *
   * @example
   * const onMessage = socket.createListener<Message, { roomId: string }>()({ topic: "chat.onMessage" });
   * onMessage.setPayload({ roomId: "1" }).listen(({ data }) => {});
   *
   * @example
   * // Typed by the document
   * const onMessage = socket.createListener()({ topic: "OnMessage", options: { document: OnMessageDocument } });
   */
  createListener = <Response, Payload = undefined>() => {
    return <
      Topic extends string,
      Options extends ExtractAdapterListenerOptionsType<Adapter> = ExtractAdapterListenerOptionsType<Adapter>,
      Delivery extends ListenerDeliveryType<ResolveListenerResponseType<Response, Options>, Adapter> | undefined =
        undefined,
    >(
      options: ListenerOptionsType<Topic, Adapter, ResolveListenerResponseType<Response, Options>, Delivery> & {
        options?: Options;
      },
    ) => {
      type TypedResponse = ResolveListenerResponseType<Response, Options>;
      type TypedPayload = ResolveListenerPayloadType<Payload, Options>;

      return new Listener<
        TypedResponse,
        TypedPayload,
        Topic,
        Socket<Adapter>,
        false,
        false,
        ResolveDeliveredType<TypedResponse, Delivery>
      >(this, options);
    };
  };

  /**
   * Create event emitter
   * @param options
   * @returns
   */
  createEmitter = <Payload>() => {
    return <Endpoint extends string>(options: EmitterOptionsType<Endpoint, Adapter>) => {
      return new Emitter<Payload, Endpoint, Socket<Adapter>>(this, options);
    };
  };
}
