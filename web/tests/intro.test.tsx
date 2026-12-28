import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import Intro from "../app/intro";
import { Collection } from "../app/types";

const project = (id: number, name: string) => ({ id, name, documents: 3 }) as Collection;

describe("demo buttons", () => {
  it("offers the SDE demo only when that project exists", () => {
    const { rerender } = render(<Intro demo={project(1, "HR Policies")} />);
    expect(screen.queryByRole("link", { name: "Try the SDE demo" })).toBeNull();
    rerender(<Intro demo={project(1, "HR Policies")} sde={project(5, "SDE Best Practices")} />);
    expect(screen.getByRole("link", { name: "Try the SDE demo" })).toHaveAttribute("href", "#project/5");
  });
});
