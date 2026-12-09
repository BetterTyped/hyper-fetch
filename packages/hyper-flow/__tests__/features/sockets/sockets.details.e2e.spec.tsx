import { Socket } from "@hyper-fetch/sockets";
import { createWebsocketE2EServer, waitForConnection } from "@hyper-fetch/testing";
import { screen, waitFor, within } from "@testing-library/react";

import { createHyperFlowEnv } from "../../utils/hyper-flow";

/** The rows of the message log, without its header */
const getRows = () => [
  ...(screen.queryByTestId("socket-messages")?.querySelectorAll<HTMLElement>('[role="row"][data-key]') ?? []),
];
/** The content column of a row */
const getContent = (row: HTMLElement) => within(row).getAllByRole("gridcell")[3];
const getRowTexts = () => getRows().map((row) => row.textContent ?? "");
const findRow = (text: string) =>
  waitFor(() => {
    const row = getRows().find((element) => element.textContent?.includes(text));
    if (!row) {
      throw new Error(`No message row with ${text}`);
    }
    return row;
  });

describe("Sockets [ Message details ]", () => {
  const env = createHyperFlowEnv();
  const websocketServer = createWebsocketE2EServer();
  let websocketUrl: string;
  const sockets: Socket[] = [];

  beforeAll(async () => {
    websocketUrl = await websocketServer.startServer();
  });

  afterAll(async () => {
    await websocketServer.stopServer();
  });

  beforeEach(async () => {
    await env.start();
  });

  afterEach(async () => {
    await Promise.all(sockets.splice(0).map((socket) => socket.disconnect()));
    await env.stop();
  });

  const createSocket = (url = websocketUrl) => {
    const socket = new Socket({ url, reconnect: 0, adapterOptions: { autoConnect: false } });
    sockets.push(socket);
    return socket;
  };

  const connect = async (socket: Socket) => {
    const clientPromise = websocketServer.waitForClient();
    await socket.connect();
    await waitForConnection(socket);
    return clientPromise;
  };

  const setup = async (inspected: Socket[]) => {
    const { plugin } = env.connectApp({ sockets: inspected });
    const view = env.renderApp();
    await env.waitForApp(plugin);
    await view.navigate("/applications/App/sockets");
    return view;
  };

  it("should show a sent text payload and close the details", async () => {
    const socket = createSocket();
    const view = await setup([socket]);
    await connect(socket);

    socket.createEmitter<string>()({ topic: "ping" }).emit({ payload: "are you there" });

    await view.user.click(await findRow("are you there"));
    const details = within(await screen.findByTestId("socket-message-details"));
    expect(details.getByText("ping")).toBeInTheDocument();
    await view.user.click(details.getByRole("tab", { name: "Payload" }));
    expect(details.getByDisplayValue("are you there")).toBeInTheDocument();

    await view.user.click(details.getByRole("button", { name: "Close" }));

    await waitFor(() => {
      expect(screen.queryByTestId("socket-message-details")).not.toBeInTheDocument();
    });
    expect(screen.queryByRole("complementary", { name: "Socket details" })).not.toBeInTheDocument();
  });

  it("should show the extra a message came with, and no tab for an empty one", async () => {
    const socket = createSocket();
    const view = await setup([socket]);

    socket.events.emitListenerEvent({ topic: "chat", data: "first", extra: {} });
    socket.events.emitListenerEvent({ topic: "chat", data: "second", extra: { channel: "news" } });

    await view.user.click(await findRow("first"));
    const details = within(await screen.findByTestId("socket-message-details"));
    expect(details.queryByRole("tab", { name: "Extra" })).not.toBeInTheDocument();

    await view.user.click(await findRow("second"));
    await view.user.click(await details.findByRole("tab", { name: "Extra" }));
    expect(details.getByRole("region", { name: "Message extra" })).toHaveTextContent("news");
  });

  it("should shorten long contents in the log", async () => {
    const socket = createSocket();
    await setup([socket]);
    const client = await connect(socket);
    const text = "x".repeat(200);

    client.send(JSON.stringify({ topic: "logs", data: text }));

    const row = await findRow("x".repeat(120));
    expect(row).toHaveTextContent(`${"x".repeat(120)}…`);
    expect(row).not.toHaveTextContent("x".repeat(121));
  });

  it("should list a message without data with an empty content", async () => {
    const socket = createSocket();
    await setup([socket]);
    await connect(socket);

    socket.createEmitter<undefined>()({ topic: "heartbeat" }).emit({ payload: undefined });

    const row = await findRow("heartbeat");
    expect(within(row).getByLabelText("Sent")).toBeInTheDocument();
    expect(getContent(row)).toHaveTextContent(/^$/);
  });

  it("should show failed sends with their error", async () => {
    const socket = createSocket();
    const view = await setup([socket]);
    const emitter = socket.createEmitter<{ text: string }>()({ topic: "chat" }).setPayload({ text: "lost" });

    socket.events.emitEmitterError({ error: new Error("Socket is closed"), emitter });

    const row = await findRow("Socket is closed");
    expect(within(row).getByLabelText("Error")).toBeInTheDocument();
    expect(within(screen.getByTestId(`socket-card-${websocketUrl}`)).getByText("1 failed send")).toBeInTheDocument();

    await view.user.click(row);
    const details = within(await screen.findByTestId("socket-message-details"));
    await view.user.click(details.getByRole("tab", { name: "Payload" }));
    expect(details.getByDisplayValue("lost")).toBeInTheDocument();
    await view.user.click(details.getByRole("tab", { name: "Error" }));
    const error = within(details.getByRole("region", { name: "Message error" }));
    expect(error.getByDisplayValue("Socket is closed")).toBeInTheDocument();
  });

  it("should label errors that come without a message", async () => {
    const socket = createSocket();
    const view = await setup([socket]);

    socket.events.emitError({ error: new Error("") });

    await waitFor(() => expect(getRowTexts().some((text) => text.includes("Error"))).toBeTrue());
    const row = getRows().find((element) => within(element).queryByLabelText("Error"))!;
    expect(getContent(row)).toHaveTextContent("Error");

    await view.user.click(row);
    const details = within(await screen.findByTestId("socket-message-details"));
    await view.user.click(details.getByRole("tab", { name: "Error" }));
    expect(details.getByRole("region", { name: "Message error" })).toBeInTheDocument();
  });

  it("should title connection events by what happened", async () => {
    const socket = createSocket();
    const view = await setup([socket]);
    await connect(socket);

    await view.user.click(await findRow("Connected"));

    const details = within(await screen.findByTestId("socket-message-details"));
    expect(details.getByRole("heading", { name: "Connected" })).toBeInTheDocument();
    expect(details.queryByRole("region", { name: "Message data" })).not.toBeInTheDocument();
  });

  it("should show every socket again when the selected one is clicked again", async () => {
    const chat = createSocket();
    const feed = createSocket(`${websocketUrl}/feed`);
    const view = await setup([chat, feed]);
    const chatClient = await connect(chat);
    const feedClient = await connect(feed);
    chatClient.send(JSON.stringify({ topic: "chat", data: "from chat" }));
    feedClient.send(JSON.stringify({ topic: "feed", data: "from feed" }));
    await findRow("from chat");
    await findRow("from feed");
    const feedCard = screen.getByTestId(`socket-card-${websocketUrl}/feed`);

    await view.user.click(feedCard);
    await waitFor(() => expect(getRowTexts().some((text) => text.includes("from chat"))).toBeFalse());
    expect(feedCard).toHaveAttribute("aria-pressed", "true");

    await view.user.click(feedCard);

    await findRow("from chat");
    expect(feedCard).toHaveAttribute("aria-pressed", "false");
  });

  it("should tell when no message matches the search", async () => {
    const socket = createSocket();
    const view = await setup([socket]);
    const client = await connect(socket);
    client.send(JSON.stringify({ topic: "chat", data: "hello" }));
    await findRow("hello");

    await view.user.type(screen.getByRole("searchbox", { name: "Search messages" }), "nothing like it");

    expect(await screen.findByText("No matching messages")).toBeInTheDocument();
    expect(screen.queryByText("No messages yet")).not.toBeInTheDocument();
  });

  it("should list topics and narrow the log to one of them", async () => {
    const socket = createSocket();
    const view = await setup([socket]);
    const client = await connect(socket);
    client.send(JSON.stringify({ topic: "prices", data: { symbol: "BTC" } }));
    client.send(JSON.stringify({ topic: "prices", data: { symbol: "ETH" } }));
    client.send(JSON.stringify({ topic: "news", data: { title: "Released" } }));
    await findRow("Released");

    await view.user.click(screen.getByRole("tab", { name: /Topics/ }));
    const topics = screen.getByRole("grid", { name: "Topics" });
    const prices = within(topics).getByText("prices").closest<HTMLElement>('[role="row"]')!;
    expect(within(prices).getAllByRole("gridcell")[2]).toHaveTextContent("2");

    await view.user.click(prices);
    const details = within(await screen.findByTestId("socket-topic-details"));
    await view.user.click(details.getByRole("tab", { name: "Last message" }));
    expect(details.getByDisplayValue("ETH")).toBeInTheDocument();
    await view.user.click(details.getByRole("button", { name: "Show messages" }));

    await waitFor(() => expect(getRowTexts()).toHaveLength(2));
    expect(getRowTexts().every((text) => text.includes("prices"))).toBeTrue();
  });

  it("should filter errors and failed sends", async () => {
    const socket = createSocket();
    const view = await setup([socket]);
    const client = await connect(socket);
    client.send(JSON.stringify({ topic: "chat", data: "fine" }));
    await findRow("fine");
    socket.events.emitError({ error: new Error("Handshake rejected") });
    await findRow("Handshake rejected");

    await view.user.click(
      within(screen.getByRole("group", { name: "Filter messages" })).getByRole("button", { name: "Errors" }),
    );

    await waitFor(() => expect(getRowTexts()).toHaveLength(1));
    expect(getRowTexts()[0]).toContain("Handshake rejected");
  });

  it("should open the details of the selected connection and close them with Escape", async () => {
    const socket = createSocket();
    const view = await setup([socket]);
    const client = await connect(socket);
    client.send(JSON.stringify({ topic: "chat", data: "hello" }));
    await findRow("hello");

    await view.user.click(screen.getByTestId(`socket-card-${websocketUrl}`));
    expect(screen.queryByRole("complementary", { name: "Socket details" })).not.toBeInTheDocument();
    await view.user.click(screen.getByRole("button", { name: "Connection details" }));

    const details = within(await screen.findByTestId("socket-connection-details"));
    expect(details.getByText(websocketUrl)).toBeInTheDocument();
    await view.user.click(details.getByRole("tab", { name: /^Topics/ }));
    expect(details.getByRole("button", { name: /chat/ })).toBeInTheDocument();

    // Escape closes the inspector while focus is inside it
    details.getByRole("button", { name: "Close" }).focus();
    await view.user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("complementary", { name: "Socket details" })).not.toBeInTheDocument(),
    );
  });
});
