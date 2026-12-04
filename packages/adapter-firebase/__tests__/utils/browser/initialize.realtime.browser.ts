import { deleteApp, initializeApp, setLogLevel } from "firebase/app";
import { connectDatabaseEmulator, getDatabase } from "firebase/database";

let connections = 0;

/** Opens a connection of its own to the Realtime Database emulator. `close` ends it. */
export const openRealtimeBrowser = () => {
  connections += 1;
  const app = initializeApp(
    {
      projectId: "demo-test",
    },
    `${Date.now()}-${connections}`,
  );

  const db = getDatabase(app);
  connectDatabaseEmulator(db, "127.0.0.1", 9000);

  setLogLevel("debug");

  return { db, close: () => deleteApp(app) };
};

export const realtimeDBBrowser = openRealtimeBrowser().db;
