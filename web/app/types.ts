export type ModelOption = { provider: string; id: string; label: string; blocked: string | null };

export type Catalog = {
  default: string;
  available: string[];
  default_models: Record<string, string>;
  models: ModelOption[];
  default_memory_rules: string;
};

export type Meta = {
  model: string;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
  followups_left?: number | null;
};

// One question and what came back. No answer and no error means still waiting.
export type Turn = {
  id: number;
  question: string;
  answer?: string;
  sources?: Source[];
  not_searched?: string[];
  reranked?: boolean;
  error?: string;
  meta?: Meta;
  seconds?: string;
};

export const PROVIDER_NAMES: Record<string, string> = { gemini: "Gemini", groq: "Groq" };

// Costs are tiny, so two decimals would show $0.00
export const usd = (value: number) => `$${value.toFixed(6)}`;

export type Collection = { id: number; name: string; system_prompt: string; documents: number; memory_rules?: string | null };
export type Source = { document_id?: number | null; document: string; heading: string; excerpt: string };

// FastAPI sends a string for our errors and a list for validation errors
export async function errorFrom(response: Response): Promise<string> {
  // A proxy error isn't JSON, so don't assume it parses
  const body = await response.json().catch(() => null);
  if (typeof body?.detail === "string") return body.detail;
  return body?.detail?.[0]?.msg ?? "The API is not reachable.";
}

// Which of the numbered sources the answer cites, for example [1] or [1, 3]
export function citedNumbers(answer: string): Set<number> {
  const groups = [...answer.matchAll(/\[(\d+(?:\s*,\s*\d+)*)\]/g)];
  return new Set(groups.flatMap((group) => group[1].split(",").map(Number)));
}
