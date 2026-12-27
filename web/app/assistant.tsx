"use client"; // decides which screen to show and holds the conversations

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { apiFetch, forgetPassword, savedPassword, SIGNED_OUT, signIn } from "./admin";
import Composer from "./composer";
import DocPanel, { OpenDoc } from "./doc-panel";
import History from "./history";
import Projects from "./projects";
import PromptDrawer from "./prompt-drawer";
import Sidebar from "./sidebar";
import SignIn from "./sign-in";
import Thread from "./thread";
import { Catalog, Collection, errorFrom, Turn } from "./types";

// The screen lives in the address (#project/1), so Back and refresh work
function subscribe(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

export default function Assistant() {
  const route = useSyncExternalStore(subscribe, () => window.location.hash.slice(1), () => "");
  const [turns, setTurns] = useState<Record<string, Turn[]>>({}); // one thread per project
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [choice, setChoice] = useState("");
  const [projects, setProjects] = useState<Collection[] | null>(null);
  // Unsaved edits to the instructions, per screen
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({}); // half-typed questions
  const [filesOpen, setFilesOpen] = useState(false); // the sidebar on small screens
  const [version, setVersion] = useState(0);
  const [admin, setAdmin] = useState(false); // only hides buttons; the server does the checking
  const [signingIn, setSigningIn] = useState(false);

  // Stay signed in across a refresh
  useEffect(() => {
    const password = savedPassword();
    if (password) signIn(password).then((problem) => setAdmin(!problem));
    const signedOut = () => setAdmin(false);
    window.addEventListener(SIGNED_OUT, signedOut);
    return () => window.removeEventListener(SIGNED_OUT, signedOut);
  }, []);
  const [opened, setOpened] = useState<(OpenDoc & { route: string }) | null>(null);

  const project = projects?.find((p) => `project/${p.id}` === route) ?? null;
  const chatting = route === "general" || project !== null;
  // A document belongs to the project it was opened from
  const openDoc = opened?.route === route && project ? opened : null;
  const thread = turns[route] ?? [];
  const loading = thread.some((t) => t.answer === undefined && !t.error);
  const savedPrompt = project?.system_prompt ?? catalog?.default_system_prompt ?? "";
  const edited: string | undefined = edits[route];
  const systemPrompt = edited ?? savedPrompt;

  const loadProjects = useCallback(async () => {
    const response = await fetch("/api/collections");
    if (response.ok) setProjects(await response.json());
  }, []);

  useEffect(() => {
    fetch("/api/collections")
      .then((response) => (response.ok ? response.json() : Promise.reject()))
      .then((data: Collection[]) => setProjects(data))
      .catch(() => setProjects([]));
  }, []);

  // Ask the API which models can be used, once, when the page opens
  useEffect(() => {
    fetch("/api/providers")
      .then((response) => (response.ok ? response.json() : Promise.reject()))
      .then((data: Catalog) => {
        setCatalog(data);
        const provider = data.available.includes(data.default) ? data.default : data.available[0];
        if (provider) setChoice(`${provider}|${data.default_models[provider]}`);
      })
      .catch(() => {}); // without the list, the server's defaults are used
  }, []);

  function open(doc: OpenDoc) {
    setOpened({ ...doc, route });
    setFilesOpen(false);
  }

  function setEdit(value: string | undefined) {
    setEdits((all) => {
      const next = { ...all };
      if (value === undefined) delete next[route];
      else next[route] = value;
      return next;
    });
  }

  async function savePrompt() {
    if (!project) return;
    setSaveError("");
    try {
      const response = await apiFetch(`/api/collections/${project.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ system_prompt: systemPrompt }),
      });
      if (!response.ok) return setSaveError(await errorFrom(response));
      await loadProjects();
      setEdit(undefined);
    } catch {
      setSaveError("Could not save. Is the server running?");
    }
  }

  async function send(question: string) {
    if (loading) return;
    const key = route; // the answer belongs here even if the screen changes
    const id = Date.now();
    const update = (change: Partial<Turn>) =>
      setTurns((all) => ({ ...all, [key]: all[key].map((t) => (t.id === id ? { ...t, ...change } : t)) }));
    setTurns((all) => ({ ...all, [key]: [...(all[key] ?? []), { id, question }] }));

    const [provider, model] = choice.split("|");
    const started = performance.now();
    try {
      const response = await apiFetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question,
          provider: provider || undefined,
          model: model || undefined,
          collection_id: project?.id,
          system_prompt: admin ? edited : undefined, // only the admin's edits are sent
        }),
      });
      const seconds = ((performance.now() - started) / 1000).toFixed(1);
      if (!response.ok) return update({ error: await errorFrom(response) });
      const body = await response.json();
      update({ answer: body.answer, sources: body.sources, meta: body, seconds });
    } catch {
      update({ error: "Request failed. Is the web server running?" });
    } finally {
      setVersion((v) => v + 1); // failed requests are saved too
    }
  }

  const promptState = !systemPrompt.trim()
    ? "off"
    : systemPrompt !== savedPrompt
      ? "edited"
      : project
        ? "saved"
        : "default";

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex items-center gap-3 border-b border-line px-4 py-3">
        <a href="#" className="font-semibold">
          {route ? "← Projects" : "Docs Assistant"}
        </a>
        {chatting && <h1 className="min-w-0 truncate text-muted">{project?.name ?? "General chat"}</h1>}
        <div className="ml-auto flex gap-2 text-sm">
          {project && (
            <button
              type="button"
              onClick={() => setFilesOpen((open) => !open)}
              aria-expanded={filesOpen}
              className="rounded-lg border border-line px-3 py-1 md:hidden"
            >
              Files
            </button>
          )}
          {admin && (
            <a href="#usage" className={`rounded-lg border border-line px-3 py-1 ${route === "usage" ? "bg-accent text-white" : ""}`}>
              Usage
            </a>
          )}
          <button
            type="button"
            onClick={() => {
              if (!admin) return setSigningIn(true);
              forgetPassword();
              setAdmin(false);
              setEdits({});
            }}
            className="rounded-lg border border-line px-3 py-1"
          >
            {admin ? "Sign out" : "Admin"}
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {project && (
          <aside className={`w-64 shrink-0 border-r border-line bg-surface md:block ${filesOpen ? "" : "hidden"}`}>
            {/* key: start fresh when switching projects */}
            <Sidebar
              key={project.id}
              project={project}
              canEdit={admin}
              openId={openDoc?.id}
              onOpen={open}
              onRemoved={(id) => setOpened((current) => (current?.id === id ? null : current))}
              onChanged={loadProjects}
              onDeleted={() => (window.location.hash = "")}
            />
          </aside>
        )}

        <div className={`min-w-0 flex-1 flex-col ${openDoc ? "hidden lg:flex" : "flex"}`}>
          <main className="min-h-0 flex-1 overflow-y-auto">
            {chatting ? (
              <div className="mx-auto h-full max-w-3xl px-4 py-6">
                <Thread turns={thread} project={project} onPick={send} onOpen={open} />
              </div>
            ) : route === "usage" && admin ? (
              <div className="mx-auto max-w-3xl px-4 py-6">
                <History version={version} />
              </div>
            ) : (
              <Projects
                canEdit={admin}
                projects={projects}
                onCreated={async (id) => {
                  await loadProjects();
                  window.location.hash = `project/${id}`;
                }}
              />
            )}
          </main>

          {/* Hidden rather than removed, so a half-typed question survives */}
          <footer className={chatting ? "" : "hidden"}>
            <div className="mx-auto max-w-3xl px-4 pb-4">
              <Composer
                question={drafts[route] ?? ""}
                onQuestion={(value) => setDrafts((all) => ({ ...all, [route]: value }))}
                catalog={catalog}
                choice={choice}
                onChoice={setChoice}
                promptState={promptState}
                onEditPrompt={() => setDrawerOpen(true)}
                loading={loading}
                onSend={send}
              />
              <p className="mt-2 text-center text-xs text-muted">
                Each question is answered on its own; earlier messages aren&apos;t remembered.
              </p>
            </div>
          </footer>
        </div>

        {openDoc && <DocPanel doc={openDoc} onClose={() => setOpened(null)} />}
      </div>

      <SignIn
        open={signingIn}
        onClose={() => setSigningIn(false)}
        onDone={() => {
          setAdmin(true);
          setSigningIn(false);
        }}
      />

      <PromptDrawer
        open={drawerOpen}
        value={systemPrompt}
        fallback={savedPrompt}
        collection={project?.name}
        readOnly={!admin}
        onChange={setEdit}
        onSave={savePrompt}
        error={saveError}
        onClose={() => {
          setDrawerOpen(false);
          setSaveError("");
        }}
      />
    </div>
  );
}
