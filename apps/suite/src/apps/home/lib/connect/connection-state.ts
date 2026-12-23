// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
export type ConnectionMode = "demo" | "live" | "file";
export interface ConnectorConnection {
  connectedAt: string;
  lastSync?: string | undefined;
  cursor?: string | undefined;
  lastOutcome: "ok" | "incomplete" | "error";
  added: number;
  skipped: number;
  mode: ConnectionMode;
  /** Files with the person's own data. */
  resourceUrls: string[];
  /** Files with sample data, on its own or beside the person's. Optional for v1 records. */
  demoResourceUrls?: string[] | undefined;
  /** The version of each sample file as it was written. One without a version counts as changed. */
  demoVersions?: Record<string, string> | undefined;
}
export type Connections = Readonly<Record<string, ConnectorConnection>>;
export type ConnectionAction =
  | { type: "start"; at: string; mode: ConnectionMode }
  /** `sample`: a real import left examples beside the person's own data, because they said so. */
  | { type: "written"; url: string; etag?: string | undefined; sample?: true }
  /** Versions a pod did not give when it saved the files. */
  | { type: "sample-versions"; versions: Readonly<Record<string, string>> }
  | { type: "success"; at: string; added: number; skipped: number; cursor?: string | undefined }
  | { type: "sample-removed"; urls: readonly string[] }
  | { type: "incomplete" | "error" };

export function demoResources(connection: ConnectorConnection): readonly string[] {
  return connection.demoResourceUrls ?? (connection.mode === "demo" ? connection.resourceUrls : []);
}

const without = (versions: ConnectorConnection["demoVersions"], urls: ReadonlySet<string>) =>
  Object.fromEntries(Object.entries(versions ?? {}).filter(([url]) => !urls.has(url)));

/** Whether the service has something in the pod. A run that never finished, or sample data that
 * has been removed, leaves a record behind but nothing to show. */
export function isConnected(connection: ConnectorConnection): boolean {
  return (
    (connection.lastSync !== undefined && connection.mode !== "demo") ||
    connection.resourceUrls.length > 0 ||
    demoResources(connection).length > 0
  );
}

/** Failed/cancelled runs keep the last successful checkpoint. Start is durable
 * before any writes, so a closed tab leaves an honest incomplete outcome. */
export function connectionReducer(
  current: ConnectorConnection | undefined,
  action: ConnectionAction,
): ConnectorConnection {
  if (action.type === "start")
    return {
      connectedAt: current?.connectedAt ?? action.at,
      lastSync: current?.lastSync,
      cursor: current?.mode === action.mode ? current.cursor : undefined,
      added: current?.added ?? 0,
      skipped: current?.skipped ?? 0,
      resourceUrls:
        current?.mode === "demo" && current.demoResourceUrls === undefined
          ? []
          : (current?.resourceUrls ?? []),
      demoResourceUrls: current ? [...demoResources(current)] : [],
      demoVersions: { ...current?.demoVersions },
      mode: action.mode,
      lastOutcome: "incomplete",
    };
  if (!current) throw new Error("Start a connection before updating it.");
  if (action.type === "written")
    return {
      ...current,
      resourceUrls:
        current.mode === "demo"
          ? current.resourceUrls.filter((url) => url !== action.url)
          : [...new Set([...current.resourceUrls, action.url])],
      demoResourceUrls:
        current.mode === "demo" || action.sample
          ? [...new Set([...demoResources(current), action.url])]
          : demoResources(current).filter((url) => url !== action.url),
      demoVersions: {
        ...without(current.demoVersions, new Set([action.url])),
        ...(current.mode === "demo" && action.etag && { [action.url]: action.etag }),
      },
    };
  if (action.type === "sample-versions")
    return { ...current, demoVersions: { ...current.demoVersions, ...action.versions } };
  if (action.type === "sample-removed") {
    const removed = new Set(action.urls);
    return {
      ...current,
      // Records written before the lists were split keep sample files in resourceUrls.
      resourceUrls:
        current.demoResourceUrls === undefined && current.mode === "demo"
          ? []
          : current.resourceUrls,
      demoResourceUrls: demoResources(current).filter((url) => !removed.has(url)),
      demoVersions: without(current.demoVersions, removed),
    };
  }
  if (action.type === "success")
    return {
      ...current,
      lastOutcome: "ok",
      lastSync: action.at,
      added: action.added,
      skipped: action.skipped,
      cursor: action.cursor,
    };
  return { ...current, lastOutcome: action.type };
}
