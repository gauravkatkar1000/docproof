import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import Thinking from "../app/thinking";

describe("waiting for an answer", () => {
  it("counts the seconds and explains a slow one", () => {
    vi.useFakeTimers();
    render(<Thinking />);
    expect(screen.queryByText(/Slower than usual/)).toBeNull();
    act(() => vi.advanceTimersByTime(9000));
    expect(screen.getByText("Thinking... 9s")).toBeInTheDocument();
    expect(screen.getByText(/Slower than usual/)).toBeInTheDocument();
    vi.useRealTimers();
  });
});
