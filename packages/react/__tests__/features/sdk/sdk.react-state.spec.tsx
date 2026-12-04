import { Client, createSdk, Request } from "@hyper-fetch/core";
import type { RequestModel } from "@hyper-fetch/core";
import { createSocketSdk, Listener, Socket } from "@hyper-fetch/sockets";
import type { ListenerModel } from "@hyper-fetch/sockets";
import { renderHook } from "@testing-library/react";
import { useRef, useState } from "react";

type UsersSchema = {
  users: {
    $get: RequestModel<{ response: { id: number }[]; endpoint: "/users" }>;
  };
};

type ChatSchema = {
  chat: {
    $listener: ListenerModel<{ response: { text: string }; topic: "chat" }>;
  };
};

// React calls a function passed to `useState` as its initializer - an sdk has to stay a value
describe("SDK [ React state ]", () => {
  let socket: Socket;

  beforeEach(() => {
    socket = new Socket({ url: "ws://sdk-react-state" });
  });

  afterEach(async () => {
    await socket.disconnect();
  });

  it("should keep the request sdk as the useState value", () => {
    const sdk = createSdk<Client, UsersSchema>(new Client({ url: "http://localhost:3000" }));

    const { result } = renderHook(() => useState(sdk));

    expect(typeof sdk).toBe("object");
    expect(result.current[0]).toBe(sdk);
    expect(result.current[0].users.$get).toBeInstanceOf(Request);
    expect(result.current[0].users.$get.endpoint).toBe("/users");
  });

  it("should keep the socket sdk and its nested paths as useState values", () => {
    const sdk = createSocketSdk<Socket, ChatSchema>(socket);

    const { result } = renderHook(() => ({ root: useState(sdk)[0], chat: useState(sdk.chat)[0] }));

    expect(typeof sdk).toBe("object");
    expect(typeof sdk.chat).toBe("object");
    expect(result.current.root).toBe(sdk);
    expect(result.current.chat.$listener).toBeInstanceOf(Listener);
    expect(result.current.chat.$listener.topic).toBe("chat");
  });

  it("should keep the same sdk across rerenders", () => {
    const sdk = createSdk<Client, UsersSchema>(new Client({ url: "http://localhost:3000" }));

    const { result, rerender } = renderHook(() => ({ state: useState(sdk)[0], ref: useRef(sdk).current }));
    rerender();

    expect(result.current.state).toBe(sdk);
    expect(result.current.ref).toBe(sdk);
  });
});
