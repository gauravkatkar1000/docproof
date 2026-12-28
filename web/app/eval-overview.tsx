"use client"; // every project's latest score, with the way into its results

import { useEffect, useState } from "react";
import { apiFetch } from "./admin";
import { Collection } from "./types";

type Run = { created_at: string; total: number; passed: number; results: { invented: boolean; citations_ok: boolean }[] };
type Loaded = { runs: Run[]; cases: number };

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

async function read(url: string) {
  const response = await apiFetch(url);
  if (!response.ok) throw new Error(url);
  return response.json();
}

function ProjectScore({ project }: { project: Collection }) {
  const [data, setData] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let stale = false;
    Promise.all([read(`/api/collections/${project.id}/eval-results`), read(`/api/collections/${project.id}/eval-cases`)])
      .then(([runs, list]) => !stale && setData({ runs, cases: list.cases.length }))
      .catch(() => !stale && setFailed(true));
    return () => {
      stale = true;
    };
  }, [project.id]);

  const latest = data?.runs.at(-1);
  const problems = latest && [
    plural(latest.results.filter((r) => r.invented).length, "invented fact"),
    plural(latest.results.filter((r) => !r.citations_ok).length, "citation problem"),
  ];

  return (
    <li>
      <a href={`#evals/${project.id}`} className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-4 text-sm hover:border-accent">
        <span className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="text-base font-medium">{project.name}</span>
          {latest && (
            <span className="text-2xl font-semibold tabular-nums">
              {latest.passed}/{latest.total} <span className="text-sm font-normal text-muted">passed</span>
            </span>
          )}
        </span>
        {failed ? (
          <span className="text-red-500">Could not load its results.</span>
        ) : !data ? (
          <span role="status" className="text-muted">
            Loading scores...
          </span>
        ) : latest ? (
          <>
            {/* green for passed, red for the rest */}
            <span aria-hidden className="h-2 overflow-hidden rounded-full bg-red-500/60">
              <span className="block h-full bg-green-500" style={{ width: `${(100 * latest.passed) / latest.total}%` }} />
            </span>
            <span className="text-muted">
              {problems!.join(" · ")} · tested {new Date(latest.created_at).toLocaleDateString()} ·{" "}
              {plural(data.runs.length, "full run")}
            </span>
          </>
        ) : (
          <span className="text-muted">
            {data.cases ? `Not tested yet. ${plural(data.cases, "test case")} ready.` : "Not tested yet. No test cases."}
          </span>
        )}
        <span className="underline">See details →</span>
      </a>
    </li>
  );
}

export default function EvalOverview({ projects }: { projects: Collection[] }) {
  return (
    <section className="mx-auto flex max-w-3xl flex-col gap-4 px-4 py-6">
      <div>
        <h2 className="text-2xl font-semibold">Eval results</h2>
        <p className="mt-1 text-sm text-muted">
          Each project is tested on its own questions, so scores can&apos;t be compared between projects. A case passes
          with a fully right answer, no invented fact and correct citations.
        </p>
      </div>
      {projects.length ? (
        <ul className="flex flex-col gap-3">
          {projects.map((project) => (
            <ProjectScore key={project.id} project={project} />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">No projects yet.</p>
      )}
    </section>
  );
}
