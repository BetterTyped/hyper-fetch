import { collection, createDb, eq, gt, gte, inArray, lt, lte, rowType } from "@hyper-fetch/db";
import type { FieldComparators } from "@hyper-fetch/db";
import { createHttpMockingServer } from "@hyper-fetch/testing";

import { createFakeSocket } from "../utils/fake-socket";
import { createApi, createHttpClient } from "../utils/fixtures";
import type { Player } from "../utils/rooms";
import { createPlayer, createRoomListeners } from "../utils/rooms";

const { server, startServer, stopServer, resetMocks } = createHttpMockingServer();

/** Decimal strings in the order of their numbers. It fails on anything else, so a spec sees a value it must not get. */
const byNumber = (left: string, right: string) => {
  if (typeof left !== "string" || typeof right !== "string") {
    throw new TypeError("The comparison takes present values only");
  }
  return Number(left) - Number(right);
};

/** Whole numbers too large for a number, in their order */
const byBigInt = (left: string, right: string) =>
  Number(BigInt(left) > BigInt(right)) - Number(BigInt(left) < BigInt(right));

const numeric: FieldComparators<Player> = { score: byNumber, revision: byBigInt };

const setup = (compare?: FieldComparators<Player>) => {
  const socket = createFakeSocket();
  const listeners = createRoomListeners(socket);
  const getPlayers = createHttpClient().createRequest<{ response: Player[]; queryParams?: { above?: string } }>()({
    endpoint: "/players",
  });
  const db = createDb({
    // Loaded and kept live by the socket alone
    player: collection(rowType<Player>(), { key: "id", version: "revision", compare })
      .sync(listeners.onPlayers, { type: "snapshot" })
      .sync(listeners.onPlayerChanged, { type: "update" }),
    // Loaded by a request that filters by score on the server
    ranked: collection(rowType<Player>(), { key: "id", compare })
      .load(getPlayers, { where: { score: { gt: (above) => ({ queryParams: { above } }) } } })
      .sync(listeners.onPlayerChanged, { type: "insert" }),
  });
  return { api: createApi(server), db, socket };
};

const scores = (players: readonly Pick<Player, "score">[] | undefined) => players?.map((player) => player.score);

describe("db [ compare ]", () => {
  const cleanups: (() => void)[] = [];

  beforeAll(() => startServer());
  beforeEach(() => resetMocks());
  afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()));
  afterAll(() => stopServer());

  const start = (...args: Parameters<typeof setup>) => {
    const context = setup(...args);
    cleanups.push(context.db.destroy);
    return context;
  };

  const sendScores = ({ socket }: ReturnType<typeof setup>, values: (string | null)[]) => {
    socket.send(
      "players/snapshot",
      values.map((score, index) => createPlayer(String.fromCodePoint(97 + index), score)),
    );
  };

  describe("when the collection declares no comparison", () => {
    it("orders and filters decimal strings as text", () => {
      const context = start();
      const ordered = context.db.player.orderBy((player) => player.score, "desc");
      const above = context.db.player.where((player) => gt(player.score, "9"));
      ordered.subscribe(() => {});
      above.subscribe(() => {});
      sendScores(context, ["10", "9", "-1"]);

      expect(scores(ordered.getSnapshot().data)).toStrictEqual(["9", "10", "-1"]);
      expect(scores(above.getSnapshot().data)).toStrictEqual([]);
    });
  });

  describe("when the collection declares a comparison for a field", () => {
    it("orders by it in both directions", () => {
      const context = start(numeric);
      const descending = context.db.player.orderBy((player) => player.score, "desc");
      const ascending = context.db.player.orderBy((player) => player.score);
      descending.subscribe(() => {});
      ascending.subscribe(() => {});
      sendScores(context, ["9", "-1", "10", "9.5"]);

      expect(scores(descending.getSnapshot().data)).toStrictEqual(["10", "9.5", "9", "-1"]);
      expect(scores(ascending.getSnapshot().data)).toStrictEqual(["-1", "9", "9.5", "10"]);
    });

    it("moves a row to its new place when its value changes", () => {
      const context = start(numeric);
      const query = context.db.player.orderBy((player) => player.score);
      query.subscribe(() => {});
      sendScores(context, ["9", "10", "100"]);
      expect(query.getSnapshot().data?.map((player) => player.id)).toStrictEqual(["a", "b", "c"]);

      context.socket.send("players/changed", createPlayer("a", "20", "2"));
      expect(query.getSnapshot().data?.map((player) => player.id)).toStrictEqual(["b", "a", "c"]);
    });

    it("filters with gt, gte, lt and lte by it", () => {
      const context = start(numeric);
      const { player } = context.db;
      const queries = {
        gt: player.where((row) => gt(row.score, "9")).orderBy((row) => row.score),
        gte: player.where((row) => gte(row.score, "9")).orderBy((row) => row.score),
        lt: player.where((row) => lt(row.score, "10")).orderBy((row) => row.score),
        lte: player.where((row) => lte(row.score, "10")).orderBy((row) => row.score),
      };
      queries.gt.subscribe(() => {});
      queries.gte.subscribe(() => {});
      queries.lt.subscribe(() => {});
      queries.lte.subscribe(() => {});
      sendScores(context, ["10", "9", "-1", "100"]);

      expect(scores(queries.gt.getSnapshot().data)).toStrictEqual(["10", "100"]);
      expect(scores(queries.gte.getSnapshot().data)).toStrictEqual(["9", "10", "100"]);
      expect(scores(queries.lt.getSnapshot().data)).toStrictEqual(["-1", "9"]);
      expect(scores(queries.lte.getSnapshot().data)).toStrictEqual(["-1", "9", "10"]);
    });

    it("keeps eq and inArray exact, so values that are equal in order stay different values", () => {
      const context = start(numeric);
      const same = context.db.player.where((player) => eq(player.score, "9.0"));
      const listed = context.db.player.where((player) => inArray(player.score, ["9.0", "10"]));
      same.subscribe(() => {});
      listed.subscribe(() => {});
      sendScores(context, ["9", "10"]);

      expect(scores(same.getSnapshot().data)).toStrictEqual([]);
      expect(scores(listed.getSnapshot().data)).toStrictEqual(["10"]);
    });

    it("sorts missing values first and never gives them to the comparison", () => {
      const context = start(numeric);
      const ordered = context.db.player.orderBy((player) => player.score);
      const above = context.db.player.where((player) => gt(player.score, "-5"));
      const below = context.db.player.where((player) => lt(player.score, "5"));
      ordered.subscribe(() => {});
      above.subscribe(() => {});
      below.subscribe(() => {});
      sendScores(context, ["10", null, "-1", null]);

      expect(scores(ordered.getSnapshot().data)).toStrictEqual([null, null, "-1", "10"]);
      expect(scores(above.getSnapshot().data)).toStrictEqual(["10", "-1"]);
      expect(scores(below.getSnapshot().data)).toStrictEqual(["-1"]);
    });

    it("filters the rows the db holds in a local query", () => {
      const context = start(numeric);
      context.db.player.orderBy((player) => player.id).subscribe(() => {});
      sendScores(context, ["10", "9", "-1"]);

      const local = context.db.player.where((player) => gt(player.score, "9")).local();
      expect(scores(local.getSnapshot().data)).toStrictEqual(["10"]);
    });

    it("places a row a sync adds by it in a list the server filtered", async () => {
      const context = start(numeric);
      context.api.get("/players", () => ({ data: [createPlayer("a", "10")] }));
      const query = context.db.ranked.where((player) => gt(player.score, "9")).orderBy((player) => player.score);
      query.subscribe(() => {});
      await vi.waitFor(() => expect(query.getSnapshot().status).toBe("ready"));
      expect(context.api.calls[0].url.searchParams.get("above")).toBe("9");

      context.socket.send("players/changed", createPlayer("b", "100"));
      context.socket.send("players/changed", createPlayer("c", "8"));

      expect(scores(query.getSnapshot().data)).toStrictEqual(["10", "100"]);
    });
  });

  describe("when the version field has a comparison", () => {
    it("accepts a newer version and drops an older one, in the order of the comparison", () => {
      const context = start(numeric);
      const query = context.db.player.findOne("a");
      query.subscribe(() => {});
      context.socket.send("players/snapshot", [createPlayer("a", "1", "9")]);

      // As text "10" sorts before "9", so without the comparison this newer event is dropped
      context.socket.send("players/changed", createPlayer("a", "2", "10"));
      expect(query.getSnapshot().data).toStrictEqual(createPlayer("a", "2", "10"));

      context.socket.send("players/changed", createPlayer("a", "0", "9"));
      expect(query.getSnapshot().data).toStrictEqual(createPlayer("a", "2", "10"));
    });

    it("compares versions as text without it", () => {
      const context = start();
      const query = context.db.player.findOne("a");
      query.subscribe(() => {});
      context.socket.send("players/snapshot", [createPlayer("a", "1", "9")]);

      context.socket.send("players/changed", createPlayer("a", "2", "10"));
      expect(query.getSnapshot().data).toStrictEqual(createPlayer("a", "1", "9"));
    });
  });
});
