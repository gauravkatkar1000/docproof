"use client"; // decides which screen to show and holds the conversations

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { apiFetch, forgetPassword, savedPassword, SIGNED_OUT, signIn } from "./admin";
import Composer from "./composer";
import Consent, { CONSENT_KEY } from "./consent";
import DocPanel, { OpenDoc } from "./doc-panel";
import Evals from "./evals";
import { ChatFull, FollowupCounter } from "./followups";
import History from "./history";
import EvalOverview from "./eval-overview";
import MemoryDrawer from "./memory-drawer";
import Projects from "./projects";
import PromptDrawer from "./prompt-drawer";
import Sidebar from "./sidebar";
import SignIn from "./sign-in";
import Thread from "./thread";
import { Catalog, citedNumbers, Collection, errorFrom, Turn } from "./types";

// The screen lives in the address (#project/1), so Back and refresh work
function subscribe(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

function PageLoader() {
  return (
    <div role="status" className="flex h-dvh flex-col items-center justify-center gap-3 text-sm text-muted">
      <span aria-hidden className="size-8 animate-spin rounded-full border-2 border-line border-t-accent" />
      Loading DocProof...
    </div>
  );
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
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [memoryEdits, setMemoryEdits] = useState<Record<string, string>>({}); // per screen, unsaved
  const [memoryError, setMemoryError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({}); // half-typed questions
  const [filesOpen, setFilesOpen] = useState(false); // the sidebar on small screens
  const [menuOpen, setMenuOpen] = useState(false); // header links on small screens
  const [version, setVersion] = useState(0);
  const [admin, setAdmin] = useState(false); // only shows buttons; the server does the checking
  const [signingIn, setSigningIn] = useState(false);
  const [consented, setConsented] = useState<boolean | null>(null); // null until the browser is read
  const [sessions, setSessions] = useState<Record<string, string>>({}); // one chat per screen
  useEffect(() => {
    queueMicrotask(() => setConsented(localStorage.getItem(CONSENT_KEY) === "yes"));
  }, []);

  // Stay signed in across a refresh
  useEffect(() => {
    const password = savedPassword();
    if (password) signIn(password).then((problem) => setAdmin(!problem));
    const signedOut = () => setAdmin(false);
    window.addEventListener(SIGNED_OUT, signedOut);
    return () => window.removeEventListener(SIGNED_OUT, signedOut);
  }, []);
  // Back from a project's results returns to the home page or the list, if the visitor came from one.
  // null: opened directly, or from the project itself
  const [cameFrom, setCameFrom] = useState<string | null>(null);
  useEffect(() => {
    const note = (event: HashChangeEvent) => {
      const old = new URL(event.oldURL).hash;
      setCameFrom(old === "#evals" ? old : old.length <= 1 ? "#" : null);
    };
    window.addEventListener("hashchange", note);
    return () => window.removeEventListener("hashchange", note);
  }, []);
  const [opened, setOpened] = useState<(OpenDoc & { route: string }) | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);

  const project = projects?.find((p) => `project/${p.id}` === route) ?? null;
  const evalsFor = projects?.find((p) => `evals/${p.id}` === route) ?? null;
  const chatting = project !== null;
  // A document belongs to the project it was opened from
  const openDoc = opened?.route === route && project ? opened : null;
  const thread = turns[route] ?? [];
  // One panel on the right at a time: a document, or this project's history
  const showHistory = historyOpen && project !== null && !openDoc;
  // Documents the latest answer here actually cited, to mark them in the sidebar
  const last = thread.findLast((t) => t.answer !== undefined);
  const cited = citedNumbers(last?.answer ?? "");
  const usedIds = new Set(last?.sources?.filter((_, i) => cited.has(i + 1)).map((s) => s.document_id));
  const loading = thread.some((t) => t.answer === undefined && !t.error);
  const followupsLeft: number | undefined = last?.meta?.followups_left ?? undefined;
  const chatFull = followupsLeft === 0;
  const savedPrompt = project?.system_prompt ?? "";
  const edited: string | undefined = edits[route];
  const appMemory = catalog?.default_memory_rules ?? "";
  const defaultMemory = project?.memory_rules ?? appMemory; // what this project has saved
  const memory = memoryEdits[route] ?? defaultMemory;
  const memoryState = !memory.trim() ? "off" : memory !== defaultMemory ? "edited" : "default";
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
    setHistoryOpen(false);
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

  async function savePrompt(evalRunId: number) {
    if (!project) return;
    setSaveError("");
    try {
      const response = await apiFetch(`/api/collections/${project.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ system_prompt: systemPrompt, eval_run_id: evalRunId }),
      });
      if (!response.ok) return setSaveError(await errorFrom(response));
      await loadProjects();
      setEdit(undefined);
    } catch {
      setSaveError("Could not save. Is the server running?");
    }
  }

  async function saveMemory(rules: string | null) {
    if (!project) return;
    setMemoryError("");
    try {
      const response = await apiFetch(`/api/collections/${project.id}/memory-rules`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ memory_rules: rules }),
      });
      if (!response.ok) return setMemoryError(await errorFrom(response));
      await loadProjects();
      setMemoryEdits((all) => {
        const next = { ...all };
        delete next[route];
        return next;
      });
    } catch {
      setMemoryError("Could not save. Is the server running?");
    }
  }

  // A sample clicked before agreeing waits for the checkbox, then sends itself
  const [waiting, setWaiting] = useState<{ route: string; question: string } | null>(null);

  function pickSample(question: string) {
    if (consented) return send(question);
    setWaiting({ route, question });
  }

  function agreed() {
    setConsented(true);
    setWaiting(null);
    if (waiting?.route === route) send(waiting.question, true);
  }

  async function send(question: string, justAgreed = false) {
    if (loading || !(consented || justAgreed) || chatFull) return;
    const session = sessions[route] ?? crypto.randomUUID();
    setSessions((all) => ({ ...all, [route]: session }));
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
          session_id: session,
          system_prompt: edited, // unsaved instructions apply to your own questions
          memory_rules: memory === defaultMemory ? undefined : memory,
        }),
      });
      const seconds = ((performance.now() - started) / 1000).toFixed(1);
      if (!response.ok) return update({ error: await errorFrom(response) });
      const body = await response.json();
      update({ answer: body.answer, sources: body.sources, not_searched: body.not_searched, reranked: body.reranked, meta: body, seconds });
    } catch {
      update({ error: "Request failed. Is the web server running?" });
    } finally {
      setVersion((v) => v + 1); // failed requests are saved too
    }
  }

  function newChat() {
    setTurns((all) => ({ ...all, [route]: [] }));
    setSessions((all) => {
      const next = { ...all };
      delete next[route];
      return next;
    });
  }

  const promptState = !systemPrompt.trim() ? "off" : systemPrompt !== savedPrompt ? "edited" : "saved";

  // One loader for the whole page, so it doesn't arrive in pieces. It is also what the server
  // sends, which can't know the projects or which one a link points to.
  if (projects === null) return <PageLoader />;

  return (
    <div className="flex h-dvh flex-col">
      <header className="relative flex items-center gap-3 border-b border-line px-4 py-3">
        {/* On phones the app name makes way for Back once you leave the home page */}
        <a href="#" className={`font-semibold ${route ? "max-md:!hidden" : ""}`} /* ! beats the phone rule for header links */>
          DocProof
        </a>
        {route && (
          // One step up, not the browser's history, so it works after a refresh or a shared link
          <a
            href={!evalsFor ? "#" : (cameFrom ?? `#project/${evalsFor.id}`)}
            className="tap shrink-0 rounded-lg border border-line px-3 py-1 text-sm hover:border-accent"
          >
            ← Back
          </a>
        )}
        {chatting && <h1 className="min-w-0 truncate text-muted">{project?.name}</h1>}
        {evalsFor && (
          <h1 className="min-w-0 truncate text-muted">
            <a href={`#project/${evalsFor.id}`} className="underline">
              {evalsFor.name}
            </a>{" "}
            ·{" "}
            <a href="#evals" className="underline">
              Evals
            </a>
          </h1>
        )}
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
          <button
            type="button"
            onClick={() => setMenuOpen((open) => !open)}
            aria-expanded={menuOpen}
            className="rounded-lg border border-line px-3 py-1 md:hidden"
          >
            Menu
          </button>
          {/* One set of links: a drop-down on phones, a row from "md" up. A click on any closes it. */}
          <div
            onClick={() => setMenuOpen(false)}
            className={`${menuOpen ? "flex" : "hidden"} absolute right-4 top-full z-10 min-w-40 flex-col gap-2 rounded-xl border border-line bg-surface p-2 md:static md:flex md:min-w-0 md:flex-row md:border-0 md:bg-transparent md:p-0`}
          >
            {project && (
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setOpened(null);
                  setHistoryOpen(!showHistory);
                }}
                aria-expanded={showHistory}
                className={`rounded-lg border border-line px-3 py-1 ${showHistory ? "bg-accent text-white" : ""}`}
              >
                History
              </button>
            )}
            {/* inside a project: its own results; elsewhere: every project's */}
            <a
              href={project ? `#evals/${project.id}` : "#evals"}
              className={`rounded-lg border border-line px-3 py-1 ${route === "evals" ? "bg-accent text-white" : ""}`}
            >
              Evals
            </a>
            <a href="#usage" className={`rounded-lg border border-line px-3 py-1 ${route === "usage" ? "bg-accent text-white" : ""}`}>
              Usage
            </a>
          </div>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {project && (
          /* On phones it covers the screen; beside the chat there would be no room left for it */
          <aside
            aria-label="Project files"
            className={`${filesOpen ? "fixed inset-0 z-20 flex" : "hidden"} flex-col border-r border-line bg-surface md:static md:flex md:w-64 md:shrink-0`}
          >
            <div className="flex items-center justify-between border-b border-line px-3 py-2 md:hidden">
              <h2 className="font-medium">Files</h2>
              <button type="button" onClick={() => setFilesOpen(false)} aria-label="Close files" className="px-3 py-2 text-lg">
                ✕
              </button>
            </div>
            <div className="min-h-0 flex-1">
            {/* key: start fresh when switching projects */}
            <Sidebar
              key={project.id}
              project={project}
              canEdit={admin}
              usedIds={usedIds}
              openId={openDoc?.id}
              onOpen={open}
              onRemoved={(id) => setOpened((current) => (current?.id === id ? null : current))}
              onChanged={loadProjects}
              onDeleted={() => (window.location.hash = "")}
            />
            </div>
          </aside>
        )}

        <div className={`min-w-0 flex-1 flex-col ${openDoc || showHistory ? "hidden lg:flex" : "flex"}`}>
          <main className="min-h-0 flex-1 overflow-y-auto">
            {chatting ? (
              <div className="mx-auto h-full max-w-3xl px-4 py-6">
                <Thread turns={thread} project={project} onPick={pickSample} onOpen={open} />
              </div>
            ) : evalsFor ? (
              <Evals
                key={evalsFor.id}
                project={evalsFor}
                catalog={catalog}
                onSaved={loadProjects}
                admin={admin}
              />
            ) : route === "evals" ? (
              <EvalOverview projects={projects} />
            ) : route === "usage" ? (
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
              {consented === false && (
                <Consent onAgree={agreed} waiting={waiting?.route === route ? waiting.question : undefined} />
              )}
              {chatFull ? (
                <ChatFull onNewChat={newChat} />
              ) : (
                <>
                  <FollowupCounter left={followupsLeft ?? 3} started={thread.length > 0} busy={loading} onNewChat={newChat} />
                  <Composer
                    blocked={!consented}
                    question={drafts[route] ?? ""}
                    onQuestion={(value) => setDrafts((all) => ({ ...all, [route]: value }))}
                    catalog={catalog}
                    choice={choice}
                    onChoice={setChoice}
                    promptState={promptState}
                    onEditPrompt={() => setDrawerOpen(true)}
                    memoryState={memoryState}
                    onEditMemory={() => {
                      setMemoryError(""); // an old error may belong to another project
                      setMemoryOpen(true);
                    }}
                    loading={loading}
                    onSend={send}
                  />
                </>
              )}
            </div>
          </footer>
        </div>

        {openDoc && <DocPanel doc={openDoc} onClose={() => setOpened(null)} />}
        {showHistory && (
          <aside
            aria-label={`History: ${project.name}`}
            className="flex min-w-0 flex-1 flex-col border-l border-line bg-surface lg:w-96 lg:flex-none"
          >
            <div className="flex items-center justify-between border-b border-line px-3 py-2 text-sm">
              <h2 className="font-medium">History</h2>
              <button type="button" onClick={() => setHistoryOpen(false)} aria-label="Close history" className="px-1 text-muted">
                ✕
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto bg-background p-3">
              {/* key: don't show the last project's list while loading */}
              <History key={project.id} projectId={project.id} version={version} onOpen={open} narrow />
            </div>
          </aside>
        )}
      </div>

      <div className="flex items-center justify-end gap-3 border-t border-line px-4 text-xs">
        {chatting && (
          <p className="min-w-0 flex-1 text-muted">
            <span className="hidden md:inline">Questions and answers are saved. Don&apos;t enter personal information.</span>
            <span className="md:hidden">Chats are saved. No personal info.</span>
          </p>
        )}
      <button
        type="button"
        onClick={() => {
          if (!admin) return setSigningIn(true);
          forgetPassword();
          setAdmin(false);
          setEdits({});
        }}
        className="rounded-lg px-3 py-1 text-muted underline"
      >
        {admin ? "Sign out" : "Admin"}
      </button>
      </div>

      <SignIn
        open={signingIn}
        onClose={() => setSigningIn(false)}
        onDone={() => {
          setAdmin(true);
          setSigningIn(false);
        }}
      />

      <MemoryDrawer
        open={memoryOpen}
        value={memory}
        saved={defaultMemory}
        appDefault={appMemory}
        canSave={admin}
        error={memoryError}
        onSave={saveMemory}
        onChange={(value) => setMemoryEdits((all) => ({ ...all, [route]: value }))}
        onClose={() => setMemoryOpen(false)}
      />

      <PromptDrawer
        open={drawerOpen}
        value={systemPrompt}
        fallback={savedPrompt}
        collection={project?.name}
        projectId={project?.id}
        canSave={project !== null && admin}
        catalog={catalog}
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
