type TrpcHasNoInput<Input> = [Input] extends [void | undefined] ? true : false;

/** Procedures without an input are sent without the payload */
export type TrpcProcedurePayload<Input> =
  TrpcHasNoInput<Input> extends true ? undefined : Exclude<Input, void | undefined>;

/** An optional input doesn't have to be set before starting the subscription */
export type TrpcProcedureHasPayload<Input> =
  TrpcHasNoInput<Input> extends true ? false : undefined extends Input ? true : false;

/**
 * Payload of a query or mutation. An optional input keeps `undefined`, so `send({ payload })` takes it and `send()`
 * leaves it out. Marking it as already set (`hasPayload`) would make `send()` refuse the payload instead.
 */
export type TrpcRequestPayload<Input> =
  TrpcHasNoInput<Input> extends true
    ? undefined
    : undefined extends Input
      ? Exclude<Input, void | undefined> | undefined
      : Input;
