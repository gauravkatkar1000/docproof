// What a first-time visitor reads: what this is, where to try it and who built it
import { Collection } from "./types";

const LINKS = [
  ["GitHub", "https://github.com/gauravkatkar1000/docproof"],
  ["LinkedIn", "https://linkedin.com/in/gauravkatkar1000"],
  ["Portfolio", "https://gauravkatkar1000.vercel.app"],
];
const primary = "tap rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white";
const secondary = "tap rounded-lg border border-line px-4 py-2 text-sm";

export default function Intro({ demo, sde }: { demo?: Collection; sde?: Collection }) {
  return (
    <div className="flex flex-col gap-3">
      <h2 className="text-3xl font-semibold leading-tight">Ask your documents. Check every answer.</h2>
      <p className="text-muted">
        It answers only from the files, cites the source, and says so when the answer isn&apos;t there.
      </p>
      {demo && (
        <div className="flex flex-wrap gap-2">
          <a href={`#project/${demo.id}`} className={primary}>
            Try the HR demo
          </a>
          {sde && (
            <a href={`#project/${sde.id}`} className={primary}>
              Try the SDE demo
            </a>
          )}
          <a href="#evals" className={secondary}>
            See the eval results
          </a>
        </div>
      )}
      <p className="text-xs text-muted">
        Demo on free AI plans, with sample documents (the HR company is made up). Answers can be wrong, so check the
        cited source.
      </p>
      <p className="text-xs text-muted">Next.js · FastAPI · Postgres with pgvector · Gemini · Cohere Rerank</p>
      <p className="text-xs text-muted">
        Built by Gaurav Katkar
        {LINKS.map(([label, href]) => (
          <span key={label}>
            {" · "}
            <a href={href} target="_blank" rel="noreferrer" className="tap underline">
              {label}
            </a>
          </span>
        ))}
      </p>
    </div>
  );
}
