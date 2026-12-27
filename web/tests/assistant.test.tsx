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
    expect(sent.body).toEqual({ question: "How many?", provider: "gemini", model: "flash", collection_id: 1 });
    expect(sent.headers.has("X-Admin-Password")).toBe(false);
  });

  it("gets no admin controls", async () => {
    api();
    await open("project/1");
    await screen.findByText("leave.md");
    expect(screen.queryByRole("button", { name: "History" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Usage" })).toBeNull();
  });

  it("sees the reason when a question fails", async () => {
    api({ "POST /api/ask": { status: 429, body: { detail: "Too many questions." } } });
    await open("general");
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
    await userEvent.click(screen.getByRole("button", { name: "Save to project" }));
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
    await screen.findByText("Choose a project");
    window.location.hash = "project/1";
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Question" })).toHaveValue("half"));
    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(sessionStorage.getItem("admin-password")).toBeNull();
    expect(screen.queryByRole("button", { name: "History" })).toBeNull();
  });
});
