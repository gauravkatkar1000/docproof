"use client"; // the thinking behind the demo, in five short blocks under the project list

import { useEffect, useState } from "react";
import { apiFetch } from "./admin";

const REPO = "https://github.com/gauravkatkar1000/docproof";

type Score = { passed: number; total: number };

export default function HowItWorks({ demoId }: { demoId: number }) {
  const [runs, setRuns] = useState<Score[] | null>(null); // full runs, oldest first; null while loading

  useEffect(() => {
    let stale = false;
    apiFetch(`/api/collections/${demoId}/eval-results`)
      .then((response) => (response.ok ? response.json() : Promise.reject()))
      .then((loaded: Score[]) => !stale && setRuns(loaded))
      .catch(() => !stale && setRuns([])); // the story still reads without the numbers
    return () => {
      stale = true;
    };
  }, [demoId]);

  const first = runs?.[0];
  const latest = runs?.at(-1);
  const steps: { title: React.ReactNode; text: string; why: string }[] = [
    {
      title: "Find",
      text: "It pulls the 20 closest passages, then a second model picks the best 10.",
      why: "The closest match isn't always the one that answers the question.",
    },
    {
      title: "Answer",
      text: "The model is told to answer only from those passages and to cite them.",
      why: "You can click a citation and check the answer yourself.",
    },
    {
      title: (
        <a href="#evals" className="tap underline underline-offset-4">
          Test
        </a>
      ),
      text: "Each project has its own questions: 30 for HR, 20 for SDE. Both cover typos, Hinglish, trick questions and things the files don't say, and SDE's add beginner basics like “What is Git?”.",
      why: "A prompt change that fixes one answer can break another.",
    },
  ];
  const score = (label: string, run: Score, tone: string) => (
    <p>
      <span className={`block text-2xl font-semibold tabular-nums ${tone}`}>
        {run.passed}/{run.total}
      </span>
      <span className="text-xs text-muted">{label}</span>
    </p>
  );
  const box = "rounded-xl border bg-surface p-4 text-sm";

  return (
    <section aria-labelledby="how-it-works" className="flex flex-col gap-3">
      <h3 id="how-it-works" className="text-xl font-semibold">
        How it works, and why
      </h3>

      <ol className="grid gap-3 sm:grid-cols-2">
        {steps.map((step, index) => (
          <li key={index} className={`${box} flex flex-col gap-2 border-line`}>
            <div className="flex items-center gap-2">
              <span aria-hidden className="flex size-6 items-center justify-center rounded-full bg-accent text-xs text-white">
                {index + 1}
              </span>
              <h4 className="font-medium">{step.title}</h4>
            </div>
            <p>{step.text}</p>
            <p className="mt-auto border-t border-line pt-2 text-muted">Why: {step.why}</p>
          </li>
        ))}

        {/* the fourth box sits beside Test, so the grid stays even */}
        <li className={`${box} flex flex-col gap-2 border-line`}>
          <h4 className="font-medium">What went wrong (HR demo)</h4>
          {runs === null ? (
            // one loader for the numbers and the sentence, so neither arrives half written
            <div role="status" className="flex min-h-28 flex-1 items-center justify-center gap-2 text-muted">
              <span aria-hidden className="size-5 animate-spin rounded-full border-2 border-line border-t-accent" />
              Loading scores...
            </div>
          ) : (
            <>
              {first && latest && (
                <div aria-hidden className="flex items-center gap-4">
                  {score("first full run", first, "text-muted")}
                  <span className="text-muted">→</span>
                  {score("latest", latest, "text-green-500")}
                </div>
              )}
              <p>
                {first && `The first full run passed ${first.passed} of ${first.total}. `}
                I fixed the prompt and the grader, then replaced the documents and added harder cases.
                {latest && ` It now passes ${latest.passed} of ${latest.total}.`}
              </p>
              <a href={`#evals/${demoId}`} className="tap mt-auto self-start underline">
                See each run →
              </a>
            </>
          )}
        </li>

        <li className={`${box} border-amber-600/60 sm:col-span-2`}>
          <h4 className="font-medium text-amber-600">What it doesn&apos;t prove</h4>
          <p className="mt-2">
            It&apos;s one small set of documents, and I tuned it on the same questions. Next I&apos;d test it on questions
            it has never seen.
          </p>
        </li>
      </ol>

      <a href={REPO} target="_blank" rel="noreferrer" className="tap self-start text-sm underline">
        Read the code →
      </a>
    </section>
  );
}
