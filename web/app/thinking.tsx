"use client"; // what is shown while an answer is on its way, and why it may be slow

import { useEffect, useState } from "react";

const SLOW_AFTER = 8; // seconds; most answers arrive in 3 to 5

export default function Thinking() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setSeconds((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <div className="text-sm text-muted">
      <p className="animate-pulse">Thinking...{seconds >= 2 && ` ${seconds}s`}</p>
      {seconds >= SLOW_AFTER && (
        <p className="mt-1 text-xs">
          Slower than usual. This runs on free AI plans, which can be busy; it gives up if the model takes over 30
          seconds.
        </p>
      )}
    </div>
  );
}
