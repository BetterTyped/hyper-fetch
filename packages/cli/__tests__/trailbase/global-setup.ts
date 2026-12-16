import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { TestProject } from "vitest/node";

/** The TrailBase release the specs run against, the one the TrailBase adapter specs use */
const image = "trailbase/trailbase:0.37.7";
const port = Number(process.env.TRAILBASE_PORT ?? 4124);
const container = `hyper-fetch-cli-trailbase-specs-${port}`;

declare module "vitest" {
  export interface ProvidedContext {
    trailbaseUrl: string;
  }
}

const waitForServer = async (url: string) => {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- polls until the server answers
      const response = await fetch(`${url}/api/healthcheck`);
      if (response.ok) {
        return;
      }
    } catch {
      // Not listening yet
    }
    // oxlint-disable-next-line no-await-in-loop -- polls until the server answers
    await new Promise((resolve) => {
      setTimeout(resolve, 250);
    });
  }
  throw new Error(`TrailBase did not start at ${url}. Logs:\n${execFileSync("docker", ["logs", container])}`);
};

let depot: string | undefined;

/** Starts TrailBase in Docker on a fresh copy of the depot, so every run begins with empty tables */
export async function setup(project: TestProject) {
  depot = fs.mkdtempSync(path.join(os.tmpdir(), "trailbase-depot-"));
  fs.cpSync(path.join(__dirname, "traildepot"), depot, { recursive: true });
  // The image drops root, so the server's user has to be able to write the depot
  const allowEveryone = (entry: string) => {
    fs.chmodSync(entry, 0o777);
    if (fs.statSync(entry).isDirectory()) {
      fs.readdirSync(entry).forEach((child) => allowEveryone(path.join(entry, child)));
    }
  };
  allowEveryone(depot);

  execFileSync("docker", ["rm", "--force", container], { stdio: "ignore" });
  execFileSync(
    "docker",
    [
      "run",
      "--detach",
      "--name",
      container,
      "--publish",
      `${port}:4000`,
      "--volume",
      `${depot}:/app/traildepot`,
      image,
    ],
    { stdio: "ignore" },
  );

  const url = `http://localhost:${port}`;
  await waitForServer(url);
  project.provide("trailbaseUrl", url);
}

export function teardown() {
  execFileSync("docker", ["rm", "--force", container], { stdio: "ignore" });
  if (depot) {
    fs.rmSync(depot, { recursive: true, force: true });
  }
}
