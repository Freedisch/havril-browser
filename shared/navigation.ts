const HTTP_SCHEME = /^https?:\/\//i;
const IPV4_WITH_OPTIONAL_PORT = /^(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?(?:\/|$)/;
const LOCALHOST_WITH_OPTIONAL_PORT = /^localhost(?::\d+)?(?:\/|$)/i;
const DOMAIN_WITH_OPTIONAL_PORT = /^(?:[^\s/:]+\.)+[^\s/:]+(?::\d+)?(?:\/|$)/;

export function resolveAddress(input: string) {
  const value = input.trim();
  if (!value) return undefined;

  if (HTTP_SCHEME.test(value)) {
    try { return new URL(value).toString(); } catch { /* Fall through to search. */ }
  }

  const looksLocal = LOCALHOST_WITH_OPTIONAL_PORT.test(value) || IPV4_WITH_OPTIONAL_PORT.test(value);
  if (looksLocal) {
    try { return new URL(`http://${value}`).toString(); } catch { /* Fall through to search. */ }
  }
  if (DOMAIN_WITH_OPTIONAL_PORT.test(value)) {
    try { return new URL(`https://${value}`).toString(); } catch { /* Fall through to search. */ }
  }

  return undefined;
}

export function resolveNavigationInput(input: string) {
  const value = input.trim();
  if (!value) return undefined;
  return resolveAddress(value) ?? `https://www.google.com/search?q=${encodeURIComponent(value)}`;
}
