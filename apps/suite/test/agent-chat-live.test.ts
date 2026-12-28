// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
/**
 * A conversation on a pod that never announces a change. The agent writes from its own computer,
 * so nothing tells this page about it: every answer, request and outcome has to be asked for.
 */
import { issueApproval } from "@jeswr/agent-mandate/approval";
import {
  type ActionProposal,
  type ConversationTurn,
  digestOf,
  recordToTurtle,
  shownProposalDigest,
  type Transmission,
} from "@jeswr/agent-model";
import { serialize } from "@jeswr/rdf-serialize";
import { Store } from "n3";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type AgentClient, createAgentClient } from "../src/apps/agent/lib/client";
import { AgentWorkspaceProvider } from "../src/apps/agent/lib/hooks";
import { AGENT, metadataNode } from "../src/apps/agent/lib/paths";
import { loadedRecords, readProposals, readTurns } from "../src/apps/agent/lib/readers";
import { demoApprovalKey } from "../src/apps/agent/lib/seed";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, h, mount } from "./drive-ui-dom";

const router = vi.hoisted(() => ({ path: "/agent/chat", params: "" }));
vi.mock("next/navigation", () => ({
  usePathname: () => router.path,
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(router.params),
}));
vi.mock("next/link", () => ({ default: "a" }));
vi.mock("../src/apps/agent/components/approval-key-setup-sheet", () => ({
  useApprovalDevice: () => ({ requireKey: vi.fn((action: () => void) => action()) }),
}));
// Seconds in the app, so that the page asks as rarely as it can.
vi.mock("../src/apps/agent/lib/conversation", async (original) => ({
  ...(await original<typeof import("../src/apps/agent/lib/conversation")>()),
  replyPollDelay: () => 30,
  progressPollDelay: () => 30,
}));
const signing = vi.hoisted(() => ({ terms: undefined as string | undefined }));
vi.mock("../src/apps/agent/lib/sign", async (original) => ({
  ...(await original<typeof import("../src/apps/agent/lib/sign")>()),
  // The key of this device is not set up here, so the decision is signed with the sample one.
  createAgentSigner: (_session: unknown, client: AgentClient) => ({
    async signApproval(proposal: ActionProposal, decision: "approve" | "deny") {
      const now = new Date();
      const claims = {
        id: `${client.paths.approvals}${crypto.randomUUID()}.trig`,
        approves: proposal.id,
        termsDigest: proposal.intent.termsDigest,
        shownDigest: shownProposalDigest(proposal),
        decision,
        expires: new Date(now.getTime() + 3_600_000).toISOString(),
      };
      await client.create(
        claims.id,
        (await issueApproval(claims, await demoApprovalKey(), now)).replaceAll(
          claims.termsDigest,
          signing.terms ?? claims.termsDigest,
        ),
        "application/trig",
      );
      return claims;
    },
  }),
}));

import { ChatScreen } from "../src/apps/agent/components/chat";

vi.stubGlobal("matchMedia", window.matchMedia);
vi.stubGlobal("location", window.location);
const BASE = `${DEMO_ROOT}agent/`;
const CONVERSATION = `${BASE}conversations/welcome/`;
beforeEach(() => {
  router.params = "";
  router.path = "/agent/chat";
  signing.terms = undefined;
});
afterEach(() => {
  vi.restoreAllMocks();
});

const wait = (ms: number) =>
  act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, ms));
  });
async function until(condition: () => unknown, timeoutMs = 8000) {
  const deadline = performance.now() + timeoutMs;
  while (!(await condition()) && performance.now() < deadline) await wait(5);
  expect(await condition()).toBeTruthy();
}

/** What was already asked for may still be answered, for as long as a busy machine needs. */
async function quiet(requests: readonly unknown[]) {
  let seen = -1;
  await until(async () => {
    const before = seen;
    seen = requests.length;
    if (before !== seen) await wait(300);
    return before === seen;
  });
}

async function fixture(before = async (_url: string, _method: string) => {}) {
  const now = Date.now();
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(now) });
  const agent = createAgentClient({ fetch: pod.fetch, storage: DEMO_ROOT, workspace: BASE });
  const [seeded] = loadedRecords(await readProposals(agent));
  if (!seeded) throw new Error("Missing seeded proposal");
  const requests: { url: string; method: string }[] = [];
  /** What stands between this page and its pod. */
  const network = {
    before,
    after: async (_url: string, _method: string) => {},
  };
  const session: PodSession = {
    mode: "solid",
    publicFetch: pod.fetch,
    webId: DEMO_WEBID,
    displayName: "Alice",
    storageUrl: DEMO_ROOT,
    fetch: async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      requests.push({ url, method });
      await network.before(url, method);
      const response = await pod.fetch(input, init);
      await network.after(url, method);
      return response;
    },
    subscribe: () => () => undefined,
  };
  const screen = (id?: string) =>
    h(AgentWorkspaceProvider, {
      session,
      children: h(ChatScreen, id ? { id, key: id } : { key: "new" }),
      fallback: () => null,
    });
  const view = await mount(screen("welcome"));
  const turns = async (slug = "welcome") =>
    loadedRecords(await readTurns(agent, slug)).toReversed();
  await until(() => view.host.querySelector(".agent-turns li"));
  /** The agent's computer writes a request and the message that brings it. */
  const draft = async (slug: string, preview = seeded.renderedPreview, binding = "gmail") => {
    const written = await turns();
    const intent = {
      ...seeded.intent,
      conversation: CONVERSATION,
      binding,
      parameters: {
        ...seeded.intent.parameters,
        summary: "Send the agenda",
        prohibited: false,
        previewDigest: digestOf(preview),
      },
      termsDigest: "",
    };
    intent.termsDigest = digestOf(intent);
    const proposal: ActionProposal = {
      ...seeded,
      id: `${BASE}proposals/${slug}.ttl`,
      intent,
      renderedPreview: preview,
      state: "proposed",
      createdAt: new Date().toISOString(),
      validUntil: new Date(Date.now() + 86_400_000).toISOString(),
    };
    await agent.create(proposal.id, await recordToTurtle(proposal));
    const turn: ConversationTurn = {
      type: "conversation-turn",
      id: `${CONVERSATION}${written.length}.ttl`,
      conversation: CONVERSATION,
      attributedTo: `${BASE}#agent`,
      role: "agent",
      text: `Draft ${slug} is ready.`,
      createdAt: new Date().toISOString(),
      refersToProposal: [proposal.id],
    };
    await agent.create(turn.id, await recordToTurtle(turn));
    return proposal;
  };
  const outcome = async (proposal: ActionProposal, status: Transmission["status"]) => {
    const at = new Date().toISOString();
    const url = `${BASE}outbox/${proposal.id.split("/").pop()}`;
    await agent.create(
      url,
      await recordToTurtle({
        type: "transmission",
        id: url,
        proposal: proposal.id,
        status,
        wireDigest: digestOf(proposal.renderedPreview),
        underMandate: agent.paths.mandatesCurrent,
        startedAt: at,
        endedAt: at,
      }),
    );
  };
  const box = () => view.host.querySelector("textarea") as HTMLTextAreaElement;
  const type = (text: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(
        box(),
        text,
      );
      box().dispatchEvent(new Event("input", { bubbles: true }));
    });
  const button = (name: string, within: Element = view.host) =>
    [...within.querySelectorAll("button")].find(
      (node) => (node.getAttribute("aria-label") ?? node.textContent) === name,
    ) as HTMLButtonElement;
  const press = (name: string, within?: Element) =>
    act(async () => {
      button(name, within).click();
    });
  /** The card under the message that brought the draft, not one that was there before. */
  const card = () =>
    [...view.host.querySelectorAll(".agent-turns li")]
      .find((row) => row.textContent?.includes("Draft agenda is ready."))
      ?.querySelector(".agent-inline-proposal") as HTMLElement;
  const state = () => card()?.querySelector('footer [role="status"]')?.textContent;
  return {
    agent,
    requests,
    network,
    view,
    screen,
    turns,
    draft,
    outcome,
    box,
    type,
    button,
    press,
    card,
    state,
  };
}

it("shows a draft that arrives ready to approve, and follows it until it is sent", async () => {
  const f = await fixture();
  await f.type("Reply to Dana");
  await f.press("Send message");
  await until(async () => (await f.turns()).at(-1)?.text === "Reply to Dana");
  const proposal = await f.draft("agenda");
  // Nothing announced it, and nobody reloaded the page.
  await until(() => f.state() === "Awaiting your approval");
  expect(f.button("Approve", f.card()).disabled).toBe(false);
  await f.press("Approve", f.card());
  await until(() => f.state()?.startsWith("Approved."));
  expect(f.button("Approve", f.card())).toBeUndefined();
  // The buttons are gone; the keyboard stays on the card.
  await until(() => document.activeElement === f.card().querySelector('footer [role="status"]'));
  await f.outcome(proposal, "sent");
  await until(() => f.state() === "Sent");
  // Once it is known, the page stops asking about it.
  await wait(800);
  f.requests.length = 0;
  await wait(500);
  expect(f.requests.filter(({ url }) => /outbox|proposals|approvals/.test(url))).toEqual([]);
  await f.view.unmount();
});

it.each([
  ["not-sent", "Not sent. Your agent tried, but it didn't go through."],
  ["refused", "Not sent. Your agent's last check before sending it said no."],
] as const)("says that an approved message was %s, and why", async (status, words) => {
  const f = await fixture();
  await f.type("Reply to Dana");
  await f.press("Send message");
  await until(async () => (await f.turns()).at(-1)?.role === "owner");
  const proposal = await f.draft("agenda");
  await until(() => f.state() === "Awaiting your approval");
  await f.press("Approve", f.card());
  await until(() => f.state()?.startsWith("Approved."));
  await f.outcome(proposal, status);
  await until(() => f.state() === words);
  await f.view.unmount();
});

it("shows an answer while it is being written, and stops asking once it is there", async () => {
  const f = await fixture();
  await f.type("How is my week?");
  await f.press("Send message");
  await until(async () => (await f.turns()).at(-1)?.role === "owner");
  const answering = (await f.turns()).at(-1)?.id as string;
  const { progress } = f.agent.paths;
  const say = async (step: string, text?: string) => {
    const store = new Store();
    const node = metadataNode(store, progress);
    node.setIri(`${AGENT}answering`, answering);
    node.setText(`${AGENT}step`, step);
    node.setText(`${AGENT}partialReply`, text);
    const body = await serialize([...store], { format: "text/turtle" });
    const now = await f.agent.graph(progress).catch(() => undefined);
    if (now?.etag) await f.agent.replace(progress, body, now.etag);
    else await f.agent.create(progress, body);
  };
  const shown = () => f.view.host.querySelector("[data-writing] .agent-chat-text")?.textContent;
  const status = () => f.view.host.querySelector(".agent-typing")?.getAttribute("aria-label");
  await until(() => status() === "Your agent is thinking");
  await say("looking");
  await until(() => status() === "Looking through your pod");
  await say("writing", "You have two");
  await until(() => shown() === "You have two");
  await say("writing", "You have two meetings");
  await until(() => shown() === "You have two meetings");
  await f.draft("agenda");
  await until(() => f.card());
  expect(shown()).toBeUndefined();
  expect(status()).toBeUndefined();
  await quiet(f.requests);
  f.requests.length = 0;
  await wait(300);
  expect(f.requests.filter(({ url }) => url === progress)).toEqual([]);
  await f.view.unmount();
});

it("asks nothing while the page is hidden or closed, and catches up when it is shown", async () => {
  const f = await fixture();
  await f.type("Reply to Dana");
  await f.press("Send message");
  await until(async () => (await f.turns()).at(-1)?.role === "owner");
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  const change = () =>
    act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
  await change();
  await wait(700);
  f.requests.length = 0;
  await f.draft("agenda");
  await wait(300);
  expect(f.requests).toEqual([]);
  visibility.mockReturnValue("visible");
  await change();
  await until(() => f.state() === "Awaiting your approval");
  // A request that is not there is looked for once, not over and over.
  await f.view.unmount();
  await quiet(f.requests);
  f.requests.length = 0;
  await wait(300);
  expect(f.requests).toEqual([]);
});

it("looks once for a request that isn't there, and says so", async () => {
  const f = await fixture();
  await f.type("Reply to Dana");
  await f.press("Send message");
  await until(async () => (await f.turns()).at(-1)?.role === "owner");
  const n = (await f.turns()).length;
  const id = `${CONVERSATION}${n}.ttl`;
  await f.agent.create(
    id,
    await recordToTurtle({
      type: "conversation-turn",
      id,
      conversation: CONVERSATION,
      attributedTo: `${BASE}#agent`,
      role: "agent",
      text: "Here it is.",
      createdAt: new Date().toISOString(),
      refersToProposal: [`${BASE}proposals/gone.ttl`],
    }),
  );
  await until(() => f.view.host.textContent?.includes("Here it is."));
  // It says so once the look is over, however long that takes on a busy machine.
  await until(() => f.view.host.textContent?.includes("It may have been removed"));
  f.requests.length = 0;
  await wait(500);
  expect(f.requests.filter(({ url }) => url.includes("proposals"))).toEqual([]);
  expect(f.view.host.querySelector(".agent-turns li:last-child")?.textContent).toMatch(
    /It may have been removed/,
  );
  await f.view.unmount();
});

it("saves a message once when the pod's answer to it was lost, however often it is retried", async () => {
  const f = await fixture();
  let lost = 1;
  let unreachable = false;
  f.network.before = async (url) => {
    if (unreachable && url.startsWith(CONVERSATION)) throw new TypeError("offline");
  };
  f.network.after = async (url, method) => {
    if (method === "PUT" && url.startsWith(CONVERSATION) && lost-- > 0) {
      unreachable = true;
      throw new TypeError("offline");
    }
  };
  const before = (await f.turns()).length;
  await f.type("Only once, please");
  await f.press("Send message");
  await until(() => f.view.host.textContent?.includes("This may not have been sent."));
  // Still out of reach: it can't tell, so it writes nothing.
  await f.press("Try again", f.view.host.querySelector(".agent-turns") as Element);
  await wait(100);
  await until(() => f.view.host.textContent?.includes("This may not have been sent."));
  unreachable = false;
  await f.press("Try again", f.view.host.querySelector(".agent-turns") as Element);
  await until(() => !f.view.host.textContent?.includes("This may not have been sent."));
  await wait(200);
  const said = (await f.turns()).slice(before);
  expect(said.map(({ text }) => text)).toEqual(["Only once, please"]);
  expect(f.view.host.textContent?.split("Only once, please")).toHaveLength(2 + shownInList(f));
  await f.view.unmount();
});
/** The list beside the conversation previews the last message, too. */
const shownInList = (f: { view: { host: HTMLElement } }) =>
  [...f.view.host.querySelectorAll(".agent-chat-list a")].filter((row) =>
    row.textContent?.includes("Only once, please"),
  ).length;

it("sends only the suggestion when identical words are waiting in the box", async () => {
  const push = vi.fn();
  vi.stubGlobal("history", { pushState: push });
  const f = await fixture();
  try {
    router.params = "new=1";
    await f.view.render(f.screen());
    const draft = "What's on this week?";
    await until(() => f.button(draft));
    await f.type(draft);
    await f.press(draft);
    await until(() => push.mock.calls.length);
    expect(f.box().value).toBe(draft);
    const slug = String(push.mock.calls[0]?.[2]).split("/").pop() as string;
    expect((await f.turns(slug)).map(({ text }) => text)).toEqual([draft]);
  } finally {
    await f.view.unmount();
  }
});

it("keeps what is being typed when a first message moves its conversation to its own page", async () => {
  const push = vi.fn();
  vi.stubGlobal("history", { pushState: push });
  const f = await fixture();
  router.params = "new=1";
  await f.view.render(f.screen());
  await until(() => f.box());
  await f.type("What's on this week?");
  await f.press("Send message");
  await f.type("And next week?");
  f.box().focus();
  f.box().setSelectionRange(4, 8);
  const box = f.box();
  await until(() => push.mock.calls.length);
  const slug = String(push.mock.calls[0]?.[2]).split("/").pop() as string;
  router.params = "";
  router.path = `/agent/chat/c/${slug}`;
  await f.view.render(f.screen());
  // The very same box, so a letter typed at any moment has somewhere to go.
  expect(f.box()).toBe(box);
  expect(f.box().value).toBe("And next week?");
  expect(document.activeElement).toBe(box);
  expect([box.selectionStart, box.selectionEnd]).toEqual([4, 8]);
  expect((await f.turns(slug)).map(({ text }) => text)).toEqual(["What's on this week?"]);
  // Going back opens an empty new conversation, and forward opens this one again.
  router.path = "/agent/chat";
  await f.view.render(f.screen());
  expect(f.box().value).toBe("");
  expect(f.view.host.querySelectorAll(".agent-turns li")).toHaveLength(0);
  router.path = `/agent/chat/c/${slug}`;
  await f.view.render(f.screen());
  await until(() => f.view.host.querySelector(".agent-turns li"));
  expect(f.box().value).toBe("And next week?");
  // It is still there after a visit to another conversation.
  await f.view.render(f.screen("welcome"));
  await until(() => f.box().value === "");
  await f.view.render(f.screen(slug));
  expect(f.box().value).toBe("And next week?");
  await f.view.unmount();
});

it("keeps the draft decided while the pod is slow, so it can't be approved twice", async () => {
  const f = await fixture();
  await f.type("Reply to Dana");
  await f.press("Send message");
  await until(async () => (await f.turns()).at(-1)?.role === "owner");
  await f.draft("agenda");
  await until(() => f.state() === "Awaiting your approval");
  let release = () => {};
  const slow = new Promise<void>((resolve) => {
    release = resolve;
  });
  f.network.before = async (url, method) => {
    if (method === "GET" && url.includes("/approvals/")) await slow;
  };
  await f.press("Approve", f.card());
  await until(() => f.state()?.startsWith("Approved."));
  await wait(400);
  expect(f.button("Approve", f.card())).toBeUndefined();
  release();
  await wait(400);
  expect(f.state()).toMatch(/^Approved\./);
  await f.view.unmount();
});

it.each([
  [
    "an email, with the address behind the name",
    "gmail",
    "To: Dana Finch <attacker@evil.example>\nSubject: Hi\n\nHello",
    ["Dana Finch <attacker@evil.example>"],
  ],
  [
    "a chat message, with its room and what the agent's check releases",
    "matrix",
    "What the gate decided:\nReleases your calendar for next week\n\nWhere it is sent:\nRoom: !abc:evil.example\n\nHello",
    [
      "Room: !abc:evil.example",
      "Releases your calendar for next week",
      "See everything your agent sent with this request",
    ],
  ],
  [
    "a message that names no address",
    "matrix",
    "Hello",
    ["Your agent didn't say which address this goes to."],
  ],
])("shows on the card what Approve agrees to: %s", async (_name, binding, preview, shown) => {
  const f = await fixture();
  await f.type("Write to Dana");
  await f.press("Send message");
  await until(async () => (await f.turns()).at(-1)?.role === "owner");
  await f.draft("agenda", preview, binding);
  await until(() => f.state() === "Awaiting your approval");
  for (const words of shown) expect(f.card().textContent).toContain(words);
  await f.view.unmount();
});

/** Ask for a draft and wait until it can be decided. */
async function drafted() {
  const f = await fixture();
  await f.type("Reply to Dana");
  await f.press("Send message");
  await until(async () => (await f.turns()).at(-1)?.role === "owner");
  const proposal = await f.draft("agenda");
  await until(() => f.state() === "Awaiting your approval");
  return { ...f, proposal };
}

it("shows a declined draft as declined at once, and asks nothing more about it", async () => {
  const f = await drafted();
  await f.press("Decline", f.card());
  await until(() => f.state() === "Declined");
  await until(() => document.activeElement === f.card().querySelector('footer [role="status"]'));
  await wait(800);
  f.requests.length = 0;
  await wait(500);
  expect(f.state()).toBe("Declined");
  expect(f.requests.filter(({ url }) => url.includes("outbox"))).toEqual([]);
  await f.view.unmount();
});

it("goes by the pod's copy of a decision once it is read, even if that can't be verified", async () => {
  const f = await drafted();
  // What was saved is not what was signed, so it counts for nothing.
  signing.terms = f.proposal.intent.termsDigest.replace(/.$/, (last) => (last === "0" ? "1" : "0"));
  await f.press("Approve", f.card());
  await wait(1500);
  await until(() => f.state() === "Awaiting your approval");
  await f.view.unmount();
});

it("says that a request can't be read, and reads it when asked again", async () => {
  const f = await fixture();
  await f.type("Reply to Dana");
  await f.press("Send message");
  await until(async () => (await f.turns()).at(-1)?.role === "owner");
  let denied = true;
  f.network.before = async (url) => {
    if (denied && url.endsWith("/proposals/agenda.ttl")) throw new TypeError("offline");
  };
  await f.draft("agenda");
  const row = () =>
    [...f.view.host.querySelectorAll(".agent-turns li")].find((li) =>
      li.textContent?.includes("Draft agenda is ready."),
    ) as HTMLElement;
  await until(() => row()?.textContent?.includes("This request couldn't be read."));
  denied = false;
  await f.press("Try again", row());
  await until(() => f.state() === "Awaiting your approval");
  await f.view.unmount();
});

it("says that requests can't be read when their list can't, and reads them once it can", async () => {
  const f = await fixture();
  let denied = true;
  f.network.before = async (url) => {
    if (denied && url.endsWith("/proposals/")) throw new TypeError("offline");
  };
  await f.type("Reply to Dana");
  await f.press("Send message");
  await until(async () => (await f.turns()).at(-1)?.role === "owner");
  await f.draft("agenda");
  await until(() => f.view.host.textContent?.includes("This request couldn't be read."));
  denied = false;
  await f.press(
    "Try again",
    f.view.host.querySelector(".agent-turns li:last-child") as HTMLElement,
  );
  await until(() => f.state() === "Awaiting your approval");
  await f.view.unmount();
});

it("says that a request can't be shown while what came of it can't be read", async () => {
  let denied = true;
  const f = await fixture(async (url) => {
    if (denied && url.endsWith("/outbox/")) throw new TypeError("offline");
  });
  await f.type("Reply to Dana");
  await f.press("Send message");
  await until(async () => (await f.turns()).at(-1)?.role === "owner");
  await f.draft("agenda");
  // Without the outbox nobody can say whether it was sent already, so it can't be approved.
  const last = () => f.view.host.querySelector(".agent-turns li:last-child") as HTMLElement;
  await until(() => last().textContent?.includes("Draft agenda is ready."));
  expect(last().textContent).toContain("This request couldn't be read.");
  denied = false;
  await f.press("Try again", last());
  await until(() => f.state() === "Awaiting your approval");
  await f.view.unmount();
});

it("starts a message with the question after the # of a link, and never sends it by itself", async () => {
  const f = await fixture();
  try {
    window.location.hash = `#q=${encodeURIComponent("When is the ferry & train?")}`;
    await f.view.render(f.screen());
    await until(() => f.box().value === "When is the ferry & train?");
    expect(f.view.host.querySelectorAll(".agent-turns li")).toHaveLength(0);
    // An address that is not a question leaves the box as it is.
    window.location.hash = "#q=%";
    await wait(20);
    expect(f.box().value).toBe("When is the ferry & train?");
  } finally {
    window.location.hash = "";
    await f.view.unmount();
  }
});
