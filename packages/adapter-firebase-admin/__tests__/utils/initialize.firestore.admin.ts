import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

let connections = 0;

/** Opens a connection of its own to the Firestore emulator. `close` ends it. */
export const openFirestoreAdmin = () => {
  connections += 1;
  process.env.FIRESTORE_EMULATOR_HOST = "localhost:8080";
  const app = initializeApp(
    {
      projectId: "demo-test-firestore",
    },
    `${Date.now()}-${connections}`,
  );

  return { db: getFirestore(app), close: () => deleteApp(app) };
};

export const firestoreDbAdmin = openFirestoreAdmin().db;
