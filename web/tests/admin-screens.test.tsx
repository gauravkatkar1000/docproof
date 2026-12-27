import { fireEvent, render, screen, waitFor, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import EvalSave from "../app/eval-save";
import History, { when } from "../app/history";
import Projects from "../app/projects";
import PromptDrawer from "../app/prompt-drawer";
import SignIn from "../app/sign-in";
import { catalog, fakeApi, project } from "./api";

const run = (answered: boolean[], extra = {}) => ({
  id: 9,
  total: 2,
  results: answered.map((passed, n) => ({
    question: `q${n}`, passed, reason: passed ? "" : "wrong", retrieval: 2,
    score: passed ? 2 : 0, invented: false, citations_ok: true,
  })),
  saved_prompt: null,
  newly_failing: [],
  verdict: null,
  message: "",
  history: [],
  ...extra,
});

async function runEvals(final: object) {
  const api = fakeApi({
    "POST /api/collections/1/evals": { status: 201, body: run([]) },
    "POST /api/evals/9/next": [{ body: run([true]) }, { body: final }],
  });
  const save = vi.fn();
  render(<EvalSave projectId={1} prompt="new" onSave={save} />);
  await userEvent.click(screen.getByRole("button", { name: "Test and save" }));
  await userEvent.click(screen.getByRole("button", { name: "Run evals" }));
  return { api, save };
}

describe("saving a prompt", () => {
  it("does nothing if the admin declines to run evals", async () => {
    const save = vi.fn();
    render(<EvalSave projectId={1} prompt="new" onSave={save} />);
    await userEvent.click(screen.getByRole("button", { name: "Test and save" }));
    await userEvent.click(screen.getByRole("button", { name: "Don't update" }));
    expect(save).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("runs every question, then allows saving a good prompt", async () => {
    const { api, save } = await runEvals(run([true, true], { verdict: "ok", saved_prompt: { passed: 2, total: 2 } }));
    expect((await screen.findByText(/Passed 2 of 2/)).textContent).toBe("Passed 2 of 2 (saved prompt: 2 of 2)");
    expect(api.calls[0].body).toEqual({ system_prompt: "new" });
    await userEvent.click(screen.getByRole("button", { name: "Save prompt" }));
    expect(save).toHaveBeenCalledWith(9);
  });

  it("warns before saving a doubtful prompt", async () => {
    await runEvals(run([true, false], {
      verdict: "warn", message: "Only 1 of 2 passed.", history: [{ passed: 2, total: 2, created_at: "" }],
    }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Only 1 of 2 passed.");
    expect(screen.getByText(/Earlier runs: 2\/2/)).toBeInTheDocument();
    expect(screen.getByText("✕ Failed")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save anyway" })).toBeInTheDocument();
  });

  it("offers no save button for a worse prompt", async () => {
    await runEvals(run([true, false], { verdict: "block", message: "It can't be saved." }));
    await screen.findByRole("alert");
    expect(screen.queryByRole("button", { name: /^Save/ })).toBeNull();
  });

  it("explains why evals could not start", async () => {
    fakeApi({ "POST /api/collections/1/evals": { status: 400, body: { detail: "No test questions." } } });
    render(<EvalSave projectId={1} prompt="new" onSave={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: "Test and save" }));
    await userEvent.click(screen.getByRole("button", { name: "Run evals" }));
    expect(await screen.findByText("No test questions.")).toBeInTheDocument();
  });

  it("waits and continues at the free limit", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fakeApi({
      "POST /api/collections/1/evals": { status: 201, body: run([]) },
      "POST /api/evals/9/next": [{ status: 429, body: { detail: "Cohere rerank limit reached." } }, { body: run([true, true], { verdict: "ok" }) }],
    });
    render(<EvalSave projectId={1} prompt="new" onSave={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Test and save" }));
    fireEvent.click(screen.getByRole("button", { name: "Run evals" }));
    expect(await screen.findByText("Cohere rerank limit reached. Trying this case again in 30 seconds (1 of 10).")).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(await screen.findByText("Passed 2 of 2")).toBeInTheDocument();
  });
});

describe("instructions panel", () => {
  const show = (props = {}) => {
    const close = vi.fn();
    render(<PromptDrawer open value="changed" fallback="saved" collection="HR" projectId={1} canSave
      onChange={() => {}} onSave={() => {}} onClose={close} {...props} />);
    return close;
  };

  it("has a close button and a done button", async () => {
    const close = show();
    await userEvent.click(screen.getByRole("button", { name: "Close instructions" }));
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(close).toHaveBeenCalledTimes(2);
  });

  it("offers saving on your own project with a change", () => {
    show();
    expect(screen.getByRole("button", { name: "Test and save" })).toBeInTheDocument();
  });

  it.each([{ canSave: false }, { value: "saved" }, { projectId: undefined }])("offers no saving with %j", (props) => {
    show(props);
    expect(screen.queryByRole("button", { name: "Test and save" })).toBeNull();
  });

  it("can undo, and shows why saving failed", async () => {
    const change = vi.fn();
    show({ onChange: change, error: "Run the evals first." });
    await userEvent.click(screen.getByRole("button", { name: "Undo changes" }));
    expect(change).toHaveBeenCalledWith("saved");
    expect(screen.getByText("Run the evals first.")).toBeInTheDocument();
  });
});

describe("sign in", () => {
  it("shows a wrong password and accepts a right one", async () => {
    fakeApi({ "GET /api/admin/check": [{ status: 401, body: { detail: "Wrong admin password." } }, { status: 204 }] });
    const done = vi.fn();
    render(<SignIn open onClose={() => {}} onDone={done} />);
    await userEvent.type(screen.getByLabelText("Admin password"), "x{Enter}");
    expect(await screen.findByText("Wrong admin password.")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Admin password"), "y{Enter}");
    await waitFor(() => expect(done).toHaveBeenCalledOnce());
  });
});

describe("project list", () => {
  it("shows projects, and creating only to the admin", () => {
    const { rerender } = render(<Projects projects={null} canEdit={false} onCreated={async () => {}} />);
    expect(screen.getByText("Loading...")).toBeInTheDocument();
    rerender(<Projects projects={[project]} canEdit={false} onCreated={async () => {}} />);
    expect(screen.getByRole("link", { name: /HR\s*2 documents/ })).toHaveAttribute("href", "#project/1");
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("creates a project and shows a refusal", async () => {
    fakeApi({ "POST /api/collections": [{ status: 409, body: { detail: "Taken." } }, { status: 201, body: { id: 5 } }] });
    const created = vi.fn(async () => {});
    render(<Projects projects={[]} canEdit onCreated={created} />);
    await userEvent.type(screen.getByRole("textbox"), "New{Enter}");
    expect(await screen.findByText("Taken.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(created).toHaveBeenCalledWith(5));
  });

  it("says when the server is down", async () => {
    render(<Projects projects={[]} canEdit onCreated={async () => {}} />);
    await userEvent.type(screen.getByRole("textbox"), "New{Enter}");
    expect(await screen.findByText(/Could not create the project/)).toBeInTheDocument();
  });
});

const log = (items: object[]) => ({ totals: { requests: items.length, input_tokens: 1200, output_tokens: 5, cost_usd: 0.5 }, items });

describe("history", () => {
  it("asks for one project and lists its questions", async () => {
    const api = fakeApi({
      "GET /api/requests?collection_id=1": {
        body: log([{ id: 1, created_at: "2026-12-27T00:00:00Z", question: "Why?", answer: null, error: "Failed.",
          system_prompt: "", collection: "HR", sources: null, status_code: 502, model: "m",
          input_tokens: 1, output_tokens: 0, cost_usd: 0, latency_ms: 900 }]),
      },
    });
    render(<History version={0} projectId={1} />);
    expect(await screen.findByText("Why?")).toBeInTheDocument();
    expect(screen.getByText("Failed.")).toBeInTheDocument();
    expect(screen.getByText("System prompt: none")).toBeInTheDocument();
    expect(api.keys()).toHaveLength(1);
  });

  it("says when in plain words", () => {
    const now = new Date(2026, 11, 27, 20, 0);
    expect(when(new Date(2026, 11, 27, 19, 8).toISOString(), now)).toBe("Today, 7:08 PM");
    expect(when(new Date(2026, 11, 26, 9, 0).toISOString(), now)).toBe("Yesterday, 9:00 AM");
    expect(when(new Date(2026, 11, 24, 9, 0).toISOString(), now)).toBe("24 Dec, 9:00 AM");
  });

  it("handles an empty list and a failure", async () => {
    fakeApi({ "GET /api/requests": [{ body: log([]) }, { status: 500 }] });
    const { rerender } = render(<History version={0} />);
    expect(await screen.findByText("No questions yet.")).toBeInTheDocument();
    rerender(<History version={1} />);
    expect(await screen.findByText("Could not load the request history.")).toBeInTheDocument();
  });
});

describe("refusal score", () => {
  it("is shown on its own", async () => {
    const final = run([true, false], { verdict: "warn", message: "m" });
    final.results = final.results.map((r) => ({ ...r, type: "not-specified" }));
    await runEvals(final);
    expect(await screen.findByText(/Questions the documents can't answer: 1 of 2/)).toBeInTheDocument();
    expect(screen.getByText("✕ Failed")).toBeInTheDocument();
    expect(screen.getByText("q1")).toBeInTheDocument();
  });
});

describe("eval details", () => {
  it("shows points, invented facts and citation problems", async () => {
    const final = run([true, false], { verdict: "block", message: "m" });
    final.results[1] = { ...final.results[1], invented: true, citations_ok: false, retrieval: 1 };
    await runEvals(final);
    const figure = async (label: string) => (await screen.findByText(label)).nextSibling!.textContent;
    expect(await figure("Answer points")).toBe("2 / 4");
    expect(await figure("Invented facts")).toBe("1");
    expect(await figure("Citation problems")).toBe("1");
    expect(await figure("Search points")).toBe("3 / 4");
    expect(screen.getByText("Why: Invented a fact. Citation problem. wrong")).toBeInTheDocument();
  });
});

describe("intro", () => {
  it("links to the demo and its results, and to the code", () => {
    render(<Projects projects={[{ ...project, name: "HR Policies" }]} canEdit={false} onCreated={async () => {}} />);
    expect(screen.getByRole("heading", { name: "Ask your documents. Check every answer." })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Try the HR demo" })).toHaveAttribute("href", "#project/1");
    expect(screen.getByRole("link", { name: "See the eval results" })).toHaveAttribute("href", "#evals/1");
    expect(screen.getByRole("link", { name: "GitHub" })).toHaveAttribute("href", "https://github.com/gauravkatkar1000/docproof");
    expect(screen.getByRole("link", { name: "LinkedIn" })).toHaveAttribute("href", "https://linkedin.com/in/gauravkatkar1000");
    expect(screen.getByRole("link", { name: "Portfolio" })).toHaveAttribute("href", "https://gauravkatkar1000.vercel.app");
  });
});

describe("admin access", () => {
  it.each([
    ["Mozilla/5.0 (Linux; Android 14)", /^intent:gauravkatkar1000@gmail\.com\?.*package=com\.google\.android\.gm;end$/],
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)", /^googlegmail:\/\/\/co\?to=gauravkatkar1000@gmail\.com&/],
  ])("opens the Gmail app on a phone: %s", (agent, expected) => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(agent);
    const location = { href: "" };
    vi.stubGlobal("location", location);
    render(<Projects projects={[]} canEdit={false} onCreated={async () => {}} />);
    fireEvent.click(screen.getByRole("link", { name: "Request admin access" }));
    expect(location.href).toMatch(expected);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("is offered to visitors by email, and not to the admin", () => {
    const { rerender } = render(<Projects projects={[]} canEdit={false} onCreated={async () => {}} />);
    const href = screen.getByRole("link", { name: "Request admin access" }).getAttribute("href")!;
    const url = new URL(href);
    expect(url.origin + url.pathname).toBe("https://mail.google.com/mail/");
    expect(url.searchParams.get("to")).toBe("gauravkatkar1000@gmail.com");
    expect(url.searchParams.get("su")).toBe("DocProof admin access request");
    expect(url.searchParams.get("body")).toContain("Hi Gaurav,\n");
    rerender(<Projects projects={[]} canEdit onCreated={async () => {}} />);
    expect(screen.queryByRole("link", { name: "Request admin access" })).toBeNull();
  });
});

describe("testing instructions on another model", () => {
  it("sends the chosen model with the run", async () => {
    const api = fakeApi({ "POST /api/collections/1/evals": { status: 400, body: { detail: "stop here" } } });
    render(<EvalSave projectId={1} prompt="new" catalog={catalog} onSave={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Test and save" }));
    fireEvent.change(screen.getByLabelText("Model"), { target: { value: "groq|oss" } });
    fireEvent.click(screen.getByRole("button", { name: "Run evals" }));
    expect(await screen.findByText("stop here")).toBeInTheDocument();
    expect(api.calls[0].body).toEqual({ system_prompt: "new", provider: "groq", model: "oss" });
  });
});
