/**
 * How fetch bodies are read, against the real local server: `response.json()`, `response.text()`, and the stream
 * reader loop the HyperFetch adapter uses to report download progress. Best of five rounds, so noise drops out.
 *
 *   pnpm exec tsx src/profile/body-read.ts
 */
import { startServer } from "../shared/harness";

const server = await startServer();

const readStream = async (response: Response) => {
  const reader = response.body!.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    length += value.length;
  }
  const all = new Uint8Array(length);
  let position = 0;
  for (const chunk of chunks) {
    all.set(chunk, position);
    position += chunk.length;
  }
  return JSON.parse(new TextDecoder().decode(all));
};

const withSignal = async <T>(run: (signal: AbortSignal) => Promise<T>) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  const data = await run(controller.signal);
  clearTimeout(timer);
  return data;
};

const variants: Record<string, (url: string) => Promise<unknown>> = {
  "response.json()": async (url) => (await fetch(url)).json(),
  "response.text() + JSON.parse": async (url) => JSON.parse(await (await fetch(url)).text()),
  "stream reader": async (url) => readStream(await fetch(url)),
  "signal + timer, response.json()": (url) => withSignal(async (signal) => (await fetch(url, { signal })).json()),
  "signal + timer, stream reader": (url) => withSignal(async (signal) => readStream(await fetch(url, { signal }))),
};

const targets = { "one user": `${server.url}/users/1`, "100 users": `${server.url}/users` };
const best: Record<string, number> = {};

for (let round = 0; round < 5; round += 1) {
  for (const [name, read] of Object.entries(variants)) {
    for (const [label, url] of Object.entries(targets)) {
      for (let i = 0; i < 200; i += 1) await read(url);
      const count = 1500;
      const start = performance.now();
      for (let i = 0; i < count; i += 1) await read(url);
      const key = `${label.padEnd(10)} ${name}`;
      best[key] = Math.min(best[key] ?? Infinity, ((performance.now() - start) / count) * 1000);
    }
  }
}

for (const [key, us] of Object.entries(best).sort()) console.log(`${key.padEnd(46)} ${us.toFixed(1)} µs`);
server.stop();
process.exit(0);
