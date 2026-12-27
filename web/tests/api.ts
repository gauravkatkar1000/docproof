// A fake API: give each "METHOD /path" a reply, or a list of replies used in turn
import { vi } from "vitest";

type Reply = { status?: number; body?: unknown };
type Handler = Reply | Reply[] | ((init: RequestInit) => Reply);

export function fakeApi(routes: Record<string, Handler>) {
  const calls: { key: string; body: unknown; headers: Headers }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const key = `${init.method ?? "GET"} ${url}`;
    const body = typeof init.body === "string" ? JSON.parse(init.body) : init.body;
    calls.push({ key, body, headers: new Headers(init.headers) });
    let handler = routes[key];
    if (handler === undefined) throw new Error(`Unexpected request: ${key}`);
    if (Array.isArray(handler)) handler = handler.length > 1 ? handler.shift()! : handler[0];
    if (typeof handler === "function") handler = handler(init);
    const status = handler.status ?? 200;
    return new Response(status === 204 ? null : JSON.stringify(handler.body ?? null), { status });
  }));
  return { calls, keys: () => calls.map((c) => c.key) };
}

export const catalog = {
  default: "gemini",
  available: ["gemini", "groq"],
  default_memory_rules: "Default memory rules",
  default_models: { gemini: "flash", groq: "oss" },
  models: [
    { provider: "gemini", id: "flash", label: "Flash", blocked: null },
    { provider: "gemini", id: "pro", label: "Pro", blocked: "not free" },
    { provider: "groq", id: "oss", label: "OSS", blocked: null },
  ],
};

export const project = { id: 1, name: "HR", system_prompt: "Saved prompt", documents: 2 };
