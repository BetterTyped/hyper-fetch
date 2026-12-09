import { createClient } from "@hyper-fetch/core";
import { createHttpMockingServer } from "@hyper-fetch/testing";
import { screen, waitFor, within } from "@testing-library/react";

import { createHyperFlowEnv } from "../../utils/hyper-flow";
import { findApplicationCard, getRenderedApplicationNames } from "./dashboard.helpers";

const { startServer, stopServer, resetMocks, mockRequest } = createHttpMockingServer();

/** The value of a labelled number in a card or in the totals, e.g. `Requests`. */
const getMetric = (container: HTMLElement, label: string) =>
  within(container).getByText(label, { selector: "dt" }).nextElementSibling?.textContent;

describe("Dashboard [ Pulse ]", () => {
  const env = createHyperFlowEnv();

  beforeAll(() => startServer());
  afterAll(() => stopServer());

  beforeEach(async () => {
    resetMocks();
    await env.start();
  });

  afterEach(async () => {
    await env.stop();
    vi.restoreAllMocks();
  });

  const createApp = (appName: string, environment?: string) => {
    const client = createClient({ url: `http://localhost:5000/${appName}` });
    const ok = client.createRequest<{ response: { name: string } }>()({ endpoint: "/me" });
    const broken = client.createRequest<{ response: null; error: { message: string } }>()({ endpoint: "/broken" });
    mockRequest(ok, { data: { name: appName } });
    mockRequest(broken, { status: 500, error: { message: "Broken" } });
    return { ...env.connectApp({ appName, client, environment }), ok, broken };
  };

  it("should count the requests and failures of an app on its card and in the totals", async () => {
    const { plugin, ok, broken } = createApp("Shop");
    env.renderApp();
    await env.waitForApp(plugin, "Shop");

    await ok.send();
    await ok.send();
    await ok.send();
    await broken.send();

    const card = await findApplicationCard("Shop");
    await waitFor(() => {
      expect(getMetric(card, "Requests")).toBe("4");
    });
    expect(getMetric(card, "Failed")).toBe("1· 25%");
    expect(getMetric(card, "Per minute")).toBe("4");
    const totals = screen.getByLabelText("Totals");
    expect(getMetric(totals, "Requests")).toBe("4");
    expect(getMetric(totals, "Failed")).toBe("1");
    expect(getMetric(totals, "Live apps")).toBe("1/ 1");
    // The failure in the last minutes marks the network module
    const network = within(card).getByRole("link", { name: /Network/ });
    expect(within(network).getByRole("img", { name: "Needs attention" })).toBeInTheDocument();
  });

  it("should leave the totals of the other apps out when one goes offline", async () => {
    const shop = createApp("Shop");
    env.renderApp();
    await env.waitForApp(shop.plugin, "Shop");
    const admin = createApp("Admin");
    await env.waitForApp(admin.plugin, "Admin");
    await shop.ok.send();
    await admin.ok.send();
    await admin.ok.send();

    const totals = await screen.findByLabelText("Totals");
    await waitFor(() => {
      expect(getMetric(totals, "Requests")).toBe("3");
    });

    await admin.disconnect();

    await waitFor(() => {
      expect(getMetric(totals, "Requests")).toBe("1");
    });
    expect(getMetric(totals, "Live apps")).toBe("1/ 2");
    expect(within(await findApplicationCard("Admin")).getByText("2 requests this session")).toBeInTheDocument();
  });

  it("should filter the apps by the search", async () => {
    const shop = createApp("Shop", "staging");
    const view = env.renderApp();
    await env.waitForApp(shop.plugin, "Shop");
    const admin = createApp("Admin");
    await env.waitForApp(admin.plugin, "Admin");
    await waitFor(() => {
      expect(getRenderedApplicationNames()).toIncludeSameMembers(["Shop", "Admin"]);
    });

    await view.user.type(screen.getByRole("searchbox", { name: "Search apps" }), "stag");

    await waitFor(() => {
      expect(getRenderedApplicationNames()).toStrictEqual(["Shop"]);
    });

    await view.user.clear(screen.getByRole("searchbox", { name: "Search apps" }));
    await view.user.type(screen.getByRole("searchbox", { name: "Search apps" }), "nothing");

    expect(await screen.findByText("No apps match")).toBeInTheDocument();
    expect(getRenderedApplicationNames()).toStrictEqual([]);
  });

  it("should open a module of the app from its chip", async () => {
    const { plugin } = createApp("Shop");
    const view = env.renderApp();
    await env.waitForApp(plugin, "Shop");

    await view.user.click(within(await findApplicationCard("Shop")).getByRole("link", { name: /Sockets/ }));

    await waitFor(() => {
      expect(view.router.state.location.pathname).toBe("/applications/Shop/sockets");
    });
  });

  it("should offer the plugin docs next to an odd number of live apps", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const { plugin } = createApp("Shop");
    const view = env.renderApp();
    await env.waitForApp(plugin, "Shop");

    await view.user.click(await screen.findByRole("button", { name: /Connect another app/ }));

    expect(open).toHaveBeenCalledWith("https://hyperfetch.bettertyped.com/docs/integrations/plugin-devtools", "_blank");
  });
});
