"use client";

import { ComponentProps, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

function CodeBlock(props: ComponentProps<"pre">) {
  const ref = useRef<HTMLPreElement>(null);
  const [copied, setCopied] = useState(false);

  async function copy() {
    await navigator.clipboard.writeText(ref.current?.innerText ?? "");
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={copy}
        className="absolute right-2 top-2 rounded-md border border-line bg-surface px-2 py-1 text-xs text-muted hover:text-foreground"
      >
        {copied ? "Copied" : "Copy"}
      </button>
      <pre ref={ref} {...props} />
    </div>
  );
}

// react-markdown ignores raw HTML, so model output can't run as code in the page
// [1] and [1, 7] become links to their source. Code blocks are left alone.
function linkCitations(text: string, count: number) {
  return text
    .split(/(```[\s\S]*?```|`[^`]*`)/)
    .map((part, i) =>
      i % 2
        ? part
        : part.replace(/\[(\d+(?:\s*,\s*\d+)*)\]/g, (whole, group: string) => {
            const numbers = group.split(",").map(Number);
            if (numbers.some((n) => n < 1 || n > count)) return whole;
            return `\\[${numbers.map((n) => `[${n}](#cite-${n})`).join(", ")}\\]`;
          }),
    )
    .join("");
}

type Props = { text: string; citations?: number; onCite?: (number: number) => void };

export default function Markdown({ text, citations = 0, onCite }: Props) {
  return (
    <div className="markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          // "node" is pulled out so it is not passed on to the HTML element
          /* eslint-disable @typescript-eslint/no-unused-vars */
          pre: ({ node: _node, ...props }) => <CodeBlock {...props} />,
          a: ({ node: _node, ...props }) => {
            const cited = props.href?.startsWith("#cite-") ? Number(props.href.slice(6)) : 0;
            if (!cited) return <a {...props} target="_blank" rel="noreferrer" />;
            return (
              <button type="button" onClick={() => onCite?.(cited)} aria-label={`Open source ${cited}`} className="cite">
                {props.children}
              </button>
            );
          },
          /* eslint-enable @typescript-eslint/no-unused-vars */
          img: () => null, // don't load remote images chosen by a model
        }}
      >
        {onCite ? linkCitations(text, citations) : text}
      </ReactMarkdown>
    </div>
  );
}
