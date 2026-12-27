"use client";

import { useEffect, useRef } from "react";

type Props = {
  open: boolean;
  value: string;
  fallback: string; // the saved or default prompt
  collection?: string; // set when a collection is selected
  onSave: () => void;
  error?: string; // why saving failed
  readOnly: boolean; // visitors can look but not change
  onChange: (value: string) => void;
  onClose: () => void;
};

// <dialog> gives Escape to close and keeps keyboard focus inside, for free
export default function PromptDrawer({ open, value, fallback, collection, readOnly, error, onChange, onSave, onClose }: Props) {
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
      <div className="flex h-full flex-col gap-3">
        <h2 id="prompt-title" className="text-lg font-semibold">
          Instructions
        </h2>
        <p className="text-sm text-muted">
          {collection
            ? `Instructions for ${collection}. The rules to answer only from its documents are always added.`
            : "The system prompt sent with every question. Clear it to compare answers without one."}
        </p>
        <textarea
          aria-label="System prompt"
          readOnly={readOnly}
          maxLength={4000}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="flex-1 resize-none rounded-xl border border-line bg-transparent p-3 text-sm"
        />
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
          {collection && !readOnly && (
            <button
              type="button"
              onClick={onSave}
              disabled={value === fallback}
              className="rounded-lg border border-line px-3 py-1.5 text-sm disabled:opacity-40"
            >
              Save to project
            </button>
          )}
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
