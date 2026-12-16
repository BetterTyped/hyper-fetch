import { eq } from "@hyper-fetch/db";
import { useLiveQuery } from "@hyper-fetch/react";
import { type FormEvent, useEffect, useState } from "react";

import { db, TRAILBASE_URL, type Todo } from "./db";
import {
  anotherClient,
  dropNextEvent,
  getServerLog,
  onServerLog,
} from "./server";

const tabs = [
  { id: "open", label: "Open", done: 0 },
  { id: "done", label: "Done", done: 1 },
] as const;

/** Each tab is its own query, sent to TrailBase as a filter. Queries are compared by structure. */
const queryFor = (done: number) =>
  db.todo
    .where((todo) => eq(todo.done, done))
    .orderBy((todo) => todo.created, "desc");

export const App = () => {
  const [tab, setTab] = useState<(typeof tabs)[number]>(tabs[0]);
  const [title, setTitle] = useState("");
  const [log, setLog] = useState(getServerLog);

  // `stale` turns on when events may be missing, and off once the reload after the reconnect is back
  const { data, status, stale } = useLiveQuery(queryFor(tab.done));

  useEffect(() => {
    // The subscription may open before this effect runs, so read the whole log each time
    setLog(getServerLog());
    return onServerLog(() => setLog(getServerLog()));
  }, []);

  const add = async (event: FormEvent) => {
    event.preventDefault();
    setTitle("");
    // Shows at once, and takes the id TrailBase assigns when its change event arrives
    await db.todo.insert({ title, done: 0, created: Date.now() });
  };

  const toggle = (todo: Todo) =>
    db.todo.update(todo.id!, { done: todo.done ? 0 : 1 });

  return (
    <main className="container narrow">
      <hgroup>
        <h1>TrailBase todos</h1>
        <p>
          {TRAILBASE_URL
            ? `Live on ${TRAILBASE_URL}`
            : "Live on a TrailBase record API in the browser"}
        </p>
      </hgroup>

      <div className="toolbar">
        <div role="group">
          {tabs.map((item) => (
            <button
              key={item.id}
              className={item.id === tab.id ? "" : "outline"}
              onClick={() => setTab(item)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <span className={stale ? "badge stale" : "badge live"}>
          {stale ? "Reloading..." : "Live"}
        </span>
      </div>

      <form onSubmit={add} role="group">
        <input
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="What needs doing?"
        />
        <button type="submit" disabled={!title}>
          Add
        </button>
      </form>

      {status === "loading" && <p aria-busy="true">Loading todos...</p>}
      <ul className="todos">
        {data?.map((todo) => (
          <li key={todo.id ?? todo.title}>
            <label>
              <input
                type="checkbox"
                checked={todo.done === 1}
                onChange={() => toggle(todo)}
                disabled={!todo.id}
              />
              {todo.title}
            </label>
            <button
              className="outline secondary"
              onClick={() => db.todo.delete(todo.id!)}
              disabled={!todo.id}
            >
              Delete
            </button>
          </li>
        ))}
      </ul>
      {status === "ready" && data?.length === 0 && (
        <p className="muted">Nothing here.</p>
      )}

      {!TRAILBASE_URL && (
        <article>
          <header>Another client</header>
          <p className="muted">
            Changes this page did not make. They arrive over the subscription,
            with no request from this page.
          </p>
          <div className="actions">
            <button onClick={anotherClient.add}>Add a todo</button>
            <button
              className="secondary"
              onClick={anotherClient.completeFirstOpen}
            >
              Complete the first open todo
            </button>
            <button className="contrast" onClick={dropNextEvent}>
              Lose the next event
            </button>
          </div>
        </article>
      )}

      {!TRAILBASE_URL && (
        <article>
          <header>What TrailBase receives</header>
          {log.length === 0 && (
            <small className="muted">Switch tabs or write a todo.</small>
          )}
          <ul className="log">
            {log.map((line, index) => (
              <li key={`${index}-${line}`}>{line}</li>
            ))}
          </ul>
        </article>
      )}
    </main>
  );
};
