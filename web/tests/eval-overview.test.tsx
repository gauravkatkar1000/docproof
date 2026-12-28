import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import EvalOverview from "../app/eval-overview";
import { Collection } from "../app/types";
import { fakeApi } from "./api";

const project = (id: number, name: string) => ({ id, name, documents: 1 }) as Collection;
const result = { invented: false, citations_ok: true };

describe("eval results for every project", () => {
  it("shows each latest score and says which are untested", async () => {
    fakeApi({
      "GET /api/collections/1/eval-results": {
        body: [{ created_at: "2026-12-28T07:00:00Z", total: 2, passed: 1, results: [result, { invented: true, citations_ok: true }] }],
      },
      "GET /api/collections/1/eval-cases": { body: { cases: [{}, {}] } },
      "GET /api/collections/2/eval-results": { body: [] },
      "GET /api/collections/2/eval-cases": { body: { cases: [{}, {}, {}] } },
    });
    render(<EvalOverview projects={[project(1, "HR"), project(2, "SDE")]} />);
    expect(await screen.findByText(/1 invented fact · 0 citation problems/)).toBeInTheDocument();
    expect(await screen.findByText("Not tested yet. 3 test cases ready.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /SDE/ })).toHaveAttribute("href", "#evals/2");
  });
});
