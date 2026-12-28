"use client"; // a project's documents: open, add, remove

import { useEffect, useState } from "react";
import { apiFetch } from "./admin";
import { OpenDoc } from "./doc-panel";
import { displayName } from "./names";
import { Collection, errorFrom } from "./types";

type Doc = { id: number; name: string; chunks: number; ready: number };

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Outside the component: a loop keeps running after switching projects
const indexing = new Map<number, Promise<void>>();

type Props = {
  project: Collection;
  openId?: number; // the document on screen
  canEdit: boolean; // admin only
  usedIds: Set<number | null | undefined>; // cited by the latest answer
  onOpen: (doc: OpenDoc) => void;
  onRemoved: (id: number) => void;
  onChanged: () => Promise<void>; // reload the project list
  onDeleted: () => void;
};

const Spinner = () => <span aria-hidden className="inline-block size-3 animate-spin rounded-full border-2 border-current border-t-transparent" />;

export default function Sidebar({ project, canEdit, usedIds, openId, onOpen, onRemoved, onChanged, onDeleted }: Props) {
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState<Record<number, string>>({}); // live status per document
  const [confirming, setConfirming] = useState<number | "project" | null>(null); // delete needs two clicks
  const [removing, setRemoving] = useState<number | "project" | null>(null); // waiting for the server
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

  const show = (id: number, text: string) => setStage((all) => ({ ...all, [id]: text }));

  function setProgress(doc: Doc) {
    setDocs((all) => {
      const others = (all ?? []).filter((d) => d.id !== doc.id);
      return [...others, doc].sort((a, b) => a.name.localeCompare(b.name));
    });
  }

  // Embeds a document batch by batch, waiting whenever the free limit is reached
  function index(doc: Doc): Promise<void> {
    let running = indexing.get(doc.id);
    if (!running) {
      running = embed(doc).finally(() => indexing.delete(doc.id));
      indexing.set(doc.id, running);
    } else show(doc.id, "Indexing...");
    return running.then(() => show(doc.id, ""));
  }

  async function embed(doc: Doc) {
    let waits = 0;
    while (doc.ready < doc.chunks) {
      show(doc.id, `Indexing ${doc.ready}/${doc.chunks}`);
      const response = await apiFetch(`/api/documents/${doc.id}/process`, { method: "POST" });
      if (response.status === 429 && waits < 10) {
        waits += 1;
        show(doc.id, `Waiting for free limit, ${doc.ready}/${doc.chunks}`);
        await wait(30_000);
        continue;
      }
      if (!response.ok) throw new Error(await errorFrom(response));
      doc = await response.json();
      waits = 0;
      setProgress(doc);
    }
  }

  async function resume(doc: Doc) {
    setBusy(true);
    setLog([]);
    try {
      await index(doc);
    } catch (error) {
      show(doc.id, "");
      setLog([`${doc.name}: ${error instanceof Error ? error.message : "stopped"}`]);
    }
    await changed();
    setBusy(false);
  }

  // One file at a time, so the free embedding limit isn't hit all at once
  async function upload(files: File[]) {
    setBusy(true);
    setLog([]);
    for (const file of files) {
      const note = (text: string) => setLog((lines) => [...lines.filter((l) => !l.startsWith(`${file.name}:`)), `${file.name}: ${text}`]);
      // Checked here too: a host can reject a big upload before the API sees it
      if (file.size > 4 * 1024 * 1024) {
        note("larger than 4 MB");
        continue;
      }
      const form = new FormData();
      form.append("file", file);
      note("reading...");
      let added: Doc | undefined;
      try {
        const response = await apiFetch(`/api/collections/${project.id}/documents`, { method: "POST", body: form });
        if (!response.ok) {
          note(await errorFrom(response));
          continue;
        }
        const body: Doc & { unchanged: boolean } = await response.json();
        added = body;
        setProgress(body);
        const already = body.unchanged && body.ready === body.chunks;
        if (!already) note("indexing...");
        await index(body);
        note(already ? "already up to date" : "ready");
      } catch (error) {
        if (added) show(added.id, "");
        note(`${error instanceof Error ? error.message : "upload failed"}${added ? " Press Resume to continue." : ""}`);
      }
    }
    await changed();
    setBusy(false);
  }

  async function remove(target: number | "project") {
    if (confirming !== target) return setConfirming(target);
    setConfirming(null);
    const path = target === "project" ? `/api/collections/${project.id}` : `/api/documents/${target}`;
    setRemoving(target);
    setBusy(true); // no second remove or upload until this one is done
    setLog([]);
    try {
      const response = await apiFetch(path, { method: "DELETE" });
      if (!response.ok) return setLog([await errorFrom(response)]);
      if (target !== "project") {
        setDocs((all) => (all ?? []).filter((d) => d.id !== target));
        onRemoved(target);
        return await changed();
      }
      await onChanged();
      onDeleted();
    } catch {
      setLog(["Could not remove it. Is the server running?"]);
    } finally {
      setRemoving(null);
      setBusy(false);
    }
  }

  return (
    <div className="flex h-full flex-col gap-3 p-3">
      {canEdit && (
        <>
          <label
            className={`rounded-lg bg-accent px-3 py-2 text-center text-sm font-medium text-white focus-within:ring-2 focus-within:ring-foreground ${busy ? "opacity-40" : "cursor-pointer"}`}
          >
            {busy ? "Working..." : "+ Add documents"}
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
          <li key={doc.id} className="rounded-lg hover:bg-background">
            <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onOpen({ id: doc.id, name: doc.name })}
              aria-current={doc.id === openId ? "true" : undefined}
              title={`Open ${doc.name}`}
              className={`min-w-0 flex-1 truncate rounded-lg px-2 py-2 text-left text-sm ${doc.id === openId ? "bg-background font-medium" : ""}`}
            >
              {displayName(doc.name)}
            </button>
            {canEdit && (
              <button
                type="button"
                disabled={busy}
                onClick={() => remove(doc.id)}
                aria-label={`Remove ${displayName(doc.name)}`}
                className="px-2 text-xs text-muted hover:text-red-500"
              >
                {removing === doc.id ? <Spinner /> : confirming === doc.id ? "Remove?" : "✕"}
              </button>
            )}
            </div>
            <p aria-live="polite" className="flex flex-wrap gap-2 px-2 pb-1 text-xs">
              {removing === doc.id ? (
                <span className="animate-pulse text-amber-600">Removing...</span>
              ) : stage[doc.id] ? (
                <span className="animate-pulse text-amber-600">{stage[doc.id]}</span>
              ) : doc.ready < doc.chunks ? (
                <>
                  <span className="text-amber-600">
                    Not ready, {doc.ready}/{doc.chunks}
                  </span>
                  {canEdit && (
                    <button type="button" disabled={busy} onClick={() => resume(doc)} className="underline">
                      Resume
                    </button>
                  )}
                </>
              ) : (
                <span className="text-muted">✓ Ready</span>
              )}
              {usedIds.has(doc.id) && <span className="text-accent">· used in last answer</span>}
            </p>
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
          {removing === "project" ? (
            <span className="flex items-center gap-2">
              <Spinner /> Deleting project...
            </span>
          ) : confirming === "project" ? (
            "Click again to delete project and files"
          ) : (
            "Delete project"
          )}
        </button>
      )}
    </div>
  );
}
