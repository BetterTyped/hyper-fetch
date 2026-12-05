/**
 * A minimal tsserver client: the same server VS Code runs for TypeScript files. Used to time what a developer feels in
 * the editor (autocomplete, hover, red squiggles) instead of what `tsc` reports.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { join } from "node:path";

import { root } from "../../shared/harness";

type Pending = { resolve: (body: unknown) => void; reject: (error: Error) => void };

export class TsServer {
  private process: ChildProcess;
  private seq = 0;
  private pending = new Map<number, Pending>();
  private buffer = Buffer.alloc(0);

  constructor() {
    const tsserver = join(root, "node_modules/typescript/lib/tsserver.js");
    this.process = spawn(
      process.execPath,
      ["--max-old-space-size=8192", tsserver, "--disableAutomaticTypingAcquisition", "--suppressDiagnosticEvents"],
      {
        stdio: ["pipe", "pipe", "inherit"],
      },
    );
    this.process.stdout!.on("data", (chunk: Buffer) => this.read(chunk));
  }

  private read(chunk: Buffer) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    for (;;) {
      const headerEnd = this.buffer.indexOf("\r\n\r\n");
      if (headerEnd < 0) return;
      const length = Number(
        this.buffer
          .subarray(0, headerEnd)
          .toString()
          .match(/Content-Length: (\d+)/)?.[1],
      );
      const start = headerEnd + 4;
      if (this.buffer.length < start + length) return;
      const message = JSON.parse(this.buffer.subarray(start, start + length).toString());
      this.buffer = this.buffer.subarray(start + length);
      if (message.type === "response") {
        const pending = this.pending.get(message.request_seq);
        if (!pending) continue;
        this.pending.delete(message.request_seq);
        if (message.success) pending.resolve(message.body);
        else pending.reject(new Error(`${message.command}: ${message.message}`));
      }
    }
  }

  /** Sends a request and resolves with the response body */
  request<T = unknown>(command: string, args: unknown): Promise<T> {
    this.seq += 1;
    const seq = this.seq;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(seq, { resolve: resolve as (body: unknown) => void, reject });
      this.process.stdin!.write(`${JSON.stringify({ seq, type: "request", command, arguments: args })}\n`);
    });
  }

  /** Sends a command that has no response (open, change) */
  notify(command: string, args: unknown) {
    this.seq += 1;
    this.process.stdin!.write(`${JSON.stringify({ seq: this.seq, type: "request", command, arguments: args })}\n`);
  }

  /** Times a request in milliseconds */
  async time(command: string, args: unknown) {
    const start = performance.now();
    const body = await this.request(command, args);
    return { ms: performance.now() - start, body };
  }

  close() {
    this.process.kill();
  }
}
