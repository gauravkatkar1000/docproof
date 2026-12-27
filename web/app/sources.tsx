import { OpenDoc } from "./doc-panel";
import { citedNumbers, Source } from "./types";

// Numbers match the [1], [2] citations in the answer
type Props = {
  sources: Source[];
  answer: string; // to see which ones it cited
  reranked?: boolean;
  onOpen?: (doc: OpenDoc) => void; // without it, names open in a new tab
};

export default function Sources({ sources, answer, reranked, onOpen }: Props) {
  if (sources.length === 0) return null;
  const cited = citedNumbers(answer);
  const names = (list: Source[]) => [...new Set(list.map((s) => s.document))];
  const used = names(sources.filter((_, index) => cited.has(index + 1)));
  const unused = names(sources).filter((name) => !used.includes(name));
  return (
    <details className="min-w-0 rounded-xl border border-line bg-surface px-3 py-2 text-sm [overflow-wrap:anywhere]">
      <summary className="text-muted">
        {used.length ? <span className="text-foreground">Used: {used.join(", ")}</span> : "No document was cited"}
        {unused.length > 0 && <span> · Searched, not used: {unused.join(", ")}</span>}
        {reranked && <span> · reranked</span>}
      </summary>
      <ol className="mt-2 flex flex-col gap-3">
        {sources.map((source, index) => (
          <li key={index} className={cited.has(index + 1) ? "" : "opacity-50"}>
            <p className="font-medium">
              [{index + 1}]{" "}
              {source.document_id && onOpen ? (
                <button
                  type="button"
                  onClick={() =>
                    onOpen({
                      id: source.document_id!,
                      name: source.document,
                      page: Number(/^Page (\d+)$/.exec(source.heading)?.[1]) || undefined,
                    })
                  }
                  className="underline"
                >
                  {source.document}
                </button>
              ) : source.document_id ? (
                <a href={`/api/documents/${source.document_id}/file`} target="_blank" rel="noopener" className="underline">
                  {source.document}
                </a>
              ) : (
                source.document
              )}
              {source.heading && <span className="text-muted"> · {source.heading}</span>}
              {cited.has(index + 1) && <span className="text-accent"> · used</span>}
            </p>
            <p className="mt-1 whitespace-pre-wrap break-words text-xs text-muted">{source.excerpt}</p>
          </li>
        ))}
      </ol>
    </details>
  );
}
