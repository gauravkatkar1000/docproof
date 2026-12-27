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
export default function Markdown({ text }: { text: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          // "node" is pulled out so it is not passed on to the HTML element
          /* eslint-disable @typescript-eslint/no-unused-vars */
          pre: ({ node: _node, ...props }) => <CodeBlock {...props} />,
          a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noreferrer" />,
          /* eslint-enable @typescript-eslint/no-unused-vars */
          img: () => null, // don't load remote images chosen by a model
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
