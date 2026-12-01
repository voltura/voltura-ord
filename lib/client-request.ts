/** Include response-body consumption in both the deadline and caller cancellation. */
export async function fetchJsonWithTimeout<T>(input: RequestInfo | URL, init: RequestInit = {}, timeoutMs = 18000) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const source = init.signal;
  if (source?.aborted) cancel();
  else source?.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(cancel, timeoutMs);
  try {
    const response = await fetch(input, { ...init, signal: controller.signal });
    let value: T | null = null;
    if (response.status !== 204) {
      try { value = await response.json() as T; }
      catch (error) { if (!(error instanceof SyntaxError)) throw error; }
    }
    return { response, value };
  } finally {
    clearTimeout(timer);
    source?.removeEventListener("abort", cancel);
  }
}
