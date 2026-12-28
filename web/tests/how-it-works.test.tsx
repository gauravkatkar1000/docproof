import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import HowItWorks from "../app/how-it-works";
import { fakeApi } from "./api";

describe("how it works", () => {
  it("takes its scores from the stored runs and links to the proof", async () => {
    fakeApi({ "GET /api/collections/1/eval-results": { body: [{ passed: 2, total: 5 }, { passed: 4, total: 6 }] } });
    render(<HowItWorks demoId={1} />);
    expect(await screen.findByText(/first full run passed 2 of 5\..*It now passes 4 of 6\./)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Test" })).toHaveAttribute("href", "#evals");
    expect(await screen.findByRole("link", { name: "See each run →" })).toHaveAttribute("href", "#evals/1");
    expect(screen.getByRole("link", { name: "Read the code →" })).toHaveAttribute("href", "https://github.com/gauravkatkar1000/docproof");
  });

  it("still reads without them", async () => {
    fakeApi({ "GET /api/collections/1/eval-results": { status: 500 } });
    render(<HowItWorks demoId={1} />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading scores...");
    expect(await screen.findByText(/I fixed the prompt and the grader/)).toBeInTheDocument();
    expect(screen.queryByText(/It now passes/)).toBeNull();
  });
});
