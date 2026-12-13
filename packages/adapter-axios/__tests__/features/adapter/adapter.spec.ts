import { Client } from "@hyper-fetch/core";
import { createHttpMockingServer } from "@hyper-fetch/testing";

import { AxiosAdapter } from "../../../src/adapter/adapter";

const { startServer, stopServer, resetMocks, mockRequest } = createHttpMockingServer();

describe("Axios Adapter [ Base ]", () => {
  let client = new Client({ url: "http://shared-base-url" }).setAdapter(AxiosAdapter);
  let request = client.createRequest()({ endpoint: "/shared-endpoint" });

  beforeAll(() => {
    startServer();
  });

  beforeEach(() => {
    client = new Client({ url: "http://shared-base-url" }).setAdapter(AxiosAdapter);
    request = client.createRequest()({ endpoint: "/shared-endpoint" });

    resetMocks();
    vi.resetAllMocks();
  });

  afterAll(() => {
    stopServer();
  });

  it("should keep a param value inside its path segment", async () => {
    const getUser = client.createRequest<{ response: { id: string } }>()({ endpoint: "/users/:userId/posts" });
    const request = getUser.setParams({ userId: "../../admin?role=owner" });
    mockRequest(request, { data: { id: "posts" } });

    const { data } = await request.send();

    expect(request.endpoint).toBe("/users/..%2F..%2Fadmin%3Frole%3Downer/posts");
    expect(data).toStrictEqual({ id: "posts" });
  });

  it("should make a request and return success data with status", async () => {
    const response = mockRequest(request);
    const { data, status, error, extra } = await request.send();

    expect(data).toStrictEqual(response);
    expect(status).toBe(200);
    expect(error).toBe(null);
    expect({ ...extra?.headers }).toStrictEqual({
      "content-type": "application/json",
      "content-length": "2",
    });
  });

  it("should make a request and return error with status", async () => {
    mockRequest(request, { status: 400 });
    const { data, error, status, extra } = await request.send();

    expect(error?.message).toBe("Request failed with status code 400");
    expect(data).toStrictEqual(null);
    expect(status).toBe(400);
    expect({ ...extra?.headers }).toStrictEqual({
      "content-type": "application/json",
      "content-length": "19",
    });
  });

  it("should handle errors with no response object", async () => {
    // Mock XMLHttpRequest to simulate a network error
    const originalXHR = global.XMLHttpRequest;
    global.XMLHttpRequest = vi.fn(() => ({
      open: vi.fn(),
      send: vi.fn(() => {
        throw new Error("Network Error");
      }),
      setRequestHeader: vi.fn(),
      addEventListener: vi.fn(),
    })) as any;

    const { data, error, status, extra } = await request.send();

    expect(error).toBeInstanceOf(Error);
    expect(data).toStrictEqual(null);
    expect(status).toBe(0); // systemErrorStatus default
    expect(extra?.headers).toEqual({});

    // Restore original XMLHttpRequest
    global.XMLHttpRequest = originalXHR;
  });

  it("should allow to call the request callbacks", async () => {
    mockRequest(request);

    const spySettle = vi.fn();
    const spyReqStart = vi.fn();
    const spyResStart = vi.fn();
    const spyUpload = vi.fn();
    const spyDownload = vi.fn();
    const spyResponse = vi.fn();

    await request.send({
      onBeforeSent: spySettle,
      onRequestStart: spyReqStart,
      onResponseStart: spyResStart,
      onUploadProgress: spyUpload,
      onDownloadProgress: spyDownload,
      onResponse: spyResponse,
    });

    expect(spySettle).toHaveBeenCalledTimes(1);
    expect(spyReqStart).toHaveBeenCalledTimes(1);
    expect(spyResStart).toHaveBeenCalledTimes(1);
    expect(spyUpload.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(spyDownload.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(spyResponse).toHaveBeenCalledTimes(1);
  });

  it("should allow to add upload progress", async () => {
    const postRequest = client.createRequest<{ payload: { name: string } }>()({
      endpoint: "/shared-endpoint",
      method: "POST",
    });
    mockRequest(postRequest);

    const spyUpload = vi.fn();
    await postRequest.send({
      payload: { name: "test" },
      onUploadProgress: spyUpload,
    });

    expect(spyUpload.mock.calls.length).toBeGreaterThanOrEqual(1);
  });
});
