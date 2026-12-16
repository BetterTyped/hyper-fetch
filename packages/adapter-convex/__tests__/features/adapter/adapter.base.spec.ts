import { ConvexError } from "convex/values";

import type { Id } from "../../../__backend__/convex/_generated/dataModel";
import type { ConvexMethods } from "../../../src";
import { createConvexSetup, deferred } from "../../utils/setup";

const channelId = "c1" as Id<"channels">;

describe("ConvexAdapter [ Base ]", () => {
  let setup: ReturnType<typeof createConvexSetup>;

  beforeEach(() => {
    setup = createConvexSetup();
  });

  it("calls each kind of function with its ConvexClient method and the function name", async () => {
    const { fake, sdk } = setup;
    fake.handle("messages:list", () => []);
    fake.handle("messages:send", (args) => ({
      _id: "m1",
      _creationTime: 1,
      likes: 0,
      ...args,
    }));
    fake.handle("messages:shout", ({ text }) => String(text).toUpperCase());

    const listed = await sdk.messages.list.$query.send({
      payload: { channelId },
    });
    const sent = await sdk.messages.send.$mutation.send({
      payload: { channelId, body: "Hi" },
    });
    const shouted = await sdk.messages.shout.$action.send({
      payload: { text: "hi" },
    });

    expect(fake.calls).toStrictEqual([
      { method: "query", name: "messages:list", args: { channelId } },
      {
        method: "mutation",
        name: "messages:send",
        args: { channelId, body: "Hi" },
      },
      { method: "action", name: "messages:shout", args: { text: "hi" } },
    ]);
    expect(listed).toMatchObject({
      data: [],
      error: null,
      success: true,
      status: "success",
      extra: {},
    });
    expect(sent.data).toStrictEqual({
      _id: "m1",
      _creationTime: 1,
      likes: 0,
      channelId,
      body: "Hi",
    });
    expect(shouted.data).toBe("HI");
  });

  it("sends empty arguments for a request without a payload", async () => {
    const { fake, client } = setup;
    fake.handle("messages:count", () => 3);
    const request = client.createRequest<{ response: number }>()({
      endpoint: "/messages/count",
    });

    const { data } = await request.send();

    expect(data).toBe(3);
    expect(fake.calls).toStrictEqual([{ method: "query", name: "messages:count", args: {} }]);
  });

  it("resolves a function that returns nothing with null", async () => {
    const { fake, sdk } = setup;
    fake.handle("messages:remove", () => {});

    const response = await sdk.messages.remove.$mutation.send({
      payload: { id: "m1" as Id<"messages"> },
    });

    expect(response).toMatchObject({ data: null, error: null, success: true });
  });

  it("resolves a failed call with the error Convex rejected with", async () => {
    const { fake, sdk } = setup;
    fake.handle("messages:reject", ({ reason }) => {
      throw new ConvexError({ reason: String(reason) });
    });

    const { data, error, success, status } = await sdk.messages.reject.$mutation.send({ payload: { reason: "no" } });

    expect(success).toBeFalse();
    expect(status).toBe("error");
    expect(data).toBeNull();
    expect(error).toBeInstanceOf(ConvexError);
    expect((error as unknown as ConvexError<{ reason: string }>).data).toStrictEqual({ reason: "no" });
  });

  it("turns a rejection that is not an Error into one", async () => {
    const { fake, sdk } = setup;
    // oxlint-disable-next-line prefer-promise-reject-errors -- the point is a rejection that is not an Error
    fake.handle("messages:shout", () => Promise.reject("offline"));

    const { error } = await sdk.messages.shout.$action.send({
      payload: { text: "hi" },
    });

    expect(error).toStrictEqual(new Error("offline"));
  });

  it("fails a request with a method Convex has no functions for", async () => {
    const { fake, client } = setup;
    const request = client.createRequest<{ response: unknown }>()({
      endpoint: "/messages/list",
      method: "GET" as typeof ConvexMethods.QUERY,
    });

    const { error, success } = await request.send();

    expect(success).toBeFalse();
    expect(error).toStrictEqual(new Error('Convex has no "GET" functions. Use QUERY, MUTATION or ACTION.'));
    expect(fake.calls).toBeEmpty();
  });

  it("resolves an aborted call with the abort error and ignores the result that comes later", async () => {
    const { fake, sdk } = setup;
    const call = deferred<string>();
    fake.handle("messages:shout", () => call.promise);
    const request = sdk.messages.shout.$action.setPayload({ text: "hi" });

    const pending = request.send();
    await vi.waitFor(() => expect(fake.calls).toHaveLength(1));
    request.abort();
    call.resolve("HI");
    const response = await pending;

    expect(response.success).toBeFalse();
    expect(response.data).toBeNull();
    expect(response.error).toMatchObject({ message: "Request aborted" });
  });

  it("resolves an aborted call with the abort error when the call fails later", async () => {
    const { fake, sdk } = setup;
    const call = deferred<string>();
    fake.handle("messages:shout", () => call.promise);
    const request = sdk.messages.shout.$action.setPayload({ text: "hi" });

    const pending = request.send();
    await vi.waitFor(() => expect(fake.calls).toHaveLength(1));
    request.abort();
    call.reject(new Error("Too late"));

    const { error } = await pending;
    expect(error).toMatchObject({ message: "Request aborted" });
  });

  it("does not call Convex for a request aborted before it was sent", async () => {
    const { fake, client, sdk } = setup;
    fake.handle("messages:shout", () => "HI");
    // Aborted by an interceptor, so the adapter gets a controller that is aborted already
    client.onRequest((request) => {
      request.abort();
      return request;
    });

    const response = await sdk.messages.shout.$action.send({
      payload: { text: "hi" },
    });

    expect(response.success).toBeFalse();
    expect(fake.calls).toBeEmpty();
  });

  it("answers a mocked request without calling Convex", async () => {
    const { fake, sdk } = setup;
    const request = sdk.messages.list.$query
      .setPayload({ channelId })
      .setMock(() => ({ data: [], status: "success", extra: {} }));

    const { data, success } = await request.send();

    expect(success).toBeTrue();
    expect(data).toStrictEqual([]);
    expect(fake.calls).toBeEmpty();
  });

  it("names the function in devtools", () => {
    const { client, sdk } = setup;

    expect(client.adapter.unstable_devtoolsEndpointGetter(sdk.messages.list.$query.endpoint)).toBe("messages:list");
  });
});
