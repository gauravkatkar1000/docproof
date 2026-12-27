"use client"; // shared by the Evals screen and the save-prompt gate: run types, the run loop, the report

import { apiFetch } from "./admin";
import { averageTimings, describeTimings, Timings } from "./timings";
import { errorFrom } from "./types";

export type Result = {
  id?: string;
  question: string;
  type?: string;
  answer?: string;
  passed: boolean;
  reason: string;
  retrieval: number | null;
  score: number;
  invented: boolean;
  citations_ok: boolean;
  timings?: Timings;
};

export type Run = {
  id: number;
  total: number;
  results: Result[];
  system_prompt?: string;
  setup?: Record<string, string | number | boolean>;
  saved_prompt: { passed: number; total: number } | null;
  newly_failing: string[];
  verdict: "ok" | "warn" | "block" | null;
  message: string;
  history: { passed: number; total: number; created_at: string }[];
};

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// One case per request until the run is complete, waiting whenever a free limit is hit.
// Returns null if "stopped" says to give up.
export async function finishRun(
  run: Run,
  onProgress: (run: Run) => void,
  onNote: (note: string) => void,
  stopped: () => boolean,
): Promise<Run | null> {
  let current = run;
  let waits = 0;
  while (current.results.length < current.total) {
    if (stopped()) return null;
    onProgress(current);
    const response = await apiFetch(`/api/evals/${current.id}/next`, { method: "POST" });
    // A limit, or a model that is briefly busy. The case isn't recorded, so trying again is safe.
    if ([429, 502, 504].includes(response.status) && waits < 10) {
      waits += 1;
      onNote(`${await errorFrom(response)} Trying this case again in 30 seconds (${waits} of 10).`);
      await wait(30_000);
      continue;
    }
    if (!response.ok) throw new Error(await errorFrom(response));
    current = await response.json();
    waits = 0; // only an unbroken run of failures gives up
    onNote("");
  }
  onProgress(current);
  return current;
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

// A button label that shows the request is under way
export function Busy({ label }: { label: string }) {
  return (
    <span className="flex items-center gap-2">
      <span aria-hidden className="size-3 animate-spin rounded-full border-2 border-current border-t-transparent" />
      {label}
    </span>
  );
}

// What is happening while a run is going
export function Progress({ run, note }: { run: Run | null; note?: string }) {
  const done = run?.results.length ?? 0;
  const total = run?.total ?? 0;
  const passed = run?.results.filter((r) => r.passed).length ?? 0;
  const percent = total ? Math.round((done / total) * 100) : 0;

  return (
    <div className="flex flex-col gap-1.5">
      <p className="flex justify-between gap-2">
        <span>{total ? `Checking case ${Math.min(done + 1, total)} of ${total}` : "Starting..."}</span>
        <span className="text-muted">{percent}%</span>
      </p>
      <div
        role="progressbar"
        aria-label="Evals progress"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
        className="h-2 overflow-hidden rounded-full bg-line"
      >
        <div className="h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${percent}%` }} />
      </div>
      <p className="text-xs">
        <span className="text-green-600">✓ {passed} passed</span>
        <span className="ml-3 text-red-500">✕ {done - passed} failed</span>
      </p>
      {note && <p className="animate-pulse text-xs text-amber-600">{note}</p>}
      <p className="text-xs text-muted">
        A case usually takes about 5 seconds: a search and two model calls. The free plans allow only so many a minute,
        so a full run also pauses now and then.
      </p>
      {done > 0 && (
        // newest first, so the case just checked is in view without scrolling
        <ul aria-label="Completed cases" className="max-h-60 overflow-y-auto text-xs">
          {run!.results.toReversed().map((r) => (
            <li key={r.id || r.question} className={`mb-1 ${r.passed ? "text-green-600" : "text-red-500"}`}>
              {r.passed ? "✓" : "✕"} {r.question}
              {!r.passed && r.reason && <span className="block text-muted">{r.reason}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Report({ run, showAll }: { run: Run; showAll?: boolean }) {
  const searchOnly = run.setup?.mode === "search";
  const passed = run.results.filter((r) => r.passed).length;
  const searched = run.results.filter((r) => r.retrieval !== null);
  // Questions the documents can't answer, scored on their own
  const unanswerable = searchOnly ? [] : run.results.filter((r) => r.type === "not-specified");
  const average = averageTimings(run.results.flatMap((r) => (r.timings ? [r.timings] : [])));
  // failures first: they are what needs reading
  const listed = (showAll ? run.results : run.results.filter((r) => !r.passed)).toSorted(
    (a, b) => Number(a.passed) - Number(b.passed),
  );
  const figures: [string, string | number][] = [
    ...(searchOnly
      ? []
      : ([
          ["Answer points", `${sum(run.results.map((r) => r.score))} / ${run.total * 2}`],
          ["Invented facts", run.results.filter((r) => r.invented).length],
          ["Citation problems", run.results.filter((r) => !r.citations_ok).length],
        ] as [string, number | string][])),
    ["Search points", `${sum(searched.map((r) => r.retrieval ?? 0))} / ${searched.length * 2}`],
  ];

  return (
    <>
      <p className="text-lg font-semibold">
        Passed {passed} of {run.total}
        {run.saved_prompt && (
          <span className="text-sm font-normal text-muted">
            {" "}
            (saved prompt: {run.saved_prompt.passed} of {run.saved_prompt.total})
          </span>
        )}
      </p>
      {run.message && (
        <p role="alert" className={run.verdict === "block" ? "text-red-500" : "text-amber-600"}>
          {run.message}
        </p>
      )}
      <dl className={`grid grid-cols-2 gap-2 ${showAll ? "sm:grid-cols-4" : ""}`}>
        {figures.map(([label, value]) => (
          <div key={label} className="rounded-xl border border-line bg-surface p-2">
            <dt className="text-xs text-muted">{label}</dt>
            <dd className="font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
      {unanswerable.length > 0 && (
        <p className="text-muted">
          Questions the documents can&apos;t answer: {unanswerable.filter((r) => r.passed).length} of {unanswerable.length}{" "}
          passed
        </p>
      )}
      {average && <p className="text-xs text-muted">Average time per case: {describeTimings(average)}</p>}
      {run.history.length > 0 && (
        <p className="text-xs text-muted">
          Earlier runs: {run.history.map((h) => `${h.passed}/${h.total}`).join(", ")} (newest first)
        </p>
      )}
      <ul className={`flex flex-col gap-2 overflow-y-auto ${showAll ? "" : "max-h-60"}`}>
        {listed.map((r) => {
          const problems = [r.invented && "Invented a fact.", !r.citations_ok && "Citation problem.", r.reason]
            .filter(Boolean)
            .join(" ");
          return (
            <li key={r.id || r.question} className="rounded-xl border border-line bg-surface p-3">
              <p className="text-xs">
                <span className={r.passed ? "text-green-600" : "font-semibold text-red-500"}>
                  {r.passed ? "✓ Passed" : "✕ Failed"}
                </span>
                <span className="text-muted">
                  {r.id ? ` · ${r.id}` : ""}
                  {r.type ? ` · ${r.type}` : ""}
                </span>
              </p>
              <p className="break-words">{r.question}</p>
              {problems && <p className="mt-1 text-xs text-muted">Why: {problems}</p>}
              {showAll && (r.answer || r.timings) && (
                <details className="mt-1 text-xs">
                  <summary className="cursor-pointer text-muted">Answer and timing</summary>
                  {r.answer && <p className="mt-1 whitespace-pre-wrap break-words text-sm">{r.answer}</p>}
                  {r.timings && <p className="mt-1 text-muted">{describeTimings(r.timings)}</p>}
                </details>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}
