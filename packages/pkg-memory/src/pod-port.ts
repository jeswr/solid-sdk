// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
/** Structural MCP DESIGN §3 seam; compatible with @jeswr/solid-mcp's PodPort. */
export interface PodPort {
  readonly root: string;
  readonly webId: string;
  read(
    url: string,
    /** Cleanup needs absence at the original URL, even when a redirect also leads to a 404. */
    options?: { redirect: "error" },
  ): Promise<{
    body: Uint8Array;
    contentType: string;
    etag?: string;
    url?: string;
    wacAllow?: string;
  }>;
  /** Exact server-advertised associations, including on HTTP 404. */
  head?(url: string): Promise<{
    acl?: string;
    aclError?: boolean;
    acr?: string[];
    wacAllow?: string;
    exists?: boolean;
  }>;
  list(container: string): Promise<{ url: string; isContainer: boolean }[]>;
  write(
    url: string,
    body: Uint8Array,
    contentType: string,
    cond: PodConditions,
  ): Promise<{ etag?: string }>;
  delete(url: string, cond?: PodConditions): Promise<void>;
}
/** Conditional PodPort mutations. */
export interface PodConditions {
  ifMatch?: string;
  ifNoneMatch?: "*";
}

/** Read status from test/backend errors or the existing fetch PodPort's errors. */
export function podStatus(error: unknown): number | undefined {
  if (
    error !== null &&
    typeof error === "object" &&
    "status" in error &&
    typeof error.status === "number"
  )
    return error.status;
  if (error instanceof Error) {
    const match = /\bHTTP (\d{3})\b/.exec(error.message);
    if (match) return Number(match[1]);
  }
  return undefined;
}
