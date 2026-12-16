import type { Id } from "../../../__backend__/convex/_generated/dataModel";
import { createConvexSetup, deferred } from "../../utils/setup";

const general = "general" as Id<"channels">;
const random = "random" as Id<"channels">;

describe("ConvexAdapter [ Cache ]", () => {
  let setup: ReturnType<typeof createConvexSetup>;

  beforeEach(() => {
    setup = createConvexSetup();
  });

  it("caches each set of arguments on its own", async () => {
    const { fake, client, sdk } = setup;
    fake.handle("messages:list", ({ channelId }) => [{ channelId }]);
    const first = sdk.messages.list.$query.setPayload({ channelId: general });
    const second = sdk.messages.list.$query.setPayload({ channelId: random });

    await first.send();
    await second.send();

    expect(first.cacheKey).not.toBe(second.cacheKey);
    expect(client.cache.get(first.cacheKey)?.data).toStrictEqual([{ channelId: general }]);
    expect(client.cache.get(second.cacheKey)?.data).toStrictEqual([{ channelId: random }]);
  });

  it("shares one key between the same arguments written in another order", () => {
    const { sdk } = setup;

    const first = sdk.messages.page.$query.setPayload({
      channelId: general,
      limit: 10,
    });
    const second = sdk.messages.page.$query.setPayload({
      limit: 10,
      channelId: general,
    });

    expect(first.cacheKey).toBe(second.cacheKey);
    expect(first.queryKey).toBe(second.queryKey);
  });

  it("tells a query apart from a mutation of another function", () => {
    const { sdk } = setup;

    expect(sdk.messages.list.$query.cacheKey).not.toBe(sdk.messages.send.$mutation.cacheKey);
  });

  it("sends a query once for callers that ask for it at the same time", async () => {
    const { fake, sdk } = setup;
    const call = deferred<unknown[]>();
    fake.handle("messages:list", () => call.promise);

    const first = sdk.messages.list.$query.send({
      payload: { channelId: general },
    });
    const second = sdk.messages.list.$query.send({
      payload: { channelId: general },
    });
    await vi.waitFor(() => expect(fake.calls).toHaveLength(1));
    call.resolve([]);

    const [firstResponse, secondResponse] = await Promise.all([first, second]);
    expect(firstResponse.data).toStrictEqual([]);
    expect(secondResponse.data).toStrictEqual([]);
    expect(fake.calls).toHaveLength(1);
  });

  it("sends every mutation, also with the same arguments", async () => {
    const { fake, sdk } = setup;
    fake.handle("messages:post", () => "m1");

    await Promise.all([
      sdk.messages.post.$mutation.send({
        payload: { channelId: general, body: "Hi" },
      }),
      sdk.messages.post.$mutation.send({
        payload: { channelId: general, body: "Hi" },
      }),
    ]);

    expect(fake.calls).toHaveLength(2);
  });
});
