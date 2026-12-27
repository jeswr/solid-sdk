// AUTHORED-BY Claude Opus 5.6
/**
 * The demo agent at work, inside the owner's browser. It keeps the real agent's protocol: it
 * answers what the owner wrote in each conversation with the next numbered record, puts every
 * action to the owner as a request, and acts only on a verified, current approval of those exact
 * terms, inside the permissions and never while it is stopped. "Sending" writes the records and
 * nothing else: there is no network and no account behind it.
 *
 * Each step first looks at what the pod already holds, so a reload, a second tab or an
 * interrupted step leads to the same records and never to a second answer or a second send.
 */
import { evaluateIntent } from "@jeswr/agent-mandate/verify";
import {
  approvalEvidenceUrl,
  decodeMemory,
  prepareOwnerMemory,
  writeMemoryEvidence,
} from "@jeswr/agent-memory/contract";
import {
  type ActionProposal,
  type ConversationTurn,
  decisionCovers,
  digestOf,
  dueTime,
  type Repeat,
  recordToTurtle,
  type Transmission,
} from "@jeswr/agent-model";
import { exampleRecords } from "@jeswr/agent-model/testing";
import { storyDates } from "../../../lib/demo-pod/story/facts";
import type { PodSession } from "../../../lib/session/pod-session";
import { accountBinding, readAccountSettings } from "./accounts";
import { readArchive } from "./archive";
import { messageWords } from "./attachments";
import { plainText } from "./chips";
import { type AgentClient, ConflictError } from "./client";
import { nextTurnNumber, TURN_TEXT_LIMIT } from "./conversation";
import { appendLedger, ledgerFor, syncLedgerHead } from "./demo-ledger";
import { COURIER, type DemoPerson, demoMessages, firstName, personByHash } from "./demo-people";
import { type DemoDraft, type DemoKnowledge, type InboxEntry, replyTo } from "./demo-replies";
import type { PodItem } from "./demo-sources";
import { archivedMessages } from "./inbox";
import { agentIdentity, loadVerifiedMandate, proposalIntent } from "./mandates";
import {
  type MemoryRequest,
  memoryRequests,
  memoryUse,
  readMemories,
  readMemoryRequests,
} from "./memory";
import { AGENT, resourceSlug } from "./paths";
import { proposalCardState } from "./proposal-state";
import {
  type DisplayApproval,
  loadedRecords,
  readApprovals,
  readControl,
  readInbox,
  readOutbox,
  readProposals,
  readTurns,
} from "./readers";
import { canRepeat, readRepeats } from "./repeats";
import { agentStatus } from "./status";
import { createAgentVerifier } from "./verify";

/** What the agent asks of the rest of the suite. */
export interface DemoSources {
  readonly items: (session: PodSession) => Promise<readonly PodItem[]>;
  readonly answer: DemoKnowledge["answer"];
}
export interface DemoRuntimeOptions {
  readonly session: PodSession;
  readonly client: AgentClient;
  readonly sources: DemoSources;
  readonly now?: () => Date;
}
const DAY = 86_400_000;
/** The one account that the demo writes from. */
const ACCOUNT = "gmail";
const SEND = `${AGENT}SendMessage`;
/** How much of a message is repeated above its answer, when several are answered at once. */
const QUOTE = 80;
/** How an answer that comes by itself begins. */
const AGAIN = "You asked me to answer this again today:";
const shorten = (text: string, limit: number) =>
  text.length > limit ? `${text.slice(0, limit).trimEnd()}…` : text;
const DEMO_NOTE = "This is a demo, so nothing left your browser.";

export function createDemoRuntime({
  session,
  client,
  sources,
  now = () => new Date(),
}: DemoRuntimeOptions) {
  const { paths } = client;
  const agent = `${client.workspace}#agent`;
  const verifier = createAgentVerifier(session, now);

  /** Approved requests whose send the owner has been told is held back. */
  const held = new Set<string>();
  /** Requests that are over and done with, so later passes need not read their records again. */
  const settled = new Set<string>();

  async function halted(): Promise<boolean> {
    const rows = await readControl(client, verifier);
    const controls = loadedRecords(rows);
    // A stop that can't be read could be in force, so the agent waits.
    if (!rows.complete || controls.length !== rows.length) return true;
    return (
      agentStatus({ controls, now: now().getTime(), owner: session.webId }).state === "stopped"
    );
  }
  const verdict = async (proposal: ActionProposal) => {
    const mandate = await loadVerifiedMandate(client, session, now());
    return {
      mandate,
      decision: (
        await evaluateIntent(mandate, proposalIntent(proposal, mandate?.subject ?? "", now()))
      ).decision,
    };
  };
  const conversations = async () =>
    (await client.list(paths.conversations))
      .filter((member) => member.container)
      .map((member) => member.url);
  /** What the owner has written since the agent last spoke, oldest first. */
  async function openTurns(conversation: string): Promise<ConversationTurn[]> {
    const numbered = (await client.list(conversation)).filter((member) => !member.container);
    const last = nextTurnNumber(
      numbered.map((member) => member.url),
      conversation,
    );
    const open: ConversationTurn[] = [];
    for (let n = last - 1; n >= 0; n--) {
      const { record } = await client.read(`${conversation}${n}.ttl`, "conversation-turn");
      if (!isOwners(record)) break;
      open.unshift(record);
    }
    return open;
  }
  const isOwners = (turn: ConversationTurn) =>
    turn.role === "owner" && turn.attributedTo === session.webId;
  /** Take the next number after `after`. False when somebody else took it first. */
  async function writeTurn(
    conversation: string,
    after: ConversationTurn,
    text: string,
    proposals: string[],
  ): Promise<boolean> {
    const n = Number(resourceSlug(after.id)) + 1;
    const turn: ConversationTurn = {
      type: "conversation-turn",
      id: `${conversation}${n}.ttl`,
      conversation,
      attributedTo: agent,
      role: "agent",
      text,
      createdAt: now().toISOString(),
      refersToProposal: proposals,
    };
    try {
      await client.create(turn.id, await recordToTurtle(turn));
      return true;
    } catch (error) {
      if (error instanceof ConflictError) return false;
      throw error;
    }
  }

  /** What the owner lets the agent do with the account it writes from. */
  async function sending() {
    const account = loadedRecords(await readAccountSettings(client, session, now().getTime())).find(
      (entry) => resourceSlug(entry.id) === ACCOUNT,
    );
    const connected = account?.bindingState === "connected";
    return {
      name: account?.label ?? "the account I write from",
      connected,
      draft: connected && account.restrictions.draft,
      send: connected && account.restrictions.send,
    };
  }
  type Sending = Awaited<ReturnType<typeof sending>>;
  const switchedOff = ({ name, connected }: Sending, what: string, title: string) =>
    connected
      ? { why: `${what} is switched off for ${name}`, fix: `Turn on “${title}” in Accounts` }
      : { why: `${name} isn't connected`, fix: "Connect it in Accounts" };

  /** Messages from the accounts that the owner lets the agent read, without archived ones. */
  async function inbox(): Promise<InboxEntry[]> {
    const accounts = loadedRecords(await readAccountSettings(client, session, now().getTime()));
    const readable = accounts.filter((account) => account.restrictions.read);
    const rows = await Promise.all(
      [...new Set(readable.map(accountBinding))].map((binding) => readInbox(client, binding)),
    );
    const archived = archivedMessages(
      loadedRecords(await readArchive(client, verifier, now())),
      session.webId,
      now().getTime(),
    );
    return rows
      .flatMap((messages) => loadedRecords(messages))
      .filter((message) => !archived.has(message.id))
      .sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt))
      .flatMap((message): InboxEntry[] => {
        const from = personByHash(message.channelHandleHash);
        const slug = resourceSlug(message.id);
        if (!from || !slug) return [];
        // The notes belong to the sample messages, whose dates count from when the demo began.
        const began = (minutes: number) => Date.parse(message.receivedAt) + minutes * 60_000;
        const known = demoMessages(storyDates(now().getTime())).find((m) => m.slug === slug);
        const note =
          known && demoMessages(storyDates(began(known.minutesAgo))).find((m) => m.slug === slug);
        const subject = message.subject ?? "no subject";
        return [
          {
            slug,
            from,
            receivedAt: message.receivedAt,
            subject,
            triage: message.triage?.primary,
            gist: note?.gist ?? `wrote to you: “${subject}”`,
            reply: note?.reply,
          },
        ];
      });
  }

  /** Requests, decisions and what was done about them, read together. */
  async function requests() {
    const [proposals, approvals, outbox, memories] = await Promise.all([
      readProposals(client),
      readApprovals(client, verifier),
      readOutbox(client),
      readMemoryRequests(client, session.webId),
    ]);
    return {
      proposals: loadedRecords(proposals),
      approvals: loadedRecords(approvals),
      outbox: loadedRecords(outbox),
      memories: memoryRequests(
        loadedRecords(memories),
        loadedRecords(approvals),
        now().getTime(),
        approvals.complete,
      ),
      // An unreadable or missing decision must never be mistaken for its absence.
      complete:
        approvals.complete &&
        outbox.complete &&
        [...approvals, ...outbox].every((row) => "record" in row),
    };
  }
  type Requests = Awaited<ReturnType<typeof requests>>;
  const waitingIn = ({ proposals, approvals, outbox }: Requests) =>
    proposals.filter((proposal) =>
      ["pending", "renew"].includes(
        proposalCardState(proposal, approvals, outbox, now().getTime()),
      ),
    );
  /** What it may use of what it remembers: approved by the owner and within the permissions. */
  async function remembered(): Promise<string[]> {
    const [mandate, memories] = await Promise.all([
      loadVerifiedMandate(client, session, now()),
      readMemories(client, session.webId, verifier),
    ]);
    return loadedRecords(memories)
      .toReversed()
      .flatMap((kept) =>
        kept.approved && kept.memory && memoryUse(mandate, [kept]) === "allowed"
          ? [kept.memory.fact]
          : [],
      );
  }
  const exists = async (container: string, url: string) =>
    (await client.list(container)).some((member) => member.url === url);
  /** Put the owner's words where they wait for an answer, named after the message they are in. */
  async function stage(turn: ConversationTurn, fact: string): Promise<void> {
    const agentId = await agentIdentity(client, session.webId);
    if (!agentId) throw new Error("The demo agent has no identity");
    const memory = await prepareOwnerMemory({
      ownerWebId: session.webId,
      agentId,
      container: paths.memory,
      source: turn.id,
      fact,
      batchId: digestOf(turn.id),
      // From the message, so a second attempt at the same answer writes the same request.
      now: new Date(turn.createdAt),
    });
    // Answered before the reply was written: the owner's decision stands.
    if (await exists(paths.memory, memory.target)) return;
    try {
      await client.create(memory.pending, memory.trig, "application/trig");
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
    }
  }

  const requestId = (turn: ConversationTurn) =>
    `${paths.proposals}demo-${digestOf(turn.id).slice(8, 24)}.ttl`;
  /** The request for a draft, named after the message that asked for it. */
  function propose(turn: ConversationTurn, draft: DemoDraft): ActionProposal {
    const intent = {
      ...exampleRecords["action-proposal"].intent,
      conversation: turn.conversation,
      binding: ACCOUNT,
      action: SEND,
      recipientHash: draft.to.hash,
      parameters: {
        summary: draft.summary,
        previewDigest: digestOf(draft.preview),
        ...(draft.replaces ? { replaces: draft.replaces } : {}),
      },
      termsDigest: "",
    };
    intent.termsDigest = digestOf(intent);
    return {
      type: "action-proposal",
      id: requestId(turn),
      intent,
      renderedPreview: draft.preview,
      wasGeneratedBy: "urn:demo:rules",
      // From the message, so a second attempt at the same answer writes the same request.
      createdAt: turn.createdAt,
      validUntil: new Date(Date.parse(turn.createdAt) + 7 * DAY).toISOString(),
      state: "proposed",
    };
  }
  /** A changed draft retires the version before it, so only the newest can be approved. */
  async function retire(id: string): Promise<void> {
    const old = await client.read(id, "action-proposal");
    if (old.record.state === "expired") return;
    await client.replace(
      id,
      await recordToTurtle({ ...old.record, state: "expired" }),
      old.etag as string,
    );
  }
  /** What every audit entry says about the request it belongs to. */
  const subjectOf = (proposal: ActionProposal) => ({
    agent,
    owner: session.webId,
    accountId: ACCOUNT,
    proposal: proposal.id,
    termsDigest: proposal.intent.termsDigest,
  });

  /**
   * The request that a "Change:" message is about: the newest version of the one it names, or the
   * newest one from this conversation if it names none. A named request that is over is never
   * swapped for somebody else's letter.
   */
  function changing(
    turn: ConversationTurn,
    waiting: readonly ActionProposal[],
    all: readonly ActionProposal[],
  ): ActionProposal | undefined {
    if (!turn.refersToProposal.length)
      return waiting.find(({ intent }) => intent.conversation === turn.conversation);
    let id = turn.refersToProposal[0];
    for (const _ of all) {
      const newer = all.find(({ intent }) => intent.parameters.replaces === id);
      if (!newer) break;
      id = newer.id;
    }
    return waiting.find((proposal) => proposal.id === id);
  }
  /**
   * Work out the answer to one message. `unanswered` holds the requests of this message and the
   * ones after it: they exist already when an earlier attempt was cut short.
   */
  async function respond(turn: ConversationTurn, unanswered: ReadonlySet<string>) {
    const state = await requests();
    if (turn.attachments?.length)
      return {
        text: "I'm the demo's agent and follow fixed rules, so I can't look at pictures or files. An agent of your own can: it reads pictures, PDFs and text files. Send me the words on their own and I'll answer those.",
      };
    const own = requestId(turn);
    const replaced = state.proposals.find(({ id }) => id === own)?.intent.parameters.replaces;
    const earlier = state.proposals.filter(({ id }) => !unanswered.has(id));
    const waiting = [
      // Retired by the attempt that was cut short, and still what this message is about.
      ...earlier.filter(({ id }) => id === replaced),
      ...waitingIn(state).filter(({ id }) => !unanswered.has(id) && id !== replaced),
    ];
    const reply = await replyTo(turn.text, {
      now: now(),
      items: () => sources.items(session),
      answer: sources.answer,
      inbox,
      memories: await remembered(),
      waiting,
      memoriesWaiting: state.memories.filter(({ state }) => state === "pending").length,
      changing: changing(turn, waiting, earlier),
    });
    if (reply.remember) await stage(turn, reply.remember);
    if (!reply.draft) return { text: reply.text };
    const account = await sending();
    if (!account.draft) {
      const { why, fix } = switchedOff(account, "drafting", "Draft replies");
      return { text: `I haven't written that: ${why}. ${fix}, then ask me again.` };
    }
    const proposal = propose(turn, reply.draft);
    const { mandate, decision } = await verdict(proposal);
    if (decision === "prohibited" || decision === "refuse-all")
      return { text: refusal(reply.draft.to, mandate !== undefined) };
    try {
      await client.create(proposal.id, await recordToTurtle(proposal));
      await appendLedger(
        client,
        { ...subjectOf(proposal), type: "proposal", id: proposal.id },
        now,
      );
    } catch (error) {
      // The same request from an earlier, interrupted attempt.
      if (!(error instanceof ConflictError)) throw error;
    }
    if (reply.draft.replaces) await retire(reply.draft.replaces);
    return { text: reply.text, request: proposal.id, replaces: reply.draft.replaces };
  }
  /** One message for several answers, each under the words that it answers. */
  function together(turns: readonly ConversationTurn[], texts: readonly string[]): string {
    if (texts.length === 1) return texts[0] as string;
    const room = Math.floor(TURN_TEXT_LIMIT / texts.length) - QUOTE - 10;
    return turns
      .map((turn, index) => {
        const text = texts[index] as string;
        return `“${shorten(plainText(messageWords(turn)).trim().replace(/\s+/g, " "), QUOTE)}”\n${text.length > room ? shorten(plainText(text), room) : text}`;
      })
      .join("\n\n");
  }
  /** Answer everything the owner has written since the agent last spoke. */
  async function answer(conversation: string): Promise<void> {
    const turns = await openTurns(conversation);
    const last = turns.at(-1);
    if (!last) return;
    const texts: string[] = [];
    const live = new Set<string>();
    for (const [index, turn] of turns.entries()) {
      const { text, request, replaces } = await respond(
        turn,
        new Set(turns.slice(index).map(requestId)),
      );
      texts.push(text);
      if (request) live.add(request);
      if (replaces) live.delete(replaces);
    }
    // A stop that landed meanwhile holds the answer back until the owner resumes the agent.
    if (await halted()) return;
    if (!(await writeTurn(conversation, last, together(turns, texts), [...live])))
      await answer(conversation);
  }
  function refusal(to: DemoPerson, permitted: boolean): string {
    if (!permitted)
      return "I can't write to anyone: I have no permissions at the moment. You can give me some in Permissions.";
    const name = to === COURIER ? "the Merewick Courier" : to.name;
    return `I can't write to ${name}: your permissions only cover the people you chose. You can change them in Permissions.`;
  }

  /** Say something in a conversation, once, and never over an open question. */
  async function say(
    conversation: string,
    text: string,
    refersTo: string[],
    said: (turn: ConversationTurn) => boolean,
  ): Promise<boolean> {
    const slug = resourceSlug(conversation);
    if (!slug || conversation !== `${paths.conversations}${slug}/`) return true;
    for (;;) {
      await answer(conversation);
      const turns = loadedRecords(await readTurns(client, slug));
      const last = turns[0];
      if (!last) return true;
      if (turns.some((turn) => turn.role === "agent" && said(turn))) return true;
      if (!isOwners(last) && (await writeTurn(conversation, last, text, refersTo))) return true;
      if (await halted()) return false;
    }
  }
  /** Answer a question again when its time has come, once for each time. */
  async function repeat(entry: Repeat): Promise<void> {
    const due = dueTime(entry, now());
    const { conversation, question, owner } = entry;
    if (!due || owner !== session.webId) return;
    const done = (turn: ConversationTurn) =>
      turn.text.startsWith(AGAIN) && dueTime(entry, new Date(turn.createdAt)) === due;
    const slug = resourceSlug(conversation) as string;
    const turns = loadedRecords(await readTurns(client, slug));
    const asked = turns.find(({ id }) => id === question);
    if (!asked || !isOwners(asked) || !canRepeat(asked) || turns.some(done)) return;
    // Another message at that address isn't the one that was chosen.
    if (entry.questionDigest !== undefined && entry.questionDigest !== digestOf(asked)) return;
    // Named after its time as well, so that a request from an earlier day is not taken for this one.
    const turn = {
      ...asked,
      id: `${asked.id}#${due}`,
      createdAt: now().toISOString(),
      refersToProposal: [],
    };
    const { text, request } = await respond(turn, new Set([requestId(turn)]));
    if (await halted()) return;
    const words = shorten(plainText(messageWords(asked)).trim().replace(/\s+/g, " "), QUOTE);
    await say(conversation, `${AGAIN} “${words}”\n\n${text}`, request ? [request] : [], done);
  }
  /** What became of a request. */
  async function announce(proposal: ActionProposal, since: string, text: string): Promise<void> {
    settled.add(proposal.id);
    const done = await say(
      proposal.intent.conversation,
      text,
      [proposal.id],
      (turn) =>
        turn.refersToProposal.includes(proposal.id) &&
        Date.parse(turn.createdAt) >= Date.parse(since),
    );
    if (!done) settled.delete(proposal.id);
  }
  const outcomeText = (proposal: ActionProposal, sent: boolean, reason?: string): string => {
    if (!sent)
      return reason === "changed"
        ? "I didn't do that: the request no longer matches what you approved. Ask me for a new draft."
        : "I didn't do that: your permissions don't allow it.";
    if (proposal.intent.action !== SEND) return `Done. ${DEMO_NOTE}`;
    const to = personByHash(proposal.intent.recipientHash);
    return `Sent${to ? ` to ${firstName(to.name)}` : ""}. ${DEMO_NOTE}`;
  };

  /** Finish the records and the message for something already decided. */
  async function conclude(proposal: ActionProposal, sent: Transmission, reason?: string) {
    if (!(await ledgerFor(client, proposal.id)).some((entry) => entry.transmission === sent.id))
      await appendLedger(
        client,
        {
          ...subjectOf(proposal),
          type: "transmission",
          id: sent.id,
          transmission: sent.id,
          status: sent.status,
          mandate: sent.underMandate,
          recipientHashes: [proposal.intent.recipientHash],
          ...(sent.underApproval ? { approval: sent.underApproval } : {}),
        },
        now,
      );
    await announce(proposal, sent.startedAt, outcomeText(proposal, sent.status === "sent", reason));
  }
  async function declined(proposal: ActionProposal, approval: DisplayApproval): Promise<void> {
    if (!(await ledgerFor(client, proposal.id)).some((entry) => entry.approval === approval.id))
      await appendLedger(
        client,
        {
          ...subjectOf(proposal),
          type: "approval-seen",
          id: approval.id,
          approval: approval.id,
          reason: "approval-denied",
        },
        now,
      );
    await announce(
      proposal,
      approval.createdAt,
      "Okay, I won't send it. Tell me if you want a different version.",
    );
  }
  /** The switch is off, so the message stays where it is. It goes once the switch is on. */
  async function hold(proposal: ActionProposal, account: Sending): Promise<void> {
    if (held.has(proposal.id)) return;
    const { why, fix } = switchedOff(account, "sending", "Send messages");
    const text = `I haven't sent it: ${why}. ${fix} and I will send it, as long as your approval still holds.`;
    const told = await say(
      proposal.intent.conversation,
      text,
      [proposal.id],
      (turn) => turn.refersToProposal.includes(proposal.id) && turn.text === text,
    );
    if (told) held.add(proposal.id);
  }
  /** Whether the words the owner approved are still the words that would be sent. */
  const intact = ({ intent, renderedPreview }: ActionProposal) =>
    digestOf({ ...intent, termsDigest: "" }) === intent.termsDigest &&
    intent.parameters.previewDigest === digestOf(renderedPreview);
  async function execute(proposal: ActionProposal, state: Requests): Promise<void> {
    const at = now().getTime();
    if (proposal.state !== "proposed" || settled.has(proposal.id)) return;
    const done = state.outbox.find((sent) => sent.proposal === proposal.id);
    if (done) return conclude(proposal, done);
    if (Date.parse(proposal.validUntil) <= at) return;
    const current = state.approvals.filter(
      (approval) =>
        approval.verification === "verified" &&
        decisionCovers(approval, proposal) &&
        Date.parse(approval.createdAt) <= at &&
        Date.parse(approval.expires) > at,
    );
    const denial = current.find((approval) => approval.decision === "deny");
    if (denial) return declined(proposal, denial);
    const approval = current.find((entry) => entry.decision === "approve");
    const { mandate, decision } = await verdict(proposal);
    if (!approval && (decision !== "permit" || !intact(proposal))) return;
    const reason = !intact(proposal)
      ? "changed"
      : !mandate || decision === "prohibited" || decision === "refuse-all"
        ? "not-permitted"
        : undefined;
    const account = reason ? undefined : await sending();
    if (account && !account.send) return hold(proposal, account);
    // Checked last, immediately before the record that stands for the send.
    if (await halted()) return;
    const time = now().toISOString();
    const sent: Transmission = {
      type: "transmission",
      id: `${paths.outbox}${resourceSlug(proposal.id)}.ttl`,
      proposal: proposal.id,
      status: reason ? "refused" : "sent",
      wireDigest: digestOf(proposal.renderedPreview),
      underMandate: mandate?.id ?? paths.mandatesCurrent,
      ...(approval ? { underApproval: approval.id } : {}),
      ...(reason ? {} : { externalId: "demo-not-sent" }),
      startedAt: time,
      endedAt: time,
    };
    try {
      await client.create(sent.id, await recordToTurtle(sent));
    } catch (error) {
      // Another tab got there first, and finishes the records it began.
      if (error instanceof ConflictError) return;
      throw error;
    }
    await conclude(proposal, sent, reason);
  }

  /**
   * Finish what the owner decided about a memory, in the order the real agent uses: the memory,
   * then the approval that lets it be recalled, and only then the request goes. Interrupted
   * anywhere, the next pass does the rest.
   */
  async function settle(request: MemoryRequest, approvals: Requests["approvals"]): Promise<void> {
    const { memory, terms, etag, id } = request;
    if (request.state === "pending" || !etag || (await halted())) return;
    if (request.state === "approved" && memory) {
      const approval = approvals.find(
        (entry) =>
          entry.approves === id &&
          entry.termsDigest === request.termsDigest &&
          entry.verification === "verified",
      ) as DisplayApproval;
      const document = decodeMemory((await client.stored(approval.id, "application/trig")).bytes);
      const steps = [
        [terms.target, terms.trig, "application/trig"],
        [
          approvalEvidenceUrl(terms.target),
          writeMemoryEvidence({ id: approval.id, document }),
          "application/json",
        ],
      ] as const;
      for (const [url, body, type] of steps)
        try {
          await client.create(url, body, type);
        } catch (error) {
          // Written by an earlier, interrupted pass.
          if (!(error instanceof ConflictError)) throw error;
        }
      const text = `Remembered: “${memory.fact}”. I will use it from now on.`;
      const conversation = memory.source.slice(0, memory.source.lastIndexOf("/") + 1);
      const said = (turn: ConversationTurn) =>
        turn.text === text && Date.parse(turn.createdAt) >= Date.parse(approval.createdAt);
      if (!(await say(conversation, text, [], said))) return;
    }
    await client.remove(id, etag);
  }

  return {
    /** Do whatever is waiting to be done. Safe to repeat at any time. */
    async pass(): Promise<void> {
      if (await halted()) return;
      for (const conversation of await conversations()) await answer(conversation);
      for (const entry of await readRepeats(client)) await repeat(entry);
      const state = await requests();
      if (!state.complete) return;
      await syncLedgerHead(client);
      for (const proposal of state.proposals) await execute(proposal, state);
      for (const request of state.memories) await settle(request, state.approvals);
    },
  };
}
