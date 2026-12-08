import { screen } from "@testing-library/react";

import { createHyperFlowEnv } from "../../utils/hyper-flow";

describe("Dashboard [ Tutorial ]", () => {
  const env = createHyperFlowEnv();

  beforeEach(async () => {
    await env.start();
  });

  afterEach(async () => {
    await env.stop();
    vi.restoreAllMocks();
  });

  it("should open the plugin setup guide in the browser", async () => {
    // Electron hands window.open over to the system browser
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const view = env.renderApp();

    await view.user.click(await screen.findByRole("button", { name: "Connect app" }));

    expect(open).toHaveBeenCalledWith("https://hyperfetch.bettertyped.com/docs/integrations/plugin-devtools", "_blank");
  });

  it("should guide through connecting the first app on the port the server listens on", async () => {
    env.renderApp();

    expect(await screen.findByText("Waiting for your first app")).toBeInTheDocument();
    expect(screen.getByText(`ws://localhost:${env.getPort()}`)).toBeInTheDocument();
    // HyperFlow runs on another port than the plugin's default here, so the snippet sets the plugin's url
    expect(screen.getByText(`"ws://localhost:${env.getPort()}"`)).toBeInTheDocument();
  });
});
