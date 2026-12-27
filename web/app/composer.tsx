"use client";

import { FormEvent, KeyboardEvent } from "react";
import { Catalog, PROVIDER_NAMES } from "./types";

type Props = {
  question: string;
  onQuestion: (question: string) => void;
  catalog: Catalog | null;
  choice: string; // "provider|model"
  onChoice: (choice: string) => void;
  promptState: string;
  onEditPrompt: () => void;
  memoryState: string;
  onEditMemory: () => void;
  loading: boolean;
  blocked?: boolean; // no consent yet
  onSend: (question: string) => void;
};

export default function Composer(props: Props) {
  const { catalog, choice, loading, question, onQuestion } = props;
  const provider = choice.split("|")[0];
  const canSend = !loading && !props.blocked && question.trim() !== "";

  function send(event: FormEvent) {
    event.preventDefault();
    if (!canSend) return; // one request at a time saves free quota
    props.onSend(question.trim());
    onQuestion("");
  }

  // Enter sends, Shift+Enter adds a new line
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }

  return (
    <form onSubmit={send} className="relative rounded-2xl border border-line bg-surface p-2 focus-within:border-accent">
      <label htmlFor="question" className="sr-only">
        Question
      </label>
      <textarea
        id="question"
        rows={1}
        maxLength={2000}
        value={question}
        onChange={(event) => onQuestion(event.target.value)}
        onKeyDown={onKeyDown}
        placeholder="Ask a question"
        className="max-h-40 w-full resize-none bg-transparent px-2 py-2 outline-none [field-sizing:content] max-md:pr-20"
      />
      <div className="flex items-center gap-1.5 md:flex-wrap md:gap-2">
        {catalog && (
          <>
            {catalog.available.length > 1 && (
            <select
              aria-label="Provider"
              value={provider}
              onChange={(event) => {
                const next = event.target.value;
                // Each provider has its own models, so switch to its default
                props.onChoice(`${next}|${catalog.default_models[next]}`);
              }}
              className="rounded-lg border border-line bg-surface px-2 py-1.5 text-sm"
            >
              {catalog.available.map((name) => (
                <option key={name} value={name}>
                  {PROVIDER_NAMES[name] ?? name}
                </option>
              ))}
            </select>
            )}
            <select
              aria-label="Model"
              value={choice}
              onChange={(event) => props.onChoice(event.target.value)}
              className="min-w-0 flex-1 truncate rounded-lg border border-line bg-surface px-1 py-1.5 text-xs md:w-44 md:flex-none md:px-2 md:text-sm"
            >
              {/* Blocked models aren't offered: why they are blocked is our business */}
              {catalog.models
                .filter((m) => m.provider === provider && !m.blocked)
                .map((m) => (
                  <option key={m.id} value={`${provider}|${m.id}`}>
                    {m.label}
                  </option>
                ))}
            </select>
          </>
        )}
        {catalog && (
          <button
            type="button"
            onClick={props.onEditPrompt}
            // Phones have no room for the state, so a change from the usual one shows as a coloured border
            className={`shrink-0 whitespace-nowrap rounded-lg border px-2 py-1.5 text-xs hover:border-accent md:px-3 md:text-sm ${props.promptState === "saved" ? "border-line" : "border-line max-md:border-accent"}`}
          >
            Instructions <span className="text-muted max-md:hidden">· {props.promptState}</span>
          </button>
        )}
        {catalog && (
          <button
            type="button"
            onClick={props.onEditMemory}
            // Phones have no room for the state, so a change from the usual one shows as a coloured border
            className={`shrink-0 whitespace-nowrap rounded-lg border px-2 py-1.5 text-xs hover:border-accent md:px-3 md:text-sm ${props.memoryState === "default" ? "border-line" : "border-line max-md:border-accent"}`}
          >
            Memory rules <span className="text-muted max-md:hidden">· {props.memoryState}</span>
          </button>
        )}
        <button
          disabled={!canSend}
          className="rounded-lg bg-accent px-4 py-1.5 text-sm font-medium text-white disabled:opacity-40 max-md:absolute max-md:right-2 max-md:top-2 md:ml-auto"
        >
          {loading ? "Sending..." : "Send"}
        </button>
      </div>
    </form>
  );
}
