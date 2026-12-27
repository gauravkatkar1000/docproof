"use client";

import { useEffect, useState } from "react";
import Markdown from "./markdown";
import { apiFetch } from "./admin";
import Sources from "./sources";
import { openSource } from "./open-source";
import { describeTimings, Timings } from "./timings";
import { Source, usd } from "./types";
import { OpenDoc } from "./doc-panel";

type Item = {
  id: number;
  created_at: string;
  question: string;
  answer: string | null;
  error: string | null;
  system_prompt: string | null;
  collection: string | null;
  sources: Source[] | null;
  status_code: number;
  model: string;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
  latency_ms: number;
  timings?: Timings | null;
};

type Log = {
  totals: { requests: number; input_tokens: number; output_tokens: number; cost_usd: number };
  items: Item[];
};

type Props = {
  version: number; // changes after each question, which makes the list reload
  projectId?: number; // show one project only
  narrow?: boolean; // in the side panel
  onOpen?: (doc: OpenDoc) => void;
};

export default function History({ version, projectId, narrow, onOpen }: Props) {
  const [log, setLog] = useState<Log | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let stale = false; // ignore a slow reply if a newer one was requested
    apiFetch(projectId ? `/api/requests?collection_id=${projectId}` : "/api/requests")
      .then((response) => (response.ok ? response.json() : Promise.reject()))
      .then((data: Log) => {
        if (stale) return;
        setLog(data);
        setFailed(false);
      })
      .catch(() => {
        if (!stale) setFailed(true);
      });
    return () => {
      stale = true;
    };
  }, [version, projectId]);

  if (failed) return <p className="text-red-500">Could not load the request history.</p>;
  if (!log) return <p className="opacity-60">Loading history...</p>;

  const { totals, items } = log;
  return (
    <section className="flex flex-col gap-4">
      <h2 className="sr-only">Usage</h2>
      <dl className={`grid grid-cols-2 gap-3 ${narrow ? "" : "sm:grid-cols-4"}`}>
        {[
          ["Requests", totals.requests.toLocaleString()],
          ["Input tokens", totals.input_tokens.toLocaleString()],
          ["Output tokens", totals.output_tokens.toLocaleString()],
          ["Cost at paid rates", usd(totals.cost_usd)],
        ].map(([label, value]) => (
          <div key={label} className="rounded-xl border border-line bg-surface p-3">
            <dt className="text-xs opacity-60">{label}</dt>
            <dd className="font-mono">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-muted">
        The totals cover all {totals.requests.toLocaleString()} requests; the list shows the latest {items.length}. You pay
        nothing on the free tier.
      </p>

      {items.length === 0 && <p className="text-sm text-muted">No questions yet.</p>}
      <ul className="flex flex-col gap-2">
        {items.map((item) => (
          <li key={item.id} className="rounded-xl border border-line bg-surface p-3">
            <details>
              <summary className="cursor-pointer">
                <span className="break-words">{item.question}</span>
                <span className="block font-mono text-xs opacity-60">
                  {new Date(item.created_at).toLocaleString()} · {!projectId && item.collection ? `${item.collection} · ` : ""}{item.model} · HTTP {item.status_code} ·{" "}
                  {item.input_tokens} in / {item.output_tokens} out · {usd(item.cost_usd)} ·{" "}
                  {(item.latency_ms / 1000).toFixed(1)}s
                </span>
              </summary>
              {item.timings && describeTimings(item.timings) && (
                <p className="mt-2 text-xs text-muted">Time: {describeTimings(item.timings)}</p>
              )}
              <div className="mt-3">
                {item.answer !== null ? (
                  <Markdown
                    text={item.answer}
                    citations={item.sources?.length}
                    onCite={(n) => openSource(item.sources?.[n - 1], onOpen)}
                  />
                ) : (
                  <p className="text-sm text-red-500">{item.error}</p>
                )}
              </div>
              <div className="mt-2">
                <Sources sources={item.sources ?? []} answer={item.answer ?? ""} onOpen={onOpen} />
              </div>
              {item.system_prompt !== null && (
                <p className="mt-2 whitespace-pre-wrap break-words border-t border-line pt-2 text-xs opacity-60">
                  System prompt: {item.system_prompt || "none"}
                </p>
              )}
            </details>
          </li>
        ))}
      </ul>
    </section>
  );
}
