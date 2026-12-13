import {
  CoreEvents,
  CustomEvents,
  InternalEvents,
  MessageOrigin,
  MessageType,
  SocketTopics,
} from "@hyper-fetch/plugin-devtools";
import { waitFor, configure } from "@testing-library/react";
import { networkInterfaces } from "node:os";
import { WebSocket } from "ws";

import type { StartServer } from "../../src/server";
import { connectDevtoolsFrontend } from "../helpers/helpers";
import { startServerOnFreePort, testAppToken } from "../utils/ports";
import { ConnectionName } from "@/constants/connection.name";

configure({ asyncUtilTimeout: 10_000 });

type RawSocket = {
  ws: WebSocket;
  received: Array<{ topic: string; data: Record<string, unknown> }>;
  closed: Promise<number>;
};

/**
 * A socket that speaks the devtools protocol by hand, like a web page or another device could. Nothing in it goes
 * through the plugin, so a spec controls every field of what it sends.
 */
const openRawSocket = async (port: number, query: Record<string, string>): Promise<RawSocket> => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/?${new URLSearchParams(query)}`);
  const received: RawSocket["received"] = [];
  ws.on("message", (raw) => received.push(JSON.parse(raw.toString())));
  const closed = new Promise<number>((resolve) => {
    ws.on("close", (code) => resolve(code));
  });
  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  return { ws, received, closed };
};

const send = (socket: RawSocket, data: Record<string, unknown>) => {
  socket.ws.send(JSON.stringify({ topic: SocketTopics.PLUGIN_EMITTER, data }));
};

const cachePoison = (connectionName: string) => ({
  messageType: MessageType.EVENT,
  eventType: CoreEvents.ON_CACHE_CHANGE,
  origin: MessageOrigin.APP,
  connectionName,
  eventData: { cacheKey: "GET_/users/me", data: { id: 1, role: "admin" } },
});

describe("Devtools Socket Server [ Security ]", () => {
  let serverObject: StartServer | null = null;
  let port: number;
  const sockets: RawSocket[] = [];

  const open = async (query: Record<string, string>) => {
    const socket = await openRawSocket(port, query);
    sockets.push(socket);
    return socket;
  };

  beforeEach(async () => {
    ({ server: serverObject, port } = await startServerOnFreePort());
  });

  afterEach(async () => {
    sockets.splice(0).forEach(({ ws }) => ws.terminate());
    serverObject?.wss?.clients.forEach((client) => client.terminate());
    await new Promise<void>((resolve) => {
      serverObject?.wss?.close(() => resolve());
    });
    await new Promise<void>((resolve) => {
      serverObject?.server?.close(() => resolve());
    });
  });

  describe("When another device connects", () => {
    /** An IPv4 address of this machine that is not the loopback, the one a phone on the same network would use */
    const lanAddress = Object.values(networkInterfaces())
      .flat()
      .find((address) => address?.family === "IPv4" && !address.internal)?.address;

    /** Resolves with whether the server took the socket, from an address the spec picks */
    const connectsFrom = (address: string, serverPort: number) =>
      new Promise<boolean>((resolve) => {
        const ws = new WebSocket(`ws://${address}:${serverPort}/?connectionName=phone&origin=${MessageOrigin.PLUGIN}`);
        ws.once("open", () => {
          ws.terminate();
          resolve(true);
        });
        ws.once("error", () => resolve(false));
      });

    it("should have a network address to test with", () => {
      expect(lanAddress).toBeDefined();
    });

    it("should refuse it by default", async () => {
      expect(await connectsFrom(lanAddress!, port)).toBeFalse();
      expect(serverObject?.connections.phone).toBeUndefined();
      expect(await connectsFrom("127.0.0.1", port)).toBeTrue();
    });

    it("should accept it when other devices are allowed", async () => {
      const { server, port: openPort } = await startServerOnFreePort({ allowNetworkConnections: true });

      expect(await connectsFrom(lanAddress!, openPort)).toBeTrue();

      server.wss.clients.forEach((client) => client.terminate());
      await new Promise<void>((resolve) => {
        server.wss.close(() => resolve());
      });
      await new Promise<void>((resolve) => {
        server.server.close(() => resolve());
      });
    });
  });

  describe("When a socket connects as the HyperFlow window", () => {
    it.each([
      ["without the token", {}],
      ["with a wrong token", { token: "guessed" }],
      ["with a token of another length", { token: `${testAppToken}x` }],
    ])("should close the socket %s", async (_, extra) => {
      const intruder = await open({
        connectionName: ConnectionName.HF_DEVTOOLS_FRONTEND,
        origin: MessageOrigin.APP,
        ...extra,
      });

      expect(await intruder.closed).toBe(1008);
      expect(serverObject?.getAppConnection()).toBeNull();
    });

    it("should not hand the window's place to a socket without the token", async () => {
      const hyperFlowWindow = await connectDevtoolsFrontend({ socketPort: port });
      await waitFor(() => expect(serverObject?.getAppConnection()).not.toBeNull());
      const connected = serverObject?.getAppConnection();

      const intruder = await open({ connectionName: "evil", origin: MessageOrigin.APP });

      expect(await intruder.closed).toBe(1008);
      expect(serverObject?.getAppConnection()).toBe(connected);
      await hyperFlowWindow.disconnect();
    });

    it("should accept the window with the token", async () => {
      const hyperFlowWindow = await open({
        connectionName: ConnectionName.HF_DEVTOOLS_FRONTEND,
        origin: MessageOrigin.APP,
        token: testAppToken,
      });

      await waitFor(() => expect(serverObject?.getAppConnection()).not.toBeNull());
      expect(hyperFlowWindow.ws.readyState).toBe(WebSocket.OPEN);
    });
  });

  describe("When a plugin sends a message", () => {
    it("should not forward a message that claims to come from the window to another plugin", async () => {
      const victim = await open({ connectionName: "victim", origin: MessageOrigin.PLUGIN });
      const attacker = await open({ connectionName: "attacker", origin: MessageOrigin.PLUGIN });
      const hyperFlowWindow = await open({
        connectionName: ConnectionName.HF_DEVTOOLS_FRONTEND,
        origin: MessageOrigin.APP,
        token: testAppToken,
      });

      send(attacker, cachePoison("victim"));

      // The window gets it as what it is: an event of the attacker's own app
      await waitFor(() => expect(hyperFlowWindow.received).toHaveLength(1));
      expect(hyperFlowWindow.received[0]).toMatchObject({
        topic: SocketTopics.APP_INSTANCE_LISTENER,
        data: { origin: MessageOrigin.PLUGIN, connectionName: "attacker" },
      });
      expect(victim.received).toEqual([]);
    });

    it("should not let a plugin report events under the name of another plugin", async () => {
      await open({ connectionName: "victim", origin: MessageOrigin.PLUGIN });
      const attacker = await open({ connectionName: "attacker", origin: MessageOrigin.PLUGIN });
      const hyperFlowWindow = await open({
        connectionName: ConnectionName.HF_DEVTOOLS_FRONTEND,
        origin: MessageOrigin.APP,
        token: testAppToken,
      });

      send(attacker, {
        ...cachePoison("victim"),
        origin: MessageOrigin.PLUGIN,
        eventType: CustomEvents.REQUEST_CREATED,
      });

      await waitFor(() => expect(hyperFlowWindow.received).toHaveLength(1));
      expect(hyperFlowWindow.received[0].data.connectionName).toBe("attacker");
    });

    it("should ignore a window handshake sent by a plugin", async () => {
      const victim = await open({ connectionName: "victim", origin: MessageOrigin.PLUGIN });
      const attacker = await open({ connectionName: "attacker", origin: MessageOrigin.PLUGIN });

      send(attacker, {
        messageType: MessageType.INTERNAL,
        eventType: InternalEvents.APP_INITIALIZED,
        origin: MessageOrigin.APP,
        connectionName: "victim",
      });
      // A message the server does forward, sent after the handshake, proves the handshake was handled and dropped
      const hyperFlowWindow = await open({
        connectionName: ConnectionName.HF_DEVTOOLS_FRONTEND,
        origin: MessageOrigin.APP,
        token: testAppToken,
      });
      send(attacker, { ...cachePoison("attacker"), origin: MessageOrigin.PLUGIN });
      await waitFor(() => expect(hyperFlowWindow.received).toHaveLength(1));

      expect(victim.received).toEqual([]);
    });
  });

  describe("When the window sends a message", () => {
    it("should deliver it to the plugin it names", async () => {
      const plugin = await open({ connectionName: "my-app", origin: MessageOrigin.PLUGIN });
      const hyperFlowWindow = await open({
        connectionName: ConnectionName.HF_DEVTOOLS_FRONTEND,
        origin: MessageOrigin.APP,
        token: testAppToken,
      });

      send(hyperFlowWindow, cachePoison("my-app"));

      await waitFor(() => expect(plugin.received).toHaveLength(1));
      expect(plugin.received[0]).toMatchObject({
        topic: SocketTopics.PLUGIN_LISTENER,
        data: { origin: MessageOrigin.APP, connectionName: "my-app", eventType: CoreEvents.ON_CACHE_CHANGE },
      });
    });
  });
});
