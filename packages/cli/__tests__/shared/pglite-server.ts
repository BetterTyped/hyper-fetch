import { PGlite } from "@electric-sql/pglite";
import * as net from "node:net";
import type { AddressInfo } from "node:net";

/** The code of the request a client sends before the startup message to ask for SSL */
const sslRequest = 80_877_103;
/** The first byte of the message a client sends before it disconnects */
const terminate = 0x58;

/**
 * A real Postgres, compiled to WebAssembly and run in the spec's process, behind a TCP server that speaks the wire
 * protocol, so the `postgres` driver connects to it as to any database. Connections take turns on the one session.
 */
export const startPglite = async () => {
  const db = await PGlite.create();
  let queue = Promise.resolve();

  const server = net.createServer((socket) => {
    let buffer = new Uint8Array(0);
    let started = false;

    const readInt32 = (offset: number) => new DataView(buffer.buffer, buffer.byteOffset).getInt32(offset);

    const nextMessage = () => {
      // The startup message has no type byte, every later one starts with it
      const header = started ? 5 : 4;
      if (buffer.length < header) {
        return null;
      }
      const length = started ? 1 + readInt32(1) : readInt32(0);
      if (buffer.length < length) {
        return null;
      }
      const message = buffer.slice(0, length);
      buffer = buffer.slice(length);
      return message;
    };

    socket.on("data", (chunk: Uint8Array) => {
      const joined = new Uint8Array(buffer.length + chunk.length);
      joined.set(buffer);
      joined.set(chunk, buffer.length);
      buffer = joined;
      let message = nextMessage();
      while (message) {
        const request = message;
        if (!started && new DataView(request.buffer).getInt32(4) === sslRequest) {
          socket.write("N");
        } else if (request[0] === terminate && started) {
          socket.end();
        } else {
          started = true;
          queue = queue.then(async () => {
            const response = await db.execProtocolRaw(request);
            if (!socket.destroyed) {
              socket.write(response);
            }
          });
        }
        message = nextMessage();
      }
    });
    socket.on("error", () => {});
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;

  return {
    url: `postgres://postgres:postgres@127.0.0.1:${port}/postgres`,
    db,
    close: async () => {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
      await db.close();
    },
  };
};
