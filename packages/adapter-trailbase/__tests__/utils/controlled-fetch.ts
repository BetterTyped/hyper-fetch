/**
 * A `fetch` stand-in driven by the spec, which plays the TrailBase server: it decides when a subscription is answered,
 * which events the stream sends and when it ends. No network and no timers inside.
 *
 * Like `fetch`, aborting the signal before the response rejects the call with an `AbortError`, and aborting it after
 * the response errors the body, so the pending read rejects.
 */
export class ControlledStreamCall {
  aborted = false;
  responded = false;

  private resolveResponse: (response: Response) => void = () => {};
  private rejectResponse: (error: unknown) => void = () => {};
  private streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
  private encoder = new TextEncoder();

  readonly response: Promise<Response>;

  constructor(
    public url: string,
    public init: RequestInit,
  ) {
    this.response = new Promise<Response>((resolve, reject) => {
      this.resolveResponse = resolve;
      this.rejectResponse = reject;
    });

    init.signal?.addEventListener("abort", () => {
      this.aborted = true;
      const error = new DOMException("This operation was aborted", "AbortError");
      if (!this.responded) {
        this.rejectResponse(error);
        return;
      }
      try {
        this.streamController?.error(error);
      } catch {
        // The stream is closed already
      }
    });
  }

  get headers(): Record<string, string> {
    return { ...(this.init.headers as Record<string, string>) };
  }

  /** The server accepts the subscription and opens the event stream */
  open() {
    const stream = new ReadableStream<Uint8Array>({
      start: (controller) => {
        this.streamController = controller;
      },
    });
    this.responded = true;
    this.resolveResponse(new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } }));
  }

  /** The server answers with a regular response, such as a refusal */
  respond({ status, body = "" }: { status: number; body?: string }) {
    this.responded = true;
    this.resolveResponse(new Response(body, { status }));
  }

  /** The network fails before the response */
  fail(error: unknown = new TypeError("fetch failed")) {
    this.rejectResponse(error);
  }

  /** The server writes raw text to the stream */
  write(text: string) {
    if (!this.aborted) {
      this.streamController?.enqueue(this.encoder.encode(text));
    }
  }

  /** The server sends one event as TrailBase writes it */
  send(event: unknown) {
    this.write(`data: ${JSON.stringify(event)}\n\n`);
  }

  /** The server ends the stream */
  close() {
    this.streamController?.close();
  }

  /** The connection breaks in the middle of the stream */
  break(error: unknown = new TypeError("terminated")) {
    this.streamController?.error(error);
  }
}

/** A `fetch` for the adapter's `fetch` option, with the calls it received */
export const createControlledFetch = () => {
  const calls: ControlledStreamCall[] = [];

  const fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const call = new ControlledStreamCall(String(input), init ?? {});
    calls.push(call);
    return call.response;
  });

  /** Calls the adapter did not abort: the streams it holds */
  const active = () => calls.filter((call) => !call.aborted);

  const last = () => {
    const call = calls.at(-1);
    if (!call) {
      throw new Error("No subscription was requested");
    }
    return call;
  };

  return { calls, active, last, fetch: fetch as unknown as typeof globalThis.fetch };
};

/** Lets pending promise callbacks run: reading a stream takes many promise ticks */
export const flushPromises = async (rounds = 20) => {
  for (let i = 0; i < rounds; i += 1) {
    // oxlint-disable-next-line no-await-in-loop -- every round drains the microtasks the previous one queued
    await new Promise<void>((resolve) => {
      queueMicrotask(resolve);
    });
  }
};
