import { eq } from "@hyper-fetch/db";
import { useLiveQuery } from "@hyper-fetch/react";
import { useState } from "react";
import type { FormEvent } from "react";

import { convexUrl, db, type Message } from "./db";

const channels = ["general", "random", "help"];
const author = `guest-${Math.floor(Math.random() * 1000)}`;

/** Shown until `npx convex dev` has written the deployment URL to `.env.local` */
const Setup = () => (
  <main className="container narrow">
    <hgroup>
      <h1>Convex chat</h1>
      <p>This example needs a Convex deployment.</p>
    </hgroup>
    <ol>
      <li>
        Run <code>npx convex dev</code> in this folder. It deploys <code>convex/</code> and writes{" "}
        <code>VITE_CONVEX_URL</code> to <code>.env.local</code>.
      </li>
      <li>
        Run <code>npm run dev</code> again.
      </li>
    </ol>
  </main>
);

export const App = () => {
  const [channel, setChannel] = useState(channels[0]);
  const [log, setLog] = useState<string[]>([]);
  const addLog = (line: string) => setLog((lines) => [line, ...lines].slice(0, 5));

  // Each channel is its own query, and so its own live subscription to `messages.list`
  const { data, status } = useLiveQuery(db.message.where((message) => eq(message.channel, channel)));

  // Writes resolve with the result and never throw. On failure the db has already reverted the change.
  const report = async (label: string, write: Promise<{ success: boolean }>) => {
    const { success } = await write;
    addLog(success ? `${label}: saved` : `${label}: failed, reverted`);
  };

  const handleSend = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const body = String(new FormData(form).get("body") ?? "").trim();
    if (!body) return;
    form.reset();
    report(`Send "${body}"`, db.message.insert({ channel, author, body, likes: 0 }));
  };

  // Every row the db holds has a key: Convex's, or a temporary one while its insert is in flight
  const like = (message: Message) =>
    report(`Like "${message.body}"`, db.message.update(message._id!, { likes: message.likes + 1 }));

  const remove = (message: Message) => report(`Delete "${message.body}"`, db.message.delete(message._id!));

  if (!convexUrl) return <Setup />;

  return (
    <main className="container narrow">
      <hgroup>
        <h1>Convex chat</h1>
        <p>
          Open this page in two windows. A message shows at once here, and in the other window when Convex pushes it.
        </p>
      </hgroup>

      <div className="toolbar">
        <div role="group">
          {channels.map((name) => (
            <button key={name} className={name === channel ? undefined : "outline"} onClick={() => setChannel(name)}>
              #{name}
            </button>
          ))}
        </div>
        <span className="badge">{status}</span>
      </div>

      <ul className="messages">
        {data?.map((message) => (
          <li key={db.message.renderKey(message._id!)}>
            <span>
              <strong>{message.author}</strong> {message.body}
            </span>
            <span className="actions">
              <button className="outline" onClick={() => like(message)}>
                {message.likes} ♥
              </button>
              <button className="outline secondary" onClick={() => remove(message)}>
                Delete
              </button>
            </span>
          </li>
        ))}
      </ul>

      <form className="add" onSubmit={handleSend}>
        <input name="body" placeholder={`Message #${channel} as ${author}`} aria-label="New message" />
        <button type="submit">Send</button>
      </form>

      <ul className="log muted">
        {log.map((line, index) => (
          <li key={index}>{line}</li>
        ))}
      </ul>
    </main>
  );
};
