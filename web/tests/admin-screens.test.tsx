import { fireEvent, render, screen, waitFor, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import EvalSave from "../app/eval-save";
import History from "../app/history";
import Projects from "../app/projects";
import PromptDrawer from "../app/prompt-drawer";
import SignIn from "../app/sign-in";
import { fakeApi, project } from "./api";

const run = (answered: boolean[], extra = {}) => ({
  id: 9,
  total: 2,
  results: answered.map((passed, n) => ({ question: `q${n}`, passed, reason: passed ? "" : "wrong", found: true })),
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
  await userEvent.click(screen.getByRole("button", { name: "Save to project" }));
  await userEvent.click(screen.getByRole("button", { name: "Run evals" }));
  return { api, save };
}

describe("saving a prompt", () => {
  it("does nothing if the admin declines to run evals", async () => {
    const save = vi.fn();
    render(<EvalSave projectId={1} prompt="new" onSave={save} />);
    await userEvent.click(screen.getByRole("button", { name: "Save to project" }));
    await userEvent.click(screen.getByRole("button", { name: "Don't update" }));
    expect(save).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("runs every question, then allows saving a good prompt", async () => {
    const { api, save } = await runEvals(run([true, true], { verdict: "ok", saved_prompt: { passed: 2, total: 2 } }));
    expect(await screen.findByText("Passed 2 of 2 (saved prompt: 2 of 2)")).toBeInTheDocument();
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
    expect(screen.getByText("✕ q1")).toBeInTheDocument();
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
    await userEvent.click(screen.getByRole("button", { name: "Save to project" }));
    await userEvent.click(screen.getByRole("button", { name: "Run evals" }));
    expect(await screen.findByText("No test questions.")).toBeInTheDocument();
  });

  it("waits and continues at the free limit", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fakeApi({
      "POST /api/collections/1/evals": { status: 201, body: run([]) },
      "POST /api/evals/9/next": [{ status: 429 }, { body: run([true, true], { verdict: "ok" }) }],
    });
    render(<EvalSave projectId={1} prompt="new" onSave={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Save to project" }));
    fireEvent.click(screen.getByRole("button", { name: "Run evals" }));
    expect(await screen.findByText(/Waiting for the free model limit/)).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(await screen.findByText("Passed 2 of 2")).toBeInTheDocument();
  });
});

describe("instructions panel", () => {
  const show = (props = {}) => {
    const close = vi.fn();
    render(<PromptDrawer open value="changed" fallback="saved" collection="HR" projectId={1} readOnly={false}
      onChange={() => {}} onSave={() => {}} onClose={close} {...props} />);
    return close;
  };

  it("has a close button and a done button", async () => {
    const close = show();
    await userEvent.click(screen.getByRole("button", { name: "Close instructions" }));
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(close).toHaveBeenCalledTimes(2);
  });

  it("offers saving only to an admin with a change", () => {
    show();
    expect(screen.getByRole("button", { name: "Save to project" })).toBeInTheDocument();
  });

  it.each([{ readOnly: true }, { value: "saved" }, { projectId: undefined }])("offers no saving with %j", (props) => {
    show(props);
    expect(screen.queryByRole("button", { name: "Save to project" })).toBeNull();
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
  it("shows projects, and creating only to an admin", () => {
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

  it("handles an empty list and a failure", async () => {
    fakeApi({ "GET /api/requests": [{ body: log([]) }, { status: 500 }] });
    const { rerender } = render(<History version={0} />);
    expect(await screen.findByText("No questions yet.")).toBeInTheDocument();
    rerender(<History version={1} />);
    expect(await screen.findByText("Could not load the request history.")).toBeInTheDocument();
  });
});
