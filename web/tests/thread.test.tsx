import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import Thread from "../app/thread";
import { Collection } from "../app/types";

describe("a failed answer", () => {
  it("says why that can happen and links to the test results", () => {
    Element.prototype.scrollIntoView = () => {};
    const project = { id: 1, name: "HR Policies", documents: 3 } as Collection;
    render(
      <Thread turns={[{ id: 1, question: "q", error: "Busy." }]} project={project} onPick={() => {}} onOpen={() => {}} />,
    );
    expect(screen.getByText(/This is a demo on free AI plans/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See its test results" })).toHaveAttribute("href", "#evals/1");
  });
});
