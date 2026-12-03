import { FirebaseSocketsAdapter } from "adapter";

describe("FirebaseSocketsAdapter [ Base ]", () => {
  it("should throw for a database that is neither Firestore nor Realtime Database", () => {
    // @ts-expect-error - not a Firebase database
    expect(() => FirebaseSocketsAdapter({})).toThrow(new Error("Unknown database type"));
  });
});
