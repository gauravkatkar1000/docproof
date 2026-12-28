import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import MemoryDrawer from "../app/memory-drawer";

function drawer(value: string, canSave: boolean) {
  const onSave = vi.fn();
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  render(
    <MemoryDrawer open value={value} saved="mine" appDefault="app" canSave={canSave} error="" onSave={onSave} onChange={() => {}} onClose={() => {}} />,
  );
  return onSave;
}

describe("memory rules", () => {
  it("lets the admin save them to the project", async () => {
    const onSave = drawer("new", true);
    await userEvent.click(screen.getByRole("button", { name: "Save to project" }));
    expect(onSave).toHaveBeenCalledWith("new");
  });

  it("saves the app default as no rules of its own", async () => {
    const onSave = drawer("app", true);
    await userEvent.click(screen.getByRole("button", { name: "Save to project" }));
    expect(onSave).toHaveBeenCalledWith(null);
  });

  it("gives visitors no way to save", () => {
    drawer("new", false);
    expect(screen.queryByRole("button", { name: "Save to project" })).toBeNull();
  });
});
