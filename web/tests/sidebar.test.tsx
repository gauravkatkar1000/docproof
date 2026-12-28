import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import Sidebar from "../app/sidebar";
import { fakeApi, project } from "./api";

const doc = (ready: number, extra = {}) => ({ id: 3, name: "a.md", chunks: 2, ready, ...extra });
const LIST = "GET /api/collections/1/documents";
const UPLOAD = "POST /api/collections/1/documents";
const PROCESS = "POST /api/documents/3/process";

function show(props = {}) {
  const handlers = {
    onOpen: vi.fn(), onRemoved: vi.fn(), onDeleted: vi.fn(), onChanged: vi.fn(async () => {}),
  };
  const view = render(<Sidebar project={project} canEdit usedIds={new Set()} {...handlers} {...props} />);
  return { ...handlers, ...view };
}

const pick = (file: File) => fireEvent.change(document.querySelector("input[type=file]")!, { target: { files: [file] } });
const file = new File(["# hi"], "a.md");

describe("document list", () => {
  it("shows each document's status and which one was used", async () => {
    fakeApi({ [LIST]: { body: [doc(2), doc(1, { id: 4, name: "b.md" })] } });
    show({ usedIds: new Set([3]) });
    expect(await screen.findByText("✓ Ready")).toBeInTheDocument();
    expect(screen.getByText("Not ready, 1/2")).toBeInTheDocument();
    expect(screen.getByText("· used in last answer")).toBeInTheDocument();
  });

  it("lets visitors open but not change", async () => {
    fakeApi({ [LIST]: { body: [doc(1)] } });
    const { onOpen } = show({ canEdit: false });
    await userEvent.click(await screen.findByRole("button", { name: "a.md" }));
    expect(onOpen).toHaveBeenCalledWith({ id: 3, name: "a.md" });
    expect(screen.queryByText("Resume")).toBeNull();
    expect(screen.queryByRole("button", { name: /Remove|Delete/ })).toBeNull();
    expect(document.querySelector("input[type=file]")).toBeNull();
  });

  it("uploads, indexes and reports ready", async () => {
    const api = fakeApi({
      [LIST]: [{ body: [] }, { body: [doc(2)] }],
      [UPLOAD]: { body: doc(0, { unchanged: false }) },
      [PROCESS]: [{ body: doc(1) }, { body: doc(2) }],
    });
    const { onChanged } = show();
    await screen.findByText("No documents yet.");
    pick(file);
    expect(await screen.findByText("a.md: ready")).toBeInTheDocument();
    expect(api.keys().filter((k) => k === PROCESS)).toHaveLength(2);
    expect(onChanged).toHaveBeenCalled();
  });

  it("waits at the free limit, then finishes", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fakeApi({
      [LIST]: { body: [doc(0)] },
      [PROCESS]: [{ status: 429 }, { body: doc(2) }],
    });
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Resume" }));
    expect(await screen.findByText("Waiting for free limit, 0/2")).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    await waitFor(() => expect(screen.queryByText(/Waiting/)).toBeNull());
  });

  it("offers Resume when indexing fails", async () => {
    fakeApi({
      [LIST]: [{ body: [] }, { body: [doc(0)] }],
      [UPLOAD]: { body: doc(0, { unchanged: false }) },
      [PROCESS]: { status: 502, body: { detail: "The embedding model failed." } },
    });
    show();
    pick(file);
    expect(await screen.findByText("a.md: The embedding model failed. Press Resume to continue.")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Resume" })).toBeInTheDocument();
  });

  it("skips an unchanged file", async () => {
    fakeApi({ [LIST]: { body: [doc(2)] }, [UPLOAD]: { body: doc(2, { unchanged: true }) } });
    show();
    pick(file);
    expect(await screen.findByText("a.md: already up to date")).toBeInTheDocument();
  });

  it("refuses a big file without sending it, and shows the server's refusal", async () => {
    const api = fakeApi({ [LIST]: { body: [] }, [UPLOAD]: { status: 400, body: { detail: "Use a PDF." } } });
    show();
    pick(new File([new Uint8Array(4 * 1024 * 1024 + 1)], "big.pdf"));
    expect(await screen.findByText("big.pdf: larger than 4 MB")).toBeInTheDocument();
    expect(api.keys()).not.toContain(UPLOAD);
    pick(file);
    expect(await screen.findByText("a.md: Use a PDF.")).toBeInTheDocument();
  });

  it("removes a document only on the second click", async () => {
    const api = fakeApi({ [LIST]: { body: [doc(2)] }, "DELETE /api/documents/3": { status: 204 } });
    const { onRemoved } = show();
    await userEvent.click(await screen.findByRole("button", { name: "Remove a.md" }));
    expect(api.keys()).not.toContain("DELETE /api/documents/3");
    await userEvent.click(screen.getByRole("button", { name: "Remove a.md" }));
    await waitFor(() => expect(onRemoved).toHaveBeenCalledWith(3));
  });

  it("shows a loader while a document or the project is being removed", async () => {
    let finish!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "DELETE") return new Promise<Response>((resolve) => (finish = resolve));
      return new Response(JSON.stringify([doc(2)]));
    }));
    const { onRemoved, onDeleted } = show();
    const remove = await screen.findByRole("button", { name: "Remove a.md" });
    await userEvent.click(remove);
    await userEvent.click(remove);
    expect(screen.getByText("Removing...")).toBeInTheDocument();
    expect(remove).toBeDisabled();
    await act(async () => finish(new Response(null, { status: 204 })));
    expect(onRemoved).toHaveBeenCalledWith(3);
    expect(screen.queryByText("Removing...")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Delete project" }));
    await userEvent.click(screen.getByRole("button", { name: /Click again/ }));
    expect(screen.getByRole("button", { name: "Deleting project..." })).toBeDisabled();
    await act(async () => finish(new Response(null, { status: 204 })));
    expect(onDeleted).toHaveBeenCalled();
  });

  it("deletes the project on the second click, and reports a failure", async () => {
    fakeApi({ [LIST]: { body: [] }, "DELETE /api/collections/1": [{ status: 500, body: { detail: "No." } }, { status: 204 }] });
    const { onDeleted } = show();
    const twice = async () => {
      await userEvent.click(screen.getByRole("button", { name: /Delete project|Click again/ }));
      await userEvent.click(screen.getByRole("button", { name: /Click again/ }));
    };
    await twice();
    expect(await screen.findByText("No.")).toBeInTheDocument();
    await twice();
    await waitFor(() => expect(onDeleted).toHaveBeenCalled());
  });
});

describe("indexing limits", () => {
  it("never indexes one document twice at once", async () => {
    let finish!: (response: Response) => void;
    let processed = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.endsWith("/process")) {
        processed += 1;
        return new Promise<Response>((resolve) => (finish = resolve));
      }
      return new Response(JSON.stringify([doc(0)]));
    }));
    const first = show();
    fireEvent.click(await screen.findByRole("button", { name: "Resume" }));
    first.unmount(); // switched to another project and back
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Resume" }));
    await act(async () => finish(new Response(JSON.stringify(doc(2)))));
    expect(processed).toBe(1);
  });

  it("gives up only after many limits in a row, not in total", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const limited = Array.from({ length: 8 }, () => ({ status: 429 }));
    fakeApi({
      [LIST]: { body: [doc(0)] },
      [PROCESS]: [...limited, { body: doc(1) }, ...limited, { body: doc(2) }],
    });
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Resume" }));
    for (let i = 0; i < 17; i++) await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(screen.queryByText(/limit|a\.md:/i)).toBeNull();
  });
});
