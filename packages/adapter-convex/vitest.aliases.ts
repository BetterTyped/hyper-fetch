import path from "path";

/** The packages the specs read from source, so they run without a build */
export const sourceAliases = {
  "@hyper-fetch/core": path.resolve(__dirname, "../core/src/index.ts"),
  "@hyper-fetch/db": path.resolve(__dirname, "../db/src/index.ts"),
  "@hyper-fetch/sockets": path.resolve(__dirname, "../sockets/src/index.ts"),
};
