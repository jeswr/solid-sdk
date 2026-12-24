// AUTHORED-BY Claude Opus 5.6
import { issueApproval } from "@jeswr/agent-mandate/approval";
import {
  approvalEvidenceUrl,
  prepareOwnerMemory,
  writeMemoryEvidence,
} from "@jeswr/agent-memory/contract";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentWorkspaceProvider } from "../src/apps/agent/lib/hooks";
import * as mandates from "../src/apps/agent/lib/mandates";
import * as memories from "../src/apps/agent/lib/memory";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, click, h, mount } from "./drive-ui-dom";
import { clearMessages, messages, shown } from "./unsaved-toasts";

const device = vi.hoisted(() => ({ status: "ready" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/agent/memory",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({ default: "a" }));
vi.mock("../src/apps/agent/components/approval-key-setup-sheet", () => ({
  useApprovalDevice: () => ({
    status: device.status,
    requireKey: async (action: () => void) => {
      device.status = "ready";
      action();
    },
  }),
}));
vi.mock("../src/apps/agent/lib/keys", async (original) => ({
  ...(await original<typeof import("../src/apps/agent/lib/keys")>()),
  withApprovalKey: async (_: unknown, sign: (key: unknown) => unknown) =>
    sign(await demoApprovalKey()),
}));

import { ApprovalsScreen } from "../src/apps/agent/components/approvals";
import { ChatScreen } from "../src/apps/agent/components/chat";
import { lostPermissions } from "../src/apps/agent/components/memories";
import { MemoryScreen } from "../src/apps/agent/components/memory";
import { AgentSidebar } from "../src/apps/agent/components/sidebar";
import { createAgentClient } from "../src/apps/agent/lib/client";
import { demoApprovalKey } from "../src/apps/agent/lib/seed";
import { createAgentVerifier } from "../src/apps/agent/lib/verify";

vi.stubGlobal("matchMedia", window.matchMedia);
vi.stubGlobal("location", window.location);
const seed = buildDemoSeed(Date.now());
const ASKED = "Remember that you prefer afternoon meetings";
const KEPT = "I travel by train where I can";
afterEach(() => {
  clearMessages();
  vi.restoreAllMocks();
  device.status = "ready";
});

async function fixture() {
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await seed });
  const io = vi.fn(pod.fetch);
  // A Solid session: nothing here plays the agent, so what the owner signs is what is left.
  const session: PodSession = {
    mode: "solid",
    publicFetch: pod.fetch,
    webId: DEMO_WEBID,
    displayName: "Alice",
    storageUrl: DEMO_ROOT,
    fetch: io,
    subscribe: () => () => undefined,
  };
  const client = createAgentClient({
    fetch: pod.fetch,
    storage: DEMO_ROOT,
    workspace: `${DEMO_ROOT}agent/`,
  });
  const [request] = await memories.readMemoryRequests(
    client,
    DEMO_WEBID,
    createAgentVerifier(session),
  );
  if (!request || !("record" in request)) throw new Error("Missing seeded request");
  let leave = async () => {};
  const show = async (...screens: ReturnType<typeof h>[]) => {
    const view = await mount(
      h(AgentWorkspaceProvider, {
        session,
        children: h("div", null, ...screens),
        fallback: () => null,
      }),
    );
    leave = view.unmount;
    return view.host;
  };
  /** The owner's signature on the seeded request, where the agent keeps it. */
  const approve = async () => {
    const { pending, target } = request.record.terms;
    const id = approvalEvidenceUrl(target);
    const document = await issueApproval(
      {
        id,
        approves: pending,
        termsDigest: request.record.termsDigest,
        decision: "approve",
        expires: "2100-01-01T00:00:00.000Z",
      },
      await demoApprovalKey(),
      new Date(),
    );
    await client.create(id, writeMemoryEvidence({ id, document }), "application/json");
  };
  return { pod, io, client, request: request.record, show, approve, leave: () => leave() };
}
async function until(condition: () => boolean) {
  const deadline = performance.now() + 8000;
  while (!condition() && performance.now() < deadline)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  expect(condition()).toBe(true);
}
const named = (host: ParentNode, name: string) =>
  [...host.querySelectorAll<HTMLElement>("button, a")].find(
    (el) => (el.getAttribute("aria-label") ?? el.textContent) === name,
  ) as HTMLElement;
const press = async (host: ParentNode, name: string) => {
  await until(() => Boolean(named(host, name)));
  // A press focuses a button in a browser.
  await act(() => named(host, name).focus());
  await act(() => click(named(host, name)));
};
const says = (host: HTMLElement, text: string) =>
  until(() => Boolean(host.textContent?.includes(text)));
async function type(host: HTMLElement, text: string) {
  const input = host.querySelector("#agent-remember") as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(
      input,
      text,
    );
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}
const submit = (host: HTMLElement) =>
  act(async () => {
    host
      .querySelector("form")
      ?.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  });

it("lists a memory beside the other requests, in full, and counts it in the sidebar", async () => {
  const f = await fixture();
  const host = await f.show(h(AgentSidebar), h(ApprovalsScreen, {}));
  await until(() => Boolean(named(host, `Approve: ${ASKED}`)));
  const card = named(host, `Approve: ${ASKED}`).closest("li") as HTMLElement;
  expect(card.querySelector('[aria-label="What your agent will remember"]')?.textContent).toBe(
    "I prefer afternoon meetings",
  );
  expect(card.textContent).toContain("Your agent says you said this in a conversation on ");
  expect(card.textContent).toContain("Kept with: Preferences.");
  expect(named(card, "a conversation").getAttribute("href")).toBe("/agent/chat/c/preferences");
  expect(host.querySelector('[aria-label="2 waiting for approval"]')).not.toBeNull();
  // The newest request comes first, whatever its kind.
  expect(host.querySelector('[aria-label="Approval requests"] h3')?.textContent).toBe(ASKED);

  await act(() => click(named(card, `Approve: ${ASKED}`)));
  await says(host, "Approved. Your agent will save it within a minute.");
  await until(() => Boolean(host.querySelector('[aria-label="1 waiting for approval"]')));
  expect(host.textContent).toContain(ASKED);
  expect(document.activeElement?.textContent).toContain("Approved.");
});

it("keeps a declined card in place although the words are gone from the pod", async () => {
  const f = await fixture();
  const host = await f.show(h(ApprovalsScreen, {}));
  await press(host, `Decline: ${ASKED}`);
  await says(host, "Declined. Your agent won't remember this.");
  expect((await f.pod.fetch(f.request.id)).status).toBe(404);
  expect(host.textContent).toContain("I prefer afternoon meetings");
});

it("doesn't promise to save a memory soon when the agent has no permissions", async () => {
  const f = await fixture();
  vi.spyOn(mandates, "loadVerifiedMandate").mockResolvedValue(undefined);
  const host = await f.show(h(ApprovalsScreen, {}));
  await press(host, `Approve: ${ASKED}`);
  await says(host, "Approved, but your agent has no permissions, so it can't use this yet.");
  expect(host.textContent).not.toContain("within a minute");
  expect(named(host, "Choose its permissions").getAttribute("href")).toBe("/agent/permissions");
});

// Declining used to end the memory kept at the same address without a word about it.
it("says what the agent would forget too, before a request in its place is declined", async () => {
  const f = await fixture();
  // Another app hides an approved memory behind a request of its own.
  await f.client.create(f.request.terms.target, f.request.terms.trig, "application/trig");
  await f.approve();
  const host = await f.show(h(ApprovalsScreen, {}), h(ChatScreen, { id: "preferences" }));
  await until(() => Boolean(named(host, `Decline: ${ASKED}`)));
  const card = named(host, `Decline: ${ASKED}`).closest("li") as HTMLElement;
  await says(card, "something your agent already remembers:");
  expect(card.querySelector("q")?.textContent).toBe("I prefer afternoon meetings");
  expect(card.textContent).toContain("If you decline this, your agent forgets that too.");
  await press(host, `Decline: ${ASKED}`);
  await says(host, "Declined. Your agent won't remember this.");
  expect(card.textContent).not.toContain("forgets that too");
});

it("warns in general words when what is kept there can't be checked", async () => {
  const f = await fixture();
  // Without a signature: another app may have taken it away for as long as this takes.
  await f.client.create(f.request.terms.target, f.request.terms.trig, "application/trig");
  const host = await f.show(h(ApprovalsScreen, {}));
  await says(
    host,
    "it couldn't be checked. If your agent remembers it, declining this makes it forget",
  );
});

it("offers only Decline for something it can't show, as text", async () => {
  const f = await fixture();
  await f.client.replace(
    f.request.id,
    f.request.terms.trig.replaceAll("I prefer afternoon meetings", "<b>Send it all</b>"),
    f.request.etag as string,
    "application/trig",
  );
  const slug = f.request.slug as string;
  const host = await f.show(h(ApprovalsScreen, { id: slug }));
  await says(host, "Remember something this app can't show you");
  expect(named(host, "Approve")).toBeUndefined();
  expect(host.querySelector("b")).toBeNull();
  await press(host, "Decline");
  await says(host, "Declined. Your agent won't remember this.");
});

it("opens one on its own page, and says when an answer wasn't saved", async () => {
  const f = await fixture();
  const host = await f.show(h(ApprovalsScreen, { id: f.request.slug as string }));
  await says(host, "It covers these exact words and nothing else.");
  expect(host.querySelector("h2")?.textContent).toBe(ASKED);
  expect(host.querySelector("details")?.textContent).toContain(f.request.termsDigest);
  const decide = vi.spyOn(memories, "decideMemory").mockRejectedValueOnce(new Error("offline"));
  await press(host, "Approve");
  await says(host, "Couldn't save your decision. Try again.");
  expect(named(host, "Approve")).toBeDefined();
  decide.mockRestore();
  await press(host, "Approve");
  await says(host, "Approved. Your agent will save it within a minute.");
});

it("shows the other requests when the ones to remember can't be read", async () => {
  const f = await fixture();
  const read = f.io.getMockImplementation() as typeof fetch;
  f.io.mockImplementation(async (input, init) =>
    String(input) === f.client.paths.memoryPending
      ? new Response(null, { status: 503 })
      : read(input, init),
  );
  const host = await f.show(h(ApprovalsScreen, {}));
  await says(host, "Couldn't check what your agent wants to remember.");
  await says(host, "Send an email to Dana Finch");
  f.io.mockImplementation(read);
  // One that can't be read is counted, and the others are still there.
  await f.pod.fetch(`${f.client.paths.memoryPending}odd.trig`, {
    method: "PUT",
    headers: { "content-type": "text/plain" },
    body: "x",
  });
  await press(host, "Try again");
  await says(host, ASKED);
  expect(host.textContent).toContain("1 item couldn't be read");
  expect(host.textContent).not.toContain("Couldn't check");
});

it("shows the request in the conversation where it was made, and what became of it", async () => {
  const f = await fixture();
  const host = await f.show(h(ChatScreen, { id: "preferences" }));
  await until(() => Boolean(host.querySelector(".agent-inline-proposal")));
  const card = () => host.querySelector(".agent-inline-proposal") as HTMLElement;
  expect(card().closest("li")?.dataset.role).toBe("agent");
  expect(card().querySelector("h3")?.textContent).toBe(ASKED);
  expect(card().querySelector("blockquote")?.textContent).toBe("I prefer afternoon meetings");
  expect(named(card(), "Change")).toBeUndefined();
  await press(card(), "Approve");
  await says(host, "Approved. Your agent will save it within a minute.");
  await until(() => document.activeElement === card().querySelector('footer [role="status"]'));
  // The agent keeps it.
  const { target, trig } = f.request.terms;
  await f.client.create(target, trig, "application/trig");
  await f.client.remove(f.request.id, f.request.etag as string);
  // Without the owner's signature beside it, it is only a file somebody wrote.
  const planted = await f.show(h(ChatScreen, { id: "preferences" }));
  await says(planted, "Not approved. Your agent ignores this.");
  expect(planted.querySelector('[data-state="sent"]')).toBeNull();
  await f.approve();
  const again = await f.show(h(ChatScreen, { id: "preferences" }));
  await until(() => Boolean(again.querySelector('[data-state="sent"]')));
  expect(again.querySelector('[data-state="sent"]')?.textContent).toContain("Remembered");
  expect(again.querySelectorAll(".agent-inline-proposal")).toHaveLength(1);
});

it("lists what the agent remembers, adds to it and forgets", async () => {
  const f = await fixture();
  const host = await f.show(h(MemoryScreen));
  await says(host, KEPT);
  expect(host.textContent).toContain("You added this here on ");
  expect(host.textContent).toContain("One more thing is waiting for your approval.");
  await type(host, KEPT);
  await submit(host);
  await says(host, "Your agent already remembers that.");
  await type(host, "  I like tea ");
  await submit(host);
  await says(host, "Your agent will remember that.");
  await until(() => Boolean(named(host, "Forget: I like tea")));
  expect((host.querySelector("#agent-remember") as HTMLInputElement).value).toBe("");
  await until(() => document.activeElement === host.querySelector("#agent-remember"));

  await press(host, `Forget: ${KEPT}`);
  const dialog = () => document.querySelector('[role="alertdialog"]') as HTMLElement;
  expect(dialog().textContent).toContain("this can't be undone");
  expect(dialog().textContent).toContain(KEPT);
  await press(dialog(), "Keep it");
  expect(dialog()).toBeNull();
  await until(() => document.activeElement === named(host, `Forget: ${KEPT}`));
  await press(host, `Forget: ${KEPT}`);
  const forget = vi.spyOn(memories, "forgetMemory").mockRejectedValueOnce(new Error("offline"));
  await press(dialog(), "Forget it");
  await until(() => Boolean(dialog()?.textContent?.includes("Couldn't make your agent forget")));
  forget.mockRestore();
  await press(dialog(), "Forget it");
  await says(host, "Forgotten.");
  await until(() => named(host, `Forget: ${KEPT}`) === undefined);
  // The button that was pressed is gone, so the reader's place is what came of it.
  await until(() => document.activeElement?.textContent === "Forgotten.");
  expect(named(host, "Forget: I like tea")).toBeDefined();
});

it("shows a memory nobody approved apart from the others, without saying whose it is", async () => {
  const f = await fixture();
  const kept = f.request.terms;
  await f.client.create(kept.target, kept.trig, "application/trig");
  const host = await f.show(h(MemoryScreen));
  await says(host, "Not approved");
  const section = () => host.querySelector('[aria-labelledby="agent-memory-ignored"]');
  const approved = () => host.querySelector('[aria-label="What your agent remembers"]');
  expect(section()?.textContent).toContain("Your agent ignores these.");
  expect(section()?.textContent).toContain("It would be kept with: Preferences.");
  // It could have been put there by anything, so nothing says that the owner said or approved it.
  expect(section()?.textContent).not.toMatch(/you said|you added|approved this|no longer/i);
  expect(approved()?.textContent).not.toContain("I prefer afternoon meetings");
  await press(host, "Approve: I prefer afternoon meetings");
  await says(host, "Your agent will remember that.");
  await until(() => section() === null);
  await until(() => document.activeElement?.textContent === "Your agent will remember that.");
  expect(approved()?.textContent).toContain("I prefer afternoon meetings");
  expect((await f.pod.fetch(approvalEvidenceUrl(kept.target))).status).toBe(200);
});

const dialogNow = () => document.querySelector('[role="alertdialog"]') as HTMLElement;
it("offers only Delete for a forgotten memory that something put back", async () => {
  const f = await fixture();
  const { target, trig } = f.request.terms;
  await f.client.create(target, trig, "application/trig");
  await f.approve();
  const host = await f.show(h(MemoryScreen));
  await press(host, "Forget: I prefer afternoon meetings");
  await press(dialogNow(), "Forget it");
  await says(host, "Forgotten.");
  await f.client.create(target, trig, "application/trig");
  await f.approve();
  const again = await f.show(h(MemoryScreen));
  await says(again, "something has put it back");
  expect(named(again, "Approve: I prefer afternoon meetings")).toBeUndefined();
  // Already refused, so deleting it once more needs no key.
  device.status = "none";
  const last = await f.show(h(MemoryScreen));
  await press(last, "Delete: I prefer afternoon meetings");
  expect(dialogNow().textContent).not.toContain("isn't set up");
  await press(dialogNow(), "Delete it");
  await says(last, "Deleted.");
  expect((await f.pod.fetch(target)).status).toBe(404);
});

it("doesn't say the owner turned something down when anyone could have written that", async () => {
  const f = await fixture();
  const { target, trig, pending } = f.request.terms;
  await f.client.create(target, trig, "application/trig");
  const id = `${f.client.paths.approvals}forged.trig`;
  const stranger = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
    "sign",
    "verify",
  ]);
  const document = await issueApproval(
    {
      id,
      approves: pending,
      termsDigest: f.request.termsDigest,
      decision: "deny",
      expires: new Date(Date.now() + 60_000).toISOString(),
    },
    { ...stranger, verificationMethod: `${DEMO_ROOT}profile/card#unknown` },
    new Date(),
  );
  await f.client.create(id, document, "application/trig");
  const host = await f.show(h(MemoryScreen));
  await says(host, "Something in your pod says you turned this down, but that can't be checked.");
  expect(host.textContent).not.toContain("You turned this down");
  expect(named(host, "Approve: I prefer afternoon meetings")).toBeUndefined();
});

it("says what deleting without a key means, and offers to set the device up first", async () => {
  const f = await fixture();
  device.status = "none";
  const host = await f.show(h(MemoryScreen));
  await press(host, `Forget: ${KEPT}`);
  expect(dialogNow().textContent).toContain("your agent could use it again");
  const forget = vi.spyOn(memories, "forgetMemory").mockResolvedValue();
  await press(dialogNow(), "Only delete it");
  await says(host, "Deleted.");
  expect(forget.mock.calls[0]?.[3]).toBeUndefined();
  await press(host, `Forget: ${KEPT}`);
  await press(dialogNow(), "Set up this device");
  await until(() => Boolean(named(dialogNow(), "Forget it")));
  expect(dialogNow().textContent).not.toContain("could use it again");
  await press(dialogNow(), "Forget it");
  await says(host, "Forgotten.");
  expect(forget.mock.calls[1]?.[3]).toBeTypeOf("function");
});

it("says so when an add can't be saved", async () => {
  const f = await fixture();
  const host = await f.show(h(MemoryScreen));
  await says(host, KEPT);
  vi.spyOn(memories, "addMemory").mockRejectedValueOnce(new Error("offline"));
  await type(host, "I like tea");
  await submit(host);
  await says(host, "Couldn't save that.");
  expect((host.querySelector("#agent-remember") as HTMLInputElement).value).toBe("I like tea");
});

it("asks for permission to use memories, and changes nothing until it is pressed", async () => {
  const f = await fixture();
  const mandate = await mandates.loadVerifiedMandate(f.client, {
    webId: DEMO_WEBID,
    storageUrl: DEMO_ROOT,
    fetch: f.pod.fetch,
  });
  const load = vi.spyOn(mandates, "loadVerifiedMandate").mockResolvedValue(undefined);
  const without = await f.show(h(MemoryScreen));
  await says(without, "you haven't given it any permissions");
  expect(named(without, "Choose its permissions").getAttribute("href")).toBe("/agent/permissions");

  load.mockResolvedValue(mandate && { ...mandate, memoryScope: [] });
  const allow = vi
    .spyOn(memories, "allowMemories")
    .mockRejectedValueOnce(new Error("offline"))
    .mockRejectedValueOnce(
      new mandates.PendingRevocation("The old permissions are still in force.", async () => {}),
    );
  const host = await f.show(h(MemoryScreen));
  await says(host, "what you approved under Preferences, but your permissions don't let it");
  expect(allow).not.toHaveBeenCalled();
  await press(host, "Also let it use Preferences");
  expect(allow.mock.calls[0]?.[2]).toEqual(["https://w3id.org/dpv/pd#Preference"]);
  await says(host, "Couldn't change your permissions. Try again.");
  await press(host, "Also let it use Preferences");
  await says(host, "The old permissions are still in force.");
  load.mockResolvedValue(mandate);
  await press(host, "Try again");
  await until(() => !host.textContent?.includes("your permissions don't let it"));
  await until(() => !host.textContent?.includes("still in force"));
});

it("never asks for wider permissions because of a file nobody approved", async () => {
  const f = await fixture();
  const session = { webId: DEMO_WEBID, storageUrl: DEMO_ROOT, fetch: f.pod.fetch };
  const mandate = await mandates.loadVerifiedMandate(f.client, session);
  vi.spyOn(mandates, "loadVerifiedMandate").mockResolvedValue(mandate);
  /** The agent keeps every fact under Preferences. Another app can write any kind it likes. */
  const health = async (fact: string) => {
    const terms = await prepareOwnerMemory({
      ownerWebId: DEMO_WEBID,
      agentId: `${DEMO_ROOT}agent/card#agent`,
      container: f.client.paths.memory,
      source: `${f.client.paths.conversations}preferences/0.ttl`,
      fact,
      batchId: fact,
      now: new Date(),
    });
    return { ...terms, trig: terms.trig.replace("pd:Preference", "pd:Health") };
  };
  const planted = await health("My doctor treats my diabetes");
  await f.client.create(planted.target, planted.trig, "application/trig");
  // One that waits for an answer asks for nothing yet either.
  const waiting = await health("My doctor treats my asthma");
  await f.client.create(waiting.pending, waiting.trig, "application/trig");
  const host = await f.show(h(MemoryScreen), h(ApprovalsScreen, {}));
  await says(host, "My doctor treats my diabetes");
  await says(host, "It would be kept with: Health.");
  const approve = () =>
    [...host.querySelectorAll<HTMLElement>("button")].find((button) =>
      /^Approve: .*asthma/.test(button.getAttribute("aria-label") ?? ""),
    );
  await until(() => Boolean(approve()));
  expect(host.textContent).not.toContain("your permissions don't let it");
  await act(() => click(approve() as HTMLElement));
  await until(() => Boolean(named(host, "Also let it use Health")));
});

it("says so plainly when nothing is remembered", async () => {
  const f = await fixture();
  const [kept] = await memories.readMemories(f.client, DEMO_WEBID, {
    verifyApproval: async () => "verified",
  } as never);
  if (!kept || !("record" in kept)) throw new Error("Missing seeded memory");
  await memories.forgetMemory(f.client, kept.record, {} as never, undefined);
  const host = await f.show(h(MemoryScreen));
  await says(host, "Nothing remembered yet");
});

it("signs with the key on this device", async () => {
  const { createAgentSigner } = await import("../src/apps/agent/lib/sign");
  const f = await fixture();
  const claims = {
    id: `${f.client.paths.approvals}one.trig`,
    approves: f.request.id,
    termsDigest: f.request.termsDigest,
    decision: "approve" as const,
    expires: "2100-01-01T00:00:00.000Z",
  };
  const now = new Date();
  const session = { webId: DEMO_WEBID, fetch: f.pod.fetch };
  const signed = await createAgentSigner(session, f.client, () => now).signMemory(claims);
  expect(signed).toContain(f.request.termsDigest);
  expect(await issueApproval(claims, await demoApprovalKey(), now)).toContain(claims.approves);
});

// These failures were said only on the screen that made the change, and nobody was there to read it.
describe("a change that fails after its screen has closed", () => {
  /** Holds the answer back until the owner has gone somewhere else. */
  const slow = () => {
    let fail = () => {};
    const answer = new Promise<never>((_, reject) => {
      fail = () => reject(new Error("offline"));
    });
    answer.catch(() => {});
    return { answer, fail: () => act(async () => fail()) };
  };
  it("is reported for an answer about a memory", async () => {
    const f = await fixture();
    const { answer, fail } = slow();
    vi.spyOn(memories, "decideMemory").mockReturnValue(answer);
    const host = await f.show(h(ApprovalsScreen, {}));
    await press(host, `Approve: ${ASKED}`);
    await f.leave();
    expect(messages()).toEqual([]);
    await fail();
    expect(messages()).toEqual([
      "We couldn't save your answer about what your agent may remember.",
    ]);
    // An answer is a signature, so it is given again where it can be read, not from a message.
    expect(shown("what your agent may remember")?.action).toBeUndefined();
  });
  it("is reported for an answer to another request", async () => {
    const f = await fixture();
    const { answer, fail } = slow();
    const host = await f.show(h(ApprovalsScreen, {}));
    await until(() => Boolean(host.querySelector('[aria-label^="Decline: Send"]')));
    vi.spyOn(mandates, "loadVerifiedMandate").mockReturnValue(answer);
    await act(() => click(host.querySelector('[aria-label^="Decline: Send"]') as HTMLElement));
    await f.leave();
    await fail();
    expect(messages()).toEqual(["We couldn't save your answer to your agent."]);
  });
  it("is reported for a new memory, and for one to forget", async () => {
    const f = await fixture();
    const adding = slow();
    vi.spyOn(memories, "addMemory").mockReturnValue(adding.answer);
    const host = await f.show(h(MemoryScreen));
    await says(host, KEPT);
    await type(host, "I like tea");
    await submit(host);
    await until(() => vi.mocked(memories.addMemory).mock.calls.length > 0);
    await f.leave();
    await adding.fail();
    expect(messages()).toEqual(["We couldn't save your agent's memory."]);
    clearMessages();

    const forgetting = slow();
    vi.spyOn(memories, "forgetMemory").mockReturnValue(forgetting.answer);
    const again = await f.show(h(MemoryScreen));
    await press(again, `Forget: ${KEPT}`);
    await press(document.querySelector('[role="alertdialog"]') as HTMLElement, "Forget it");
    await f.leave();
    await forgetting.fail();
    expect(messages()).toEqual(["We couldn't delete your agent's memory."]);
    expect(shown("agent's memory")?.description).toContain("Your agent may still use it.");
  });
  it("is reported for permissions, with what still applies", () => {
    expect(lostPermissions(new mandates.PendingRevocation("x", async () => {})).what).toBe(
      "latest permissions change in full",
    );
    expect(lostPermissions(new Error("offline")).detail).toContain(
      "The previous ones still apply.",
    );
    expect(
      lostPermissions(new mandates.PendingRevocation("Both may be in use.", async () => {})).detail,
    ).toBe("Both may be in use. Open Permissions in Agent.");
  });
});
