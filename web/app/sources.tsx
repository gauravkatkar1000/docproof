import { OpenDoc } from "./doc-panel";
import { displayName } from "./names";
import { toDoc, viewUrl } from "./open-source";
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
  // Numbers stay as in the answer, whichever list a passage is in
  const passages = (wanted: boolean) =>
    sources.map((source, index) =>
      cited.has(index + 1) !== wanted ? null : (
            <li key={index} className={cited.has(index + 1) ? "" : "text-muted"}>
              <p className="font-medium">
                [{index + 1}]{" "}
                {source.document_id && onOpen ? (
                  <button
                    type="button"
                    onClick={() => onOpen(toDoc(source))}
                    className="underline"
                  >
                    {displayName(source.document)}
                  </button>
                ) : source.document_id ? (
                  <a href={viewUrl(toDoc(source))} target="_blank" rel="noopener" className="underline">
                    {displayName(source.document)}
                  </a>
                ) : (
                  displayName(source.document)
                )}
                {source.heading && <span className="text-muted"> · {source.heading}</span>}
                {cited.has(index + 1) && <span className="text-accent"> · used</span>}
              </p>
              <p className="mt-1 whitespace-pre-wrap break-words text-xs text-muted">{source.excerpt}</p>
            </li>
      ),
    );
  return (
    <details className="min-w-0 rounded-xl border border-line bg-surface px-3 py-2 text-sm [overflow-wrap:anywhere]">
      <summary className="text-muted">
        {used.length ? <span className="text-foreground">Used: {used.map(displayName).join(", ")}</span> : "No document was cited"}
        {unused.length > 0 && <span> · Searched, not used: {unused.map(displayName).join(", ")}</span>}
        {reranked && <span> · reranked</span>}
      </summary>
      {cited.size > 0 && <ol className="mt-2 flex flex-col gap-3">{passages(true)}</ol>}
      {sources.some((_, index) => !cited.has(index + 1)) && (
        <details className="mt-2">
          <summary className="text-muted">See other passages searched</summary>
          <ol className="mt-2 flex flex-col gap-3">{passages(false)}</ol>
        </details>
      )}
    </details>
  );
}
