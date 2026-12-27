"use client"; // the document shown beside the chat

export type OpenDoc = { id: number; name: string; page?: number };

export default function DocPanel({ doc, onClose }: { doc: OpenDoc; onClose: () => void }) {
  const url = `/api/documents/${doc.id}/file`;
  // Hints for PDF viewers: no thumbnail strip, fit the width, jump to the cited page
  const src = doc.name.toLowerCase().endsWith(".pdf")
    ? `${url}#navpanes=0&view=FitH${doc.page ? `&page=${doc.page}` : ""}`
    : url;

  return (
    // On small screens it covers the chat; from "lg" up the two sit side by side
    <section
      aria-label={`Document: ${doc.name}`}
      className="flex min-w-0 flex-1 flex-col border-l border-line bg-surface"
    >
      <div className="flex items-center gap-3 border-b border-line px-3 py-2 text-sm">
        <h2 className="min-w-0 flex-1 truncate font-medium">{doc.name}</h2>
        <a href={src} target="_blank" rel="noopener" className="text-muted underline">
          New tab
        </a>
        <a href={`${url}?download=1`} className="text-muted underline">
          Download
        </a>
        <button type="button" onClick={onClose} aria-label="Close document" className="px-1 text-muted">
          ✕
        </button>
      </div>
      {/* key: reload when the page number changes. The server never sends uploads as their own HTML. */}
      <iframe key={src} src={src} title={doc.name} className="min-h-0 flex-1" />
    </section>
  );
}
