import { Adapter } from "adapter";
import { createClient } from "client";
import type { RetryFunctionType } from "request";

type User = { id: number };

const fail = (status: number) => () => ({ error: { message: `HTTP ${status}` }, status });

const retryServerErrors: RetryFunctionType = ({ attempt, response }) =>
  attempt < 3 && typeof response.status === "number" && response.status >= 500;

describe("Adapter [ Request defaults ]", () => {
  let client = createClient<{ error: { message: string } }>({ url: "http://localhost:3000" });

  beforeEach(() => {
    client = createClient<{ error: { message: string } }>({ url: "http://localhost:3000" });
  });

  afterEach(() => {
    client.fetchDispatcher.clear();
    client.submitDispatcher.clear();
  });

  describe("When the app sets its defaults", () => {
    it("should keep the built-in GET deduplication", () => {
      client.adapter.setRequestDefaults(() => ({ retry: 2 }));

      const getUser = client.createRequest<{ response: User }>()({ endpoint: "/users" });

      expect(getUser.deduplicate).toBe(true);
      expect(getUser.retry).toBe(2);
    });

    it("should let the app override a built-in default", () => {
      client.adapter.setRequestDefaults(() => ({ deduplicate: false }));

      expect(client.createRequest<{ response: User }>()({ endpoint: "/users" }).deduplicate).toBe(false);
    });

    it("should pass the resolved method", () => {
      const seen = vi.fn();
      client.adapter.setRequestDefaults((options) => {
        seen(options.method);
        return {};
      });

      client.createRequest<{ response: User }>()({ endpoint: "/users" });
      client.createRequest<{ response: User }>()({ endpoint: "/users", method: "POST" });

      expect(seen.mock.calls).toStrictEqual([["GET"], ["POST"]]);
    });

    it("should let the options of the request win", () => {
      client.adapter.setRequestDefaults(({ method }) => ({ retry: method === "GET" ? retryServerErrors : 0 }));

      const createOrder = client.createRequest()({ endpoint: "/orders", method: "POST", retry: 1 });

      expect(createOrder.retry).toBe(1);
    });

    it("should take a retry function from the defaults", async () => {
      client.adapter.setRequestDefaults(() => ({ retry: retryServerErrors, retryTime: 10 }));
      let calls = 0;
      const server = vi.fn(() => {
        calls += 1;
        return calls === 1 ? fail(500)() : fail(400)();
      });
      const getUser = client.createRequest<{ response: User }>()({ endpoint: "/users" }).setMock(server);

      await getUser.send();

      expect(server).toHaveBeenCalledTimes(2);
    });

    it("should replace the defaults of the app when called again", () => {
      client.adapter.setRequestDefaults(() => ({ retry: 2, auth: false }));
      client.adapter.setRequestDefaults(() => ({ retry: 3 }));

      const getUser = client.createRequest<{ response: User }>()({ endpoint: "/users" });

      expect(getUser.retry).toBe(3);
      expect(getUser.auth).toBe(true);
      expect(getUser.deduplicate).toBe(true);
    });

    it("should remove the defaults of the app with undefined", () => {
      client.adapter.setRequestDefaults(() => ({ retry: 2 }));
      client.adapter.setRequestDefaults(undefined);

      const getUser = client.createRequest<{ response: User }>()({ endpoint: "/users" });

      expect(getUser.retry).toBe(0);
      expect(getUser.deduplicate).toBe(true);
    });
  });

  describe("When an adapter brings its own defaults", () => {
    it("should give the base defaults with the resolved method", () => {
      const seen = vi.fn();
      const adapter = new Adapter({
        name: "custom",
        defaultMethod: "READ",
        defaultExtra: {},
        systemErrorStatus: 0,
        systemErrorExtra: {},
      }).setBaseRequestDefaults((options) => {
        seen(options.method);
        return { cache: false };
      });
      const custom = createClient<{ error: { message: string } }>({ url: "http://localhost:3000" }).setAdapter(adapter);

      const read = custom.createRequest()({ endpoint: "/items" });

      expect(seen).toHaveBeenCalledWith("READ");
      expect(read.cache).toBe(false);
    });

    it("should give nothing when no defaults are set", () => {
      const adapter = new Adapter({
        name: "custom",
        defaultMethod: "READ",
        defaultExtra: {},
        systemErrorStatus: 0,
        systemErrorExtra: {},
      });

      expect(adapter.unstable_getRequestDefaults({ endpoint: "/items" })).toBeUndefined();
    });
  });
});
