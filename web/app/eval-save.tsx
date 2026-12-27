"use client"; // a new prompt can be saved only after the test questions have run on it

import { useEffect, useRef, useState } from "react";
import { apiFetch } from "./admin";
import { Busy, finishRun, Progress, Report, Run } from "./eval-run";
import { Catalog, errorFrom } from "./types";

type Props = {
  projectId: number;
  prompt: string;
  catalog?: Catalog | null; // to choose which model answers and grades
  onSave: (runId: number) => void | Promise<void>;
};

const button = "rounded-lg border border-line px-3 py-1.5 text-sm disabled:opacity-40";

export default function EvalSave({ projectId, prompt, catalog, onSave }: Props) {
  const [choice, setChoice] = useState(""); // "provider|model"; empty means the default
  const [step, setStep] = useState<"idle" | "ask" | "running" | "done">("idle");
  const [run, setRun] = useState<Run | null>(null);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const gone = useRef(false); // stops the loop if the prompt is edited meanwhile

  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);

  async function runEvals() {
    const [provider, model] = choice.split("|");
    setStep("running");
    setNote("");
    try {
      const response = await apiFetch(`/api/collections/${projectId}/evals`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ system_prompt: prompt, provider: provider || undefined, model: model || undefined }),
      });
      if (!response.ok) throw new Error(await errorFrom(response));
      const finished = await finishRun(await response.json(), setRun, setNote, () => gone.current);
      if (finished) setStep("done");
    } catch (error) {
      setNote(error instanceof Error ? error.message : "The evals stopped.");
      setStep("idle");
    }
  }

  async function save(runId: number) {
    setSaving(true);
    await onSave(runId); // reports its own failure
    setSaving(false);
  }

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line p-3 text-sm" aria-live="polite">
      {step === "idle" && (
        <>
          <p>Only your own questions use this change so far. To use it for everyone, it must pass the evals.</p>
          <button type="button" onClick={() => setStep("ask")} className={button}>
            Test and save
          </button>
        </>
      )}
      {step === "ask" && (
        <>
          <p>Run the evals now? Without them the prompt is not updated.</p>
          {catalog && (
            <label className="flex items-center gap-2">
              Model
              <select
                value={choice}
                onChange={(event) => setChoice(event.target.value)}
                className="rounded-lg border border-line bg-surface px-2 py-1.5 text-sm"
              >
                <option value="">Default</option>
                {catalog.models
                  .filter((m) => !m.blocked && catalog.available.includes(m.provider))
                  .map((m) => (
                    <option key={m.id} value={`${m.provider}|${m.id}`}>
                      {m.label}
                    </option>
                  ))}
              </select>
            </label>
          )}
          <div className="flex gap-2">
            <button type="button" onClick={runEvals} className={button}>
              Run evals
            </button>
            <button type="button" onClick={() => setStep("idle")} className={button}>
              Don&apos;t update
            </button>
          </div>
        </>
      )}
      {step === "running" && (
        <Progress run={run} note={note} />
      )}
      {step !== "running" && note && <p className="text-amber-600">{note}</p>}
      {step === "done" && run && (
        <>
          <Report run={run} />
          <div className="flex gap-2">
            {run.verdict !== "block" && (
              <button type="button" onClick={() => save(run.id)} disabled={saving} className={button}>
                {saving ? <Busy label="Saving..." /> : run.verdict === "warn" ? "Save anyway" : "Save prompt"}
              </button>
            )}
            <button type="button" onClick={() => setStep("idle")} disabled={saving} className={button}>
              Don&apos;t update
            </button>
          </div>
        </>
      )}
    </div>
  );
}
