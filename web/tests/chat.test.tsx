import DocPanel from "../app/doc-panel";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import Composer from "../app/composer";
import Sources from "../app/sources";
import Thread from "../app/thread";
import { catalog, project } from "./api";

function Box(props: { onSend?: (q: string) => void; onChoice?: (c: string) => void; loading?: boolean }) {
  const [question, setQuestion] = useState("");
  return (
    <Composer question={question} onQuestion={setQuestion} catalog={catalog} choice="gemini|flash"
      onChoice={props.onChoice ?? (() => {})} promptState="saved" onEditPrompt={() => {}} memoryState="default" onEditMemory={() => {}}
      loading={props.loading ?? false} onSend={props.onSend ?? (() => {})} />
  );
}

describe("question box", () => {
  it("sends on Enter, trimmed, and empties itself", async () => {
    const send = vi.fn();
    render(<Box onSend={send} />);
    const box = screen.getByRole("textbox", { name: "Question" });
    await userEvent.type(box, "  hi  {Enter}");
    expect(send).toHaveBeenCalledWith("hi");
    expect(box).toHaveValue("");
  });

  it("adds a line on Shift+Enter", async () => {
    const send = vi.fn();
    render(<Box onSend={send} />);
    await userEvent.type(screen.getByRole("textbox"), "a{Shift>}{Enter}{/Shift}b");
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox")).toHaveValue("a\nb");
  });

  it("can't send blank questions or two at once", async () => {
    const send = vi.fn();
    const { rerender } = render(<Box onSend={send} />);
    await userEvent.type(screen.getByRole("textbox"), "   {Enter}");
    rerender(<Box onSend={send} loading />);
    await userEvent.type(screen.getByRole("textbox"), "x{Enter}");
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Sending..." })).toBeDisabled();
  });

  it("switches model with the provider and leaves out blocked models", async () => {
    const choose = vi.fn();
    render(<Box onChoice={choose} />);
    await userEvent.selectOptions(screen.getByLabelText("Provider"), "groq");
    expect(choose).toHaveBeenCalledWith("groq|oss");
    expect(screen.queryByRole("option", { name: /Pro/ })).toBeNull();
    expect(screen.queryByRole("option", { name: "OSS" })).toBeNull();
  });
});

const sources = [
  { document_id: 1, document: "used.pdf", heading: "Page 2", excerpt: "e1" },
  { document_id: 2, document: "unused.docx", heading: "", excerpt: "e2" },
];

describe("sources", () => {
  it("separates cited documents from ones only searched", () => {
    render(<Sources sources={sources} answer="Yes [1]." />);
    expect(screen.getByText("Used: used.pdf")).toBeInTheDocument();
    expect(screen.getByText(/Searched, not used: unused.docx/)).toBeInTheDocument();
  });

  it("says when nothing was cited, and renders nothing without sources", () => {
    const { container, rerender } = render(<Sources sources={sources} answer="I don't know." />);
    expect(screen.getByText("No document was cited")).toBeInTheDocument();
    rerender(<Sources sources={[]} answer="x" />);
    expect(container).toBeEmptyDOMElement();
  });

  it("opens a source at its page", async () => {
    const open = vi.fn();
    render(<Sources sources={sources} answer="[1]" onOpen={open} />);
    await userEvent.click(screen.getByText("used.pdf", { selector: "button" }));
    expect(open).toHaveBeenCalledWith({ id: 1, name: "used.pdf", page: 2, section: "Page 2" });
  });
});

describe("citations", () => {
  it("opens the cited section from a number in the answer", async () => {
    const open = vi.fn();
    const turn = {
      id: 1, question: "q", answer: "Yes [1, 2]. Not [9].",
      sources: [sources[0], { document_id: 2, document: "b.docx", heading: "Leave", excerpt: "x" }],
    };
    render(<Thread turns={[turn]} project={project} onPick={() => {}} onOpen={open} />);
    await userEvent.click(screen.getByRole("button", { name: "Open source 2" }));
    expect(open).toHaveBeenCalledWith({ id: 2, name: "b.docx", section: "Leave" });
    expect(screen.queryByRole("button", { name: "Open source 9" })).toBeNull();
  });
});

describe("conversation", () => {
  const show = (props: Partial<Parameters<typeof Thread>[0]>) =>
    render(<Thread turns={[]} project={null} onPick={() => {}} onOpen={() => {}} {...props} />);

  it("asks for documents in an empty project", () => {
    show({ project: { ...project, documents: 0 } });
    expect(screen.getByText(/Add documents from the sidebar/)).toBeInTheDocument();
  });

  it("shows waiting, failed and answered turns", async () => {
    const pick = vi.fn();
    show({
      onPick: pick,
      turns: [
        { id: 1, question: "one", answer: "A1", not_searched: ["big.pdf"], seconds: "1.0",
          meta: { model: "m", input_tokens: 3, output_tokens: 4, cost_usd: 0.1 } },
        { id: 2, question: "two", error: "Broke." },
        { id: 3, question: "three" },
      ],
    });
    expect(screen.getByText(/Not searched because not ready: big.pdf/)).toBeInTheDocument();
    expect(screen.getByText(/3 tokens in, 4 out/)).toBeInTheDocument();
    expect(screen.getByText("Thinking...")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(pick).toHaveBeenCalledWith("two");
  });
});

describe("document panel", () => {
  it("says that a cited PDF page isn't highlighted", () => {
    const { rerender } = render(<DocPanel doc={{ id: 1, name: "a.pdf", page: 3 }} onClose={() => {}} />);
    expect(screen.getByText(/cited page 3. Passages aren't highlighted/)).toBeInTheDocument();
    rerender(<DocPanel doc={{ id: 1, name: "a.docx", section: "Leave" }} onClose={() => {}} />);
    expect(screen.queryByText(/highlighted in PDFs/)).toBeNull();
  });
});
