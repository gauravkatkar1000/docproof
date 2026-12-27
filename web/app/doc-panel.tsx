"use client"; // the document shown beside the chat

import { displayName } from "./names";
import { viewUrl } from "./open-source";

export type OpenDoc = { id: number; name: string; page?: number; section?: string };

export default function DocPanel({ doc, onClose }: { doc: OpenDoc; onClose: () => void }) {
  const url = `/api/documents/${doc.id}/file`;
  const src = viewUrl(doc);

  return (
    // On small screens it covers the chat; from "lg" up the two sit side by side
    <section
      aria-label={`Document: ${displayName(doc.name)}`}
      className="flex min-w-0 flex-1 flex-col border-l border-line bg-surface"
    >
      <div className="flex items-center gap-3 border-b border-line px-3 py-2 text-sm">
        <h2 className="min-w-0 flex-1 truncate font-medium">{displayName(doc.name)}</h2>
        <a href={src} target="_blank" rel="noopener" className="tap text-muted underline">
          New tab
        </a>
        <a href={`${url}?download=1`} className="tap text-muted underline">
          Download
        </a>
        <button type="button" onClick={onClose} aria-label="Close document" className="px-1 text-muted">
          ✕
        </button>
      </div>
      {doc.name.toLowerCase().endsWith(".pdf") && doc.page && (
        <p className="border-b border-line px-3 py-1 text-xs text-muted">
          Opened at cited page {doc.page}. Passages aren&apos;t highlighted in PDFs.
        </p>
      )}
      {/* key: reload when the page number changes. The server never sends uploads as their own HTML. */}
      <iframe key={src} src={src} title={displayName(doc.name)} className="min-h-0 flex-1" />
    </section>
  );
}
