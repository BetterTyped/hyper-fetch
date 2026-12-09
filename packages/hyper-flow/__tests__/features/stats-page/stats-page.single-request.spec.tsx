import { createClient } from "@hyper-fetch/core";
import { createHttpMockingServer } from "@hyper-fetch/testing";
import { screen, waitFor } from "@testing-library/react";

import { createHyperFlowEnv } from "../../utils/hyper-flow";
import { getKpi, getPanel } from "./stats-page.helpers";

const { startServer, stopServer, resetMocks, mockRequest } = createHttpMockingServer();

describe("Stats page [ Single request ]", () => {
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

  const setup = async ({ url = "http://localhost:5000" }: { url?: string } = {}) => {
    const client = createClient({ url });
    const { plugin } = env.connectApp({ client });
    const view = env.renderApp();
    await env.waitForApp(plugin);
    return { client, view };
  };

  it("should open an app on its network page", async () => {
    const { view } = await setup();

    await view.navigate("/applications/App");

    await waitFor(() => {
      expect(view.router.state.location.pathname).toBe("/applications/App/network");
    });
    expect(await screen.findByTestId("network-page")).toBeInTheDocument();
  });

  it("should open the stats from the rail", async () => {
    const { view } = await setup();
    await view.navigate("/applications/App");
    await screen.findByTestId("network-page");

    await view.user.click(screen.getByTestId("nav-stats"));

    expect(await screen.findByTestId("stats-page")).toBeInTheDocument();
    expect(view.router.state.location.pathname).toBe("/applications/App/stats");
    expect(screen.getByTestId("nav-stats")).toHaveAttribute("aria-current", "page");
  });

  it("should say the url is not configured for a client without one", async () => {
    const { view } = await setup({ url: "" });
    await view.navigate("/applications/App/stats");

    expect(await screen.findByText("Not configured")).toBeInTheDocument();
  });

  it("should count one failed call in the singular", async () => {
    const { client, view } = await setup();
    await view.navigate("/applications/App/stats");
    await screen.findByTestId("stats-page");
    const getUsers = client.createRequest<{ response: null; error: { message: string } }>()({
      endpoint: "/users",
    });
    mockRequest(getUsers, { status: 500, error: { message: "Boom" } });
    await getUsers.send();
    await waitFor(() => {
      expect(getKpi("Requests").value).toBe("1");
    });

    expect(getKpi("Failed")).toStrictEqual({ value: "1", note: "100% of requests" });
    expect(getPanel("Failures").getByText("1 request")).toBeInTheDocument();
  });
});
