import type {
  FirestoreAdminOnSnapshotExtra,
  FirestoreOnSnapshotExtra,
  FirestoreStatuses,
  RealtimeAdminOnValueMethodExtra,
  RealtimeDBStatuses,
} from "adapter";
import type { DocumentData } from "firebase-admin/firestore";
import { expectTypeOf } from "vitest";

describe("Listener extra [ Types ]", () => {
  it("should type the status every snapshot carries", () => {
    expectTypeOf<FirestoreAdminOnSnapshotExtra["status"]>().toEqualTypeOf<FirestoreStatuses>();
    expectTypeOf<RealtimeAdminOnValueMethodExtra["status"]>().toEqualTypeOf<RealtimeDBStatuses>();
  });

  it("should type groupedResult as the document data the listener delivers", () => {
    type Grouped = { added: DocumentData[]; modified: DocumentData[]; removed: DocumentData[] } | null;

    expectTypeOf<FirestoreAdminOnSnapshotExtra["groupedResult"]>().toEqualTypeOf<Grouped>();
    expectTypeOf<FirestoreOnSnapshotExtra["groupedResult"]>().toEqualTypeOf<Grouped>();
  });

  it("should give the exported onSnapshot extra the admin listener's shape", () => {
    expectTypeOf<FirestoreOnSnapshotExtra>().toEqualTypeOf<FirestoreAdminOnSnapshotExtra>();
  });
});
