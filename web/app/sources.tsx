import { OpenDoc } from "./doc-panel";
import { Source } from "./types";

// Numbers match the [1], [2] citations in the answer
type Props = {
  sources: Source[];
  onOpen?: (doc: OpenDoc) => void; // without it, names open in a new tab
};

export default function Sources({ sources, onOpen }: Props) {
  if (sources.length === 0) return null;
  return (
    <details className="rounded-xl border border-line bg-surface px-3 py-2 text-sm">
      <summary className="text-muted">
        {sources.length} passages searched: {[...new Set(sources.map((s) => s.document))].join(", ")}
      </summary>
      <ol className="mt-2 flex flex-col gap-3">
        {sources.map((source, index) => (
          <li key={index}>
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
            </p>
            <p className="mt-1 whitespace-pre-wrap break-words text-xs text-muted">{source.excerpt}</p>
          </li>
        ))}
      </ol>
    </details>
  );
}
