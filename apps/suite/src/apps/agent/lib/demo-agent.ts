// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { serialize } from "@jeswr/rdf-serialize";
import { Store } from "n3";
import type { PodSession } from "../../../lib/session/pod-session";
import { type AgentClient, AgentReadError } from "./client";
import type { createDemoRuntime } from "./demo-runtime";
import { AGENT, metadataNode, PROV, RDF } from "./paths";

// Keep this module usable in native staging, where the demo-pod seed is removed.
const ROOT = "https://alice.demo.pod/";
export const DEMO_HEARTBEAT_MS = 60_000;
/** Reading the agent's records can wait until the screen that was opened has drawn. */
export const DEMO_FIRST_PASS_MS = 1500;
/** Long enough to gather one message's writes, and for an answer not to feel canned. */
export const DEMO_REPLY_MS = 600;
export const DEMO_RETRY_MS = 5000;
/** The value of DEMO_PLAIN_KEY, which native staging has no module for. */
const PLAIN_KEY = "suite.demo.plain";
export function isDemoAgentSession(session: PodSession): boolean {
  return (
    session.mode === "demo" &&
    session.storageUrl === ROOT &&
    session.webId === `${ROOT}profile/card#me`
  );
}

type Runtime = Pick<ReturnType<typeof createDemoRuntime>, "pass">;
type LoadRuntime = (session: PodSession, client: AgentClient) => Promise<Runtime>;
/**
 * The agent's work is its own download, fetched only inside the demo. Native builds have no demo
 * and leave it out: the condition is written in place so that the bundler can drop the import.
 */
const loadRuntime: LoadRuntime | undefined =
  process.env.NEXT_PUBLIC_SUITE_TARGET === "native"
    ? undefined
    : async (session, client) => {
        const [{ createDemoRuntime }, { demoSources }] = await Promise.all([
          import("./demo-runtime"),
          import("./demo-sources"),
        ]);
        return createDemoRuntime({ session, client, sources: demoSources });
      };
/** Browser tests of single screens play the agent themselves, in fixture builds only. */
function playedByTest(): boolean {
  try {
    return process.env.NEXT_PUBLIC_DEV_FIXTURES === "1" && localStorage.getItem(PLAIN_KEY) !== null;
  } catch {
    return false;
  }
}
/** One pass at a time across the owner's tabs, where the browser can arrange that. */
const oneTab = (work: () => Promise<void>): Promise<void> =>
  "locks" in navigator ? navigator.locks.request("solid-suite-demo-agent", work) : work();

/** Do the agent's work whenever something it waits for changes. */
function startWork(session: PodSession, client: AgentClient, load: LoadRuntime): () => void {
  let active = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let due = 0;
  let working = false;
  let again = false;
  let runtime: Promise<Runtime> | undefined;
  const work = async () => {
    timer = undefined;
    if (working) {
      again = true;
      return;
    }
    working = true;
    let failed = false;
    try {
      runtime ??= load(session, client);
      const { pass } = await runtime;
      await oneTab(async () => {
        if (active) await pass();
      });
    } catch {
      // Offline, or the download failed. What was asked is still in the pod: try again shortly.
      runtime = undefined;
      failed = true;
    } finally {
      working = false;
    }
    if (again || failed) {
      again = false;
      schedule(failed ? DEMO_RETRY_MS : DEMO_REPLY_MS);
    }
  };
  /** The soonest of the times asked for wins. */
  function schedule(delay: number) {
    const at = Date.now() + delay;
    if (!active || (timer !== undefined && due <= at)) return;
    clearTimeout(timer);
    due = at;
    timer = setTimeout(() => void work(), delay);
  }
  const { conversations, approvals, control, mandates, heartbeat } = client.paths;
  const unsubscribe = session.subscribe((url) => {
    if (
      url !== heartbeat &&
      [conversations, approvals, control, mandates].some((container) => url.startsWith(container))
    )
      schedule(DEMO_REPLY_MS);
  });
  schedule(DEMO_FIRST_PASS_MS);
  // The time of a repeating question comes without anything else changing.
  const clock = setInterval(() => schedule(0), DEMO_HEARTBEAT_MS);
  return () => {
    active = false;
    clearInterval(clock);
    clearTimeout(timer);
    unsubscribe();
  };
}

/**
 * The agent of the demo pod: it reports that it is running, and does its work in this browser.
 * It has no accounts, tokens or network of its own.
 */
export function startDemoAgent(
  session: PodSession,
  client: AgentClient,
  load: LoadRuntime | undefined = playedByTest() ? undefined : loadRuntime,
): () => void {
  if (!isDemoAgentSession(session) || client.workspace !== `${ROOT}agent/`) return () => {};
  let active = true;
  let writing = false;
  const stopWork = load ? startWork(session, client, load) : undefined;
  const refresh = async () => {
    if (writing) return;
    writing = true;
    try {
      let etag: string | null = null;
      let missing = false;
      try {
        etag = (await client.graph(client.paths.heartbeat)).etag;
      } catch (error) {
        if (!(error instanceof AgentReadError) || ![404, 410].includes(error.status)) throw error;
        missing = true;
      }
      const store = new Store();
      const node = metadataNode(store, client.paths.heartbeat);
      node.setIri(`${RDF}type`, `${AGENT}Heartbeat`);
      node.setText(`${PROV}generatedAtTime`, new Date().toISOString());
      const body = await serialize([...store], { format: "text/turtle" });
      if (!active) return;
      if (missing) await client.create(client.paths.heartbeat, body);
      else if (etag) await client.replace(client.paths.heartbeat, body, etag);
    } catch {
      // An offline demo or another tab's ETag win retries on the next tick/focus.
    } finally {
      writing = false;
    }
  };
  void refresh();
  const timer = setInterval(() => void refresh(), DEMO_HEARTBEAT_MS);
  const visible = () => {
    if (document.visibilityState !== "hidden") void refresh();
  };
  document.addEventListener("visibilitychange", visible);
  return () => {
    active = false;
    stopWork?.();
    clearInterval(timer);
    document.removeEventListener("visibilitychange", visible);
  };
}
