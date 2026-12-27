"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { signIn } from "./admin";

export default function SignIn({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) ref.current?.showModal();
    else ref.current?.close();
  }, [open]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const problem = await signIn(password);
    setError(problem ?? "");
    if (problem) return;
    setPassword("");
    onDone();
  }

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-labelledby="signin-title"
      className="m-auto w-full max-w-sm rounded-xl border border-line bg-surface p-5 text-foreground backdrop:bg-black/50"
    >
      <form onSubmit={submit} className="flex flex-col gap-3">
        <h2 id="signin-title" className="text-lg font-semibold">Admin sign in</h2>
        <p className="text-sm text-muted">Needed to add or delete documents and to see usage.</p>
        <input
          type="password"
          aria-label="Admin password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          className="rounded-lg border border-line bg-transparent px-3 py-2"
        />
        {error && <p className="text-sm text-red-500">{error}</p>}
        <div className="flex justify-end gap-2 text-sm">
          <button type="button" onClick={onClose} className="rounded-lg border border-line px-3 py-1.5">Cancel</button>
          <button disabled={!password} className="rounded-lg bg-accent px-4 py-1.5 font-medium text-white disabled:opacity-40">
            Sign in
          </button>
        </div>
      </form>
    </dialog>
  );
}
