"use client";

import { useState } from "react";
import AskForm from "./ask-form";
import History from "./history";

// Holds the one thing the form and the history share
export default function Assistant() {
  const [version, setVersion] = useState(0);
  return (
    <>
      <AskForm onAnswered={() => setVersion((v) => v + 1)} />
      <History version={version} />
    </>
  );
}
