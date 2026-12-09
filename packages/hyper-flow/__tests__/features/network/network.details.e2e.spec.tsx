import { createClient } from "@hyper-fetch/core";
import { createHttpMockingServer } from "@hyper-fetch/testing";
import { screen, waitFor, within } from "@testing-library/react";

import { createHold } from "../../utils/hold";
import { createHyperFlowEnv } from "../../utils/hyper-flow";
import { useNetworkStore } from "@/store/applications/network.store";

const { startServer, stopServer, resetMocks, mockRequest } = createHttpMockingServer();

/** Endpoints of the listed rows, top to bottom. */
const getEndpoints = () => {
  const list = screen.queryByTestId("network-list");
  if (!list) {
    return [];
  }
  return within(list)
    .queryAllByRole("row")
    .slice(1)
    .map((row) => within(row).queryAllByText(/^\//)[0]?.textContent);
};

const getInspector = () => within(screen.getByRole("complementary", { name: "Request details" }));
const queryInspector = () => screen.queryByRole("complementary", { name: "Request details" });

describe("Network [ List and details ]", () => {
  const env = createHyperFlowEnv();

  beforeAll(() => startServer());
  afterAll(() => stopServer());

  beforeEach(async () => {
    resetMocks();
    await env.start();
  });

  afterEach(async () => {
    await env.stop();
  });

  const setup = async () => {
    const client = createClient({ url: "http://localhost:5000" });
    const { plugin } = env.connectApp({ client });
    const getUsers = client.createRequest<{
      response: { id: number }[];
      error: { message: string };
      queryParams?: { page: number };
    }>()({
      endpoint: "/users",
    });
    const getUser = client.createRequest<{ response: { id: number } }>()({ endpoint: "/users/:id" });
    const getPosts = client.createRequest<{ response: { id: number }[] }>()({ endpoint: "/posts", cache: false });

    const view = env.renderApp();
    await env.waitForApp(plugin);
    await view.navigate("/applications/App/network");

    return { client, getUsers, getUser, getPosts, view };
  };

  type View = Awaited<ReturnType<typeof setup>>["view"];

  const waitForFinished = (count: number) =>
    waitFor(() => {
      expect(useNetworkStore.getState().applications.App.requests.filter((item) => item.isFinished)).toHaveLength(
        count,
      );
    });

  const filterBy = async (view: View, label: string) => {
    const filters = await screen.findByRole("group", { name: "Filter by status" });
    await view.user.click(within(filters).getByRole("button", { name: label }));
  };

  const openDetails = async (view: View, endpoint: string) => {
    await view.user.click(await within(await screen.findByTestId("network-list")).findByText(endpoint));
    expect(await getInspector().findByRole("button", { name: "Copy response" })).toBeInTheDocument();
  };

  /** The value next to a label in the inspector's details */
  const getDetail = (label: string) => getInspector().getByText(label).nextElementSibling!;

  const openTab = async (view: View, name: string) => {
    await view.user.click(getInspector().getByRole("tab", { name: new RegExp(`^${name}`) }));
  };

  /** What the active tab of the inspector shows */
  const getPanel = () => getInspector().getByRole("tabpanel");

  /** One folding section of the inspector */
  const getSection = (title: string) =>
    getInspector()
      .getByRole("button", { name: new RegExp(`^${title}\\d*$`) })
      .closest("section")!;

  describe("When filtering by status", () => {
    it("should show only requests still in flight", async () => {
      const { getUsers, getPosts, view } = await setup();
      mockRequest(getPosts, { data: [] });
      const { until, release } = createHold();
      mockRequest(getUsers, { data: [], until });
      await getPosts.send();
      const promise = getUsers.send();
      await waitFor(() => expect(getEndpoints()).toHaveLength(2));

      await filterBy(view, "In progress");

      await waitFor(() => expect(getEndpoints()).toStrictEqual(["/users"]));
      release();
      await promise;
      expect(await screen.findByText("No matching requests")).toBeInTheDocument();
    });

    it("should show only canceled requests", async () => {
      const { client, getUsers, getPosts, view } = await setup();
      mockRequest(getPosts, { data: [] });
      mockRequest(getUsers, { data: [], delay: 1000 });
      const unmount = client.requestManager.events.onRequestStart(() => {
        unmount();
        getUsers.abort();
      });
      await getUsers.send();
      await getPosts.send();
      await waitForFinished(1);

      await filterBy(view, "Canceled");

      await waitFor(() => expect(getEndpoints()).toStrictEqual(["/users"]));
    });

    it("should show only requests removed from their queue", async () => {
      const { client, getUsers, getPosts, view } = await setup();
      mockRequest(getPosts, { data: [] });
      client.fetchDispatcher.stop(getUsers.queryKey);
      void getUsers.send();
      await waitFor(() => expect(client.fetchDispatcher.getQueue(getUsers.queryKey).requests).toHaveLength(1));
      const [queued] = client.fetchDispatcher.getQueue(getUsers.queryKey).requests;
      client.fetchDispatcher.delete(getUsers.queryKey, queued.requestId, getUsers.abortKey);
      await getPosts.send();
      await waitForFinished(1);

      await filterBy(view, "Removed");

      await waitFor(() => expect(getEndpoints()).toStrictEqual(["/users"]));
    });
  });

  describe("When sorting", () => {
    const sendThree = async ({ getUsers, getUser, getPosts }: Awaited<ReturnType<typeof setup>>) => {
      mockRequest(getUsers, { data: [] });
      mockRequest(getUser, { data: { id: 1 } });
      mockRequest(getPosts, { data: [] });
      await getUser.send({ params: { id: 1 } });
      await getPosts.send();
      await getUsers.send();
      await waitFor(() => expect(getEndpoints()).toStrictEqual(["/users", "/posts", "/users/1"]));
    };

    it("should cycle the endpoint column through ascending, descending and the default order", async () => {
      const requests = await setup();
      await sendThree(requests);
      const header = screen.getByRole("button", { name: "Endpoint" });

      await requests.view.user.click(header);
      await waitFor(() => expect(getEndpoints()).toStrictEqual(["/posts", "/users", "/users/1"]));

      await requests.view.user.click(header);
      await waitFor(() => expect(getEndpoints()).toStrictEqual(["/users/1", "/users", "/posts"]));

      await requests.view.user.click(header);
      await waitFor(() => expect(getEndpoints()).toStrictEqual(["/users", "/posts", "/users/1"]));
    });

    it("should sort by the time the requests were sent", async () => {
      const requests = await setup();
      await sendThree(requests);

      await requests.view.user.click(screen.getByRole("button", { name: "Started" }));

      await waitFor(() => expect(getEndpoints()).toStrictEqual(["/users/1", "/posts", "/users"]));
    });

    it("should sort by cache usage and keep the order of requests that use it alike", async () => {
      const requests = await setup();
      await sendThree(requests);

      await requests.view.user.click(screen.getByRole("button", { name: "Cache" }));

      await waitFor(() => expect(getEndpoints()).toStrictEqual(["/posts", "/users", "/users/1"]));
    });

    it("should switch the sorted column instead of combining columns", async () => {
      const requests = await setup();
      await sendThree(requests);

      await requests.view.user.click(screen.getByRole("button", { name: "Endpoint" }));
      await requests.view.user.click(screen.getByRole("button", { name: "Started" }));

      await waitFor(() => expect(getEndpoints()).toStrictEqual(["/users/1", "/posts", "/users"]));
      // The endpoint column no longer drives the order, so one click on it sorts ascending again
      await requests.view.user.click(screen.getByRole("button", { name: "Endpoint" }));
      await waitFor(() => expect(getEndpoints()).toStrictEqual(["/posts", "/users", "/users/1"]));
    });
  });

  describe("When inspecting a request", () => {
    it("should show unknown code and date and no response until the request finishes", async () => {
      const { client, getUsers, view } = await setup();
      mockRequest(getUsers, { data: [{ id: 1 }] });
      // A stopped queue holds the request back, so it stays without a response for as long as the test needs
      client.fetchDispatcher.stop(getUsers.queryKey);
      const promise = getUsers.send();
      await openDetails(view, "/users");

      expect(getDetail("Status code")).toHaveTextContent("–");
      expect(getDetail("Response at")).toHaveTextContent("–");
      await openTab(view, "Response");
      expect(getPanel()).toHaveTextContent("No response");
      await openTab(view, "Timing");
      expect(getPanel()).toHaveTextContent("Not finished");
      await view.user.click(getInspector().getByRole("button", { name: "Processing details" }));
      expect(within(getSection("Processing details")).getByText("No processing details")).toBeInTheDocument();

      client.fetchDispatcher.start(getUsers.queryKey);
      await promise;

      await waitFor(() => {
        expect(getPanel()).not.toHaveTextContent("Not finished");
      });
      expect(getInspector().queryByText("No processing details")).not.toBeInTheDocument();
      expect(getPanel()).toHaveTextContent("Server");
      await openTab(view, "Response");
      expect(getPanel()).not.toHaveTextContent("No response");
      await openTab(view, "Overview");
      expect(getDetail("Status code")).toHaveTextContent("200");
      expect(getDetail("Response at")).not.toHaveTextContent("–");
    });

    it("should show the response, what the request sent and its configuration on their own tabs", async () => {
      const { getUsers, view } = await setup();
      mockRequest(getUsers, { data: [{ id: 1 }] });
      await getUsers.setQueryParams({ page: 2 }).send();
      await openDetails(view, "/users");

      await openTab(view, "Response");
      expect(within(getPanel()).getByRole("region", { name: "Response" })).toHaveTextContent("data");

      await openTab(view, "Request");
      expect(within(getSection("Query params")).getByRole("region", { name: "Query params" })).toHaveTextContent(
        "page",
      );
      expect(within(getSection("Payload")).getByText("None")).toBeInTheDocument();

      await openTab(view, "Config");
      expect(getPanel()).toHaveTextContent("endpoint");
      expect(getPanel()).not.toHaveTextContent("queryParams");
    });

    it("should open the next request on the tab picked last", async () => {
      const { getUsers, getPosts, view } = await setup();
      mockRequest(getUsers, { data: [{ id: 1 }] });
      mockRequest(getPosts, { data: [{ id: 2 }] });
      await getUsers.send();
      await getPosts.send();
      await waitForFinished(2);
      await openDetails(view, "/users");
      await openTab(view, "Response");

      await view.user.click(within(screen.getByTestId("network-list")).getByText("/posts"));

      await waitFor(() => {
        expect(getInspector().getByText("/posts", { selector: "[title]" })).toBeInTheDocument();
      });
      expect(getInspector().getByRole("tab", { name: "Response" })).toHaveAttribute("aria-selected", "true");
      expect(getPanel()).toHaveTextContent("2");
    });

    it("should show the code of a failed request and how many times it was retried", async () => {
      const { getUsers, view } = await setup();
      mockRequest(getUsers, { status: 500, error: { message: "Boom" } });
      await getUsers.setRetry(1).setRetryTime(10).send();
      await waitForFinished(1);
      await openDetails(view, "/users");

      expect(getDetail("Status code")).toHaveTextContent("500");
      expect(getDetail("Retries")).toHaveTextContent("1");
      expect(getInspector().getByText("Retried 1×")).toBeInTheDocument();
    });

    it("should remove the request from the list", async () => {
      const { getUsers, getPosts, view } = await setup();
      mockRequest(getUsers, { data: [] });
      mockRequest(getPosts, { data: [] });
      await getUsers.send();
      await getPosts.send();
      await waitForFinished(2);
      await openDetails(view, "/users");

      await view.user.click(getInspector().getByRole("button", { name: "Remove" }));

      await waitFor(() => expect(getEndpoints()).toStrictEqual(["/posts"]));
      expect(queryInspector()).not.toBeInTheDocument();
    });

    it("should close the details", async () => {
      const { getUsers, view } = await setup();
      mockRequest(getUsers, { data: [] });
      await getUsers.send();
      await openDetails(view, "/users");

      await view.user.click(getInspector().getByRole("button", { name: "Close" }));

      await waitFor(() => expect(queryInspector()).not.toBeInTheDocument());
      expect(getEndpoints()).toStrictEqual(["/users"]);
    });
  });
});
