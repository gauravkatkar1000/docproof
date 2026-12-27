"use client"; // the first screen: pick a project or make one

import { FormEvent, useState } from "react";
import { apiFetch } from "./admin";
import { saveProjectKey } from "./keys";
import { Collection, errorFrom } from "./types";

type Props = {
  projects: Collection[] | null;
  onCreated: (id: number) => Promise<void>;
};

const card = "flex h-full flex-col gap-1 rounded-xl border border-line bg-surface p-4 hover:border-accent";

export default function Projects({ projects, onCreated }: Props) {
  const [name, setName] = useState("");
  const [error, setError] = useState("");

  async function create(event: FormEvent) {
    event.preventDefault();
    setError("");
    try {
      const response = await apiFetch("/api/collections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (!response.ok) return setError(await errorFrom(response));
      const created: Collection & { key?: string | null } = await response.json();
      if (created.key) saveProjectKey(created.id, created.key);
      setName("");
      await onCreated(created.id);
    } catch {
      setError("Could not create the project. Is the server running?");
    }
  }

  return (
    <section className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-10">
      <div>
        <h2 className="text-2xl font-semibold">Choose a project</h2>
        <p className="mt-1 text-sm text-muted">Each project answers only from its own documents.</p>
      </div>

      {projects === null ? (
        <p className="text-sm text-muted">Loading...</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {projects.map((p) => (
            <li key={p.id}>
              <a href={`#project/${p.id}`} className={card}>
                <span className="font-medium">{p.name}</span>
                <span className="text-sm text-muted">
                  {p.documents} document{p.documents === 1 ? "" : "s"}
                </span>
              </a>
            </li>
          ))}
          <li>
            <a href="#general" className={card}>
              <span className="font-medium">General chat</span>
              <span className="text-sm text-muted">No documents</span>
            </a>
          </li>
        </ul>
      )}

      <form onSubmit={create} className="flex gap-2">
        <input
          aria-label="New project name"
          value={name}
          maxLength={60}
          onChange={(event) => setName(event.target.value)}
          placeholder="New project name"
          className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 py-2 text-sm"
        />
        <button disabled={!name.trim()} className="rounded-lg bg-accent px-4 text-sm font-medium text-white disabled:opacity-40">
          Create
        </button>
      </form>
      <p className="text-xs text-muted">
        Projects are visible to everyone. Only this browser can change the ones you create.
      </p>
      {error && <p className="text-sm text-red-500">{error}</p>}
    </section>
  );
}
