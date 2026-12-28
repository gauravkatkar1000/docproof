import { act, render, screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { finishRun, Run } from "../app/eval-run";
import EvalCases from "../app/eval-cases";
import Evals from "../app/evals";
import { catalog, fakeApi, project } from "./api";

const result = (passed: boolean) => ({
  id: "E01", question: "Cash gift?", type: "direct", answer: "No [1].", passed, reason: passed ? "" : "Missing: x.",
  retrieval: 2, score: passed ? 2 : 1, invented: false, citations_ok: true,
});
const run = (done: boolean, extra = {}) => ({
  id: 4, total: 1, results: done ? [result(true)] : [], system_prompt: "Saved prompt", setup: { mode: "full" },
  saved_prompt: null, newly_failing: [], verdict: done ? "ok" : null, message: "", history: [], ...extra,
});
const past = (extra = {}) => ({
  id: 4, created_at: "2026-12-27T00:00:00Z", total: 2, done: 2, passed: 1, points: 3, system_prompt: "old",
  setup: { mode: "full", answer_model: "gemini/flash", reranker: "off", counts: false }, ...extra,
});
const RUNS = "GET /api/collections/1/evals";
const START = "POST /api/collections/1/evals";
const CASES = "/api/collections/1/eval-cases";

const show = (onSaved = vi.fn(async () => {})) => {
  render(<Evals project={project} catalog={catalog} onSaved={onSaved} admin />);
  fireEvent.click(screen.getByRole("tab", { name: "Run" }));
  return onSaved;
};

describe("running evals", () => {
  it("opens on the results, for an admin too", () => {
    fakeApi({ [RUNS]: { body: [] } });
    render(<Evals project={project} catalog={catalog} onSaved={async () => {}} admin />);
    expect(screen.getByRole("tab", { name: "Results" })).toHaveAttribute("aria-selected", "true");
  });

  it("sends the chosen options and shows each case", async () => {
    const api = fakeApi({ [RUNS]: { body: [] }, [START]: { body: run(false) }, "POST /api/evals/4/next": { body: run(true) } });
    show();
    await userEvent.selectOptions(screen.getByLabelText("Model"), "groq|oss");
    await userEvent.click(screen.getByLabelText("Rerank"));
    await userEvent.type(screen.getByLabelText(/First/), "1");
    await userEvent.click(screen.getByRole("button", { name: "Run evals" }));
    expect(await screen.findByText("Passed 1 of 1")).toBeInTheDocument();
    expect(screen.getByText("No [1].")).toBeInTheDocument();
    expect(api.calls.find((c) => c.key === START)!.body).toEqual({
      system_prompt: "Saved prompt", mode: "full", rerank: false, limit: 1, provider: "groq", model: "oss",
    });
    expect(screen.queryByRole("button", { name: /Save this prompt/ })).toBeNull(); // already saved
  });

  it("hides model and prompt for search only", async () => {
    fakeApi({ [RUNS]: { body: [] } });
    show();
    await userEvent.selectOptions(screen.getByLabelText("Check"), "search");
    expect(screen.queryByLabelText("Model")).toBeNull();
    expect(screen.queryByLabelText("Prompt to test")).toBeNull();
  });

  it("can save a tested new prompt", async () => {
    const tested = run(true, { system_prompt: "Better", verdict: "warn", message: "m" });
    const api = fakeApi({
      [RUNS]: { body: [] }, [START]: { body: tested }, "PATCH /api/collections/1": { status: 204 },
    });
    const saved = show();
    await userEvent.click(screen.getByRole("button", { name: "Run evals" }));
    await userEvent.click(await screen.findByRole("button", { name: "Save this prompt anyway" }));
    await waitFor(() => expect(saved).toHaveBeenCalled());
    expect(api.calls.at(-1)!.body).toEqual({ system_prompt: "Better", eval_run_id: 4 });
  });

  it("shows why a run could not start", async () => {
    fakeApi({ [RUNS]: { body: [] }, [START]: { status: 400, body: { detail: "Every document must be ready." } } });
    show();
    await userEvent.click(screen.getByRole("button", { name: "Run evals" }));
    expect(await screen.findByText("Every document must be ready.")).toBeInTheDocument();
  });
});

describe("past runs", () => {
  it("lists them, opens one and resumes a stopped one", async () => {
    fakeApi({
      [RUNS]: { body: [past(), past({ id: 5, done: 1 })] },
      "GET /api/evals/4": { body: run(true) },
      "GET /api/evals/5": { body: run(false, { id: 5 }) },
      "POST /api/evals/5/next": { body: run(true, { id: 5 }) },
    });
    show();
    await userEvent.click(screen.getByRole("tab", { name: "Past runs" }));
    expect(await screen.findAllByText(/points · flash · rerank off · trial run/)).toHaveLength(2);
    expect(screen.getByText(/Stopped: 1 of 2 done/)).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "1 passed, 0 failed, 1 not run" })).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole("button", { name: "View" })[0]);
    expect(await screen.findByText("Passed 1 of 1")).toBeInTheDocument();
    // beside the list, not instead of it
    expect(screen.getByRole("dialog", { name: "Run details" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Past runs" })).toHaveAttribute("aria-selected", "true");
    await userEvent.click(screen.getByRole("button", { name: "Close run details" }));
    await userEvent.click(screen.getByRole("button", { name: "Resume" }));
    expect(await screen.findByText("Passed 1 of 1")).toBeInTheDocument();
  });

  it("says when there are none", async () => {
    fakeApi({ [RUNS]: { body: [] } });
    show();
    await userEvent.click(screen.getByRole("tab", { name: "Past runs" }));
    expect(await screen.findByText("No runs yet.")).toBeInTheDocument();
  });
});

const one = {
  id: "E01", type: "direct", question: "Cash gift?", expected: "No.", sections: { Policy_01: ["Gifts"] },
  optional: {}, must_include: [], must_not_include: [],
};
const data = (cases: object[], source = "file") => ({
  source, cases,
  headings: [{ document: "HR_Policy_01.docx", heading: "Gifts" }, { document: "HR_Policy_01.docx", heading: "Scope" }],
});

async function cases(replies: object) {
  const api = fakeApi({ [`GET ${CASES}`]: { body: data([one]) }, ...replies });
  render(<EvalCases projectId={1} canEdit />);
  await screen.findByText("Cash gift?");
  return api;
}

describe("test cases", () => {
  it("edits a case, including which sections it needs", async () => {
    const api = await cases({ [`PUT ${CASES}`]: { body: data([one], "project") } });
    await userEvent.click(screen.getByRole("button", { name: "Edit E01" }));
    expect(screen.getAllByRole("checkbox", { name: "Gifts" })[0]).toBeChecked(); // matched by part of the name
    await userEvent.click(screen.getAllByRole("checkbox", { name: "Scope" })[0]);
    await userEvent.click(screen.getAllByRole("checkbox", { name: "Gifts" })[0]);
    await userEvent.type(screen.getByLabelText("Must include (one per line)"), "first{Enter}{Enter}second");
    await userEvent.click(screen.getByRole("button", { name: "Save case" }));
    const sent = (api.calls.at(-1)!.body as { cases: typeof one[] }).cases[0];
    expect(sent.sections).toEqual({ "HR_Policy_01.docx": ["Scope"] });
    expect(sent.must_include).toEqual(["first", "second"]);
    expect(await screen.findByText(/edited here/)).toBeInTheDocument();
  });

  it("adds a case with the next free ID", async () => {
    const api = await cases({ [`PUT ${CASES}`]: { body: data([one]) } });
    await userEvent.click(screen.getByRole("button", { name: "+ Add case" }));
    expect(screen.getByRole("button", { name: "Save case" })).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Question"), "New?");
    await userEvent.type(screen.getByLabelText("Expected behaviour"), "Yes.");
    await userEvent.click(screen.getByRole("button", { name: "Save case" }));
    await waitFor(() => expect((api.calls.at(-1)!.body as { cases: { id: string }[] }).cases.map((c) => c.id)).toEqual(["E01", "E02"]));
  });

  it("deletes on the second click, and can cancel an edit", async () => {
    const api = await cases({ [`PUT ${CASES}`]: { body: data([], "project") }, [`DELETE ${CASES}`]: { body: data([one]) } });
    await userEvent.click(screen.getByRole("button", { name: "Edit E01" }));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await userEvent.click(screen.getByRole("button", { name: "Delete E01" }));
    expect(api.calls).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "Delete E01" }));
    await userEvent.click(await screen.findByRole("button", { name: "Reset to file" }));
    await userEvent.click(screen.getByRole("button", { name: "Discard edits?" }));
    expect(await screen.findByText("Cash gift?")).toBeInTheDocument();
  });

  it("shows a refusal and a failed load", async () => {
    await cases({ [`PUT ${CASES}`]: { status: 400, body: { detail: "Each test case needs its own ID." } } });
    await userEvent.click(screen.getByRole("button", { name: "Edit E01" }));
    await userEvent.click(screen.getByRole("button", { name: "Save case" }));
    expect(await screen.findByText("Each test case needs its own ID.")).toBeInTheDocument();
  });
});

describe("reaching the screen", () => {
  it("is linked from a project", async () => {
    const { default: Assistant } = await import("../app/assistant");
    fakeApi({
      "GET /api/providers": { body: catalog }, "GET /api/collections": { body: [project] },
      "GET /api/collections/1/documents": { body: [] }, "GET /api/admin/check": { status: 204 }, [RUNS]: { body: [] },
    });
    sessionStorage.setItem("admin-password", "pw");
    window.location.hash = "project/1";
    render(<Assistant />);
    const link = await screen.findByRole("link", { name: "Evals" });
    expect(link).toHaveAttribute("href", "#evals/1");
    await act(async () => {
      window.location.hash = "evals/1";
    });
    expect(await screen.findByRole("tab", { name: "Test cases" })).toBeInTheDocument();
  });
});

describe("results for visitors", () => {
  const result = (question: string, passed: boolean) => ({
    id: question, question, type: "direct", passed, reason: passed ? "" : "Missed a point.",
    retrieval: 2, score: 2, invented: !passed, citations_ok: true, timings: { model: 900 },
  });
  const run = (id: number, results: ReturnType<typeof result>[]) => ({
    id, created_at: "2026-12-27T10:00:00Z", total: 2, passed: results.filter((r) => r.passed).length, results,
  });

  it("shows the stored full runs, failures first, and nothing to run", async () => {
    fakeApi({
      [RUNS]: { body: [] },
      "GET /api/collections/1/eval-results": {
        body: [run(1, [result("old miss", false), result("older miss", false)]), run(2, [result("good one", true), result("bad one", false)])],
      },
    });
    render(<Evals project={{ ...project, name: "HR Policies" }} catalog={catalog} onSaved={async () => {}} admin={false} />);
    expect(await screen.findByText("1 of 2")).toBeInTheDocument();
    expect(screen.getByText(/tuned against these same 2 cases/)).toBeInTheDocument();
    const text = document.body.textContent!;
    expect(text.indexOf("bad one")).toBeLessThan(text.indexOf("good one"));
    expect(screen.getByText("Run that passed 0 of 2")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Run evals/ })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Run" })).toBeNull();
  });
});

describe("evals explained", () => {
  it("says how cases are judged and what each one expects", async () => {
    fakeApi({ "GET /api/collections/1/eval-cases": { body: { source: "file", headings: [], cases: [
      { id: "E01", type: "not-specified", question: "Pets?", expected: "Not covered.", sections: {}, optional: {},
        must_include: ["says it is not covered"], must_not_include: [] },
    ] } } });
    render(<EvalCases projectId={1} canEdit={false} />);
    expect(await screen.findByText("What is tested and how it is judged")).toBeInTheDocument();
    expect(screen.getByText("Not covered.")).toBeInTheDocument();
    expect(screen.getByText("says it is not covered")).toBeInTheDocument();
    expect(screen.getByText(/must not make something up/)).toBeInTheDocument();
  });

  it("tries again when the model is briefly busy", async () => {
    vi.useFakeTimers();
    const run = { id: 9, total: 1, results: [] as object[] };
    const api = fakeApi({ "POST /api/evals/9/next": [{ status: 502, body: { detail: "The model failed." } }, { body: { ...run, results: [{}] } }] });
    const done = finishRun(run as unknown as Run, () => {}, () => {}, () => false);
    await vi.advanceTimersByTimeAsync(31_000);
    expect((await done)!.results).toHaveLength(1);
    expect(api.keys()).toHaveLength(2);
    vi.useRealTimers();
  });
});

describe("reset to file", () => {
  it("needs a second click", async () => {
    const data = { source: "project", headings: [], cases: [] };
    const api = fakeApi({
      "GET /api/collections/1/eval-cases": { body: data },
      "DELETE /api/collections/1/eval-cases": { body: { ...data, source: "file" } },
    });
    render(<EvalCases projectId={1} canEdit />);
    await userEvent.click(await screen.findByRole("button", { name: "Reset to file" }));
    expect(api.keys()).toHaveLength(1); // nothing sent yet
    await userEvent.click(screen.getByRole("button", { name: "Discard edits?" }));
    await waitFor(() => expect(api.keys()).toContain("DELETE /api/collections/1/eval-cases"));
  });
});
