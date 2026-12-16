import { createMcpHandler, McpServer, ResourceTemplate } from "@modelcontextprotocol/server";
import { z } from "zod";

/** Kept in memory for the example. Restarting the dev server brings the first notes back. */
const notes = new Map<string, string>([
  ["welcome", "# Welcome\n\nOpen this app in two tabs and save a note in one of them."],
  ["groceries", "- milk\n- bread\n- coffee"],
]);

const noteSchema = z.object({ slug: z.string(), preview: z.string() });

const createServer = () => {
  // `subscribe` lets clients watch notes with `subscriptions/listen`.
  const server = new McpServer(
    { name: "notes", version: "1.0.0" },
    { capabilities: { resources: { subscribe: true, listChanged: true } } },
  );

  server.registerTool(
    "list_notes",
    {
      description: "List the notes with the first line of each",
      outputSchema: z.object({ notes: z.array(noteSchema) }),
    },
    async () => {
      const output = {
        notes: [...notes].map(([slug, text]) => ({ slug, preview: text.split("\n")[0] ?? "" })),
      };
      return { content: [{ type: "text", text: JSON.stringify(output) }], structuredContent: output };
    },
  );

  server.registerTool(
    "save_note",
    {
      description: "Create or replace a note",
      inputSchema: z.object({ slug: z.string().regex(/^[a-z0-9-]+$/), text: z.string() }),
    },
    async ({ slug, text }) => {
      const isNew = !notes.has(slug);
      notes.set(slug, text);
      // Every client listening to this note, in any tab, gets `notifications/resources/updated`
      handler.notify.resourceUpdated(`notes://${slug}`);
      if (isNew) {
        handler.notify.resourcesChanged();
      }
      return { content: [{ type: "text", text: `Saved ${slug}` }] };
    },
  );

  server.registerResource(
    "note",
    new ResourceTemplate("notes://{slug}", {
      list: async () => ({ resources: [...notes.keys()].map((slug) => ({ uri: `notes://${slug}`, name: slug })) }),
    }),
    { mimeType: "text/markdown" },
    async (uri, { slug }) => ({
      contents: [{ uri: uri.href, mimeType: "text/markdown", text: notes.get(String(slug)) ?? "" }],
    }),
  );

  return server;
};

/** Serves MCP 2026-07-28 over HTTP: one `POST` per call, and `subscriptions/listen` for notifications. */
export const handler = createMcpHandler(createServer, { legacy: "reject" });
