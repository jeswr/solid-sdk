// AUTHORED-BY Claude Opus 5.5
// Contract between the daemon's writer and the suite's chat reader (A-018): an agent turn and
// its proposal, serialised with the agent-model record writer the daemon uses
// (`recordToTurtle`, as in apps/agent-daemon/src/workspace.ts `Workspace.proposal`), must parse
// through `readTurns` and render as a ProposalCard in the conversation view.
import {
  type ActionProposal,
  type ConversationTurn,
  digestOf,
  recordToTurtle,
} from "@jeswr/agent-model";
import { afterEach, expect, it, vi } from "vitest";
import { createAgentClient } from "../src/apps/agent/lib/client";
import { AgentWorkspaceProvider } from "../src/apps/agent/lib/hooks";
import { proposalCardState } from "../src/apps/agent/lib/proposal-state";
import {
  loadedRecords,
  readApprovals,
  readOutbox,
  readProposals,
  readTurns,
} from "../src/apps/agent/lib/readers";
import { createAgentVerifier } from "../src/apps/agent/lib/verify";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, h, mount } from "./drive-ui-dom";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/agent/chat/c/welcome",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({ default: "a" }));
vi.mock("../src/apps/agent/components/approval-key-setup-sheet", () => ({
  useApprovalDevice: () => ({ requireKey: vi.fn((action: () => void) => action()) }),
}));

import { ChatScreen } from "../src/apps/agent/components/chat";

// The agent layer guard bans `window.`; components read these as bare globals.
vi.stubGlobal("matchMedia", window.matchMedia);
vi.stubGlobal("location", window.location);
const BASE = `${DEMO_ROOT}agent/`;
const CONVERSATION = `${BASE}conversations/welcome/`;
afterEach(() => {
  vi.restoreAllMocks();
});
async function until(condition: () => boolean, timeoutMs = 5000) {
  const deadline = performance.now() + timeoutMs;
  while (!condition() && performance.now() < deadline)
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
  expect(condition()).toBe(true);
}
/** Write exactly as the daemon does: immutable create of the agent-model serialisation. */
async function daemonCreate(
  fetch: typeof globalThis.fetch,
  record: ActionProposal | ConversationTurn,
) {
  const response = await fetch(record.id, {
    method: "PUT",
    headers: { "content-type": "text/turtle", "if-none-match": "*" },
    body: await recordToTurtle(record),
  });
  expect(response.ok).toBe(true);
}
async function fixture() {
  const now = Date.now();
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(now) });
  const client = createAgentClient({ fetch: pod.fetch, storage: DEMO_ROOT, workspace: BASE });
  const [seeded] = loadedRecords(await readProposals(client));
  if (!seeded) throw new Error("Missing seeded proposal");
  const intent = {
    ...seeded.intent,
    conversation: CONVERSATION,
    parameters: { ...seeded.intent.parameters, summary: "Send the agenda", prohibited: false },
    termsDigest: "",
  };
  intent.termsDigest = digestOf(intent);
  const proposal: ActionProposal = {
    ...seeded,
    id: `${BASE}proposals/chat-agenda.ttl`,
    intent,
    state: "proposed",
    createdAt: new Date(now).toISOString(),
    validUntil: new Date(now + 86_400_000).toISOString(),
  };
  const turn: ConversationTurn = {
    type: "conversation-turn",
    id: `${CONVERSATION}4.ttl`,
    conversation: CONVERSATION,
    attributedTo: `${BASE}#agent`,
    role: "agent",
    text: "Here is the message I would send.",
    createdAt: new Date(now + 1000).toISOString(),
    refersToProposal: [proposal.id],
  };
  await daemonCreate(pod.fetch, proposal);
  await daemonCreate(pod.fetch, turn);
  const session: PodSession = {
    mode: "solid",
    publicFetch: pod.fetch,
    webId: DEMO_WEBID,
    displayName: "Alice",
    storageUrl: DEMO_ROOT,
    fetch: (input, init) => pod.fetch(input, init),
    subscribe: () => () => undefined,
  };
  return { pod, client, session, proposal, turn, now };
}

it("a daemon-written agent turn parses through readTurns and yields a pending ProposalCard reference", async () => {
  const { client, session, proposal, turn, now } = await fixture();
  const [newest] = loadedRecords(await readTurns(client, "welcome"));
  expect(newest).toEqual(turn);
  const [ref] = newest?.refersToProposal ?? [];
  const referenced = loadedRecords(await readProposals(client)).find((p) => p.id === ref);
  expect(referenced).toEqual(proposal);
  expect(
    proposalCardState(
      proposal,
      loadedRecords(await readApprovals(client, createAgentVerifier(session))),
      loadedRecords(await readOutbox(client)),
      now,
    ),
  ).toBe("pending");
});

it("the conversation view renders the daemon turn's ProposalCard", async () => {
  const { session, turn } = await fixture();
  const view = await mount(
    h(AgentWorkspaceProvider, {
      session,
      children: h(ChatScreen, { id: "welcome" }),
      fallback: () => null,
    }),
  );
  const reply = () =>
    [...view.host.querySelectorAll(".agent-turns li")].find((li) =>
      li.textContent?.includes(turn.text),
    );
  await until(() => Boolean(reply()?.querySelector(".agent-inline-proposal")));
  const card = reply()?.querySelector(".agent-inline-proposal");
  expect(card?.querySelector("h3")?.textContent).toBe(
    "Remember that you prefer afternoon meetings",
  );
  expect(card?.querySelector('[role="status"]')?.textContent).toBe("Awaiting your approval");
  expect(card?.querySelector(".agent-proposal-link")?.getAttribute("href")).toBe(
    "/agent/approvals/chat-agenda",
  );
  expect(
    [...(card?.querySelectorAll("button") ?? [])].map((b) => [b.textContent, b.disabled]),
  ).toEqual([
    ["Approve", false],
    ["Change", false],
    ["Decline", false],
  ]);
  await view.unmount();
});
