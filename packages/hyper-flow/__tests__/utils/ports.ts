import type { StartServer } from "@server/server";
import { startServer } from "@server/server";
import type { AddressInfo } from "node:net";
import { createServer } from "node:net";

type RunningServer = Extract<StartServer, { errorMessage?: undefined }>;

/** The token the specs' HyperFlow window connects with. The `window.electron` mock hands the renderer the same one. */
export const testAppToken = "test-app-token";

/**
 * Starts the devtools server on a port the system picks, so it can't be taken. A port number picked at random can be:
 * spec files run in parallel processes and each of them starts servers, so now and then two pick the same one. The
 * second server then fails to listen and its spec connects to nothing, or to the server of the other spec.
 */
export const startServerOnFreePort = async (
  options: { onServerCrash?: () => void; allowNetworkConnections?: boolean } = {},
): Promise<{ server: RunningServer; port: number }> => {
  const server = await startServer({ appToken: testAppToken, ...options, port: 0 });
  if (!server.server) {
    throw new Error(`The devtools server did not start: ${server.errorMessage}`);
  }
  const { port } = server.server.address() as AddressInfo;
  return { server, port };
};

/**
 * A port nothing listens on, for code that is given the port instead of a server, like the main process reading it
 * from the settings. The system picks it and it is released right away, so unlike a random number it is known to be
 * free when the spec uses it.
 */
export const getFreePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });
