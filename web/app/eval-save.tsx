"use client"; // a new prompt can be saved only after the test questions have run on it

import { useEffect, useRef, useState } from "react";
import { apiFetch } from "./admin";
import { errorFrom } from "./types";

type Run = {
  id: number;
  total: number;
  results: { question: string; passed: boolean; reason: string; found: boolean | null }[];
  saved_prompt: { passed: number; total: number } | null;
  newly_failing: string[];
  verdict: "ok" | "warn" | "block" | null;
  message: string;
  history: { passed: number; total: number; created_at: string }[];
};

type Props = { projectId: number; prompt: string; onSave: (runId: number) => void };

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const button = "rounded-lg border border-line px-3 py-1.5 text-sm disabled:opacity-40";

export default function EvalSave({ projectId, prompt, onSave }: Props) {
  const [step, setStep] = useState<"idle" | "ask" | "running" | "done">("idle");
  const [run, setRun] = useState<Run | null>(null);
  const [note, setNote] = useState("");
  const gone = useRef(false); // stops the loop if the prompt is edited meanwhile

  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);

  async function runEvals() {
    setStep("running");
    setNote("");
    try {
      let response = await apiFetch(`/api/collections/${projectId}/evals`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ system_prompt: prompt }),
      });
      if (!response.ok) throw new Error(await errorFrom(response));
      let current: Run = await response.json();
      let waits = 0;
      while (current.results.length < current.total) {
        if (gone.current) return;
        setRun(current);
        response = await apiFetch(`/api/evals/${current.id}/next`, { method: "POST" });
        if (response.status === 429 && waits < 10) {
          waits += 1;
          setNote("Waiting for the free model limit...");
          await wait(30_000);
          continue;
        }
        if (!response.ok) throw new Error(await errorFrom(response));
        current = await response.json();
        waits = 0; // only an unbroken run of limits gives up
        setNote("");
      }
      setRun(current);
      setStep("done");
    } catch (error) {
      setNote(error instanceof Error ? error.message : "The evals stopped.");
      setStep("idle");
    }
  }

  const passed = run?.results.filter((r) => r.passed).length ?? 0;
  const searched = run?.results.filter((r) => r.found !== null) ?? [];

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line p-3 text-sm" aria-live="polite">
      {step === "idle" && (
        <>
          <p>This change isn&apos;t saved. Evals must run first.</p>
          <button type="button" onClick={() => setStep("ask")} className={button}>
            Save to project
          </button>
        </>
      )}
      {step === "ask" && (
        <>
          <p>Run the evals now? Without them the prompt is not updated.</p>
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
        <p className="animate-pulse">
          Running question {Math.min((run?.results.length ?? 0) + 1, run?.total ?? 1)} of {run?.total ?? "..."}
        </p>
      )}
      {note && <p className="text-amber-600">{note}</p>}
      {step === "done" && run && (
        <>
          <p className="font-medium">
            Passed {passed} of {run.total}
            {run.saved_prompt && ` (saved prompt: ${run.saved_prompt.passed} of ${run.saved_prompt.total})`}
          </p>
          <p className="text-muted">
            Right section retrieved: {searched.filter((r) => r.found).length} of {searched.length}
          </p>
          {run.message && (
            <p role="alert" className={run.verdict === "block" ? "text-red-500" : "text-amber-600"}>
              {run.message}
            </p>
          )}
          {run.history.length > 0 && (
            <p className="text-xs text-muted">
              Earlier runs: {run.history.map((h) => `${h.passed}/${h.total}`).join(", ")} (newest first)
            </p>
          )}
          <ul className="max-h-40 overflow-y-auto text-xs">
            {run.results
              .filter((r) => !r.passed)
              .map((r) => (
                <li key={r.question} className="mb-1">
                  <span className="text-red-500">✕ {r.question}</span>
                  <span className="block text-muted">{r.reason}</span>
                </li>
              ))}
          </ul>
          <div className="flex gap-2">
            {run.verdict !== "block" && (
              <button type="button" onClick={() => onSave(run.id)} className={button}>
                {run.verdict === "warn" ? "Save anyway" : "Save prompt"}
              </button>
            )}
            <button type="button" onClick={() => setStep("idle")} className={button}>
              Don&apos;t update
            </button>
          </div>
        </>
      )}
    </div>
  );
}
