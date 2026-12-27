// Milliseconds spent in each step of answering, as the server records them
export type Timings = Record<string, number>;

const STEPS = {
  embed: "embedding",
  search: "database search",
  rerank: "Cohere rerank",
  model: "answer model",
  judge: "grading",
};

export function describeTimings(timings: Timings): string {
  return Object.entries(STEPS)
    .filter(([step]) => step in timings)
    .map(([step, name]) => `${name} ${(timings[step] / 1000).toFixed(1)}s`)
    .join(" · ");
}

export function averageTimings(all: Timings[]): Timings | null {
  const average: Timings = {};
  for (const step of Object.keys(STEPS)) {
    const values = all.filter((t) => step in t).map((t) => t[step]);
    if (values.length) average[step] = values.reduce((sum, v) => sum + v, 0) / values.length;
  }
  return Object.keys(average).length ? average : null;
}
