import { createClient } from "@hyper-fetch/core";
import { screen, waitFor, within } from "@testing-library/react";

import { createHyperFlowEnv } from "../../utils/hyper-flow";
import { useSettings } from "@/store/general/settings.store";

const getSidebar = () =>
  within(screen.getByTestId("dashboard-page").querySelector<HTMLElement>("[data-sidebar=sidebar]")!);

describe("Dashboard [ Sidebar ]", () => {
  const env = createHyperFlowEnv();

  beforeEach(async () => {
    await env.start();
  });

  afterEach(async () => {
    useSettings.getState().setServerStatus("running");
    await env.stop();
  });

  it("should show the wordmark, the pages and the links out of the app", async () => {
    env.renderApp();

    const sidebar = await waitFor(getSidebar);
    expect(sidebar.getByText("Hyper")).toBeInTheDocument();
    expect(sidebar.getByRole("link", { name: "Applications" })).toHaveAttribute("aria-current", "page");
    expect(sidebar.getByRole("link", { name: "Settings" })).not.toHaveAttribute("aria-current");
    expect(sidebar.getByRole("link", { name: "Docs" })).toHaveAttribute(
      "href",
      "https://hyperfetch.bettertyped.com/docs/hyper-flow",
    );
    expect(sidebar.getByRole("link", { name: "Support" })).toHaveAttribute("target", "_blank");
    expect(sidebar.getByRole("link", { name: "Feedback" })).toHaveAttribute("target", "_blank");
  });

  it("should count the apps that are connected next to Applications", async () => {
    env.renderApp();
    const sidebar = await waitFor(getSidebar);
    expect(sidebar.queryByLabelText(/live$/)).not.toBeInTheDocument();

    const { plugin } = env.connectApp({ appName: "Shop", client: createClient({ url: "http://localhost:5000" }) });
    await env.waitForApp(plugin, "Shop");

    expect(await sidebar.findByLabelText("1 live")).toBeInTheDocument();
  });

  it("should point to settings when the server crashed", async () => {
    const view = env.renderApp();
    const sidebar = await waitFor(getSidebar);
    expect(sidebar.queryByText("Fix server")).not.toBeInTheDocument();

    useSettings.getState().setServerStatus("crashed");
    await view.user.click(await sidebar.findByRole("link", { name: /Settings.*Fix server/ }));

    expect(sidebar.getByRole("link", { name: /Settings/ })).toHaveAttribute("aria-current", "page");
  });

  it("should leave the sidebar out of the application pages", async () => {
    const { plugin } = env.connectApp({ appName: "Shop", client: createClient({ url: "http://localhost:5000" }) });
    env.renderApp({ url: "/applications/Shop/network" });
    await env.waitForApp(plugin, "Shop");

    expect(await screen.findByRole("navigation", { name: "Main" })).toBeInTheDocument();
    expect(screen.queryByTestId("dashboard-page")).not.toBeInTheDocument();
    expect(screen.queryByText("Platform")).not.toBeInTheDocument();
  });
});
