"use client"; // a project's evals: run them, look at earlier runs, edit the test cases

import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "./admin";
import CopyButton from "./copy-button";
import EvalCases from "./eval-cases";
import EvalResults from "./eval-results";
import { Busy, finishRun, Progress, Report, Run } from "./eval-run";
import { Catalog, Collection, errorFrom } from "./types";

type Summary = {
  id: number;
  created_at: string;
  total: number;
  done: number;
  passed: number;
  points: number;
  system_prompt: string;
  setup: Record<string, string | number | boolean>;
  active?: boolean;
};

type Props = {
  project: Collection;
  catalog: Catalog | null;
  onSaved: () => Promise<void>;
  canEdit: boolean; // may edit the test cases
  canDelete: boolean; // admin, who alone can run evals and save instructions
  onCopied: (id: number) => Promise<void>;
};

const TABS = ["Results", "Run", "Past runs", "Test cases"] as const;
const button = "rounded-lg border border-line px-3 py-1.5 text-sm disabled:opacity-40";
const field = "rounded-lg border border-line bg-surface px-2 py-1.5 text-sm";

export default function Evals({ project, catalog, onSaved, canEdit, canDelete, onCopied }: Props) {
  const [tab, setTab] = useState<(typeof TABS)[number]>(canDelete ? "Run" : "Results");
  const [runs, setRuns] = useState<Summary[] | null>(null);
  const [run, setRun] = useState<Run | null>(null); // the one on screen
  const [running, setRunning] = useState(false);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [prompt, setPrompt] = useState(project.system_prompt);
  const [mode, setMode] = useState("full");
  const [rerank, setRerank] = useState(true);
  const [limit, setLimit] = useState("");
  const [choice, setChoice] = useState(""); // "provider|model"; empty means the default
  const gone = useRef(false);

  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true; // leaving the screen stops asking for more cases
    };
  }, []);

  const loadRuns = useCallback(async () => {
    const response = await apiFetch(`/api/collections/${project.id}/evals`);
    if (response.ok) setRuns(await response.json());
    else setNote(await errorFrom(response));
  }, [project.id]);

  useEffect(() => {
    apiFetch(`/api/collections/${project.id}/evals`)
      .then((response) => (response.ok ? response.json() : Promise.reject()))
      .then((data: Summary[]) => setRuns(data))
      .catch(() => setRuns([]));
  }, [project.id]);

  // While a run is going elsewhere (another tab, the instructions panel), keep its count fresh
  const live = runs?.some((r) => r.active) ?? false;
  useEffect(() => {
    if (tab !== "Past runs" || !live) return;
    const timer = setInterval(loadRuns, 10_000);
    return () => clearInterval(timer);
  }, [tab, live, loadRuns]);

  // Starts a new run, or carries on with an unfinished one
  async function go(begin: () => Promise<Response>) {
    setRunning(true);
    setRun(null);
    setNote("");
    setTab("Run");
    try {
      const response = await begin();
      if (!response.ok) throw new Error(await errorFrom(response));
      await finishRun(await response.json(), setRun, setNote, () => gone.current);
    } catch (error) {
      setNote(error instanceof Error ? error.message : "The evals stopped.");
    }
    setRunning(false);
    await loadRuns();
  }

  function start() {
    const [provider, model] = choice.split("|");
    go(() =>
      apiFetch(`/api/collections/${project.id}/evals`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          system_prompt: prompt,
          mode,
          rerank,
          limit: limit ? Number(limit) : undefined,
          provider: provider || undefined,
          model: model || undefined,
        }),
      }),
    );
  }

  async function open(id: number) {
    setNote("");
    const response = await apiFetch(`/api/evals/${id}`);
    if (!response.ok) return setNote(await errorFrom(response));
    setRun(await response.json());
  }

  async function savePrompt() {
    if (!run) return;
    setSaving(true);
    setNote("");
    try {
      const response = await apiFetch(`/api/collections/${project.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ system_prompt: run.system_prompt, eval_run_id: run.id }),
      });
      if (!response.ok) throw new Error(await errorFrom(response));
      await onSaved();
      setNote("Prompt saved to the project.");
    } catch (error) {
      setNote(error instanceof Error ? error.message : "Could not save. Is the server running?");
    }
    setSaving(false);
  }

  const finished = run !== null && run.results.length >= run.total;
  const canSave = finished && run.verdict && run.verdict !== "block" && run.system_prompt !== project.system_prompt;

  return (
    <section className="mx-auto flex max-w-3xl flex-col gap-4 px-4 py-6">
      <div role="tablist" className="flex gap-2">
        {/* Visitors can't run anything, so that tab only appears for a run they opened */}
        {TABS.filter((name) => name !== "Run" || canDelete || run).map((name) => (
          <button
            key={name}
            type="button"
            role="tab"
            aria-selected={tab === name}
            onClick={() => {
              setTab(name);
              if (name === "Past runs") loadRuns(); // a run may have started elsewhere
            }}
            className={`${button} ${tab === name ? "bg-accent text-white" : ""}`}
          >
            {name === "Run" && !canDelete ? "Run details" : name}
          </button>
        ))}
      </div>

      {!canDelete && tab !== "Results" && (
        <div className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-3 text-sm">
          <p>
            Only the admin can run evals.{" "}
            {canEdit
              ? "You can add and edit this project's test cases."
              : project.demo
                ? "To write your own test cases, make your own copy."
                : "Its test cases can be changed by the browser that created it."}
          </p>
          {project.demo && !canEdit && <CopyButton projectId={project.id} onCopied={onCopied} />}
        </div>
      )}

      {!running && note && <p className="text-sm text-amber-600">{note}</p>}

      {tab === "Results" && <EvalResults project={project} />}
      {tab === "Results" && project.demo && !canEdit && <CopyButton projectId={project.id} onCopied={onCopied} />}

      {tab === "Run" && (
        <>
          {canDelete && (
          <div className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-3 text-sm">
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2">
                Check
                <select value={mode} onChange={(e) => setMode(e.target.value)} className={field}>
                  <option value="full">Search and answers</option>
                  <option value="search">Search only (no LLM)</option>
                </select>
              </label>
              {mode === "full" && catalog && (
                <label className="flex items-center gap-2">
                  Model
                  <select value={choice} onChange={(e) => setChoice(e.target.value)} className={field}>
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
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={rerank} onChange={(e) => setRerank(e.target.checked)} />
                Rerank
              </label>
              <label className="flex items-center gap-2">
                First
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={limit}
                  onChange={(e) => setLimit(e.target.value)}
                  placeholder="all"
                  className={`${field} w-20`}
                />
                cases
              </label>
            </div>
            {mode === "full" && (
              <label className="flex flex-col gap-1">
                Prompt to test
                <textarea
                  rows={6}
                  maxLength={4000}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  className={field}
                />
              </label>
            )}
            <p className="text-xs text-muted">
              Only a full run of every case with reranking can approve a prompt. Each case uses one embedding
              {rerank && ", one rerank"}
              {mode === "full" && " and two model calls"}.
            </p>
            <button type="button" onClick={start} disabled={running} className={`${button} self-start`}>
              {running ? "Running..." : "Run evals"}
            </button>
          </div>
          )}
          {running && <Progress run={run} note={note} />}
          {run && !running && ( // while running, Progress lists the cases
            <div className="flex flex-col gap-2 text-sm" aria-live="polite">
              {!finished && !running && (
                <p>
                  {run.results.length} of {run.total} cases done
                </p>
              )}
              <Report run={run} showAll />
              {canDelete && canSave && (
                <button type="button" onClick={savePrompt} disabled={saving} className={`${button} self-start`}>
                  {saving ? (
                    <Busy label="Saving..." />
                  ) : run.verdict === "warn" ? (
                    "Save this prompt anyway"
                  ) : (
                    "Save this prompt"
                  )}
                </button>
              )}
            </div>
          )}
        </>
      )}

      {tab === "Past runs" &&
        (runs === null ? (
          <p className="text-sm text-muted">Loading...</p>
        ) : runs.length === 0 ? (
          <p className="text-sm text-muted">No runs yet.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {runs.map((r) => (
              <li key={r.id} className="rounded-xl border border-line bg-surface p-3 text-sm">
                <p className="font-medium">
                  {new Date(r.created_at).toLocaleString()} · passed {r.passed} of {r.done}
                  {r.done < r.total &&
                    (r.active ? (
                      <span className="text-amber-600">
                        {" "}
                        · running, {r.done} of {r.total}
                      </span>
                    ) : (
                      ` · stopped at ${r.done}`
                    ))}
                </p>
                <p className="text-xs text-muted">
                  {r.setup.mode === "search" ? "Search only" : `${r.points} of ${r.done * 2} points · ${r.setup.answer_model}`}
                  {" · rerank "}
                  {r.setup.reranker === "off" ? "off" : "on"}
                  {r.setup.counts === false && " · trial run"}
                  {r.system_prompt === project.system_prompt && " · saved prompt"}
                </p>
                <div className="mt-2 flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      open(r.id);
                      setTab("Run");
                    }}
                    className={button}
                  >
                    View
                  </button>
                  {canDelete && r.done < r.total && !r.active && (
                    <button
                      type="button"
                      disabled={running}
                      onClick={() => go(() => apiFetch(`/api/evals/${r.id}`))}
                      className={button}
                    >
                      Resume
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        ))}

      {tab === "Test cases" && <EvalCases projectId={project.id} canEdit={canEdit} canDelete={canDelete} />}
    </section>
  );
}
