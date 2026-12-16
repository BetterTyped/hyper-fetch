/** Details of the subscription an `McpSubscriptionError` belongs to */
export type McpSubscriptionErrorOptionsType = {
  message: string;
  /** Topic of the failed subscription */
  topic: string;
  /** URI of a failed `resources/updated` subscription */
  uri?: string;
  /** JSON-RPC error code, or the HTTP status when the server answered without a JSON-RPC error */
  code?: number;
  /** `data` of the JSON-RPC error */
  data?: unknown;
};

/**
 * The server refused a subscription of the `McpSocketAdapter`: it rejected the `subscriptions/listen` request, or its
 * acknowledgement left the topic out because the server doesn't send those notifications.
 */
export class McpSubscriptionError extends Error {
  readonly topic: string;
  readonly uri: string | undefined;
  readonly code: number | undefined;
  readonly data: unknown;

  constructor({ message, topic, uri, code, data }: McpSubscriptionErrorOptionsType) {
    super(message);
    this.name = "McpSubscriptionError";
    this.topic = topic;
    this.uri = uri;
    this.code = code;
    this.data = data;
  }
}
