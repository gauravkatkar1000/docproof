// Keys for the projects made in this browser. localStorage is shared by its tabs and survives a restart.
const KEY = "project-keys";

function read(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") ?? {};
  } catch {
    return {};
  }
}

export const saveProjectKey = (id: number, key: string) =>
  localStorage.setItem(KEY, JSON.stringify({ ...read(), [id]: key }));

export const ownsProject = (id: number) => id in read();

export const projectKeys = () => Object.values(read()).slice(-50).join(",");

// A random id for this browser, so its history can be told apart from other people's
export function visitorKey() {
  let key = localStorage.getItem("visitor-key");
  if (!key) localStorage.setItem("visitor-key", (key = crypto.randomUUID()));
  return key;
}
