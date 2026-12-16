/**
 * @vitest-environment node
 */
import { createClient, createSdk } from "@hyper-fetch/core";
import { Socket } from "@hyper-fetch/sockets";

import type { McpListChangedType, McpResourceUpdatedPayloadType, McpResourceUpdatedType, McpSchema } from "../../src";
import { McpAdapter, mcpSdkOptions, McpSocketAdapter, McpSubscriptionError, McpTopics } from "../../src";
import { createE2EMcpServer, createGate } from "./e2e.mcp-server";

type TestServer = McpSchema<{
  resources: {
    readme: { uri: "file:///README.md" };
  };
}>;

const readme = "file:///README.md";

describe("McpSocketAdapter [ E2E ]", () => {
  const gate = createGate();
  const { startServer, stopServer, requests, openListens, getHandler } = createE2EMcpServer(() => gate);

  let baseUrl = "";
  let socket = new Socket({ url: "", adapter: McpSocketAdapter(), adapterOptions: { autoConnect: false } });

  const createListeners = () => ({
    resourceUpdated: socket.createListener<McpResourceUpdatedType, McpResourceUpdatedPayloadType>()({
      topic: McpTopics.resourceUpdated,
    }),
    toolsListChanged: socket.createListener<McpListChangedType>()({ topic: McpTopics.toolsListChanged }),
    promptsListChanged: socket.createListener<McpListChangedType>()({ topic: McpTopics.promptsListChanged }),
  });

  beforeAll(async () => {
    baseUrl = await startServer();
  });

  beforeEach(() => {
    requests.length = 0;
    socket = new Socket({
      url: baseUrl,
      adapter: McpSocketAdapter({ clientInfo: { name: "hyper-fetch-spec", version: "1.0.0" } }),
    });
  });

  afterEach(async () => {
    await socket.destroy();
  });

  afterAll(async () => {
    gate.release();
    await stopServer();
  });

  it("should deliver resources/updated for the watched URI", async () => {
    const { resourceUpdated } = createListeners();
    const callback = vi.fn();
    const onStart = vi.fn();
    resourceUpdated.listen(callback, { payload: { uri: readme }, onStart });
    await vi.waitFor(() => expect(onStart).toHaveBeenCalledOnce());

    getHandler().notify.resourceUpdated("file:///logo.png");
    getHandler().notify.resourceUpdated(readme);

    await vi.waitFor(() => expect(callback).toHaveBeenCalledOnce());
    expect(callback.mock.calls[0][0].data).toMatchObject({ uri: readme });
    const [listen] = requests;
    expect(listen.headers).toMatchObject({
      "mcp-method": "subscriptions/listen",
      "mcp-protocol-version": "2026-07-28",
    });
    expect(listen.body).toMatchObject({
      method: "subscriptions/listen",
      params: { notifications: { resourceSubscriptions: [readme] } },
    });
    expect(callback.mock.calls[0][0].extra).toStrictEqual({ subscriptionId: (listen.body as { id: string }).id });
  });

  it("should deliver tools/list_changed and refuse the prompts the server doesn't have", async () => {
    const { toolsListChanged, promptsListChanged } = createListeners();
    const onTools = vi.fn();
    const onStart = vi.fn();
    const onPromptsEnd = vi.fn();
    toolsListChanged.listen(onTools, { onStart });
    promptsListChanged.listen(vi.fn(), { onEnd: onPromptsEnd });

    await vi.waitFor(() => expect(onPromptsEnd).toHaveBeenCalledOnce());
    expect(onPromptsEnd.mock.calls[0][0].error).toBeInstanceOf(McpSubscriptionError);
    await vi.waitFor(() => expect(onStart).toHaveBeenCalled());

    // A narrower request replaces the first one. Both stay subscribed until the new one is acknowledged, so the
    // notification arrives whenever it is sent - twice when it is sent while both are open.
    getHandler().notify.toolsChanged();
    await vi.waitFor(() => expect(onTools).toHaveBeenCalled());
    await vi.waitFor(() => expect(requests).toHaveLength(2));
  });

  it("should invalidate the cached read of a resource when it is updated", async () => {
    const client = createClient({ url: baseUrl, mode: "client" }).setAdapter(McpAdapter());
    const api = createSdk<typeof client, TestServer>(client, mcpSdkOptions({ pathSegments: { readme } }));
    const read = api.resources.readme.$read;
    const { resourceUpdated } = createListeners();

    const { data } = await read.send();
    expect(data).toStrictEqual([{ uri: readme, mimeType: "text/markdown", text: "# Hello" }]);
    const cached = client.cache.get(read.cacheKey);
    expect(cached?.staleTime).not.toBe(0);

    const onStart = vi.fn();
    resourceUpdated.listen(() => client.cache.invalidate(read), { payload: { uri: readme }, onStart });
    await vi.waitFor(() => expect(onStart).toHaveBeenCalledOnce());
    getHandler().notify.resourceUpdated(readme);

    await vi.waitFor(() => expect(client.cache.get(read.cacheKey)?.staleTime).toBe(0));
    client.clear();
  });

  it("should close the request on the server when the last listener leaves", async () => {
    const { toolsListChanged } = createListeners();
    const onStart = vi.fn();
    const remove = toolsListChanged.listen(vi.fn(), { onStart });
    await vi.waitFor(() => expect(onStart).toHaveBeenCalledOnce());
    const [listen] = requests;
    expect(openListens.has((listen.body as { id: string }).id)).toBeTrue();

    remove();
    await vi.waitFor(() => expect(openListens.has((listen.body as { id: string }).id)).toBeFalse());
  });
});
