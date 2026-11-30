// Vitest setup file, listed in setupFiles of every package's vitest config (not a test itself).
// Any fetch to a non-local host throws, so no test can reach Amazon or any other real service,
// even through a client that falls back to the global fetch. Tests inject `fetchFn` instead.
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const realFetch = globalThis.fetch;

globalThis.fetch = ((input: Parameters<typeof fetch>[0], init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (!LOCAL_HOSTS.has(url.hostname)) {
    throw new Error(`Blocked network call to ${url.hostname} during tests`);
  }
  return realFetch(input, init);
}) as typeof fetch;
