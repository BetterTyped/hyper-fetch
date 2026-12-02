import { deleteApp, initializeApp, setLogLevel } from "firebase/app";
import { connectFirestoreEmulator, getFirestore } from "firebase/firestore";

let connections = 0;

/** Opens a connection of its own to the Firestore emulator. `close` ends it. */
export const openFirestoreBrowser = () => {
  connections += 1;
  const app = initializeApp(
    {
      projectId: "demo-test-firestore",
    },
    `${Date.now()}-${connections}`,
  );

  const db = getFirestore(app);
  connectFirestoreEmulator(db, "127.0.0.1", 8080);

  setLogLevel("info");

  return { db, close: () => deleteApp(app) };
};

export const firestoreDbBrowser = openFirestoreBrowser().db;
