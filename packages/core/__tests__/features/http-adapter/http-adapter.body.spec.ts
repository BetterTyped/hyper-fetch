/**
 * @vitest-environment node
 */
import { Client } from "client";

const encoder = new TextEncoder();

/** Response whose body arrives in exactly the given pieces */
const chunked = (chunks: Uint8Array[], init?: ResponseInit) => {
  const stream = new ReadableStream<Uint8Array>({
    start: (controller) => {
      chunks.forEach((chunk) => controller.enqueue(chunk));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, ...init });
};

/** Cuts the bytes into pieces at the given positions */
const split = (bytes: Uint8Array, ...positions: number[]) => {
  const edges = [0, ...positions, bytes.length];
  return edges.slice(1).map((end, index) => bytes.slice(edges[index], end));
};

/**
 * The body is read from the stream of the response piece by piece. A body of one piece is used as it is and one
 * decoder turns every body into text, so neither may leak anything from one piece or one response into another.
 */
describe("Fetch adapter [ Body ]", () => {
  const user = { id: 1, name: "Zażółć gęślą jaźń ✓ 你好 😀", tags: ["a", "b"] };
  const userBytes = encoder.encode(JSON.stringify(user));

  const setup = (...responses: Response[]) => {
    const fetchMock = vi.fn(async () => responses.shift() as Response);
    vi.stubGlobal("fetch", fetchMock);
    const client = new Client({ url: "http://body.test" });
    const request = client.createRequest<{ response: unknown }>()({ endpoint: "/users" });

    return { client, request, fetchMock };
  };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe("When the body arrives in one piece", () => {
    it("should parse the JSON body", async () => {
      const { request } = setup(chunked([userBytes]));

      const { data, error } = await request.send();

      expect(error).toBeNull();
      expect(data).toStrictEqual(user);
    });

    it("should give the text body", async () => {
      const { request } = setup(chunked([encoder.encode("zażółć 😀")]));

      const { data } = await request.setOptions({ responseType: "text" }).send();

      expect(data).toBe("zażółć 😀");
    });

    it("should give only the bytes of the body when the piece is a part of a larger buffer", async () => {
      const buffer = new Uint8Array([9, 9, 9, 1, 2, 3, 4, 9, 9]);
      const { request } = setup(chunked([buffer.subarray(3, 7)]));

      const { data } = await request.setOptions({ responseType: "arrayBuffer" }).send();

      expect(data).toBeInstanceOf(ArrayBuffer);
      expect([...new Uint8Array(data as ArrayBuffer)]).toStrictEqual([1, 2, 3, 4]);
    });

    it("should give a Blob with the bytes of the body and the content type of the response", async () => {
      const buffer = new Uint8Array([9, 1, 2, 3, 9]);
      const { request } = setup(chunked([buffer.subarray(1, 4)], { headers: { "content-type": "image/png" } }));

      const { data } = await request.setOptions({ responseType: "blob" }).send();
      const blob = data as Blob;

      expect(blob.type).toBe("image/png");
      expect([...new Uint8Array(await blob.arrayBuffer())]).toStrictEqual([1, 2, 3]);
    });

    it("should parse the body of an error response", async () => {
      const { request } = setup(chunked([encoder.encode(JSON.stringify({ message: "Zły" }))], { status: 400 }));

      const { data, error, status } = await request.send();

      expect(data).toBeNull();
      expect(error).toStrictEqual({ message: "Zły" });
      expect(status).toBe(400);
    });

    it("should report the progress of the piece", async () => {
      const { request } = setup(chunked([userBytes]));
      const progress: [number, number][] = [];

      await request.send({ onDownloadProgress: ({ loaded, total }) => progress.push([loaded, total]) });

      expect(progress.at(-1)).toStrictEqual([userBytes.length, userBytes.length]);
    });
  });

  describe("When the body arrives in many pieces", () => {
    it("should join the pieces in order", async () => {
      const { request } = setup(chunked(split(userBytes, 3, 10, 11, 40)));

      const { data } = await request.send();

      expect(data).toStrictEqual(user);
    });

    it("should read a character cut in the middle by two pieces", async () => {
      const text = "a😀b✓c";
      const bytes = encoder.encode(text);
      // Every position, so each multi-byte character is cut at each of its bytes once
      const responses = Array.from({ length: bytes.length - 1 }, (_, index) => chunked(split(bytes, index + 1)));
      const { request } = setup(...responses);
      const textRequest = request.setOptions({ responseType: "text" });

      const results: unknown[] = [];
      for (let index = 0; index < bytes.length - 1; index += 1) {
        // eslint-disable-next-line no-await-in-loop
        const response = await textRequest.send();
        results.push(response.data);
      }

      expect(results).toStrictEqual(Array.from({ length: bytes.length - 1 }, () => text));
    });

    it("should give all the bytes of a binary body", async () => {
      const bytes = new Uint8Array(Array.from({ length: 256 }, (_, index) => index));
      const { request } = setup(chunked(split(bytes, 1, 100, 255)));

      const { data } = await request.setOptions({ responseType: "arrayBuffer" }).send();

      expect([...new Uint8Array(data as ArrayBuffer)]).toStrictEqual([...bytes]);
    });

    it("should report the progress of every piece", async () => {
      const pieces = split(userBytes, 5, 20);
      const { request } = setup(chunked(pieces));
      const loaded: number[] = [];

      await request.send({ onDownloadProgress: (progress) => loaded.push(progress.loaded) });

      expect(loaded.filter((value) => value > 0)).toStrictEqual([5, 20, userBytes.length]);
    });

    it("should skip the empty pieces", async () => {
      const { request } = setup(chunked([new Uint8Array(0), userBytes, new Uint8Array(0)]));

      const { data } = await request.send();

      expect(data).toStrictEqual(user);
    });
  });

  describe("When responses follow one another", () => {
    it("should not carry a cut character from one body into the next", async () => {
      // The first body ends in the middle of a character, the second one starts with the rest of it
      const smile = encoder.encode("😀");
      const { request } = setup(chunked([smile.slice(0, 2)]), chunked([smile.slice(2)]), chunked([smile]));
      const textRequest = request.setOptions({ responseType: "text" });

      const first = await textRequest.send();
      const second = await textRequest.send();
      const third = await textRequest.send();

      expect(first.data).not.toBe("😀");
      expect(second.data).not.toBe("😀");
      expect(`${first.data as string}${second.data as string}`).not.toContain("😀");
      expect(third.data).toBe("😀");
    });

    it("should read every body with its own byte order mark", async () => {
      const withMark = new Uint8Array([239, 187, 191, ...encoder.encode("first")]);
      const { request } = setup(chunked([withMark]), chunked([encoder.encode("second")]), chunked([withMark]));
      const textRequest = request.setOptions({ responseType: "text" });

      const first = await textRequest.send();
      const second = await textRequest.send();
      const third = await textRequest.send();

      expect([first.data, second.data, third.data]).toStrictEqual(["first", "second", "first"]);
    });

    it("should read bodies of concurrent requests separately", async () => {
      const bodies = Array.from({ length: 5 }, (_, index) => ({ id: index, name: `ż${index}` }));
      const { client } = setup(...bodies.map((body) => chunked(split(encoder.encode(JSON.stringify(body)), 4))));

      const responses = await Promise.all(
        bodies.map((_, index) =>
          client
            .createRequest<{ response: unknown }>()({ endpoint: `/users/${index}` })
            .send(),
        ),
      );

      expect(responses.map((response) => response.data)).toStrictEqual(bodies);
    });

    it("should give an empty text for a body with no bytes", async () => {
      const { request } = setup(chunked([]), chunked([new Uint8Array(0)]));
      const textRequest = request.setOptions({ responseType: "text" });

      const first = await textRequest.send();
      const second = await textRequest.send();

      expect([first.data, second.data]).toStrictEqual(["", ""]);
      expect([first.success, second.success]).toStrictEqual([true, true]);
    });
  });
});
