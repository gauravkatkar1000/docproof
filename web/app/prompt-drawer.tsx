"use client";

import { useEffect, useRef } from "react";
import EvalSave from "./eval-save";
import { Catalog } from "./types";

type Props = {
  open: boolean;
  value: string;
  fallback: string; // the saved or default prompt
  collection?: string; // set when a collection is selected
  onSave: (evalRunId: number) => void;
  projectId?: number;
  catalog?: Catalog | null;
  error?: string; // why saving failed
  canSave: boolean; // without it, edits only reach your own questions
  onChange: (value: string) => void;
  onClose: () => void;
};

// <dialog> gives Escape to close and keeps keyboard focus inside, for free
export default function PromptDrawer({ open, value, fallback, collection, canSave, catalog, error, onChange, onSave, onClose, projectId }: Props) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (open) ref.current?.showModal();
    else ref.current?.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-labelledby="prompt-title"
      className="m-0 ml-auto h-dvh max-h-dvh w-full max-w-md border-l border-line bg-surface p-5 text-foreground backdrop:bg-black/50"
    >
      {/* scrolls as a whole, so eval results below can't squeeze the text box */}
      <div className="flex h-full flex-col gap-3 overflow-y-auto">
        <div className="flex items-center justify-between">
          <h2 id="prompt-title" className="text-lg font-semibold">
            Instructions
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close instructions"
            className="rounded-lg px-2 text-2xl leading-none text-muted hover:bg-background hover:text-foreground"
          >
            ×
          </button>
        </div>
        <p className="text-sm text-muted">
          Instructions for {collection}. The rules to answer only from its documents are always added.
        </p>
        <textarea
          aria-label="System prompt"
          maxLength={4000}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="min-h-72 shrink-0 grow resize-y rounded-xl border border-line bg-transparent p-3 text-sm"
        />
        {projectId && !canSave && value !== fallback && (
          <p className="text-sm text-muted">
            This change reaches your own questions only. Saving it for everyone is for the admin.
          </p>
        )}
        {projectId && canSave && value !== fallback && (
          // key: results only count for the exact text they ran on
          <EvalSave key={`${projectId}:${value}`} projectId={projectId} prompt={value} catalog={catalog} onSave={onSave} />
        )}
        {error && <p className="text-sm text-red-500">{error}</p>}
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => onChange(fallback)}
            disabled={value === fallback}
            className="rounded-lg border border-line px-3 py-1.5 text-sm disabled:opacity-40"
          >
            Undo changes
          </button>
          <button
            type="button"
            onClick={onClose}
            className="ml-auto rounded-lg bg-accent px-4 py-1.5 text-sm font-medium text-white"
          >
            Done
          </button>
        </div>
      </div>
    </dialog>
  );
}
