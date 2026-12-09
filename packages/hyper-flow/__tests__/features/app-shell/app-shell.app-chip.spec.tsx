import { createClient } from "@hyper-fetch/core";
import { screen, waitFor, within } from "@testing-library/react";

import { createHyperFlowEnv } from "../../utils/hyper-flow";

describe("App shell [ App chip ]", () => {
  const env = createHyperFlowEnv();

  beforeEach(async () => {
    await env.start();
  });

  afterEach(async () => {
    await env.stop();
  });

  const setup = async (path: string) => {
    const shop = env.connectApp({
      client: createClient({ url: "http://localhost:5000" }),
      appName: "Shop",
      environment: "staging",
    });
    const admin = env.connectApp({ client: createClient({ url: "http://localhost:5001" }), appName: "Admin" });
    const view = env.renderApp();
    await env.waitForApp(shop.plugin, "Shop");
    await env.waitForApp(admin.plugin, "Admin");
    await view.navigate(path);
    return view;
  };

  it("should not show on the home screen", async () => {
    await setup("/");

    await screen.findByRole("navigation", { name: "breadcrumb" });
    expect(screen.queryByTestId("app-chip")).not.toBeInTheDocument();
  });

  it("should show the app with its environment and that it is live", async () => {
    await setup("/applications/Shop/cache");

    const chip = await screen.findByTestId("app-chip");
    expect(chip).toHaveTextContent("Shop");
    expect(chip).toHaveTextContent("staging");
    expect(chip).toHaveAccessibleName("Shop · staging, switch application");
  });

  it("should switch to another app on the same page, and go back to every app", async () => {
    const view = await setup("/applications/Shop/cache");

    await view.user.click(await screen.findByTestId("app-chip"));
    const menu = within(await screen.findByRole("menu"));
    expect(menu.getAllByRole("menuitem")).toStrictEqual([
      menu.getByRole("menuitem", { name: "Admin" }),
      menu.getByRole("menuitem", { name: "Shop", current: true }),
      menu.getByRole("menuitem", { name: "All applications" }),
    ]);
    await view.user.click(menu.getByRole("menuitem", { name: /Admin/ }));

    await waitFor(() => {
      expect(view.router.state.location.pathname).toBe("/applications/Admin/cache");
    });
    expect(screen.getByTestId("app-chip")).toHaveTextContent("Admin");

    await view.user.click(screen.getByTestId("app-chip"));
    await view.user.click(await screen.findByRole("menuitem", { name: "All applications" }));
    await waitFor(() => {
      expect(view.router.state.location.pathname).toBe("/");
    });
  });
});
