import { DevtoolsPlugin } from "@hyper-fetch/plugin-devtools";

import { createHyperFlowEnv } from "./hyper-flow";
import { useConnectionStore } from "@/store/applications/connection.store";

describe("HyperFlow test environment", () => {
  const env = createHyperFlowEnv();

  beforeEach(() => env.start());

  afterEach(async () => {
    vi.useRealTimers();
    await env.stop();
  });

  it("should wait for a handshake that takes longer than any polling deadline", async () => {
    const { plugin } = env.connectApp();

    // A minute passes before HyperFlow even opens, like on a machine too busy to run the spec
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    const handshake = env.waitForApp(plugin);
    vi.advanceTimersByTime(60_000);
    vi.useRealTimers();

    env.renderApp();
    await handshake;

    expect(useConnectionStore.getState().connections.App.connected).toBeTrue();
    expect(plugin.data.eventHandler?.isInitialized).toBeTrue();
  });

  it("should tell when the plugin was never added to a client", async () => {
    const plugin = DevtoolsPlugin({ appName: "App", url: `ws://localhost:${env.getPort()}` });

    await expect(env.waitForApp(plugin)).rejects.toThrow("The plugin is not added to a client yet");
  });
});
