import { createClient } from "@hyper-fetch/core";
import { createHttpMockingServer } from "@hyper-fetch/testing";
import { screen, waitFor, within } from "@testing-library/react";

import { createHyperFlowEnv } from "../../utils/hyper-flow";
import { useApplications } from "@/store/applications/apps.store";

const { startServer, stopServer, resetMocks, mockRequest } = createHttpMockingServer();

type User = { id: number; name: string };

describe("Cache [ Details ]", () => {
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

  /** Sends a cached request in the user's app and opens its entry in HyperFlow. */
  const setup = async () => {
    const client = createClient({ url: "http://localhost:5000" });
    const { plugin } = env.connectApp({ client });
    const getUsers = client.createRequest<{ response: User[] }>()({ endpoint: "/users" });
    mockRequest(getUsers, { data: [{ id: 1, name: "Maciej" }] });

    const view = env.renderApp();
    await env.waitForApp(plugin);
    await view.navigate("/applications/App/cache");
    await getUsers.send();
    const key = await waitFor(() => {
      const row = within(screen.getByTestId("cache-list"))
        .getAllByText(getUsers.cacheKey)
        .map((element) => element.closest<HTMLElement>("[role=row]"))
        .find((element) => !!element);
      if (!row) {
        throw new Error("No cache row");
      }
      return row;
    });
    await view.user.click(key);
    await view.user.click(await screen.findByRole("tab", { name: "Data" }));
    expect(await screen.findByDisplayValue("Maciej")).toBeInTheDocument();

    return { client, getUsers, view };
  };

  const getInspector = () => within(screen.getByRole("complementary", { name: "Cache entry" }));

  const simulate = async (view: Awaited<ReturnType<typeof setup>>["view"], errorName: string) => {
    await view.user.click(getInspector().getByRole("button", { name: "Simulate error" }));
    const dialog = within(await screen.findByRole("dialog"));
    await view.user.click(dialog.getByText(errorName));
    return dialog;
  };

  describe("When simulating an error", () => {
    it("should write the status of the chosen error into the user cache", async () => {
      const { client, getUsers, view } = await setup();
      useApplications.getState().setSimulatedErrors("App", {
        Unauthorized: { name: "Unauthorized", status: 401, body: { message: "Login first" } },
      });

      const dialog = await simulate(view, "Unauthorized");
      await view.user.click(dialog.getByRole("button", { name: "Simulate" }));

      await waitFor(() => {
        expect(client.cache.get(getUsers.cacheKey)).toMatchObject({
          data: null,
          error: { message: "Login first" },
          status: 401,
          success: false,
        });
      });
    });

    it("should select only the clicked error when two errors share a body", async () => {
      const { client, getUsers, view } = await setup();
      const body = { message: "Not allowed" };
      useApplications.getState().setSimulatedErrors("App", {
        Unauthorized: { name: "Unauthorized", status: 401, body },
        Forbidden: { name: "Forbidden", status: 403, body },
      });

      const dialog = await simulate(view, "Forbidden");

      const radios = dialog.getAllByRole("radio");
      expect(radios.filter((radio) => radio.getAttribute("aria-checked") === "true").map((radio) => radio.id)).toEqual([
        "Forbidden",
      ]);
      await view.user.click(dialog.getByRole("button", { name: "Simulate" }));
      await waitFor(() => {
        expect(client.cache.get(getUsers.cacheKey)).toMatchObject({ error: body, status: 403 });
      });
    });

    it("should list each error with its status and body", async () => {
      const { view } = await setup();
      useApplications.getState().setSimulatedErrors("App", {
        Unauthorized: { name: "Unauthorized", status: 401, body: { message: "Login first" } },
      });

      const dialog = await simulate(view, "Unauthorized");

      const option = dialog.getByText("Unauthorized").closest("label")!;
      expect(within(option).getByText("401")).toBeInTheDocument();
      expect(option).toHaveTextContent('{"message":"Login first"}');
    });
  });

  describe("When reading the entry", () => {
    it("should mark an entry hydrated from server rendering", async () => {
      const { client, getUsers } = await setup();
      expect(getInspector().queryByText("Hydrated")).not.toBeInTheDocument();

      // What `Hydrate` does on the client with a response rendered on the server
      client.cache.set(getUsers, (previous) => ({ ...previous!, hydrated: true }));

      const hydrated = await getInspector().findByText("Hydrated");
      // Shown next to the freshness of the entry in the inspector header
      expect(hydrated.parentElement).toHaveTextContent("Fresh");
    });

    it("should open the next entry on the tab picked last and keep the choice", async () => {
      const { client, view } = await setup();
      await view.user.click(getInspector().getByRole("tab", { name: "Settings" }));
      expect(getInspector().getByRole("tabpanel")).toHaveTextContent("staleTime");

      const getPosts = client.createRequest<{ response: { id: number }[] }>()({ endpoint: "/posts" });
      mockRequest(getPosts, { data: [{ id: 2 }] });
      await getPosts.send();
      const row = await within(screen.getByTestId("cache-list")).findByText(getPosts.cacheKey);
      await view.user.click(row.closest<HTMLElement>("[role=row]")!);
      await getInspector().findByText(getPosts.cacheKey, { selector: "[title]" });

      expect(getInspector().getByRole("tab", { name: "Settings" })).toHaveAttribute("aria-selected", "true");
      expect(getInspector().getByRole("tabpanel")).toHaveTextContent("staleTime");
      // Kept in the electron store, so the next start of HyperFlow opens entries on it too
      expect(JSON.parse(String(window.electron.store.get("inspector-tabs"))).state.tabs.cache).toBe("settings");
    });

    it("should move between tabs with the arrow keys", async () => {
      const { view } = await setup();
      const data = getInspector().getByRole("tab", { name: "Data" });
      expect(data).toHaveFocus();

      await view.user.keyboard("{ArrowRight}");
      const settings = getInspector().getByRole("tab", { name: "Settings" });
      expect(settings).toHaveAttribute("aria-selected", "true");
      expect(settings).toHaveFocus();

      await view.user.keyboard("{ArrowRight}");
      expect(getInspector().getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true");
    });
  });
});
