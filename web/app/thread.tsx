"use client";

import { useEffect, useRef } from "react";
import Markdown from "./markdown";
import { OpenDoc } from "./doc-panel";
import Sources from "./sources";
import { Collection, Turn, usd } from "./types";

const EXAMPLES = [
  "How do path parameters work?",
  "What does Depends do?",
  "When should a route be async def?",
  "How do I validate a request body?",
];

type Props = {
  turns: Turn[];
  project: Collection | null;
  onPick: (question: string) => void;
  onOpen: (doc: OpenDoc) => void;
};

export default function Thread({ turns, project, onPick, onOpen }: Props) {
  const latest = useRef<HTMLElement>(null);

  // Show the latest exchange from its start, so long answers are read from the top
  useEffect(() => {
    latest.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [turns]);

  if (turns.length === 0 && project) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
        <h2 className="text-2xl font-semibold">Ask about {project.name}</h2>
        <p className="text-sm text-muted">
          {project.documents
            ? "Answers come only from this project's documents, with sources."
            : "Add documents from the sidebar to start asking."}
        </p>
      </div>
    );
  }

  if (turns.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-6 text-center">
        <div>
          <h2 className="text-2xl font-semibold">Ask about FastAPI</h2>
          <p className="mt-2 text-sm text-muted">
            Answers come from the model&apos;s own knowledge. Open a project to answer from documents.
          </p>
        </div>
        <ul className="grid w-full gap-2 sm:grid-cols-2">
          {EXAMPLES.map((example) => (
            <li key={example}>
              <button
                type="button"
                onClick={() => onPick(example)}
                className="h-full w-full rounded-xl border border-line bg-surface p-3 text-left text-sm hover:border-accent"
              >
                {example}
              </button>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8" aria-live="polite">
      {turns.map((turn, index) => (
        <article
          key={turn.id}
          ref={index === turns.length - 1 ? latest : undefined}
          className="flex min-w-0 scroll-mt-4 flex-col gap-3 [overflow-wrap:anywhere]"
        >
          <p className="max-w-[85%] self-end whitespace-pre-wrap break-words rounded-2xl rounded-br-sm bg-accent px-4 py-2 text-white">
            {turn.question}
          </p>

          {turn.answer !== undefined ? (
            <>
              <Markdown text={turn.answer} />
              <Sources sources={turn.sources ?? []} answer={turn.answer} reranked={turn.reranked} onOpen={onOpen} />
              {turn.not_searched && turn.not_searched.length > 0 && (
                <p className="text-xs text-amber-600">
                  Not searched because not ready: {turn.not_searched.join(", ")}
                </p>
              )}
            </>
          ) : turn.error ? (
            <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm">
              <p>{turn.error}</p>
              <button type="button" onClick={() => onPick(turn.question)} className="mt-2 underline">
                Try again
              </button>
            </div>
          ) : (
            <p className="animate-pulse text-sm text-muted">Thinking...</p>
          )}

          {turn.meta && (
            <p className="text-xs text-muted">
              {turn.meta.model} · {turn.seconds}s · {turn.meta.input_tokens} in /{" "}
              {turn.meta.output_tokens} out · {usd(turn.meta.cost_usd)}
            </p>
          )}
        </article>
      ))}
    </div>
  );
}
