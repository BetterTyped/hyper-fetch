import { createClient } from "@hyper-fetch/core";
import { screen, waitFor, within } from "@testing-library/react";

import { createHyperFlowEnv } from "../../utils/hyper-flow";

describe("App shell [ Breadcrumb ]", () => {
  const env = createHyperFlowEnv();

  beforeEach(async () => {
    await env.start();
  });

  afterEach(async () => {
    await env.stop();
  });

  const getBreadcrumb = () => within(screen.getByRole("navigation", { name: "breadcrumb" }));

  const openApp = async (path: string) => {
    const { plugin } = env.connectApp({ client: createClient({ url: "http://localhost:5000" }), appName: "Shop" });
    const view = env.renderApp();
    await env.waitForApp(plugin, "Shop");
    await view.navigate(path);
    return view;
  };

  it("should show only Home on the home screen", async () => {
    env.renderApp();

    await waitFor(() => {
      expect(getBreadcrumb().getByText("Home")).toHaveAttribute("aria-current", "page");
    });
    expect(getBreadcrumb().queryAllByRole("link")).toHaveLength(0);
  });

  it("should show the app and the page inside an app", async () => {
    await openApp("/applications/Shop/cache");

    await waitFor(() => {
      expect(getBreadcrumb().getByText("Cache")).toHaveAttribute("aria-current", "page");
    });
    expect(getBreadcrumb().getByRole("link", { name: "Home" })).toBeInTheDocument();
    expect(getBreadcrumb().getByRole("link", { name: "Shop" })).toBeInTheDocument();
  });

  it("should open the app's network from its name", async () => {
    const view = await openApp("/applications/Shop/stats");
    await screen.findByTestId("stats-page");

    await view.user.click(getBreadcrumb().getByRole("link", { name: "Shop" }));

    await waitFor(() => {
      expect(view.router.state.location.pathname).toBe("/applications/Shop/network");
    });
    expect(getBreadcrumb().getByText("Network")).toHaveAttribute("aria-current", "page");
  });

  it("should go home from inside an app", async () => {
    const view = await openApp("/applications/Shop/queues");

    await view.user.click(await waitFor(() => getBreadcrumb().getByRole("link", { name: "Home" })));

    await waitFor(() => {
      expect(view.router.state.location.pathname).toBe("/");
    });
  });

  it("should name the settings page of HyperFlow", async () => {
    const view = env.renderApp({ url: "/settings" });

    await waitFor(() => {
      expect(getBreadcrumb().getByText("Settings")).toHaveAttribute("aria-current", "page");
    });
    await view.user.click(getBreadcrumb().getByRole("link", { name: "Home" }));
    await waitFor(() => {
      expect(view.router.state.location.pathname).toBe("/");
    });
  });
});
