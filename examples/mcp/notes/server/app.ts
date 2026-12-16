import { Hono } from "hono";

import { handler } from "./mcp";

// The MCP handler takes a standard `Request`, so any server that speaks the Fetch API can host it.
const app = new Hono().all("/mcp", (c) => handler.fetch(c.req.raw));

// `@hono/vite-dev-server` serves the default export inside the Vite dev server.
export default app;
