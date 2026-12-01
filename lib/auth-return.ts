const authPaths = new Set(["/signin-with-chatgpt", "/signout-with-chatgpt", "/callback"]);

export function isAuthPath(pathname: string): boolean {
  return authPaths.has(pathname.replace(/\/+$/, ""));
}

export function safeAuthReturn(value: string | null): string {
  if (!value?.startsWith("/") || value.startsWith("//")) return "/";
  const origin = "https://app.local";
  try {
    const url = new URL(value, origin);
    if (url.origin !== origin || url.pathname.startsWith("//") || isAuthPath(url.pathname)) {
      return "/";
    }
    return url.pathname + url.search + url.hash;
  } catch {
    return "/";
  }
}
