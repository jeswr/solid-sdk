// AUTHORED-BY Claude Opus 5.6
/**
 * A sign-in talks to hosts the user names, and any of them may never answer. Each request gets
 * its own time limit, which covers the response body as well as the headers.
 */
export const REQUEST_LIMIT_MS = 15_000;

/** Send the request and read its response within the limit, or reject and abort it. */
export async function boundedRequest<T>(
  url: string,
  init: RequestInit,
  read: (response: Response) => T | Promise<T>,
  fetchImpl: typeof fetch = fetch,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      const { host } = new URL(url);
      const error = new Error(`${host} took too long to answer. Try again later.`);
      reject(error);
      controller.abort(error);
    }, REQUEST_LIMIT_MS);
  });
  const answered = async () => read(await fetchImpl(url, { ...init, signal: controller.signal }));
  try {
    return await Promise.race([expired, answered()]);
  } finally {
    clearTimeout(timer);
  }
}
