import { createClient } from "@hyper-fetch/core";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";

import { createHyperFlowEnv } from "../../utils/hyper-flow";
import { useApplications } from "@/store/applications/apps.store";

const getAppearance = () => useApplications.getState().applications.App.settings.appearance;

const getPersistedAppearance = () =>
  JSON.parse(String(window.electron.store.get("applications"))).state.applications.App.settings.appearance;

const logoFile = () => new File([new Uint8Array([137, 80, 78, 71])], "logo.png", { type: "image/png" });

describe("Application settings [ Appearance ]", () => {
  const env = createHyperFlowEnv();

  beforeEach(async () => {
    await env.start();
  });

  afterEach(async () => {
    await env.stop();
  });

  const setup = async () => {
    const { plugin } = env.connectApp({ client: createClient({ url: "http://localhost:5000" }) });
    const view = env.renderApp();
    await env.waitForApp(plugin);
    await view.navigate("/applications/App/settings");
    await screen.findByTestId("app-settings-page");
    return { view };
  };

  const getGroup = () => within(screen.getByRole("region", { name: "Appearance" }));
  /** The tile in the settings, the first one in the group */
  const getTile = () => getGroup().getAllByTestId("app-avatar-tile")[0];
  const getBreadcrumbTile = () =>
    within(screen.getByRole("navigation", { name: "breadcrumb" })).getByTestId("app-avatar-tile");

  it("should show the initials on a background picked from the name by default", async () => {
    await setup();

    expect(getTile()).toHaveTextContent("AP");
    expect(getGroup().getByRole("radio", { name: "From the name" })).toBeChecked();
    expect(getAppearance()).toBeUndefined();
  });

  it("should use an uploaded logo in the settings and in the path at the top", async () => {
    const { view } = await setup();

    await view.user.upload(getGroup().getByLabelText("Logo file"), logoFile());

    await waitFor(() => {
      expect(getAppearance()?.logo).toStartWith("data:image/png;base64,");
    });
    expect(getTile().querySelector("img")).toHaveAttribute("src", getAppearance()?.logo);
    expect(getBreadcrumbTile().querySelector("img")).toHaveAttribute("src", getAppearance()?.logo);
    expect(getPersistedAppearance().logo).toBe(getAppearance()?.logo);
  });

  it("should refuse a file that is not an image", async () => {
    await setup();
    const text = new File(["hello"], "notes.txt", { type: "text/plain" });

    fireEvent.change(getGroup().getByLabelText("Logo file"), { target: { files: [text] } });

    expect(await screen.findByText("Use a PNG, JPG, SVG or WebP image")).toBeInTheDocument();
    expect(getAppearance()).toBeUndefined();
  });

  it("should fill the tile with the logo and bring the initials back when it is removed", async () => {
    const { view } = await setup();
    await view.user.upload(getGroup().getByLabelText("Logo file"), logoFile());
    await getGroup().findByRole("button", { name: "Remove logo" });

    await view.user.click(getGroup().getByRole("button", { name: "Fill" }));
    expect(getAppearance()?.logoFit).toBe("cover");
    expect(getTile().querySelector("img")).toHaveClass("object-cover");

    await view.user.click(getGroup().getByRole("button", { name: "Remove logo" }));
    expect(getAppearance()?.logo).toBeNull();
    expect(getTile().querySelector("img")).toBeNull();
    expect(getTile()).toHaveTextContent("AP");
  });

  it("should put a preset background behind the tile", async () => {
    const { view } = await setup();

    await view.user.click(getGroup().getByRole("radio", { name: "Lagoon" }));

    expect(getAppearance()?.background).toBe("lagoon");
    expect(getGroup().getByRole("radio", { name: "Lagoon" })).toBeChecked();
    expect(getTile().style.backgroundImage).toContain("rgb(8, 145, 178)");
    expect(getBreadcrumbTile().style.backgroundImage).toContain("rgb(8, 145, 178)");
    expect(getPersistedAppearance().background).toBe("lagoon");
  });

  it("should take a color of your own and darken the initials on a light one", async () => {
    await setup();

    fireEvent.input(getGroup().getByLabelText("Custom color"), { target: { value: "#ffe08a" } });

    await waitFor(() => {
      expect(getAppearance()?.background).toBe("#ffe08a");
    });
    expect(getTile().style.backgroundImage).toContain("rgb(255, 224, 138)");
    expect(getTile()).toHaveClass("text-zinc-900/85");
    expect(getGroup().queryByRole("radio", { checked: true })).toBeNull();
  });

  it("should go back to the background from the name", async () => {
    const { view } = await setup();
    await view.user.click(getGroup().getByRole("radio", { name: "Ember" }));

    await view.user.click(getGroup().getByRole("radio", { name: "From the name" }));

    expect(getAppearance()?.background).toBeNull();
    expect(getTile().style.backgroundImage).not.toContain("rgb(220, 38, 38)");
  });
});
