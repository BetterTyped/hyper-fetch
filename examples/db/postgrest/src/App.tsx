import { eq } from "@hyper-fetch/db";
import { useLiveQuery } from "@hyper-fetch/react";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";

import { db, type Task } from "./db";
import { onRequestSent } from "./server";

type Filter = "all" | "open" | "done";
type Sort = "priority" | "newest";

/**
 * Each filter and order is its own query. The loader sends them to PostgREST, so each tab loads only its rows, and a
 * write updates every query that holds the row at once.
 */
const queryFor = (filter: Filter, sort: Sort) => {
  const sorted =
    sort === "priority"
      ? db.task.orderBy((task) => task.priority, "asc").orderBy((task) => task.id, "asc")
      : db.task.orderBy((task) => task.id, "desc");
  if (filter === "all") return sorted;
  return sorted.where((task) => eq(task.done, filter === "done"));
};

const priorities = { 1: "High", 2: "Normal", 3: "Low" } as const;

export const App = () => {
  const [filter, setFilter] = useState<Filter>("open");
  const [sort, setSort] = useState<Sort>("priority");
  const [requests, setRequests] = useState<string[]>([]);
  const [message, setMessage] = useState("");

  useEffect(() => onRequestSent((line) => setRequests((lines) => [line, ...lines].slice(0, 8))), []);

  const { data, status } = useLiveQuery(queryFor(filter, sort));

  const handleAdd = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const title = String(values.get("title") ?? "").trim();
    if (!title) return;
    form.reset();
    // No id: the row shows at once with a temporary key, then takes the id Postgres generated
    const { success, error } = await db.task.insert({ title, done: false, priority: Number(values.get("priority")) });
    setMessage(success ? `Added "${title}"` : `"${title}" was rolled back: ${errorMessage(error)}`);
  };

  const toggle = (task: Task) => {
    if (task.id !== undefined) db.task.update(task.id, { done: !task.done });
  };

  const remove = (task: Task) => {
    if (task.id !== undefined) db.task.delete(task.id);
  };

  return (
    <main className="container narrow">
      <hgroup>
        <h1>Tasks on Postgres</h1>
        <p>Filters and orders run on PostgREST. Writes show at once and take the row the database stored.</p>
      </hgroup>

      <form className="add" onSubmit={handleAdd}>
        <input name="title" placeholder="New task" aria-label="New task" />
        <select name="priority" aria-label="Priority" defaultValue="2">
          {Object.entries(priorities).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <button type="submit">Add</button>
      </form>
      {message && <small className="muted">{message}</small>}

      <div className="toolbar">
        <div role="group">
          {(["open", "done", "all"] as const).map((value) => (
            <button key={value} className={filter === value ? "" : "outline"} onClick={() => setFilter(value)}>
              {value}
            </button>
          ))}
        </div>
        <select aria-label="Order" value={sort} onChange={(event) => setSort(event.target.value as Sort)}>
          <option value="priority">By priority</option>
          <option value="newest">Newest first</option>
        </select>
      </div>

      {status === "loading" && <p aria-busy="true">Loading tasks...</p>}
      {status === "error" && <p>Could not load the tasks.</p>}

      <ul className="todos">
        {data?.map((task) => (
          <li key={task.id}>
            <label>
              <input type="checkbox" checked={task.done} onChange={() => toggle(task)} />
              <span className={task.done ? "done" : ""}>{task.title}</span>
              <small className="muted"> {priorities[task.priority as keyof typeof priorities]}</small>
            </label>
            <button className="secondary outline" aria-label={`Delete ${task.title}`} onClick={() => remove(task)}>
              ✕
            </button>
          </li>
        ))}
      </ul>
      {status === "ready" && data?.length === 0 && <p className="muted">No tasks here.</p>}

      <article>
        <header>Requests sent to PostgREST</header>
        <ul className="log">
          {requests.map((line, index) => (
            <li key={`${requests.length - index}`}>
              <code>{line}</code>
            </li>
          ))}
        </ul>
      </article>
    </main>
  );
};

const errorMessage = (error: unknown) =>
  error && typeof error === "object" && "message" in error ? String(error.message) : "the server refused it";
