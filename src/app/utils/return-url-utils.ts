// The waiting room page sits outside the router and a cached copy of an older one
// still stores this with <base href> or an origin on it; navigateByUrl takes neither.
export function toRoutePath(stored: string | null | undefined, baseUri: string = document.baseURI): string | null {
  if (!stored) {
    return null;
  }
  let base: URL;
  let url: URL;
  try {
    base = new URL(baseUri);
    url = new URL(stored, baseUri);
  } catch {
    return null;
  }
  if (url.origin !== base.origin) {
    return null;
  }
  if (url.pathname.startsWith(base.pathname)) {
    return url.pathname.slice(base.pathname.length - 1) + url.search + url.hash;
  }
  // A leading slash resolved against the origin rather than the base, so this is
  // already a route path.
  return stored.startsWith('/') ? stored : null;
}
