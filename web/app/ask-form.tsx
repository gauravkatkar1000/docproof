"use client"; // runs in the browser: it has state and handles events

import { FormEvent, KeyboardEvent, useEffect, useState } from "react";

type Result = { status: number; seconds: string; text: string };
type ModelOption = { provider: string; id: string; label: string; blocked: string | null };
type Providers = {
  default: string;
  available: string[];
  default_models: Record<string, string>;
  models: ModelOption[];
};

const LABELS: Record<string, string> = { gemini: "Gemini", groq: "Groq" };

// FastAPI sends a string for our errors and a list for validation errors
function errorText(body: { detail?: string | { msg: string }[] }): string {
  if (typeof body.detail === "string") return body.detail;
  return body.detail?.[0]?.msg ?? "Request failed.";
}

export default function AskForm({ onAnswered }: { onAnswered: () => void }) {
  const [question, setQuestion] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [failure, setFailure] = useState("");
  const [catalog, setCatalog] = useState<Providers | null>(null);
  const [provider, setProvider] = useState(""); // empty means the server's default
  const [model, setModel] = useState("");

  const models = catalog?.models.filter((m) => m.provider === provider) ?? [];
  const hasBlocked = models.some((m) => m.blocked);

  // Each provider has its own models, so changing one resets the other
  function chooseProvider(name: string, from: Providers) {
    setProvider(name);
    setModel(from.default_models[name] ?? "");
  }

  // Ask the API which providers have keys, once, when the page opens
  useEffect(() => {
    fetch("/api/providers")
      .then((response) => (response.ok ? response.json() : Promise.reject()))
      .then((data: Providers) => {
        setCatalog(data);
        const first = data.available.includes(data.default) ? data.default : data.available[0];
        if (first) chooseProvider(first, data);
      })
      .catch(() => {}); // without the list, the server's default is used
  }, []);

  async function ask(event: FormEvent) {
    event.preventDefault(); // stop the browser reloading the page
    if (loading || !question.trim()) return; // one request at a time saves free quota
    setLoading(true);
    setResult(null);
    setFailure("");
    const started = performance.now();
    try {
      const response = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question, provider: provider || undefined, model: model || undefined }),
      });
      // A proxy error isn't JSON, so don't assume it parses
      const body = await response.json().catch(() => ({ detail: "The API is not reachable." }));
      setResult({
        status: response.status,
        seconds: ((performance.now() - started) / 1000).toFixed(1),
        text: response.ok ? body.answer : errorText(body),
      });
    } catch {
      setFailure("Request failed. Is the web server running?");
    } finally {
      setLoading(false);
      onAnswered(); // failed requests are saved too
    }
  }

  // Enter sends, Shift+Enter adds a new line
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }

  return (
    <>
      <form onSubmit={ask} className="flex flex-col gap-3">
        <label htmlFor="question" className="sr-only">
          Question
        </label>
        <textarea
          id="question"
          rows={3}
          maxLength={2000}
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Ask a question about FastAPI"
          className="w-full rounded-lg border border-foreground/20 bg-transparent p-3"
        />
        <div className="flex flex-wrap items-center gap-4">
          <button
            disabled={loading || !question.trim()}
            className="rounded-lg bg-foreground px-5 py-2 text-background disabled:opacity-40"
          >
            {loading ? "Thinking..." : "Ask"}
          </button>
          {catalog && catalog.available.length > 0 && (
            <>
              <label className="flex items-center gap-2 text-sm">
                Provider
                <select
                  value={provider}
                  onChange={(event) => chooseProvider(event.target.value, catalog)}
                  disabled={loading}
                  className="rounded-lg border border-foreground/20 bg-background px-2 py-2"
                >
                  {catalog.available.map((name) => (
                    <option key={name} value={name}>
                      {LABELS[name] ?? name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-2 text-sm">
                Model
                <select
                  value={model}
                  onChange={(event) => setModel(event.target.value)}
                  disabled={loading}
                  className="w-52 truncate rounded-lg border border-foreground/20 bg-background px-2 py-2"
                >
                  {models.map((option) => (
                    <option key={option.id} value={option.id} disabled={Boolean(option.blocked)}>
                      {option.blocked ? `${option.label} (${option.blocked})` : option.label}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
        </div>
        {hasBlocked && (
          <p className="text-xs opacity-60">
            Greyed-out models are turned off for now, to stay within free limits and costs.
          </p>
        )}
      </form>

      <div aria-live="polite" className="flex flex-col gap-2">
        {failure && <p className="text-red-600">{failure}</p>}
        {result && (
          <>
            <p className="text-sm opacity-60">
              HTTP {result.status} in {result.seconds}s
            </p>
            {/* React escapes this, so model output can't run as HTML */}
            <p className={`whitespace-pre-wrap break-words ${result.status === 200 ? "" : "text-red-600"}`}>
              {result.text}
            </p>
          </>
        )}
      </div>
    </>
  );
}
