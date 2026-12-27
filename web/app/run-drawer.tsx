"use client"; // one past run, opened beside the list so the list stays where it was

import { useEffect, useRef } from "react";
import { Report, Run } from "./eval-run";

type Props = {
  open: boolean;
  run: Run | null; // null while it loads
  note: string;
  onClose: () => void;
  children?: React.ReactNode; // what can be done with the run
};

export default function RunDrawer({ open, run, note, onClose, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (open) ref.current?.showModal();
    else ref.current?.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      // a click on the dimmed page lands on the dialog itself
      onClick={(event) => event.target === event.currentTarget && onClose()}
      aria-labelledby="run-title"
      className="m-0 ml-auto h-dvh max-h-dvh w-full max-w-xl border-l border-line bg-surface text-foreground backdrop:bg-black/50"
    >
      <div className="flex h-full flex-col">
        <div className="flex items-center justify-between border-b border-line px-5 py-3">
          <h2 id="run-title" className="text-lg font-semibold">
            Run details
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close run details"
            className="rounded-lg px-2 text-2xl leading-none text-muted hover:bg-background hover:text-foreground"
          >
            ×
          </button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto bg-background p-4 text-sm" aria-live="polite">
          {note && <p className="text-amber-600">{note}</p>}
          {!run && !note && <p className="text-muted">Loading the run...</p>}
          {run && run.results.length < run.total && (
            <p>
              {run.results.length} of {run.total} cases done
            </p>
          )}
          {run && <Report run={run} showAll />}
          {children}
        </div>
      </div>
    </dialog>
  );
}
