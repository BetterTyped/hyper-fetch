// @vitest-environment node
import type { PublisherGithub } from "@electron-forge/publisher-github";
import type { ForgeConfig } from "@electron-forge/shared-types";

/**
 * HyperFlow takes the version of the latest library tag, so a HyperFlow release between two library releases uploads to
 * a release that already has installers with the same names. The publisher must replace them: by default it skips them
 * silently, so the job passes while users keep downloading the previous build.
 */
describe("Forge config [ GitHub publisher ]", () => {
  const loadConfig = async () => {
    vi.stubEnv("APPLE_ID", "apple-id");
    vi.stubEnv("APPLE_PASSWORD", "apple-password");
    vi.stubEnv("APPLE_TEAM_ID", "team-id");
    vi.stubEnv("SIGN_ID", "sign-id");
    vi.stubEnv("GITHUB_TOKEN", "github-token");
    const { default: config } = (await import("../../../forge.config")) as { default: ForgeConfig };
    return config;
  };

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("should replace installers that the release already has", async () => {
    const config = await loadConfig();
    const [publisher] = (config.publishers ?? []) as PublisherGithub[];

    expect(publisher.name).toBe("github");
    expect(publisher.config).toMatchObject({ draft: true, force: true });
  });
});
