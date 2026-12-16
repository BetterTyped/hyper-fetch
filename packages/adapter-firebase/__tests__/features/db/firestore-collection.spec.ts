/**
 * @vitest-environment node
 */
import { Client } from "@hyper-fetch/core";
import { and, createDb, eq, gt, rowType } from "@hyper-fetch/db";
import type { DbErrorEvent } from "@hyper-fetch/db";
import { Socket } from "@hyper-fetch/sockets";
import { deleteDoc, doc, getDoc, setDoc, updateDoc } from "firebase/firestore";
import waitForExpect from "wait-for-expect";
import { z } from "zod";

import { FirebaseAdapter, FirebaseSocketsAdapter } from "../../../src/adapter";
import { firestoreCollection } from "../../../src/db";
import { firestoreDbBrowser, openFirestoreBrowser } from "../../utils/browser/initialize.firestore.browser";

/**
 * The Firestore emulator corrupts a connection's listen stream when the connection adds a listener while the emulator
 * is still reporting a write to it. The collection adds one whenever a document leaves a query, and a write made on
 * the same connection shows that before the server has the write. So:
 *
 * - Writes from outside the db go through a second connection, as another client's would. A listener hears of them
 *   only once the emulator has reported them in full.
 * - Every test gets a connection and a collection of its own, so a write that a test makes through the db cannot break
 *   the stream the next test reads from.
 */
const writer = firestoreDbBrowser;

let collections = 0;

const PostSchema = z.object({ id: z.string(), teamId: z.number(), title: z.string().min(1), likes: z.number() });

const seed = async (path: string) => {
  await setDoc(doc(writer, path, "1"), { teamId: 1, title: "One", likes: 1 });
  await setDoc(doc(writer, path, "2"), { teamId: 1, title: "Two", likes: 2 });
  await setDoc(doc(writer, path, "9"), { teamId: 2, title: "Nine", likes: 9 });
};

const setup = async () => {
  collections += 1;
  const path = `db-posts-${Date.now()}-${collections}`;
  await seed(path);
  const { db: firestore, close } = openFirestoreBrowser();
  const client = new Client({ url: "" }).setAdapter(FirebaseAdapter(firestore));
  const socket = new Socket({ url: "", adapter: FirebaseSocketsAdapter(firestore) });
  const Post = firestoreCollection(PostSchema, { client, socket, path, key: "id" });
  const db = createDb({ post: Post });
  const errors: DbErrorEvent[] = [];
  db.onError((event) => errors.push(event));
  return { db, errors, path, close };
};

/** Reads a document as the server has it, on a connection that holds no pending write and no listener */
const readFromServer = async (path: string, id: string) => {
  const { db: firestore, close } = openFirestoreBrowser();
  const snapshot = await getDoc(doc(firestore, path, id));
  await close();
  return snapshot.data();
};

const ids = (state: { data?: { id: string }[] }) => state.data?.map((post) => post.id);

describe("Firestore [ @hyper-fetch/db collection ]", () => {
  let context: Awaited<ReturnType<typeof setup>>;

  beforeEach(async () => {
    context = await setup();
  });

  afterEach(async () => {
    context.db.destroy();
    await context.close();
  });

  it("sends conditions and orders as Firestore constraints and stays live", async () => {
    const { db, path } = context;
    const query = db.post
      .where((post) => and(eq(post.teamId, 1), gt(post.likes, 0)))
      .orderBy((post) => post.likes, "desc");
    expect(query.explain()).toMatchObject({ kind: "list", loader: 0, local: [] });
    const unsubscribe = query.subscribe(() => {});
    await waitForExpect(() => expect(query.getSnapshot().status).toBe("ready"));
    expect(ids(query.getSnapshot())).toStrictEqual(["2", "1"]);
    await waitForExpect(() => expect(query.getSnapshot().stale).toBe(false));

    await setDoc(doc(writer, path, "3"), { teamId: 1, title: "Three", likes: 3 });
    await waitForExpect(() => expect(ids(query.getSnapshot())).toStrictEqual(["3", "2", "1"]));

    await updateDoc(doc(writer, path, "1"), { title: "Renamed" });
    await waitForExpect(() => expect(query.getSnapshot().data?.[2].title).toBe("Renamed"));

    await updateDoc(doc(writer, path, "2"), { teamId: 2 });
    await waitForExpect(() => expect(ids(query.getSnapshot())).toStrictEqual(["3", "1"]));

    await deleteDoc(doc(writer, path, "1"));
    await waitForExpect(() => expect(ids(query.getSnapshot())).toStrictEqual(["3"]));
    unsubscribe();
  });

  it("writes through Firestore and shows the change from its snapshot", async () => {
    const { db, path } = context;
    const query = db.post.where((post) => eq(post.teamId, 1));
    const unsubscribe = query.subscribe(() => {});
    await waitForExpect(() => expect(query.getSnapshot().status).toBe("ready"));

    expect(await db.post.insert({ id: "5", teamId: 1, title: "Five", likes: 5 })).toMatchObject({ success: true });
    await waitForExpect(() => expect(ids(query.getSnapshot())).toContain("5"));
    expect(await readFromServer(path, "5")).toStrictEqual({
      teamId: 1,
      title: "Five",
      likes: 5,
    });

    expect(await db.post.update("5", { title: "Five again" })).toMatchObject({ success: true });
    await waitForExpect(() =>
      expect(query.getSnapshot().data?.find((post) => post.id === "5")?.title).toBe("Five again"),
    );

    expect(await db.post.delete("5")).toMatchObject({ success: true });
    await waitForExpect(() => expect(ids(query.getSnapshot())).not.toContain("5"));
    unsubscribe();
  });

  it("reads documents by key and an empty query", async () => {
    const { db, path } = context;
    const one = db.post.findOne("9");
    const missing = db.post.findOne("404");
    const empty = db.post.where((post) => eq(post.teamId, 7));
    const unsubscribes = [one.subscribe(() => {}), missing.subscribe(() => {}), empty.subscribe(() => {})];
    await waitForExpect(() =>
      expect(one.getSnapshot().data).toStrictEqual({ id: "9", teamId: 2, title: "Nine", likes: 9 }),
    );
    await waitForExpect(() => expect(missing.getSnapshot()).toMatchObject({ status: "ready", data: undefined }));
    await waitForExpect(() => expect(empty.getSnapshot()).toMatchObject({ status: "ready", data: [] }));
    expect(one.explain().syncs).toStrictEqual([{ type: "changes", topic: `${path}/9` }]);

    await updateDoc(doc(writer, path, "9"), { title: "Nine live" });
    await waitForExpect(() => expect(one.getSnapshot().data?.title).toBe("Nine live"));
    await deleteDoc(doc(writer, path, "9"));
    await waitForExpect(() => expect(one.getSnapshot().data).toBeUndefined());
    unsubscribes.forEach((unsubscribe) => unsubscribe());
  });

  it("validates documents from Firestore against the schema", async () => {
    const { db, errors, path } = context;
    await setDoc(doc(writer, path, "6"), { teamId: 1, title: "", likes: 6 });
    const query = db.post.where((post) => eq(post.teamId, 1));
    const unsubscribe = query.subscribe(() => {});
    await waitForExpect(() => expect(query.getSnapshot().status).toBe("ready"));
    expect(ids(query.getSnapshot())).not.toContain("6");
    expect(errors.some((event) => event.type === "validation")).toBe(true);
    unsubscribe();
  });

  it("does not validate documents from Firestore with rowType", async () => {
    const { path } = context;
    const { db: firestore, close } = openFirestoreBrowser();
    const client = new Client({ url: "" }).setAdapter(FirebaseAdapter(firestore));
    const socket = new Socket({ url: "", adapter: FirebaseSocketsAdapter(firestore) });
    const db = createDb({
      post: firestoreCollection(rowType<z.output<typeof PostSchema>>(), { client, socket, path, key: "id" }),
    });
    const errors: DbErrorEvent[] = [];
    db.onError((event) => errors.push(event));
    // The schema refuses an empty title and a string of likes, and the row type cannot see either
    await setDoc(doc(writer, path, "6"), { teamId: 1, title: "", likes: "six" });

    const query = db.post.where((post) => eq(post.teamId, 1));
    const unsubscribe = query.subscribe(() => {});
    await waitForExpect(() => expect(query.getSnapshot().status).toBe("ready"));
    expect(query.getSnapshot().data?.find((post) => post.id === "6")).toStrictEqual({
      id: "6",
      teamId: 1,
      title: "",
      likes: "six",
    });
    expect(errors).toStrictEqual([]);
    unsubscribe();
    db.destroy();
    await close();
  });
});
