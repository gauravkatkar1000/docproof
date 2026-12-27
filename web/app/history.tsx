"use client";

import { useEffect, useState } from "react";

type Item = {
  id: number;
  created_at: string;
  question: string;
  answer: string | null;
  error: string | null;
  status_code: number;
  model: string;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
  latency_ms: number;
};

type Log = {
  totals: { requests: number; input_tokens: number; output_tokens: number; cost_usd: number };
  items: Item[];
};

// Costs are tiny, so two decimals would show $0.00
const usd = (value: number) => `$${value.toFixed(6)}`;

// "version" changes after each question, which makes the list reload
export default function History({ version }: { version: number }) {
  const [log, setLog] = useState<Log | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let stale = false; // ignore a slow reply if a newer one was requested
    fetch("/api/requests")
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
  }, [version]);

  if (failed) return <p className="text-red-600">Could not load the request history.</p>;
  if (!log) return <p className="opacity-60">Loading history...</p>;

  const { totals, items } = log;
  return (
    <section className="flex flex-col gap-3 border-t border-foreground/20 pt-6">
      <h2 className="text-lg font-semibold">Usage</h2>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ["Requests", totals.requests.toLocaleString()],
          ["Input tokens", totals.input_tokens.toLocaleString()],
          ["Output tokens", totals.output_tokens.toLocaleString()],
          ["Cost at paid rates", usd(totals.cost_usd)],
        ].map(([label, value]) => (
          <div key={label} className="rounded-lg border border-foreground/20 p-3">
            <dt className="text-xs opacity-60">{label}</dt>
            <dd className="font-mono">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs opacity-60">You pay nothing on the free tier.</p>

      <ul className="flex flex-col gap-2">
        {items.map((item) => (
          <li key={item.id} className="rounded-lg border border-foreground/20 p-3">
            <details>
              <summary className="cursor-pointer">
                <span className="break-words">{item.question}</span>
                <span className="block font-mono text-xs opacity-60">
                  {new Date(item.created_at).toLocaleString()} · {item.model} · HTTP {item.status_code} ·{" "}
                  {item.input_tokens} in / {item.output_tokens} out · {usd(item.cost_usd)} ·{" "}
                  {(item.latency_ms / 1000).toFixed(1)}s
                </span>
              </summary>
              <p className={`mt-2 whitespace-pre-wrap break-words ${item.error ? "text-red-600" : ""}`}>
                {item.answer ?? item.error}
              </p>
            </details>
          </li>
        ))}
      </ul>
    </section>
  );
}
