import { useFetch, useListener, useSubmit } from "@hyper-fetch/react";
import { type FormEvent, useState } from "react";

import { api, client, getErrorMessage, onNoteUpdated, onNotesChanged } from "./api";

const Note = ({ slug }: { slug: string }) => {
  const read = api.resources.note.$read.setParams({ slug });
  const { data, loading, error } = useFetch(read);
  const [draft, setDraft] = useState<string | null>(null);
  const { submit, submitting, error: saveError, onSubmitSuccess } = useSubmit(api.tools.saveNote.$mutation);

  // The server sends `resources/updated` for this URI after every save, from this tab or another one.
  // Invalidating refetches the note, and the list for its preview.
  const { onEvent } = useListener(onNoteUpdated.setPayload({ uri: `notes://${slug}` }));
  onEvent(() => client.cache.invalidate([read, api.tools.listNotes.$query]));

  onSubmitSuccess(() => setDraft(null));

  const content = data?.[0];
  const text = content && "text" in content ? content.text : "";

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    submit({ payload: { slug, text: draft ?? text } });
  };

  if (error) return <p className="error">Could not read the note: {getErrorMessage(error)}</p>;
  if (loading && !data) return <p aria-busy="true">Reading notes://{slug}...</p>;

  return (
    <form onSubmit={handleSubmit}>
      <div className="toolbar">
        <code>notes://{slug}</code>
        <button type="submit" aria-busy={submitting} disabled={submitting || draft === null}>
          Save
        </button>
      </div>
      <textarea rows={10} value={draft ?? text} onChange={(event) => setDraft(event.target.value)} />
      {draft !== null && draft !== text && <small className="muted">Unsaved. The saved text is shown on save.</small>}
      {saveError && <small className="error">{getErrorMessage(saveError)}</small>}
    </form>
  );
};

export const App = () => {
  const [selected, setSelected] = useState("welcome");
  const [newSlug, setNewSlug] = useState("");

  const { data, error, refetch } = useFetch(api.tools.listNotes.$query);
  const { submit, submitting } = useSubmit(api.tools.saveNote.$mutation);

  // A new note in another tab changes the list of resources
  const { onEvent } = useListener(onNotesChanged);
  onEvent(() => refetch());

  const handleCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const { error: createError } = await submit({ payload: { slug: newSlug, text: `# ${newSlug}` } });
    if (!createError) {
      setSelected(newSlug);
      setNewSlug("");
    }
  };

  return (
    <main className="container">
      <hgroup>
        <h1>MCP notes</h1>
        <p>A local MCP server with tools and resources, called from React through HyperFetch. Open it in two tabs.</p>
      </hgroup>
      <div className="grid-2">
        <aside>
          {error && <p className="error">Could not list notes: {getErrorMessage(error)}</p>}
          <ul className="list">
            {data?.notes.map((note) => (
              <li key={note.slug}>
                <button
                  type="button"
                  className={note.slug === selected ? "" : "outline secondary"}
                  onClick={() => setSelected(note.slug)}
                >
                  <strong>{note.slug}</strong>
                  <br />
                  <small>{note.preview}</small>
                </button>
              </li>
            ))}
          </ul>
          <form onSubmit={handleCreate}>
            <fieldset role="group">
              <input
                value={newSlug}
                onChange={(event) => setNewSlug(event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-"))}
                placeholder="new-note"
                required
              />
              <button type="submit" aria-busy={submitting} disabled={submitting}>
                Add
              </button>
            </fieldset>
          </form>
        </aside>
        <Note key={selected} slug={selected} />
      </div>
    </main>
  );
};
