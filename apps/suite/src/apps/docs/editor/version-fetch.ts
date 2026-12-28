// AUTHORED-BY Claude Opus 5.6

/**
 * Community Solid Server compares the ETag of a read only up to the first hyphen of its media type,
 * so it says that a picture or an update (`application/octet-stream`) is not the version it has
 * just named. Such a read is asked again without the condition, and the ETag compared here: it
 * passes only when it is exactly the version asked for. A change is always sent as it was given.
 */
export function comparingVersions(http: typeof fetch): typeof fetch {
  return async (input, init) => {
    const response = await http(input, init);
    if (response.status !== 304 && response.status !== 412) return response;
    const method = (init?.method ?? "GET").toUpperCase();
    const headers = new Headers(init?.headers);
    const asked = headers.get("if-match");
    if (typeof input !== "string" || !asked || (method !== "GET" && method !== "HEAD"))
      return response;
    headers.delete("if-match");
    const current = await http(input, { ...init, headers });
    // Weak ETags name no exact version, and a list of them no single one.
    return current.ok && /^"[^"]*"$/.test(asked) && current.headers.get("etag") === asked
      ? current
      : response;
  };
}
