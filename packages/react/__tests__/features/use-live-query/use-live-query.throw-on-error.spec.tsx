import { createClient } from "@hyper-fetch/core";
import { collection, createDb, eq, rowType } from "@hyper-fetch/db";
import { createHttpMockingServer } from "@hyper-fetch/testing";
import { render, screen, waitFor } from "@testing-library/react";
import { useLiveInfiniteQuery } from "hooks/use-live-infinite-query";
import { useLiveQuery } from "hooks/use-live-query";
import type { UseLiveQueryOptionsType } from "hooks/use-live-query";
import { HttpResponse, http } from "msw";
import { Provider } from "provider";
import type { ProviderOptionsType } from "provider";
import type { ReactNode } from "react";
import { Component, StrictMode } from "react";

const { server, startServer, stopServer, resetMocks } = createHttpMockingServer();

const URL = "http://localhost:3000";

type User = { id: number; teamId: number };

class ErrorBoundary extends Component<{ children: ReactNode }, { error: unknown }> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  render() {
    const { error } = this.state;
    const { children } = this.props;
    if (error) {
      return <div data-testid="error-boundary">{JSON.stringify(error)}</div>;
    }
    return children;
  }
}

const createSetup = ({ retry = 0 } = {}) => {
  const client = createClient({ url: URL });
  const getUsers = client.createRequest<{ response: User[] }>()({
    endpoint: "/teams/:teamId/users",
    retry,
    retryTime: 0,
  });
  const Users = collection(rowType<User>(), { key: "id" }).load(getUsers, {
    where: { teamId: { eq: (teamId) => ({ params: { teamId } }), required: true } },
  });
  const db = createDb({ users: Users }, { gcTime: 10 });
  return { db, getUsers };
};

/** Answers each call with the next response, and the last one after that */
const serveUsers = (...responses: { status: number; body: unknown }[]) => {
  const calls: number[] = [];
  server.use(
    http.get(`${URL}/teams/:teamId/users`, () => {
      const { status, body } = responses[Math.min(calls.length, responses.length - 1)];
      calls.push(status);
      return HttpResponse.json(body as never, { status });
    }),
  );
  return calls;
};

const failure = { status: 503, body: { message: "Unavailable" } };
const success = { status: 200, body: [{ id: 1, teamId: 1 }] };

describe("useLiveQuery [ Throw On Error ]", () => {
  let setup = createSetup();

  beforeAll(() => startServer());
  beforeEach(() => {
    resetMocks();
    setup = createSetup();
    // React logs the errors caught by boundaries
    vi.spyOn(console, "error").mockImplementation(() => null);
  });
  afterEach(() => {
    setup.db.destroy();
    vi.restoreAllMocks();
  });
  afterAll(() => stopServer());

  function Users({ options }: { options?: UseLiveQueryOptionsType }) {
    // The component does not read the error: the hook still throws it
    const { data, status } = useLiveQuery(
      setup.db.users.where((user) => eq(user.teamId, 1)),
      options,
    );
    return <div data-testid="result">{status === "ready" ? JSON.stringify(data) : status}</div>;
  }

  const renderUsers = (options?: UseLiveQueryOptionsType, config?: ProviderOptionsType) => {
    return render(
      <Provider config={config}>
        <ErrorBoundary>
          <Users options={options} />
        </ErrorBoundary>
      </Provider>,
    );
  };

  it("throws the error of a failed first load to the error boundary", async () => {
    serveUsers(failure);
    renderUsers({ throwOnError: true });

    await waitFor(() => expect(screen.getByTestId("error-boundary").textContent).toBe(JSON.stringify(failure.body)));
  });

  it("keeps the error in the state by default", async () => {
    serveUsers(failure);
    renderUsers();

    await waitFor(() => expect(screen.getByTestId("result").textContent).toBe("error"));
    expect(screen.queryByTestId("error-boundary")).toBeNull();
  });

  it("waits for the retries of the load before it throws", async () => {
    setup.db.destroy();
    setup = createSetup({ retry: 1 });
    const calls = serveUsers(failure, success);
    renderUsers({ throwOnError: true });

    await waitFor(() => expect(screen.getByTestId("result").textContent).toBe(JSON.stringify(success.body)));
    expect(calls).toStrictEqual([503, 200]);
    expect(screen.queryByTestId("error-boundary")).toBeNull();
  });

  it("never throws an error shown next to rows, such as a failed refetch", async () => {
    serveUsers(success, failure);
    const query = setup.db.users.where((user) => eq(user.teamId, 1));
    renderUsers({ throwOnError: true });
    await waitFor(() => expect(screen.getByTestId("result").textContent).toBe(JSON.stringify(success.body)));

    await query.refetch();

    expect(query.getSnapshot()).toMatchObject({ status: "ready", error: failure.body });
    expect(screen.getByTestId("result").textContent).toBe(JSON.stringify(success.body));
    expect(screen.queryByTestId("error-boundary")).toBeNull();
  });

  it("decides with the predicate, which gets the error", async () => {
    serveUsers(failure);
    const predicate = vi.fn(() => false);
    renderUsers({ throwOnError: predicate });

    await waitFor(() => expect(screen.getByTestId("result").textContent).toBe("error"));
    expect(predicate).toHaveBeenCalledWith(failure.body);
    expect(screen.queryByTestId("error-boundary")).toBeNull();
  });

  it("takes the default from useLiveQueryConfig of the Provider, and the hook's option over it", async () => {
    serveUsers(failure);
    const { unmount } = renderUsers(undefined, { useLiveQueryConfig: { throwOnError: true } });
    await waitFor(() => expect(screen.getByTestId("error-boundary")).toBeDefined());
    unmount();

    renderUsers({ throwOnError: false }, { useLiveQueryConfig: { throwOnError: true } });
    await waitFor(() => expect(screen.getByTestId("result").textContent).toBe("error"));
    expect(screen.queryByTestId("error-boundary")).toBeNull();
  });

  it("throws once the load settled under the double mount of StrictMode", async () => {
    const calls = serveUsers(failure);
    render(
      <StrictMode>
        <ErrorBoundary>
          <Users options={{ throwOnError: true }} />
        </ErrorBoundary>
      </StrictMode>,
    );

    await waitFor(() => expect(screen.getByTestId("error-boundary").textContent).toBe(JSON.stringify(failure.body)));
    expect(calls).toHaveLength(1);
  });
});

describe("useLiveInfiniteQuery [ Throw On Error ]", () => {
  let setup = createSetup();

  beforeAll(() => startServer());
  beforeEach(() => {
    resetMocks();
    setup = createSetup();
    vi.spyOn(console, "error").mockImplementation(() => null);
  });
  afterEach(() => {
    setup.db.destroy();
    vi.restoreAllMocks();
  });
  afterAll(() => stopServer());

  function Pages({ throwOnError }: { throwOnError?: boolean }) {
    const { pages, status } = useLiveInfiniteQuery(
      setup.db.users.where((user) => eq(user.teamId, 1)).orderBy((user) => user.id),
      { pageSize: 10, throwOnError },
    );
    return <div data-testid="result">{status === "ready" ? JSON.stringify(pages) : status}</div>;
  }

  it("throws the error of a failed first load to the error boundary", async () => {
    serveUsers(failure);
    render(
      <ErrorBoundary>
        <Pages throwOnError />
      </ErrorBoundary>,
    );

    await waitFor(() => expect(screen.getByTestId("error-boundary").textContent).toBe(JSON.stringify(failure.body)));
  });

  it("takes the default from useLiveInfiniteQueryConfig of the Provider", async () => {
    serveUsers(failure);
    render(
      <Provider config={{ useLiveInfiniteQueryConfig: { throwOnError: true } }}>
        <ErrorBoundary>
          <Pages />
        </ErrorBoundary>
      </Provider>,
    );

    await waitFor(() => expect(screen.getByTestId("error-boundary")).toBeDefined());
  });

  it("keeps the error in the state by default", async () => {
    serveUsers(failure);
    render(
      <ErrorBoundary>
        <Pages />
      </ErrorBoundary>,
    );

    await waitFor(() => expect(screen.getByTestId("result").textContent).toBe("error"));
    expect(screen.queryByTestId("error-boundary")).toBeNull();
  });
});
