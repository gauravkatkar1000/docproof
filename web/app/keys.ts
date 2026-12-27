// A random id for this browser, so its history can be told apart from other people's
export function visitorKey() {
  let key = localStorage.getItem("visitor-key");
  if (!key) localStorage.setItem("visitor-key", (key = crypto.randomUUID()));
  return key;
}
