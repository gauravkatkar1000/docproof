"use client"; // a project's evals: run them, look at earlier runs, edit the test cases

import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "./admin";
import EvalCases from "./eval-cases";
import { when } from "./history";
import RunDrawer from "./run-drawer";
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
  admin: boolean; // only the admin runs evals, edits test cases and saves instructions
};

/** "gemini/gemini-3.5-flash-lite" is too long to read: keep the model's own name */
const modelName = (full: string) => full.split("/").pop();

const TABS = ["Results", "Run", "Past runs", "Test cases"] as const;
const button = "rounded-lg border border-line px-3 py-1.5 text-sm disabled:opacity-40";
const field = "rounded-lg border border-line bg-surface px-2 py-1.5 text-sm";

export default function Evals({ project, catalog, onSaved, admin }: Props) {
  const [tab, setTab] = useState<(typeof TABS)[number]>("Results"); // what people come to see; an admin clicks Run
  const [runs, setRuns] = useState<Summary[] | null>(null);
  const [run, setRun] = useState<Run | null>(null); // the one on screen
  const [running, setRunning] = useState(false);
  const [viewing, setViewing] = useState<number | null>(null); // the past run in the side panel
  const [viewed, setViewed] = useState<Run | null>(null);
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
    setViewed(null); // not the run looked at before
    setViewing(id);
    const response = await apiFetch(`/api/evals/${id}`);
    if (!response.ok) return setNote(await errorFrom(response));
    setViewed(await response.json());
  }

  async function savePrompt(tested: Run) {
    setSaving(true);
    setNote("");
    try {
      const response = await apiFetch(`/api/collections/${project.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ system_prompt: tested.system_prompt, eval_run_id: tested.id }),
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
  // Saving is offered only for a full run of instructions that aren't the saved ones already
  const saveButton = (tested: Run | null) =>
    admin &&
    tested &&
    tested.results.length >= tested.total &&
    tested.verdict &&
    tested.verdict !== "block" &&
    tested.system_prompt !== project.system_prompt && (
      <button type="button" onClick={() => savePrompt(tested)} disabled={saving} className={`${button} self-start`}>
        {saving ? <Busy label="Saving..." /> : tested.verdict === "warn" ? "Save this prompt anyway" : "Save this prompt"}
      </button>
    );

  return (
    <section className="mx-auto flex max-w-3xl flex-col gap-4 px-4 py-6">
      <div role="tablist" className="flex gap-2">
        {/* Visitors can't run anything, so that tab only appears for a run they opened */}
        {TABS.filter((name) => name !== "Run" || admin).map((name) => (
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
            {name}
          </button>
        ))}
      </div>

      {!admin && tab !== "Results" && (
        <p className="rounded-xl border border-line bg-surface p-3 text-sm">
          Read only: running evals and editing test cases is for the admin.
        </p>
      )}

      {!running && note && <p className="text-sm text-amber-600">{note}</p>}

      {tab === "Results" && <EvalResults project={project} />}
      {tab === "Run" && (
        <>
          {admin && (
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
              {saveButton(run)}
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
            {runs.map((r) => {
              const unfinished = r.done < r.total;
              return (
                <li key={r.id} className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-3 text-sm">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <p className="text-base font-semibold">
                      {!unfinished ? (
                        `${r.passed} of ${r.total} passed`
                      ) : (
                        <span className={r.active ? "text-amber-600" : ""}>
                          {r.active ? "Running" : "Stopped"}: {r.done} of {r.total} done, {r.passed} passed
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-muted">{when(r.created_at)}</p>
                  </div>
                  {/* green passed, red failed, and grey for the cases that never ran */}
                  <span
                    role="img"
                    aria-label={`${r.passed} passed, ${r.done - r.passed} failed, ${r.total - r.done} not run`}
                    className="flex h-2 overflow-hidden rounded-full bg-gray-400/50"
                  >
                    <span className="bg-green-600" style={{ width: `${(100 * r.passed) / r.total}%` }} />
                    <span className="bg-red-500" style={{ width: `${(100 * (r.done - r.passed)) / r.total}%` }} />
                  </span>
                  <p className="text-xs text-muted">
                    {r.setup.mode === "search"
                      ? "Search only"
                      : `${r.points} of ${r.done * 2} points · ${modelName(String(r.setup.answer_model))}`}
                    {r.setup.reranker === "off" && " · rerank off"}
                    {r.setup.counts === false && " · trial run"}
                    {r.system_prompt === project.system_prompt && " · saved instructions"}
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => open(r.id)}
                      className={button}
                    >
                      View
                    </button>
                    {admin && unfinished && !r.active && (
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
              );
            })}
          </ul>
        ))}

      <RunDrawer
        open={viewing !== null}
        run={viewed}
        note={viewing !== null ? note : ""}
        onClose={() => {
          setViewing(null);
          setViewed(null); // a closed panel holds nothing
          setNote("");
        }}
      >
        {saveButton(viewed)}
      </RunDrawer>

      {tab === "Test cases" && <EvalCases projectId={project.id} canEdit={admin} />}
    </section>
  );
}
