// The whole screen: routing, asking, admin controls and the side panels
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import Assistant from "../app/assistant";
import { catalog, fakeApi, project } from "./api";

const answer = {
  answer: "Five days [1].", model: "flash", input_tokens: 1, output_tokens: 1, cost_usd: 0, reranked: true,
  sources: [{ document_id: 3, document: "leave.md", heading: "Leave", excerpt: "x" }],
};

const api = (extra = {}) =>
  fakeApi({
    "GET /api/providers": { body: catalog },
    "GET /api/collections": { body: [project] },
    "GET /api/collections/1/documents": { body: [{ id: 3, name: "leave.md", chunks: 1, ready: 1 }] },
    "GET /api/admin/check": { status: 204 },
    "POST /api/ask": { body: answer },
    "GET /api/requests?collection_id=1": {
      body: { totals: { requests: 0, input_tokens: 0, output_tokens: 0, cost_usd: 0 }, items: [] },
    },
    ...extra,
  });

async function open(hash: string, admin = false) {
  if (admin) sessionStorage.setItem("admin-password", "pw");
  window.location.hash = hash;
  render(<Assistant />);
  await screen.findByRole("button", { name: admin ? "Sign out" : "Admin" });
}

const ask = async (text: string) => userEvent.type(await screen.findByRole("textbox", { name: "Question" }), `${text}{Enter}`);

describe("visitor", () => {
  it("asks within a project and sees which document was used", async () => {
    const server = api();
    await open("project/1");
    await screen.findByRole("combobox", { name: "Model" });
    await ask("How many?");
    expect(await screen.findByText("Used: leave.md")).toBeInTheDocument();
    expect(await screen.findByText("· used in last answer")).toBeInTheDocument();
    const sent = server.calls.find((c) => c.key === "POST /api/ask")!;
    expect(sent.body).toEqual({ question: "How many?", provider: "gemini", model: "flash", collection_id: 1, session_id: expect.any(String) });
    expect(sent.headers.has("X-Admin-Password")).toBe(false);
  });

  it("sees history but cannot upload, change or delete", async () => {
    api();
    await open("project/1");
    await screen.findByText("leave.md");
    expect(screen.getByRole("button", { name: "History" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Usage" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Remove|Delete/ })).toBeNull();
    expect(screen.queryByText("+ Add documents")).toBeNull();
  });

  it("sees the reason when a question fails", async () => {
    api({ "POST /api/ask": { status: 429, body: { detail: "Too many questions." } } });
    await open("project/1");
    await ask("hi");
    expect(await screen.findByText("Too many questions.")).toBeInTheDocument();
  });
});

describe("admin", () => {
  it("switches between history and a document on the right", async () => {
    api();
    await open("project/1", true);
    await userEvent.click(await screen.findByRole("button", { name: "History" }));
    expect(await screen.findByRole("complementary", { name: "History: HR" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "leave.md" }));
    expect(screen.getByRole("region", { name: "Document: leave.md" })).toBeInTheDocument();
    expect(screen.queryByRole("complementary", { name: "History: HR" })).toBeNull();
  });

  it("sends an unsaved prompt with their own question only", async () => {
    const server = api();
    await open("project/1", true);
    await userEvent.click(await screen.findByRole("button", { name: /Instructions/ }));
    await userEvent.type(screen.getByRole("textbox", { name: "System prompt" }), "!");
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.getByRole("button", { name: /Instructions · edited/ })).toBeInTheDocument();
    await ask("q");
    await waitFor(() => expect(server.keys()).toContain("POST /api/ask"));
    expect(server.calls.find((c) => c.key === "POST /api/ask")!.body).toMatchObject({ system_prompt: "Saved prompt!" });
    expect(server.keys().some((k) => k.startsWith("PATCH"))).toBe(false);
  });

  it("saves a prompt with the eval run that checked it", async () => {
    const server = api({
      "POST /api/collections/1/evals": {
        status: 201,
        body: { id: 9, total: 0, results: [], saved_prompt: null, newly_failing: [], verdict: "ok", message: "", history: [] },
      },
      "PATCH /api/collections/1": { status: 204 },
    });
    await open("project/1", true);
    await userEvent.click(await screen.findByRole("button", { name: /Instructions/ }));
    await userEvent.type(screen.getByRole("textbox", { name: "System prompt" }), "!");
    await userEvent.click(screen.getByRole("button", { name: "Test and save" }));
    await userEvent.click(screen.getByRole("button", { name: "Run evals" }));
    await userEvent.click(await screen.findByRole("button", { name: "Save prompt" }));
    await waitFor(() => expect(server.keys()).toContain("PATCH /api/collections/1"));
    expect(server.calls.find((c) => c.key.startsWith("PATCH"))!.body).toEqual({ system_prompt: "Saved prompt!", eval_run_id: 9 });
  });

  it("keeps a half-typed question while looking elsewhere, and can sign out", async () => {
    api();
    await open("project/1", true);
    await userEvent.type(screen.getByRole("textbox", { name: "Question" }), "half");
    window.location.hash = "";
    await screen.findByText("Projects", { selector: "h3" });
    window.location.hash = "project/1";
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Question" })).toHaveValue("half"));
    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(sessionStorage.getItem("admin-password")).toBeNull();
    expect(screen.getByRole("button", { name: "Admin" })).toBeInTheDocument();
  });
});

describe("consent and follow-ups", () => {
  it("needs the checkbox once before anything is sent", async () => {
    localStorage.removeItem("consent");
    const server = api();
    await open("project/1");
    await ask("How many?");
    expect(server.calls.some((c) => c.key === "POST /api/ask")).toBe(false);
    await userEvent.click(screen.getByRole("checkbox", { name: /questions and answers are saved/ }));
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(localStorage.getItem("consent")).toBe("yes");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("Used: leave.md")).toBeInTheDocument();
  });

  it("keeps one session, stops at the limit and starts again with New chat", async () => {
    const server = api({
      "POST /api/ask": [{ body: { ...answer, followups_left: 1 } }, { body: { ...answer, followups_left: 0 } }, { body: answer }],
    });
    await open("project/1");
    await ask("first");
    expect(await screen.findByText("1 of 3 follow-ups left")).toBeInTheDocument();
    await ask("second");
    expect(await screen.findByText("This chat is complete")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Question" })).toBeNull();
    const sessions = () =>
      server.calls.filter((c) => c.key === "POST /api/ask").map((c) => (c.body as { session_id: string }).session_id);
    expect(sessions()).toHaveLength(2);
    expect(sessions()[0]).toBe(sessions()[1]);
    await userEvent.click(screen.getByRole("button", { name: "Start new chat" }));
    expect(screen.getByText("3 of 3 follow-ups left")).toBeInTheDocument();
    await ask("third");
    await waitFor(() => expect(sessions()).toHaveLength(3));
    expect(sessions()[2]).not.toBe(sessions()[0]);
  });
});

describe("sample questions", () => {
  const hr = { ...project, name: "HR Policies" };

  it("sends a clicked sample once the box is ticked", async () => {
    localStorage.removeItem("consent");
    const server = api({ "GET /api/collections": { body: [hr] } });
    await open("project/1");
    await userEvent.click(await screen.findByRole("button", { name: /Mujhe agle hafte/ }));
    expect(server.calls.some((c) => c.key === "POST /api/ask")).toBe(false);
    await userEvent.click(screen.getByRole("checkbox", { name: /Tick this box to send/ }));
    await waitFor(() => expect(server.keys()).toContain("POST /api/ask"));
  });
});

describe("memory rules", () => {
  it("can be edited for this chat, and are sent only when changed", async () => {
    const server = api();
    await open("project/1");
    await ask("first");
    await userEvent.click(await screen.findByRole("button", { name: /Memory rules · default/ }));
    await userEvent.type(screen.getByRole("textbox", { name: "Memory rules" }), "!");
    await userEvent.click(screen.getAllByRole("button", { name: "Done" }).at(-1)!);
    await ask("second");
    await waitFor(() => expect(server.calls.filter((c) => c.key === "POST /api/ask")).toHaveLength(2));
    const [one, two] = server.calls.filter((c) => c.key === "POST /api/ask").map((c) => c.body as object);
    expect(one).not.toHaveProperty("memory_rules");
    expect(two).toMatchObject({ memory_rules: "Default memory rules!" });
  });
});

describe("back button", () => {
  it.each([
    ["project/1", "#"],
    ["evals/1", "#project/1"],
    ["usage", "#"],
  ])("goes one step up from %s", async (route, target) => {
    api();
    window.location.hash = route; // opened directly: the address is set before the page is
    await new Promise((done) => setTimeout(done));
    await open(route);
    await waitFor(() => expect(screen.getByRole("link", { name: "← Back" })).toHaveAttribute("href", target));
  });

  it.each([
    ["", "#"],
    ["evals", "#evals"],
  ])("returns from a project's results to where it was opened from (%s)", async (from, target) => {
    api();
    window.location.hash = from;
    await new Promise((done) => setTimeout(done));
    await open(from);
    window.location.hash = "evals/1";
    await waitFor(() => expect(screen.getByRole("link", { name: "← Back" })).toHaveAttribute("href", target));
  });
});
