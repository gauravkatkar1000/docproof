"use client"; // turns the view-only demo into a project of your own

import { useState } from "react";
import { apiFetch } from "./admin";
import { saveProjectKey } from "./keys";
import { errorFrom } from "./types";

export default function CopyButton({ projectId, onCopied }: { projectId: number; onCopied: (id: number) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function copy() {
    setBusy(true);
    setError("");
    try {
      const response = await apiFetch(`/api/collections/${projectId}/copy`, { method: "POST" });
      if (!response.ok) setError(await errorFrom(response));
      else {
        const made: { id: number; key?: string | null } = await response.json();
        if (made.key) saveProjectKey(made.id, made.key);
        await onCopied(made.id);
      }
    } catch {
      setError("Could not copy the project. Is the server running?");
    }
    setBusy(false);
  }

  return (
    <div className="flex flex-col gap-1">
      <button type="button" onClick={copy} disabled={busy} className="rounded-lg border border-accent px-3 py-2 text-sm disabled:opacity-40">
        {busy ? "Copying..." : "Make my own copy"}
      </button>
      {error && <p className="text-xs text-red-500">{error}</p>}
    </div>
  );
}
