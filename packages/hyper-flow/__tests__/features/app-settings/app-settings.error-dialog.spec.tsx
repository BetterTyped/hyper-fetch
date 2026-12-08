import { createClient } from "@hyper-fetch/core";
import { act, screen, waitFor, within } from "@testing-library/react";

import { createHyperFlowEnv } from "../../utils/hyper-flow";
import type { SimulatedError } from "@/store/applications/apps.store";
import { defaultSimulatedError, useApplications } from "@/store/applications/apps.store";

describe("Application settings [ Error dialog ]", () => {
  const env = createHyperFlowEnv();

  beforeEach(async () => {
    await env.start();
  });

  afterEach(async () => {
    await env.stop();
  });

  const setup = async ({ url = "http://localhost:5000/api" }: { url?: string } = {}) => {
    const client = createClient({ url });
    const { plugin } = env.connectApp({ client });

    const view = env.renderApp();
    await env.waitForApp(plugin);
    await view.navigate("/applications/App/settings");
    await screen.findByTestId("app-settings-page");

    return { client, view };
  };

  const getErrors = () => useApplications.getState().applications.App.settings.simulatedErrors;

  const addStoredError = (error: SimulatedError) => {
    useApplications.getState().setSimulatedErrors("App", { [error.name]: error });
  };

  const getErrorRow = (name: string) =>
    within(screen.getByText(name, { selector: "span.font-mono" }).closest<HTMLElement>(".group")!);

  const openAddDialog = async (view: Awaited<ReturnType<typeof setup>>["view"]) => {
    await view.user.click(screen.getByRole("button", { name: /New error/ }));
    return within(await screen.findByRole("dialog"));
  };

  const openEditDialog = async (view: Awaited<ReturnType<typeof setup>>["view"], name: string) => {
    await view.user.click(await waitFor(() => getErrorRow(name).getByRole("button", { name: /Edit/ })));
    return within(await screen.findByRole("dialog"));
  };

  const closeDialog = async (view: Awaited<ReturnType<typeof setup>>["view"], dialog: ReturnType<typeof within>) => {
    await view.user.click(dialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  };

  const setName = async (
    view: Awaited<ReturnType<typeof setup>>["view"],
    dialog: ReturnType<typeof within>,
    name: string,
  ) => {
    await view.user.clear(dialog.getByLabelText("Name"));
    await view.user.type(dialog.getByLabelText("Name"), name);
  };

  describe("Client configuration", () => {
    it("should say the base url is not configured when the client has none", async () => {
      await setup({ url: "" });

      const card = within(screen.getByRole("region", { name: "Client" }));
      expect(card.getByText("Not configured")).toBeInTheDocument();
    });
  });

  describe("Statuses", () => {
    it("should store the default status as a number", async () => {
      const { view } = await setup();

      const dialog = await openAddDialog(view);
      await setName(view, dialog, "Generic");
      await view.user.click(dialog.getByRole("button", { name: "Add error" }));

      await waitFor(() => {
        expect(getErrors().Generic).toStrictEqual({ name: "Generic", status: 400, body: {} });
      });
      const edit = await openEditDialog(view, "Generic");
      expect(edit.getByRole("checkbox", { name: "Numeric" })).toBeChecked();
    });

    it("should set the status from a common code", async () => {
      const { view } = await setup();

      const dialog = await openAddDialog(view);
      await setName(view, dialog, "Missing");
      await view.user.click(dialog.getByRole("button", { name: "404" }));

      expect(dialog.getByLabelText("Status code")).toHaveValue(404);
      expect(dialog.getByRole("button", { name: "404" })).toHaveAttribute("aria-pressed", "true");
      expect(dialog.getByRole("button", { name: "400" })).toHaveAttribute("aria-pressed", "false");
      await view.user.click(dialog.getByRole("button", { name: "Add error" }));
      await waitFor(() => {
        expect(getErrors().Missing).toStrictEqual({ name: "Missing", status: 404, body: {} });
      });
    });

    it("should offer the common codes only for a numeric status", async () => {
      const { view } = await setup();

      const dialog = await openAddDialog(view);
      expect(dialog.getByRole("group", { name: "Common status codes" })).toBeInTheDocument();
      await view.user.click(dialog.getByRole("checkbox", { name: "Numeric" }));

      expect(dialog.queryByRole("group", { name: "Common status codes" })).not.toBeInTheDocument();
    });

    it("should add an error with a text status", async () => {
      const { view } = await setup();

      const dialog = await openAddDialog(view);
      await setName(view, dialog, "Offline");
      await view.user.click(dialog.getByRole("checkbox", { name: "Numeric" }));
      const status = dialog.getByLabelText("Status code");
      expect(status).toHaveAttribute("type", "text");
      expect(status).toHaveValue("400");
      await view.user.clear(status);
      await view.user.type(status, "offline");
      await view.user.click(dialog.getByRole("button", { name: "Add error" }));

      await waitFor(() => {
        expect(getErrors().Offline).toStrictEqual({ name: "Offline", status: "offline", body: {} });
      });
      expect(getErrorRow("Offline").getByText("offline")).toBeInTheDocument();
    });

    it("should turn a numeric text status back into a number", async () => {
      const { view } = await setup();

      const dialog = await openAddDialog(view);
      await setName(view, dialog, "Unavailable");
      const toggle = dialog.getByRole("checkbox", { name: "Numeric" });
      await view.user.click(toggle);
      await view.user.clear(dialog.getByLabelText("Status code"));
      await view.user.type(dialog.getByLabelText("Status code"), "503");
      await view.user.click(toggle);

      expect(dialog.getByLabelText("Status code")).toHaveAttribute("type", "number");
      expect(dialog.getByLabelText("Status code")).toHaveValue(503);
      await view.user.click(dialog.getByRole("button", { name: "Add error" }));
      await waitFor(() => {
        expect(getErrors().Unavailable.status).toBe(503);
      });
    });

    it("should fall back to 400 when a word status is switched to a number", async () => {
      const { view } = await setup();

      const dialog = await openAddDialog(view);
      const toggle = dialog.getByRole("checkbox", { name: "Numeric" });
      await view.user.click(toggle);
      await view.user.clear(dialog.getByLabelText("Status code"));
      await view.user.type(dialog.getByLabelText("Status code"), "offline");
      await view.user.click(toggle);

      expect(dialog.getByLabelText("Status code")).toHaveValue(400);
    });

    it("should not show NaN when an emptied number status is switched to text", async () => {
      const { view } = await setup();

      const dialog = await openAddDialog(view);
      await view.user.clear(dialog.getByLabelText("Status code"));
      await view.user.click(dialog.getByRole("checkbox", { name: "Numeric" }));

      expect(dialog.getByLabelText("Status code")).toHaveValue("");
    });

    it("should not add an error without a status", async () => {
      const { view } = await setup();

      const dialog = await openAddDialog(view);
      await setName(view, dialog, "Empty");
      await view.user.clear(dialog.getByLabelText("Status code"));
      await view.user.click(dialog.getByRole("button", { name: "Add error" }));

      expect(await dialog.findByText("Status is required")).toBeInTheDocument();
      expect(getErrors().Empty).toBeUndefined();
    });

    it("should open an error with a text status in text mode", async () => {
      const { view } = await setup();
      addStoredError({ name: "Offline", status: "offline", body: { reason: "network" } });

      const dialog = await openEditDialog(view, "Offline");

      expect(dialog.getByRole("checkbox", { name: "Numeric" })).not.toBeChecked();
      expect(dialog.getByLabelText("Status code")).toHaveValue("offline");
      expect(dialog.getByLabelText("Body")).toHaveValue(JSON.stringify({ reason: "network" }, null, 2));
    });
  });

  describe("Bodies", () => {
    it("should keep a body that is not JSON as text", async () => {
      const { view } = await setup();

      const dialog = await openAddDialog(view);
      await setName(view, dialog, "Plain");
      await view.user.clear(dialog.getByLabelText("Body"));
      await view.user.type(dialog.getByLabelText("Body"), "Service down");
      await view.user.click(dialog.getByRole("button", { name: "Add error" }));

      await waitFor(() => {
        expect(getErrors().Plain.body).toBe("Service down");
      });
      expect(getErrorRow("Plain").getByText("Service down")).toBeInTheDocument();

      const edit = await openEditDialog(view, "Plain");
      expect(edit.getByLabelText("Body")).toHaveValue("Service down");
    });

    it("should indent the body with spaces at the cursor when Tab is pressed", async () => {
      const { view } = await setup();

      const dialog = await openAddDialog(view);
      const body = dialog.getByLabelText("Body");
      await view.user.click(body);
      // Between the braces of the default "{}"
      await view.user.keyboard("{ArrowLeft}{Tab}");
      expect(body).toHaveFocus();
      expect(body).toHaveValue("{    }");

      // The cursor is restored after the inserted spaces once the new value is rendered
      await act(
        () =>
          new Promise<void>((resolve) => {
            requestAnimationFrame(() => resolve());
          }),
      );
      await view.user.keyboard('"a": 1');

      expect(body).toHaveValue('{    "a": 1}');
    });
  });

  describe("Canceling", () => {
    it("should discard the draft when the dialog is closed with Escape", async () => {
      const { view } = await setup();

      const dialog = await openAddDialog(view);
      await setName(view, dialog, "Draft");
      await view.user.keyboard("{Escape}");
      await waitFor(() => {
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      });

      expect(getErrors().Draft).toBeUndefined();
      const reopened = await openAddDialog(view);
      expect(reopened.getByLabelText("Name")).toHaveValue("");
    });

    it("should not change the error when the edit is canceled", async () => {
      const { view } = await setup();
      addStoredError({ name: "Unauthorized", status: 401, body: { message: "Login first" } });

      const dialog = await openEditDialog(view, "Unauthorized");
      await setName(view, dialog, "Changed");
      await closeDialog(view, dialog);

      expect(getErrors()).toStrictEqual({
        Default: defaultSimulatedError,
        Unauthorized: { name: "Unauthorized", status: 401, body: { message: "Login first" } },
      });
      const reopened = await openEditDialog(view, "Unauthorized");
      expect(reopened.getByLabelText("Name")).toHaveValue("Unauthorized");
    });

    it("should start a new error from empty fields after a canceled one", async () => {
      const { view } = await setup();

      const dialog = await openAddDialog(view);
      await setName(view, dialog, "Draft");
      await view.user.click(dialog.getByRole("checkbox", { name: "Numeric" }));
      await closeDialog(view, dialog);

      expect(getErrors().Draft).toBeUndefined();
      const reopened = await openAddDialog(view);
      expect(reopened.getByLabelText("Name")).toHaveValue("");
      expect(reopened.getByRole("checkbox", { name: "Numeric" })).toBeChecked();
      expect(reopened.getByLabelText("Status code")).toHaveValue(400);
    });
  });
});
