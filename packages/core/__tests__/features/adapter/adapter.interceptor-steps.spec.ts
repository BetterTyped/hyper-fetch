import { Adapter } from "adapter";
import type { ClientInstance, ResponseInterceptorType } from "client";
import { Client } from "client";
import { Plugin } from "plugin";
import type { RequestInstance } from "request";

/**
 * A step of the request path which nothing is registered for is not waited for: interceptors of the request, of the
 * auth and of the response, and a payload mapper which returns a value. Every step which has something registered
 * runs as before.
 */
describe("Adapter [ Interceptor steps ]", () => {
  const setup = () => {
    /** What the transport was given, per call */
    const sent: { payload: unknown; headers: unknown }[] = [];
    /** The order in which the adapter and the plugins saw the end of a request */
    const order: string[] = [];
    const transport = {
      reply: "success" as "success" | "error",
      /** With `hold` the transport answers when the test calls `release` */
      hold: false,
      release: () => {},
    };

    const adapter = new Adapter({
      name: "steps",
      defaultMethod: "GET" as "GET" | "POST",
      defaultExtra: {},
      systemErrorStatus: 0 as number,
      systemErrorExtra: {},
    }).setFetcher(({ payload, headers, onSuccess, onError, onResponseEnd }) => {
      sent.push({ payload, headers });
      const respond = () => {
        if (transport.reply === "error") {
          onError({ error: new Error("Rejected"), status: 400, extra: {} });
        } else {
          onSuccess({ data: { ok: true }, status: 200, extra: {} });
        }
        // Like the adapters which report the response first and close their own step after it
        onResponseEnd();
        order.push("adapter");
      };
      if (transport.hold) {
        transport.release = respond;
      } else {
        respond();
      }
    });

    const plugin = new Plugin({ name: "order" })
      .onRequestSuccess(() => {
        order.push("success");
      })
      .onRequestError(() => {
        order.push("error");
      })
      .onRequestFinished(() => {
        order.push("finished");
      });

    const client = new Client({ url: "http://localhost" }).setAdapter(adapter).addPlugin(plugin);
    const request = client.createRequest<{ response: { ok: boolean }; payload: { name: string } }>()({
      endpoint: "/users",
      method: "POST",
    });

    const steps = {
      request: vi.spyOn(client, "unstable_modifyRequest"),
      auth: vi.spyOn(client, "unstable_modifyAuth"),
      response: vi.spyOn(client, "unstable_modifyResponse"),
      success: vi.spyOn(client, "unstable_modifySuccessResponse"),
      error: vi.spyOn(client, "unstable_modifyErrorResponse"),
    };

    return { client, request, sent, order, transport, steps };
  };

  describe("When the client has no interceptors", () => {
    it("should send the request without running the request and the auth step", async () => {
      const { request, sent, steps } = setup();

      const { data, error } = await request.send({ payload: { name: "Kate" } });

      expect(data).toStrictEqual({ ok: true });
      expect(error).toBeNull();
      expect(sent).toHaveLength(1);
      expect(steps.request).not.toHaveBeenCalled();
      expect(steps.auth).not.toHaveBeenCalled();
    });

    it("should resolve a success without running the response steps", async () => {
      const { request, steps } = setup();

      const { data, success } = await request.send({ payload: { name: "Kate" } });

      expect(data).toStrictEqual({ ok: true });
      expect(success).toBeTrue();
      expect(steps.response).not.toHaveBeenCalled();
      expect(steps.success).not.toHaveBeenCalled();
      expect(steps.error).not.toHaveBeenCalled();
    });

    it("should resolve an error without running the response steps", async () => {
      const { request, transport, steps } = setup();
      transport.reply = "error";

      const { data, error, success } = await request.send({ payload: { name: "Kate" } });

      expect(data).toBeNull();
      expect(error).toStrictEqual(new Error("Rejected"));
      expect(success).toBeFalse();
      expect(steps.response).not.toHaveBeenCalled();
      expect(steps.success).not.toHaveBeenCalled();
      expect(steps.error).not.toHaveBeenCalled();
    });

    it("should call the transport in the next turn of the microtask queue, and never during fetch()", async () => {
      const { client, request, sent } = setup();

      const response = client.adapter.fetch(request.setPayload({ name: "Kate" }), "request-id");
      expect(sent).toHaveLength(0);

      await Promise.resolve();
      expect(sent).toHaveLength(1);

      await expect(response).resolves.toMatchObject({ data: { ok: true } });
    });

    it("should tell the plugins of the response one turn of the microtask queue after the transport reported it", async () => {
      const { client, request, order, transport } = setup();
      transport.hold = true;
      const response = client.adapter.fetch(request.setPayload({ name: "Kate" }), "request-id");
      await Promise.resolve();

      transport.release();
      expect(order).toStrictEqual(["adapter"]);

      await Promise.resolve();
      expect(order).toStrictEqual(["adapter", "success", "finished"]);

      await response;
    });
  });

  describe("When the adapter reports a response and then finishes its own step", () => {
    it("should tell the plugins of a success after the adapter is done", async () => {
      const { request, order } = setup();

      await request.send({ payload: { name: "Kate" } });

      expect(order).toStrictEqual(["adapter", "success", "finished"]);
    });

    it("should tell the plugins of an error after the adapter is done", async () => {
      const { request, order, transport } = setup();
      transport.reply = "error";

      await request.send({ payload: { name: "Kate" } });

      expect(order).toStrictEqual(["adapter", "error", "finished"]);
    });

    it("should keep that order when the response is intercepted", async () => {
      const { client, request, order } = setup();
      client.onResponse((response) => response);

      await request.send({ payload: { name: "Kate" } });

      expect(order).toStrictEqual(["adapter", "success", "finished"]);
    });
  });

  describe("When the client has request interceptors", () => {
    it("should send the request returned by a request interceptor", async () => {
      const { client, request, sent, steps } = setup();
      client.onRequest((intercepted) => intercepted.setHeaders({ "x-trace": "1" }));

      const { data } = await request.send({ payload: { name: "Kate" } });

      expect(data).toStrictEqual({ ok: true });
      expect(sent[0].headers).toMatchObject({ "x-trace": "1" });
      expect(steps.request).toHaveBeenCalledTimes(1);
      expect(steps.auth).not.toHaveBeenCalled();
    });

    it("should send the request returned by an auth interceptor", async () => {
      const { client, request, sent, steps } = setup();
      client.onAuth((intercepted) => intercepted.setHeaders({ authorization: "Bearer token" }));

      await request.send({ payload: { name: "Kate" } });

      expect(sent[0].headers).toMatchObject({ authorization: "Bearer token" });
      expect(steps.auth).toHaveBeenCalledTimes(1);
      expect(steps.request).not.toHaveBeenCalled();
    });

    it("should not run the auth step for a request without auth", async () => {
      const { client, request, sent, steps } = setup();
      client.onAuth((intercepted) => intercepted.setHeaders({ authorization: "Bearer token" }));

      await request.setAuth(false).send({ payload: { name: "Kate" } });

      expect(sent[0].headers).not.toHaveProperty("authorization");
      expect(steps.auth).not.toHaveBeenCalled();
    });

    it("should run the request step before the auth step", async () => {
      const { client, request, sent } = setup();
      client.onAuth((intercepted) => intercepted.setHeaders({ ...intercepted.headers, step: "auth" }));
      client.onRequest((intercepted) => intercepted.setHeaders({ step: "request", "x-trace": "1" }));

      await request.send({ payload: { name: "Kate" } });

      expect(sent[0].headers).toMatchObject({ step: "auth", "x-trace": "1" });
    });

    it("should wait for an interceptor which returns a promise", async () => {
      const { client, request, sent } = setup();
      client.onRequest(async (intercepted) => {
        await Promise.resolve();
        return intercepted.setHeaders({ "x-trace": "late" });
      });

      await request.send({ payload: { name: "Kate" } });

      expect(sent[0].headers).toMatchObject({ "x-trace": "late" });
    });

    it("should stop running a step when its interceptors are removed", async () => {
      const { client, request, sent, steps } = setup();
      const interceptor = vi.fn((intercepted: RequestInstance) => intercepted.setHeaders({ "x-trace": "1" }));
      client.onRequest(interceptor);
      await request.send({ payload: { name: "Kate" } });

      client.removeOnRequestInterceptors([interceptor]);
      await request.send({ payload: { name: "Kate" } });

      expect(interceptor).toHaveBeenCalledTimes(1);
      expect(steps.request).toHaveBeenCalledTimes(1);
      expect(sent[1].headers).not.toHaveProperty("x-trace");
    });

    it("should resolve with the error of an interceptor which throws", async () => {
      const { client, request, sent } = setup();
      client.onRequest(() => {
        throw new Error("Interceptor failed");
      });

      const { data, error, success } = await request.send({ payload: { name: "Kate" } });

      expect(data).toBeNull();
      expect(error).toStrictEqual(new Error("Interceptor failed"));
      expect(success).toBeFalse();
      expect(sent).toHaveLength(0);
    });
  });

  describe("When the client has response interceptors", () => {
    it("should resolve with the response returned by a response interceptor", async () => {
      const { client, request, steps } = setup();
      client.onResponse((response) => ({ ...response, data: { ok: false } }));

      const { data } = await request.send({ payload: { name: "Kate" } });

      expect(data).toStrictEqual({ ok: false });
      expect(steps.response).toHaveBeenCalledTimes(1);
      expect(steps.success).not.toHaveBeenCalled();
    });

    it("should resolve with the response returned by a success interceptor", async () => {
      const { client, request, steps } = setup();
      client.onSuccess((response) => ({ ...response, data: { ok: false } }));

      const { data } = await request.send({ payload: { name: "Kate" } });

      expect(data).toStrictEqual({ ok: false });
      expect(steps.success).toHaveBeenCalledTimes(1);
      expect(steps.response).not.toHaveBeenCalled();
    });

    it("should resolve with the response returned by an error interceptor", async () => {
      const { client, request, transport, steps } = setup();
      transport.reply = "error";
      client.onError((response) => ({ ...response, error: new Error("Mapped") }));

      const { error } = await request.send({ payload: { name: "Kate" } });

      expect(error).toStrictEqual(new Error("Mapped"));
      expect(steps.error).toHaveBeenCalledTimes(1);
      expect(steps.response).not.toHaveBeenCalled();
    });

    it("should not run the error step for a success, nor the success step for an error", async () => {
      const { client, request, transport, steps } = setup();
      client.onError((response) => response);
      await request.send({ payload: { name: "Kate" } });
      expect(steps.error).not.toHaveBeenCalled();

      client.removeOnErrorInterceptors(client.unstable_onErrorCallbacks);
      client.onSuccess((response) => response);
      transport.reply = "error";
      await request.send({ payload: { name: "Kate" } });

      expect(steps.success).not.toHaveBeenCalled();
      expect(steps.error).not.toHaveBeenCalled();
    });

    it("should run the step of every response before the step of a success", async () => {
      const { client, request } = setup();
      const seen: string[] = [];
      client.onSuccess((response) => {
        seen.push("success");
        return response;
      });
      client.onResponse((response) => {
        seen.push("response");
        return response;
      });

      await request.send({ payload: { name: "Kate" } });

      expect(seen).toStrictEqual(["response", "success"]);
    });

    it("should use an interceptor added while the request is in flight", async () => {
      const { client, request, transport } = setup();
      transport.hold = true;
      const response = client.adapter.fetch(request.setPayload({ name: "Kate" }), "request-id");
      await Promise.resolve();

      client.onResponse((intercepted) => ({ ...intercepted, data: { ok: false } }));
      transport.release();

      await expect(response).resolves.toMatchObject({ data: { ok: false } });
    });

    it("should resolve with the error of a response interceptor which throws", async () => {
      const { client, request } = setup();
      client.onResponse(() => {
        throw new Error("Interceptor failed");
      });

      const { data, error, success } = await request.send({ payload: { name: "Kate" } });

      expect(data).toBeNull();
      expect(error).toStrictEqual(new Error("Interceptor failed"));
      expect(success).toBeFalse();
    });
  });

  describe("When the payload is mapped", () => {
    it("should send the value returned by the mapper of the adapter, in the next turn of the microtask queue", async () => {
      const { client, request, sent } = setup();
      client.adapter.setPayloadMapper((payload: unknown) => JSON.stringify(payload));

      const response = client.adapter.fetch(request.setPayload({ name: "Kate" }), "request-id");
      await Promise.resolve();

      expect(sent).toStrictEqual([{ payload: '{"name":"Kate"}', headers: expect.anything() }]);
      await response;
    });

    it("should wait for a mapper of the adapter which returns a promise", async () => {
      const { client, request, sent } = setup();
      client.adapter.setPayloadMapper(async (payload: unknown) => {
        await Promise.resolve();
        return JSON.stringify(payload);
      });

      await request.send({ payload: { name: "Kate" } });

      expect(sent[0].payload).toBe('{"name":"Kate"}');
    });

    it("should wait for a mapper of the request which returns a promise", async () => {
      const { request, sent } = setup();
      const mapped = request.setPayloadMapper(async (payload) => {
        await Promise.resolve();
        return { ...payload, mapped: true };
      });

      await mapped.send({ payload: { name: "Kate" } });

      expect(sent[0].payload).toStrictEqual({ name: "Kate", mapped: true });
    });

    it("should wait for a mapper which returns a thenable that is not a promise", async () => {
      const { request, sent } = setup();
      const mapped = request.setPayloadMapper((payload) => ({
        // eslint-disable-next-line unicorn/no-thenable
        then: (resolve: (value: { name: string; mapped: boolean }) => void) => {
          resolve({ ...payload, mapped: true });
        },
      }));

      await mapped.send({ payload: { name: "Kate" } });

      expect(sent[0].payload).toStrictEqual({ name: "Kate", mapped: true });
    });

    it("should send the value of a mapper of the request which returns no promise", async () => {
      const { request, sent } = setup();
      const mapped = request.setPayloadMapper((payload) => ({ ...payload, mapped: true }));

      await mapped.send({ payload: { name: "Kate" } });

      expect(sent[0].payload).toStrictEqual({ name: "Kate", mapped: true });
    });

    it("should resolve with the error of a mapper which throws", async () => {
      const { request, sent } = setup();
      const mapped = request.setPayloadMapper(() => {
        throw new Error("Mapper failed");
      });

      const { data, error, success } = await mapped.send({ payload: { name: "Kate" } });

      expect(data).toBeNull();
      expect(error).toStrictEqual(new Error("Mapper failed"));
      expect(success).toBeFalse();
      expect(sent).toHaveLength(0);
    });
  });

  describe("When the interceptors are turned off for a request", () => {
    it("should send and resolve without them", async () => {
      const { client, sent } = setup();
      const onRequest = vi.fn((intercepted: RequestInstance) => intercepted.setHeaders({ "x-trace": "1" }));
      const onResponse = vi.fn<ResponseInterceptorType<ClientInstance>>((response) => response);
      client.onRequest(onRequest);
      client.onResponse(onResponse);
      const request = client.createRequest<{ response: { ok: boolean }; payload: { name: string } }>()({
        endpoint: "/users",
        method: "POST",
        disableRequestInterceptors: true,
        disableResponseInterceptors: true,
      });

      const { data } = await request.send({ payload: { name: "Kate" } });

      expect(data).toStrictEqual({ ok: true });
      expect(sent[0].headers).not.toHaveProperty("x-trace");
      expect(onRequest).not.toHaveBeenCalled();
      expect(onResponse).not.toHaveBeenCalled();
    });
  });
});
