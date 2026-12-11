import { DeletedError } from "adapter";
import type { ClientInstance } from "client";
import { createClient } from "client";

type User = { id: number };

const fail = (status: number) => () => ({ error: { message: `HTTP ${status}` }, status });

/** Resolves when the next failed attempt schedules its retry */
const nextRetry = (client: ClientInstance) =>
  new Promise<void>((resolve) => {
    const unmount = client.requestManager.events.onRetry(() => {
      unmount();
      resolve();
    });
  });

describe("Request [ Deleted error mapping ]", () => {
  let client = createClient<{ error: { message: string } }>({ url: "http://localhost:3000" });

  beforeEach(() => {
    client = createClient<{ error: { message: string } }>({ url: "http://localhost:3000" });
  });

  afterEach(() => {
    client.fetchDispatcher.clear();
    client.submitDispatcher.clear();
  });

  it("should map the error of a request removed while it waits for a retry", async () => {
    client.adapter.setInternalErrorMapping((error) => ({ message: error.message, system: true }));
    const getUser = client
      .createRequest<{ response: User }>()({ endpoint: "/users", retry: 1, retryTime: 60_000 })
      .setMock(fail(500));

    const response = getUser.send();
    await nextRetry(client);
    client.fetchDispatcher.clear();

    expect((await response).error).toStrictEqual({ message: "Request deleted", system: true });
  });

  it("should map the error of a queued request removed before it was sent", async () => {
    client.adapter.setInternalErrorMapping((error) => ({ message: error.message, system: true }));
    const saveUser = client
      .createRequest<{ response: User }>()({ endpoint: "/users", method: "POST", queued: true })
      .setMock(() => ({ data: { id: 1 }, status: 200 }), { requestTime: 1_000 });

    saveUser.send();
    const second = saveUser.send();
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
    client.submitDispatcher.clear();

    expect((await second).error).toStrictEqual({ message: "Request deleted", system: true });
  });

  it("should keep the DeletedError without a mapping", async () => {
    const getUser = client
      .createRequest<{ response: User }>()({ endpoint: "/users", retry: 1, retryTime: 60_000 })
      .setMock(fail(500));

    const response = getUser.send();
    await nextRetry(client);
    client.fetchDispatcher.clear();

    expect((await response).error).toBeInstanceOf(DeletedError);
  });
});
