// Opening the passage behind a citation
import { OpenDoc } from "./doc-panel";
import { Source } from "./types";

const fileUrl = (id: number) => `/api/documents/${id}/file`;

export function toDoc(source: Source): OpenDoc {
  return {
    id: source.document_id!,
    name: source.document,
    page: Number(/^Page (\d+)$/.exec(source.heading)?.[1]) || undefined,
    section: source.heading || undefined,
  };
}

// PDFs jump to a page. Other files are previews in which the section is highlighted.
export function viewUrl(doc: OpenDoc) {
  const url = fileUrl(doc.id);
  if (doc.name.toLowerCase().endsWith(".pdf")) return `${url}#navpanes=0&view=FitH${doc.page ? `&page=${doc.page}` : ""}`;
  return doc.section ? `${url}?section=${encodeURIComponent(doc.section)}#cited` : url;
}

// Without a side panel to use, the document opens in a new tab
export function openSource(source: Source | undefined, onOpen?: (doc: OpenDoc) => void) {
  if (!source?.document_id) return;
  if (onOpen) onOpen(toDoc(source));
  else window.open(viewUrl(toDoc(source)), "_blank", "noopener");
}
