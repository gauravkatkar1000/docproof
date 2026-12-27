"use client"; // the read-only summary of a project's eval runs, built from what is stored

import { useEffect, useState } from "react";
import { apiFetch } from "./admin";
import { Result, Run } from "./eval-run";
import { averageTimings, describeTimings } from "./timings";
import { Collection } from "./types";

type Summary = {
  id: number;
  created_at: string;
  total: number;
  done: number;
  passed: number;
  setup: Record<string, string | number | boolean>;
};
type Loaded = Summary & { results: Result[] };

const card = "rounded-xl border border-line bg-surface p-3";

// Only a finished run of every case, searched and answered as the app does it, is a score
const isFull = (run: Summary) =>
  run.setup.mode === "full" && run.setup.counts !== false && run.total > 0 && run.done === run.total;

function Case({ result }: { result: Result }) {
  return (
    <li className={card}>
      <p>
        <span className={result.passed ? "text-green-600" : "text-red-500"}>{result.passed ? "✓ Passed" : "✕ Failed"}</span>
        <span className="text-muted"> · {result.type || "direct"}</span>
      </p>
      <p className="break-words">{result.question}</p>
      {!result.passed && result.reason && <p className="text-xs text-muted">{result.reason}</p>}
    </li>
  );
}

export default function EvalResults({ project }: { project: Collection }) {
  const [runs, setRuns] = useState<Loaded[] | null>(null); // oldest first
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let stale = false;
    const get = async (url: string) => {
      const response = await apiFetch(url);
      if (!response.ok) throw new Error();
      return response.json();
    };
    get(`/api/collections/${project.id}/evals`)
      .then((all: Summary[]) =>
        Promise.all(
          all.filter(isFull).slice(0, 8).reverse().map(async (run) => ({
            ...run,
            results: ((await get(`/api/evals/${run.id}`)) as Run).results,
          })),
        ),
      )
      .then((loaded) => !stale && setRuns(loaded))
      .catch(() => !stale && setFailed(true));
    return () => {
      stale = true;
    };
  }, [project.id]);

  if (failed) return <p className="text-sm text-red-500">Could not load the results.</p>;
  if (!runs) return <p className="text-sm text-muted">Loading...</p>;
  const latest = runs.at(-1);
  if (!latest) return <p className="text-sm text-muted">No full eval runs yet.</p>;

  const results = latest.results;
  const average = averageTimings(results.flatMap((r) => (r.timings ? [r.timings] : [])));
  const types = [...new Set(results.map((r) => r.type || "direct"))].sort();
  const earlier = runs.slice(0, -1).filter((run) => run.results.some((r) => !r.passed));

  return (
    <div className="flex flex-col gap-5 text-sm">
      {project.demo && (
        <p className="rounded-xl border border-amber-600/50 p-3">
          The prompt, search settings and grader were tuned against these same {latest.total} cases, so read the score as
          optimistic. It doesn&apos;t measure accuracy on new questions.
        </p>
      )}

      <dl aria-label="Latest run" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {[
          ["Cases passed", `${latest.passed} of ${latest.total}`],
          ["Invented facts", results.filter((r) => r.invented).length],
          ["Citation problems", results.filter((r) => !r.citations_ok).length],
        ].map(([label, value]) => (
          <div key={label} className={card}>
            <dt className="text-xs text-muted">{label}</dt>
            <dd className="text-2xl font-semibold">{value}</dd>
          </div>
        ))}
      </dl>

      <section className="flex flex-col gap-2">
        <h3 className="font-medium">Full runs, oldest first</h3>
        <ol className="flex flex-col gap-1">
          {runs.map((run) => (
            <li key={run.id} className="flex items-center gap-3">
              <span className="w-28 shrink-0 text-xs text-muted">{new Date(run.created_at).toLocaleDateString()}</span>
              <span aria-hidden className="h-2 flex-1 overflow-hidden rounded-full bg-line">
                <span className="block h-full bg-accent" style={{ width: `${(100 * run.passed) / run.total}%` }} />
              </span>
              <span className="font-mono">
                {run.passed}/{run.total}
              </span>
            </li>
          ))}
        </ol>
      </section>

      <section className="flex flex-col gap-2">
        <h3 className="font-medium">Kinds of test case</h3>
        <ul className="flex flex-wrap gap-2">
          {types.map((type) => {
            const of = results.filter((r) => (r.type || "direct") === type);
            return (
              <li key={type} className="rounded-lg border border-line px-2 py-1 text-xs">
                {type}: {of.filter((r) => r.passed).length}/{of.length}
              </li>
            );
          })}
        </ul>
      </section>

      {average && (
        <section className="flex flex-col gap-1">
          <h3 className="font-medium">Average time per case</h3>
          <p className="text-muted">{describeTimings(average)}</p>
        </section>
      )}

      <section className="flex flex-col gap-2">
        <h3 className="font-medium">Cases in the latest run, failures first</h3>
        <ul className="flex flex-col gap-2">
          {[...results].sort((a, b) => Number(a.passed) - Number(b.passed)).map((r) => (
            <Case key={r.id || r.question} result={r} />
          ))}
        </ul>
      </section>

      {earlier.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="font-medium">What failed before</h3>
          {earlier.map((run) => (
            <details key={run.id}>
              <summary>
                Run that passed {run.passed} of {run.total}
              </summary>
              <ul className="mt-2 flex flex-col gap-2">
                {run.results.filter((r) => !r.passed).map((r) => (
                  <Case key={r.id || r.question} result={r} />
                ))}
              </ul>
            </details>
          ))}
        </section>
      )}
    </div>
  );
}
