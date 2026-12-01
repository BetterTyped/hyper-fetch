import { Client } from "@hyper-fetch/core";
import { act, render, screen } from "@testing-library/react";
import { useInfiniteFetch } from "hooks/use-infinite-fetch";
import React from "react";

import { baseUrl, createListServer, pageItems, settleRequests } from "../../utils/use-infinite-fetch.utils";

const { startServer, stopServer, resetMocks, mockList } = createListServer();

type Post = { id: number };

/**
 * Pages of a list on screen are in use - the cache keeps them past their cache time and collects them once the list
 * is gone, like the data of useFetch.
 */
describe("useInfiniteFetch [ Garbage Collector ]", () => {
  let client: Client;

  const createPosts = () =>
    client.createRequest<{ response: Post[]; queryParams: { page?: number } }>()({
      endpoint: "/posts",
      cacheTime: 60_000,
    });

  const List = ({ request }: { request: ReturnType<typeof createPosts> }) => {
    const { items, fetchNextPage } = useInfiniteFetch(request, { pagination: { page: "page" }, maxPages: 2 });
    return (
      <button type="button" onClick={() => fetchNextPage()}>
        {`items: ${items.length}`}
      </button>
    );
  };

  const pageKey = (request: ReturnType<typeof createPosts>, page: number) =>
    request.setQueryParams({ page }).cacheKey;

  const getCollected = () => [...client.cache.garbageCollectors.keys()];

  beforeAll(() => startServer());
  afterAll(() => stopServer());

  beforeEach(() => {
    client = new Client({ url: baseUrl });
    mockList("/posts", ({ query }) => pageItems(Number(query.page)));
  });

  afterEach(async () => {
    await settleRequests(client);
    resetMocks();
  });

  it("should not schedule the collection of the pages on screen", async () => {
    const request = createPosts();
    render(<List request={request} />);
    await screen.findByText("items: 2");
    act(() => screen.getByRole("button").click());
    await screen.findByText("items: 4");

    expect(client.cache.get(pageKey(request, 1))).toBeDefined();
    expect(client.cache.get(pageKey(request, 2))).toBeDefined();
    expect(getCollected()).toBeEmpty();
  });

  it("should schedule the collection of the pages dropped from the list", async () => {
    const request = createPosts();
    render(<List request={request} />);
    await screen.findByText("items: 2");
    act(() => screen.getByRole("button").click());
    await screen.findByText("items: 4");
    act(() => screen.getByRole("button").click());
    await screen.findByText("items: 4");

    await vi.waitFor(() => expect(getCollected()).toStrictEqual([pageKey(request, 1)]));
    expect(client.cache.get(pageKey(request, 3))).toBeDefined();
  });

  it("should schedule the collection of all pages once the list unmounts", async () => {
    const request = createPosts();
    const { unmount } = render(<List request={request} />);
    await screen.findByText("items: 2");
    act(() => screen.getByRole("button").click());
    await screen.findByText("items: 4");

    unmount();

    expect(getCollected()).toIncludeSameMembers([pageKey(request, 1), pageKey(request, 2)]);
  });
});
