import { projectKeys, visitorKey } from "./keys";

// The password is kept for this browser tab only, and sent with admin requests
const KEY = "admin-password";

export const savedPassword = () => sessionStorage.getItem(KEY);
export const forgetPassword = () => sessionStorage.removeItem(KEY);

export const SIGNED_OUT = "admin-signed-out";

export async function apiFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const password = savedPassword();
  if (password) headers.set("X-Admin-Password", password);
  headers.set("X-Visitor-Key", visitorKey());
  const keys = projectKeys();
  if (keys) headers.set("X-Project-Keys", keys); // proves which projects this browser made
  const response = await fetch(url, { ...init, headers });
  // The password changed on the server: stop sending the old one
  if (password && response.status === 401) {
    forgetPassword();
    window.dispatchEvent(new Event(SIGNED_OUT));
  }
  return response;
}

// Returns an error message, or nothing if the password is right
export async function signIn(password: string): Promise<string | undefined> {
  if (!/^[\x20-\x7e]+$/.test(password)) return "Wrong admin password.";
  const response = await fetch("/api/admin/check", { headers: { "X-Admin-Password": password } });
  if (response.ok) return void sessionStorage.setItem(KEY, password);
  if (response.status === 401) forgetPassword();
  const body = await response.json().catch(() => null);
  return body?.detail ?? "Could not check the password.";
}
