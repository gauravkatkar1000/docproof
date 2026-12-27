"use client"; // a project's documents: open, add, remove

import { useEffect, useState } from "react";
import { apiFetch } from "./admin";
import { OpenDoc } from "./doc-panel";
import { Collection, errorFrom } from "./types";

type Doc = { id: number; name: string; chunks: number };

type Props = {
  project: Collection;
  openId?: number; // the document on screen
  canEdit: boolean;
  onOpen: (doc: OpenDoc) => void;
  onRemoved: (id: number) => void;
  onChanged: () => Promise<void>; // reload the project list
  onDeleted: () => void;
};

export default function Sidebar({ project, canEdit, openId, onOpen, onRemoved, onChanged, onDeleted }: Props) {
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<number | "project" | null>(null); // delete needs two clicks
  const [version, setVersion] = useState(0); // bump to reload the list

  useEffect(() => {
    let stale = false;
    fetch(`/api/collections/${project.id}/documents`)
      .then((response) => (response.ok ? response.json() : []))
      .then((data: Doc[]) => !stale && setDocs(data))
      .catch(() => !stale && setDocs([]));
    return () => {
      stale = true;
    };
  }, [project.id, version]);

  async function changed() {
    setVersion((v) => v + 1);
    await onChanged();
  }

  // One at a time, so the free embedding limit isn't hit all at once
  async function upload(files: File[]) {
    setBusy(true);
    setLog([]);
    for (const file of files) {
      // Checked here too: a host can reject a big upload before the API sees it
      if (file.size > 4 * 1024 * 1024) {
        setLog((lines) => [...lines, `${file.name}: larger than 4 MB`]);
        continue;
      }
      const form = new FormData();
      form.append("file", file);
      setLog((lines) => [...lines, `${file.name}: uploading...`]);
      let result: string;
      try {
        const response = await apiFetch(`/api/collections/${project.id}/documents`, { method: "POST", body: form });
        if (response.ok) {
          const body = await response.json();
          result = body.unchanged ? "already up to date" : "added";
        } else result = await errorFrom(response);
      } catch {
        result = "upload failed";
      }
      setLog((lines) => [...lines.slice(0, -1), `${file.name}: ${result}`]);
    }
    await changed();
    setBusy(false);
  }

  async function remove(target: number | "project") {
    if (confirming !== target) return setConfirming(target);
    setConfirming(null);
    const path = target === "project" ? `/api/collections/${project.id}` : `/api/documents/${target}`;
    try {
      const response = await apiFetch(path, { method: "DELETE" });
      if (!response.ok) return setLog([await errorFrom(response)]);
      if (target !== "project") {
        onRemoved(target);
        return changed();
      }
      await onChanged();
      onDeleted();
    } catch {
      setLog(["Could not remove it. Is the server running?"]);
    }
  }

  return (
    <div className="flex h-full flex-col gap-3 p-3">
      {canEdit && (
        <>
          <label
            className={`rounded-lg bg-accent px-3 py-2 text-center text-sm font-medium text-white focus-within:ring-2 focus-within:ring-foreground ${busy ? "opacity-40" : "cursor-pointer"}`}
          >
            {busy ? "Uploading..." : "+ Add documents"}
            <input
              type="file"
              multiple
              accept=".pdf,.docx,.md,.txt"
              disabled={busy}
              onChange={(event) => {
                const files = [...(event.target.files ?? [])];
                event.target.value = ""; // so the same file can be picked again
                if (files.length) upload(files);
              }}
              className="sr-only"
            />
          </label>
          <p className="text-xs text-muted">PDF, DOCX, MD or TXT, up to 4 MB. No real employee data.</p>
        </>
      )}
      {log.length > 0 && (
        <ul aria-live="polite" className="text-xs">
          {log.map((line, i) => (
            <li key={i} className="break-words">{line}</li>
          ))}
        </ul>
      )}

      <ul className="min-h-0 flex-1 overflow-y-auto">
        {docs?.length === 0 && <li className="text-sm text-muted">No documents yet.</li>}
        {docs?.map((doc) => (
          <li key={doc.id} className="group flex items-center gap-1 rounded-lg hover:bg-background">
            <button
              type="button"
              onClick={() => onOpen({ id: doc.id, name: doc.name })}
              aria-current={doc.id === openId ? "true" : undefined}
              title={`Open ${doc.name}`}
              className={`min-w-0 flex-1 truncate rounded-lg px-2 py-2 text-left text-sm ${doc.id === openId ? "bg-background font-medium" : ""}`}
            >
              {doc.name}
            </button>
            {canEdit && (
              <button
                type="button"
                disabled={busy}
                onClick={() => remove(doc.id)}
                aria-label={`Remove ${doc.name}`}
                className="px-2 text-xs text-muted hover:text-red-500"
              >
                {confirming === doc.id ? "Remove?" : "✕"}
              </button>
            )}
          </li>
        ))}
      </ul>

      {canEdit && (
        <button
          type="button"
          disabled={busy}
          onClick={() => remove("project")}
          className="self-start text-xs text-muted hover:text-red-500"
        >
          {confirming === "project" ? "Click again to delete project and files" : "Delete project"}
        </button>
      )}
    </div>
  );
}
