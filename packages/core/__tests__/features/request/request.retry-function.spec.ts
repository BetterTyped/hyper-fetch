import { createClient } from "client";
import type { RetryFunctionType } from "request";

type User = { id: number };

const fail = (status: number) => () => ({ error: { message: `HTTP ${status}` }, status });

/** Retries server errors up to 3 times */
const retryServerErrors: RetryFunctionType = ({ attempt, response }) =>
  attempt < 3 && typeof response.status === "number" && response.status >= 500;

/** Answers 500, then 400 */
const serverErrorThenBadRequest = () => {
  let calls = 0;
  return vi.fn(() => {
    calls += 1;
    return calls === 1 ? fail(500)() : fail(400)();
  });
};

describe("Request [ Retry function ]", () => {
  let client = createClient<{ error: { message: string } }>({ url: "http://localhost:3000" });

  beforeEach(() => {
    client = createClient<{ error: { message: string } }>({ url: "http://localhost:3000" });
  });

  afterEach(() => {
    client.fetchDispatcher.clear();
    client.submitDispatcher.clear();
  });

  describe("When retry is a function on the request", () => {
    it("should retry a 500 and stop at a 400", async () => {
      const server = serverErrorThenBadRequest();
      const getUser = client
        .createRequest<{ response: User }>()({ endpoint: "/users", retry: retryServerErrors, retryTime: 10 })
        .setMock(server);

      await getUser.send();

      expect(server).toHaveBeenCalledTimes(2);
    });

    it("should stop when the function says so", async () => {
      const server = vi.fn(fail(500));
      const getUser = client
        .createRequest<{ response: User }>()({ endpoint: "/users", retry: retryServerErrors, retryTime: 1 })
        .setMock(server);

      await getUser.send();

      // The first attempt and 3 retries
      expect(server).toHaveBeenCalledTimes(4);
    });

    it("should get the attempt counted from 0 and the failed response", async () => {
      const retry = vi.fn<RetryFunctionType>(({ attempt }) => attempt < 2);
      const getUser = client
        .createRequest<{ response: User }>()({ endpoint: "/users", retry, retryTime: 1 })
        .setMock(fail(503));

      await getUser.send();

      expect(retry.mock.calls.map(([options]) => options.attempt)).toStrictEqual([0, 1, 2]);
      expect(retry.mock.calls[0][0].response).toMatchObject({ status: 503, error: { message: "HTTP 503" } });
    });

    it("should not be called for a success", async () => {
      const retry = vi.fn(() => true);
      const getUser = client
        .createRequest<{ response: User }>()({ endpoint: "/users", retry })
        .setMock(() => ({ data: { id: 1 }, status: 200 }));

      await getUser.send();

      expect(retry).not.toHaveBeenCalled();
    });

    it("should not retry when the function throws", async () => {
      const server = vi.fn(fail(500));
      const getUser = client
        .createRequest<{ response: User }>()({
          endpoint: "/users",
          retry: () => {
            throw new Error("broken");
          },
          retryTime: 1,
        })
        .setMock(server);

      const response = await getUser.send();

      expect(server).toHaveBeenCalledOnce();
      expect(response.error).toStrictEqual({ message: "HTTP 500" });
    });

    it("should be set with setRetry", async () => {
      const server = serverErrorThenBadRequest();
      const getUser = client
        .createRequest<{ response: User }>()({ endpoint: "/users", retryTime: 1 })
        .setRetry(retryServerErrors)
        .setMock(server);

      await getUser.send();

      expect(server).toHaveBeenCalledTimes(2);
    });

    it("should retry only when setRetryOnError allows it too", async () => {
      const server = vi.fn(fail(500));
      const getUser = client
        .createRequest<{ response: User }>()({ endpoint: "/users", retry: retryServerErrors, retryTime: 1 })
        .setRetryOnError(() => false)
        .setMock(server);

      await getUser.send();

      expect(server).toHaveBeenCalledOnce();
    });

    it("should not keep the function when the request is serialized", () => {
      const getUser = client.createRequest<{ response: User }>()({ endpoint: "/users", retry: retryServerErrors });

      const restored = JSON.parse(JSON.stringify(getUser.toJSON()));

      expect(restored.retry).toBeUndefined();
    });
  });

  describe("When retry is a number", () => {
    it("should retry the given number of times", async () => {
      const server = vi.fn(fail(400));
      const getUser = client
        .createRequest<{ response: User }>()({ endpoint: "/users", retry: 2, retryTime: 1 })
        .setMock(server);

      await getUser.send();

      expect(server).toHaveBeenCalledTimes(3);
    });
  });
});
