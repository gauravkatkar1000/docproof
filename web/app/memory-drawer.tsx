"use client"; // the instructions for follow-ups: how to use what was said earlier in a chat

import { useEffect, useRef } from "react";

type Props = {
  open: boolean;
  value: string;
  saved: string; // this project's rules
  appDefault: string;
  canSave: boolean; // admin only; the server checks too
  error: string;
  onSave: (rules: string | null) => void; // null: go back to the app's default
  onChange: (value: string) => void;
  onClose: () => void;
};

export default function MemoryDrawer({ open, value, saved, appDefault, canSave, error, onSave, onChange, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (open) ref.current?.showModal();
    else ref.current?.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-labelledby="memory-title"
      className="m-0 ml-auto h-dvh max-h-dvh w-full max-w-md border-l border-line bg-surface p-5 text-foreground backdrop:bg-black/50"
    >
      <div className="flex h-full flex-col gap-3">
        <div className="flex items-center justify-between">
          <h2 id="memory-title" className="text-lg font-semibold">
            Memory rules
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close memory rules"
            className="rounded-lg px-2 text-2xl leading-none text-muted hover:bg-background hover:text-foreground"
          >
            ×
          </button>
        </div>
        <p className="text-sm text-muted">
          Sent with follow-up questions only: how to use what was said earlier in the chat. Each project has its own.
          {canSave
            ? " Save to project keeps your changes."
            : " Changes apply to your own questions and aren't saved."}{" "}
          Clear it to send the earlier messages without any rule.
        </p>
        <textarea
          aria-label="Memory rules"
          maxLength={4000}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="flex-1 resize-none rounded-xl border border-line bg-transparent p-3 text-sm"
        />
        {error && <p className="text-sm text-red-500">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onChange(saved)}
            disabled={value === saved}
            className="rounded-lg border border-line px-3 py-1.5 text-sm disabled:opacity-40"
          >
            Undo changes
          </button>
          {canSave && value !== appDefault && (
            <button type="button" onClick={() => onChange(appDefault)} className="rounded-lg border border-line px-3 py-1.5 text-sm">
              Load app default
            </button>
          )}
          {canSave && value !== saved && (
            <button
              type="button"
              onClick={() => onSave(value === appDefault ? null : value)}
              className="rounded-lg border border-accent px-3 py-1.5 text-sm"
            >
              Save to project
            </button>
          )}
          <button type="button" onClick={onClose} className="ml-auto rounded-lg bg-accent px-4 py-1.5 text-sm font-medium text-white">
            Done
          </button>
        </div>
      </div>
    </dialog>
  );
}
