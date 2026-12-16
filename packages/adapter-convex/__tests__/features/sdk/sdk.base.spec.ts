import { createClient } from "@hyper-fetch/core";

import { api } from "../../../__backend__/convex/_generated/api";
import { ConvexAdapter, ConvexMethods, createConvexSdk } from "../../../src";
import { createFakeConvex } from "../../utils/fake-convex";
import { URL, createConvexSetup } from "../../utils/setup";

describe("createConvexSdk [ Base ]", () => {
  it("builds a request per kind of function, whose endpoint the adapter maps to the function name", () => {
    const { client, sdk } = createConvexSetup();

    const query = sdk.messages.list.$query;
    const mutation = sdk.messages.send.$mutation;
    const action = sdk.messages.shout.$action;

    expect(query.client).toBe(client);
    expect([query.endpoint, query.method]).toStrictEqual(["messages:list", ConvexMethods.QUERY]);
    expect([mutation.endpoint, mutation.method]).toStrictEqual(["messages:send", ConvexMethods.MUTATION]);
    expect([action.endpoint, action.method]).toStrictEqual(["messages:shout", ConvexMethods.ACTION]);
  });

  it("builds a listener on the socket for a query", () => {
    const { socket, sdk } = createConvexSetup();

    const listener = sdk.messages.list.$listener;

    expect(listener.socket).toBe(socket);
    expect(listener.topic).toBe("messages/list");
  });

  it("reaches functions named like request methods and functions in nested modules", () => {
    const { sdk } = createConvexSetup();
    // A module path the test deployment does not have, read through the untyped SDK
    const untyped = sdk as unknown as Record<string, Record<string, Record<string, { $query: { endpoint: string } }>>>;

    expect(sdk.messages.send.$mutation.endpoint).toBe("messages:send");
    expect(untyped.folder.file.abort.$query.endpoint).toBe("folder/file:abort");
  });

  it("builds a new request on every access, so settings never leak between callers", () => {
    const { sdk } = createConvexSetup();

    expect(sdk.messages.list.$query).not.toBe(sdk.messages.list.$query);
  });

  it("has no listeners without a socket", () => {
    const client = createClient({ url: URL }).setAdapter(ConvexAdapter(createFakeConvex().convex));
    const sdk = createConvexSdk(api, { client });

    expect((sdk.messages.list as unknown as Record<string, unknown>).$listener).toBeUndefined();
  });

  it("is not a promise and has no symbol keys", async () => {
    const { sdk } = createConvexSetup();

    expect(await Promise.resolve(sdk)).toBe(sdk);
    expect((sdk as unknown as Record<symbol, unknown>)[Symbol.iterator]).toBeUndefined();
  });
});
