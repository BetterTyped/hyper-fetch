import * as fs from "fs";

const initializeTestEnvironment = async () => {
  process.env.FIREBASE_DATABASE_EMULATOR_HOST = "localhost:9000";
  process.env.FIREBASE_DATABASE_AUTH_EMULATOR_HOST = "localhost:9000";
  // eslint-disable-next-line @typescript-eslint/no-var-requires,global-require
  const admin = require("@firebase/rules-unit-testing");
  return admin.initializeTestEnvironment({
    projectId: "demo-test",
    database: {
      rules: fs.readFileSync("database.rules.json", "utf-8"),
    },
  });
};

const testEnvironment = initializeTestEnvironment();

/** Opens a connection of its own to the Realtime Database emulator, signed in as `user`. */
export const openRealtimeAdmin = async (user: string) => {
  const environment = await testEnvironment;
  return environment.authenticatedContext(user).database();
};

export const realtimeDbAdmin = openRealtimeAdmin("db");
