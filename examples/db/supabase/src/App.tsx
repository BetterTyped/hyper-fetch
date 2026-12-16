import { eq } from "@hyper-fetch/db";
import { useLiveQuery } from "@hyper-fetch/react";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";

import { db, onTaskChange, type Task } from "./db";

type Project = Task["project"];

/**
 * Each project is its own query. PostgREST loads its rows, and Realtime keeps them live: a change made in another tab,
 * or by another user, shows here without a refetch.
 */
const queryFor = (project: Project) =>
  db.task.where((task) => eq(task.project, project)).orderBy((task) => task.id, "asc");

export const App = () => {
  const [project, setProject] = useState<Project>("web");
  const [changes, setChanges] = useState<string[]>([]);

  // The changes Realtime sends, as the collection hears them
  useEffect(
    () =>
      onTaskChange.listen(({ data }) => {
        const row = data.eventType === "DELETE" ? data.old : data.new;
        const line = `${data.eventType} ${JSON.stringify(row)}`;
        setChanges((lines) => [line, ...lines].slice(0, 8));
      }),
    [],
  );

  const { data, status } = useLiveQuery(queryFor(project));

  const handleAdd = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const title = String(new FormData(form).get("title") ?? "").trim();
    if (!title) return;
    form.reset();
    // No id: the row shows at once with a temporary key, then takes the id Postgres generated
    await db.task.insert({ title, project, done: false });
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
        <h1>Live tasks on Supabase</h1>
        <p>Open this page in a second tab. A change in one tab shows in the other, through Realtime.</p>
      </hgroup>

      <div className="toolbar">
        <div role="group">
          {(["web", "mobile"] as const).map((value) => (
            <button key={value} className={project === value ? "" : "outline"} onClick={() => setProject(value)}>
              {value}
            </button>
          ))}
        </div>
      </div>

      <form className="add" onSubmit={handleAdd}>
        <input name="title" placeholder={`New ${project} task`} aria-label="New task" />
        <button type="submit">Add</button>
      </form>

      {status === "loading" && <p aria-busy="true">Loading tasks...</p>}
      {status === "error" && <p>Could not load the tasks.</p>}

      <ul className="todos">
        {data?.map((task) => (
          <li key={task.id}>
            <label>
              <input type="checkbox" checked={task.done} onChange={() => toggle(task)} />
              <span className={task.done ? "done" : ""}>{task.title}</span>
            </label>
            <button className="secondary outline" aria-label={`Delete ${task.title}`} onClick={() => remove(task)}>
              ✕
            </button>
          </li>
        ))}
      </ul>
      {status === "ready" && data?.length === 0 && <p className="muted">No tasks here.</p>}

      <article>
        <header>Changes from Realtime</header>
        <ul className="log">
          {changes.map((line, index) => (
            <li key={`${changes.length - index}`}>
              <code>{line}</code>
            </li>
          ))}
        </ul>
      </article>
    </main>
  );
};
