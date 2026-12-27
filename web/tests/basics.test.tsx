import { displayName } from "../app/names";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { apiFetch, SIGNED_OUT, signIn } from "../app/admin";
import DocPanel from "../app/doc-panel";
import Markdown from "../app/markdown";
import { citedNumbers, errorFrom, usd } from "../app/types";
import { fakeApi } from "./api";

describe("helpers", () => {
  it("reads citation numbers", () => {
    expect([...citedNumbers("a [1] b [2, 3] c [x] [ ]")]).toEqual([1, 2, 3]);
    expect(citedNumbers("no citations").size).toBe(0);
  });

  it("shows tiny costs", () => expect(usd(0.000473)).toBe("$0.000473"));

  it.each([
    [{ detail: "Taken." }, "Taken."],
    [{ detail: [{ msg: "Too long" }] }, "Too long"],
    [{}, "The API is not reachable."],
  ])("reads an error from %j", async (body, message) => {
    expect(await errorFrom(new Response(JSON.stringify(body)))).toBe(message);
  });

  it("copes with a reply that isn't JSON", async () => {
    expect(await errorFrom(new Response("<html>"))).toBe("The API is not reachable.");
  });
});

describe("admin password", () => {
  it("is kept and sent only when right", async () => {
    const api = fakeApi({ "GET /api/admin/check": { status: 204 }, "GET /x": {} });
    expect(await signIn("secret")).toBeUndefined();
    await apiFetch("/x");
    expect(api.calls[1].headers.get("X-Admin-Password")).toBe("secret");
  });

  it("is not kept when wrong", async () => {
    fakeApi({ "GET /api/admin/check": { status: 401, body: { detail: "Wrong admin password." } } });
    expect(await signIn("nope")).toBe("Wrong admin password.");
    expect(sessionStorage.getItem("admin-password")).toBeNull();
  });

  it("is refused without a request if it can't go in a header", async () => {
    expect(await signIn("pässword")).toBe("Wrong admin password.");
    expect(await signIn("")).toBe("Wrong admin password.");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("is forgotten when the server stops accepting it", async () => {
    sessionStorage.setItem("admin-password", "old");
    fakeApi({ "GET /x": { status: 401 } });
    const signedOut = vi.fn();
    window.addEventListener(SIGNED_OUT, signedOut);
    await apiFetch("/x");
    expect(sessionStorage.getItem("admin-password")).toBeNull();
    expect(signedOut).toHaveBeenCalledOnce();
    window.removeEventListener(SIGNED_OUT, signedOut);
  });
});

describe("answer text", () => {
  it("never runs HTML or loads images from a model", () => {
    const { container } = render(<Markdown text={'<script>x()</script> ![a](http://e.com/a.png) <img src=x onerror=y>'} />);
    expect(container.querySelector("script, img")).toBeNull();
  });

  it("opens links in a new tab without a referrer", () => {
    render(<Markdown text="[docs](https://example.com)" />);
    expect(screen.getByRole("link")).toHaveAttribute("rel", "noreferrer");
  });

  it("can copy code", async () => {
    const user = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, "writeText");
    render(<Markdown text={"```\nprint(1)\n```"} />);
    await user.click(screen.getByRole("button", { name: "Copy" }));
    expect(write).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument();
  });
});

describe("document panel", () => {
  it("opens a PDF at the cited page", () => {
    render(<DocPanel doc={{ id: 4, name: "a.PDF", page: 3 }} onClose={() => {}} />);
    expect(screen.getByTitle("a.PDF")).toHaveAttribute("src", "/api/documents/4/file#navpanes=0&view=FitH&page=3");
    expect(screen.getByRole("link", { name: "Download" })).toHaveAttribute("href", "/api/documents/4/file?download=1");
  });

  it("shows other files as they are and can be closed", async () => {
    const close = vi.fn();
    render(<DocPanel doc={{ id: 4, name: "a.docx" }} onClose={close} />);
    expect(screen.getByTitle("a.docx")).toHaveAttribute("src", "/api/documents/4/file");
    await userEvent.click(screen.getByRole("button", { name: "Close document" }));
    expect(close).toHaveBeenCalled();
  });
});

describe("document names", () => {
  it("drops numbering, underscores and the extension", () => {
    expect(displayName("HR_Policy_01_Workplace_Conduct_and_Employee_Relations.docx")).toBe("Workplace Conduct and Employee Relations");
    expect(displayName("annual_report_2024.pdf")).toBe("annual report 2024");
    expect(displayName("leave.md")).toBe("leave.md");
  });
});
