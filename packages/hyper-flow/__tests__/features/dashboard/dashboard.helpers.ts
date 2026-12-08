import { DevtoolsPlugin } from "@hyper-fetch/plugin-devtools";
import type { StartServer } from "@server/server";
import { screen, within } from "@testing-library/react";

import { startServerOnFreePort } from "../../utils/ports";

/** The dashboard card of a live application, or the row of an offline one. */
export const getApplicationCard = (appName: string) => screen.getByTestId(`application-link-card-${appName}`);

export const findApplicationCard = (appName: string) => screen.findByTestId(`application-link-card-${appName}`);

/** Names of the application cards (live) and rows (offline) in the order the dashboard renders them. */
export const getRenderedApplicationNames = () =>
  screen
    .queryAllByTestId(/^application-link-card-/)
    .map((card) => card.dataset.testid!.replace("application-link-card-", ""));

/** Live apps get a card with a pulsing "Connected" dot, offline ones a row with a hollow "Disconnected" one. */
export const getCardConnectionLabel = (appName: string) => {
  const card = within(getApplicationCard(appName));
  if (card.queryByRole("img", { name: "Connected" })) {
    return "Connected";
  }
  if (card.queryByRole("img", { name: "Disconnected" })) {
    return "Disconnected";
  }
  return null;
};

/** Closes a server started with `startServer`, including its open sockets. */
export const closeServer = async (server: StartServer | null) => {
  server?.wss?.clients.forEach((ws) => ws.terminate());
  await new Promise<void>((resolve) => {
    if (!server?.wss) {
      resolve();
      return;
    }
    server.wss.close(() => resolve());
  });
  await new Promise<void>((resolve) => {
    if (!server?.server) {
      resolve();
      return;
    }
    server.server.close(() => resolve());
  });
};

/** A second HyperFlow server, as the Electron main process would start it after a port change. */
export const startSecondServer = () => startServerOnFreePort();

/** A plugin pointed at an arbitrary HyperFlow port, for apps that are not connected through `env.connectApp`. */
export const createPluginForPort = (appName: string, port: number) => {
  const plugin = DevtoolsPlugin({ appName, url: `ws://localhost:${port}` });
  const disconnect = async () => {
    const socket = plugin.data.eventHandler?.socket;
    if (!socket) {
      return;
    }
    socket.reconnectAttempts = 0;
    await socket.disconnect();
  };
  return { plugin, disconnect };
};
