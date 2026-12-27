"use client"; // the test cases: what is asked, and what a good answer and search look like

import { useEffect, useState } from "react";
import { apiFetch } from "./admin";
import { errorFrom } from "./types";

type Sections = Record<string, string[]>; // part of a file name -> headings

type Case = {
  id: string;
  type: string;
  question: string;
  expected: string;
  sections: Sections;
  optional: Sections;
  must_include: string[];
  must_not_include: string[];
};

type Data = { source: "file" | "project" | "none"; cases: Case[]; headings: { document: string; heading: string }[] };

const button = "rounded-lg border border-line px-3 py-1.5 text-sm disabled:opacity-40";
const field = "rounded-lg border border-line bg-surface px-2 py-1.5 text-sm";
const lines = (text: string) => text.split("\n").map((line) => line.trim()).filter(Boolean);

const has = (sections: Sections, document: string, heading: string) =>
  Object.entries(sections).some(([part, headings]) => document.includes(part) && headings.includes(heading));

// Ticking or unticking one heading; whole file names are used for new entries
function toggle(sections: Sections, document: string, heading: string): Sections {
  const on = !has(sections, document, heading);
  const next: Sections = {};
  for (const [part, headings] of Object.entries(sections)) {
    const kept = document.includes(part) ? headings.filter((h) => h !== heading) : headings;
    if (kept.length) next[part] = kept;
  }
  if (on) next[document] = [...(next[document] ?? []), heading];
  return next;
}

type CasesProps = { projectId: number; canEdit: boolean; canDelete: boolean };

export default function EvalCases({ projectId, canEdit, canDelete }: CasesProps) {
  const url = `/api/collections/${projectId}/eval-cases`;
  const [data, setData] = useState<Data | null>(null);
  const [editing, setEditing] = useState<{ index: number; draft: Case } | null>(null); // index -1 = new
  const [removing, setRemoving] = useState<string | null>(null); // delete needs two clicks
  const [message, setMessage] = useState("");

  useEffect(() => {
    apiFetch(url)
      .then((response) => (response.ok ? response.json() : Promise.reject()))
      .then((loaded: Data) => setData(loaded))
      .catch(() => setMessage("Could not load the test cases."));
  }, [url]);

  async function send(method: "PUT" | "DELETE", cases?: Case[]) {
    setMessage("");
    const response = await apiFetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: cases && JSON.stringify({ cases }),
    });
    if (!response.ok) return setMessage(await errorFrom(response));
    setData(await response.json());
    setEditing(null);
    setRemoving(null);
  }

  if (!data) return <p className="text-sm text-muted">{message || "Loading..."}</p>;

  const nextId = () => {
    let n = data.cases.length + 1;
    while (data.cases.some((c) => c.id === `E${String(n).padStart(2, "0")}`)) n += 1;
    return `E${String(n).padStart(2, "0")}`;
  };

  const change = (part: Partial<Case>) => setEditing((e) => e && { ...e, draft: { ...e.draft, ...part } });
  const documents = [...new Set(data.headings.map((h) => h.document))];

  if (editing) {
    const { draft } = editing;
    const picker = (label: string, key: "sections" | "optional") => (
      <fieldset className="flex flex-col gap-1">
        <legend>{label}</legend>
        {documents.map((document) => (
          <details key={document}>
            <summary className="cursor-pointer text-muted">
              {document} ({data.headings.filter((h) => h.document === document && has(draft[key], document, h.heading)).length})
            </summary>
            {data.headings
              .filter((h) => h.document === document)
              .map((h) => (
                <label key={h.heading} className="flex gap-2 pl-4">
                  <input
                    type="checkbox"
                    checked={has(draft[key], document, h.heading)}
                    onChange={() => change({ [key]: toggle(draft[key], document, h.heading) })}
                  />
                  {h.heading}
                </label>
              ))}
          </details>
        ))}
      </fieldset>
    );
    const text = (label: string, value: string, set: (v: string) => void, rows = 2) => (
      <label className="flex flex-col gap-1">
        {label}
        <textarea rows={rows} value={value} onChange={(e) => set(e.target.value)} className={field} />
      </label>
    );
    return (
      <div className="flex flex-col gap-3 text-sm">
        <div className="flex gap-3">
          <label className="flex flex-col gap-1">
            ID
            <input value={draft.id} onChange={(e) => change({ id: e.target.value })} className={field} />
          </label>
          <label className="flex flex-col gap-1">
            Type
            <input value={draft.type} onChange={(e) => change({ type: e.target.value })} className={field} />
          </label>
        </div>
        {text("Question", draft.question, (question) => change({ question }))}
        {text("Expected behaviour", draft.expected, (expected) => change({ expected }), 3)}
        {/* Raw lines while typing; blank ones are dropped when saving */}
        {text("Must include (one per line)", draft.must_include.join("\n"), (v) => change({ must_include: v.split("\n") }), 3)}
        {text("Must not (one per line)", draft.must_not_include.join("\n"), (v) => change({ must_not_include: v.split("\n") }))}
        {picker("Essential sections (search must find all)", "sections")}
        {picker("Optional sections", "optional")}
        {message && <p className="text-red-500">{message}</p>}
        <div className="flex gap-2">
          <button
            type="button"
            disabled={!draft.id.trim() || !draft.question.trim() || !draft.expected.trim()}
            onClick={() => {
              const clean = {
                ...draft,
                must_include: lines(draft.must_include.join("\n")),
                must_not_include: lines(draft.must_not_include.join("\n")),
              };
              const cases = [...data.cases];
              if (editing.index < 0) cases.push(clean);
              else cases[editing.index] = clean;
              send("PUT", cases);
            }}
            className={button}
          >
            Save case
          </button>
          <button type="button" onClick={() => setEditing(null)} className={button}>
            Cancel
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3 text-sm">
      <p className="text-muted">
        {data.cases.length} cases
        {data.source === "file" && " from the project's file in the repository"}
        {data.source === "project" && ", edited here"}
      </p>
      <div className="flex gap-2">
        {canEdit && (
          <button
            type="button"
            onClick={() =>
              setEditing({
                index: -1,
                draft: { id: nextId(), type: "direct", question: "", expected: "", sections: {}, optional: {}, must_include: [], must_not_include: [] },
              })
            }
            className={button}
          >
            + Add case
          </button>
        )}
        {canDelete && data.source === "project" && (
          <button type="button" onClick={() => send("DELETE")} className={button}>
            Reset to file
          </button>
        )}
      </div>
      {message && <p className="text-red-500">{message}</p>}
      <ul className="flex flex-col gap-2">
        {data.cases.map((c, index) => (
          <li key={c.id} className="rounded-xl border border-line bg-surface p-3">
            <p>
              <span className="font-mono">{c.id}</span> <span className="text-muted">[{c.type}]</span> {c.question}
            </p>
            {canEdit && (
              <div className="mt-2 flex gap-2">
                <button type="button" onClick={() => setEditing({ index, draft: c })} aria-label={`Edit ${c.id}`} className={button}>
                  Edit
                </button>
                {canDelete && (
                  <button
                    type="button"
                    aria-label={`Delete ${c.id}`}
                    onClick={() => {
                      if (removing !== c.id) return setRemoving(c.id);
                      send("PUT", data.cases.filter((other) => other.id !== c.id));
                    }}
                    className={button}
                  >
                    {removing === c.id ? "Delete?" : "Delete"}
                  </button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
