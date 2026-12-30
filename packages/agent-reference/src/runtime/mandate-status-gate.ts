// AUTHORED-BY Claude Opus 5.6
/**
 * What the runtime needs in order to act only under a mandate that is still in force
 * (`mandate-signed` 0.2, AU-7a). It fetches a status for each action, keeps the
 * result for the turn that asked, and answers without waiting just before the action leaves.
 * It also keeps the mandates that peers showed and the withdrawals that were seen.
 */
import { digestOf } from "../core/canonical.js";
import type { ConversationState } from "../core/conversation.js";
import type { PilotLimits } from "../core/limits.js";
import { instantBefore } from "../core/schema.js";
import type { ActionIntent, Iri } from "../core/types.js";
import type { MandateStatusRefusal } from "../gates/outbound.js";
import { actionDigest, type OwnerMandate } from "../mechanisms/mandate.js";
import type { MandateStatusFailure } from "../mechanisms/mandate-status.js";
import {
  LASTING_KINDS,
  MandateStatusAnswers,
  type MandateStatusOptions,
  type MandateStatusResult,
  type ShownMandate,
  type VerifiedWithdrawal,
} from "../mechanisms/mandate-status-answer.js";
import type { TrustStore } from "../mechanisms/trust.js";
import type { OutboxEntry } from "../store/state.js";
import { decodeJws } from "../wire/inspect.js";

const PEER_MANDATE = "_peerMandate:";
const WITHDRAWN_MANDATE = "_withdrawnMandate:";
/** Set for an agent of a principal with more withdrawals than are kept one by one. */
const WITHDRAWN_FULL = "_withdrawnMandates:";
/** How many unexpired withdrawals by one principal for one other agent are kept one by one. */
const MAX_WITHDRAWN = 64;
/** How often messages handed over together are asked about, while answers expire meanwhile. */
const MAX_ROUNDS = 3;

/** Saved entries that no erasure of an item may remove: without them a check is lost. */
export const isMandateStatusEntry = (key: string): boolean =>
  [PEER_MANDATE, WITHDRAWN_MANDATE, WITHDRAWN_FULL].some((prefix) => key.startsWith(prefix));

type KnownMandate = ShownMandate & { readonly digest: string };
type Needed = { readonly party: Iri; readonly shown?: ShownMandate; readonly own: boolean };
type Withdrawn = { readonly for: string; readonly validUntil: string };
type Status =
  | { readonly refusal: MandateStatusRefusal }
  | {
      readonly validUntil: string;
      readonly mandates: readonly { readonly digest: string; readonly party: Iri }[];
    }
  | "not-needed";

export interface MandateStatusHost {
  readonly party: Iri;
  readonly actor: Iri;
  readonly trust: TrustStore;
  readonly limits: PilotLimits;
  now(): string;
  record(record: { readonly type: string }): void;
  /** The agent's own mandate, while one is loaded. */
  own(): KnownMandate | undefined;
  /** Whether a mandate this agent held has been withdrawn. Without a digest: the present one. */
  revoked(digest?: string): boolean;
  /** Mark the agent's own mandate as withdrawn. */
  revoke(): void;
  conversation(id: Iri): ConversationState | undefined;
  domain(): Record<string, unknown>;
  get(key: string): unknown;
  set(key: string, value: ShownMandate | Withdrawn | string, owner?: Iri): void;
  /** Whether the caller is inside a turn, and so cannot wait for another. */
  inTurn(): boolean;
  exclusive<T>(turn: () => Promise<T>): Promise<T>;
}

export class MandateStatusGate {
  private readonly answers: MandateStatusAnswers;
  /** Read in this turn, by action or message. A resumed action is a new turn. */
  private readonly statuses = new Map<string, Status>();
  /** Mandates whose status a message has just failed on, by the mandate as shown. */
  private readonly failed = new Map<string, MandateStatusFailure>();
  /** Withdrawals that are verified and wait for their turn. */
  private readonly withdrawing = new Set<string>();
  /** When this turn began: the message arrived, or what was held resumed. */
  private startedAt = "";

  constructor(
    private readonly host: MandateStatusHost,
    options: MandateStatusOptions,
  ) {
    this.answers = new MandateStatusAnswers({
      ...options,
      trust: host.trust,
      limits: host.limits,
      now: () => host.now(),
      verifier: host.actor,
      record: (record) => host.record(record),
      withdrawn: {
        has: (digest) => this.isWithdrawn(digest),
        full: (mandate) => this.isFull(mandate),
        add: (digest, mandate) => this.remember(digest, mandate),
      },
    });
  }

  beginTurn(): void {
    this.statuses.clear();
    this.failed.clear();
    this.startedAt = this.host.now();
  }

  /** What a turn read is not used after it. */
  endTurn(): void {
    this.statuses.clear();
  }

  // ------------------------------------------------------------- mandates that peers showed

  /** For a receiver: an answer made since the message arrived. One message asks once. */
  async checkShown(shown: ShownMandate) {
    const { mandate = "" } = shown;
    const known = this.failed.get(mandate);
    if (known) return known;
    const status = await this.answers.check(shown, this.startedAt);
    if (status.ok) return undefined;
    // This one depends on who shows the mandate, so it is no answer about the mandate itself.
    if (status.reason !== "representation-invalid") this.failed.set(mandate, status.reason);
    return status.reason;
  }

  /** For a message with no lasting effect: what the last saved answer says (AU-7a). */
  recall(shown: ShownMandate) {
    return this.answers.recall(shown);
  }

  /** Keep an accepted mandate, so that each later action under it is checked again. */
  keep(conversation: Iri, shown: ShownMandate): void {
    this.host.set(
      `${PEER_MANDATE}${conversation}`,
      { ...shown, kids: [...shown.kids] },
      conversation,
    );
  }

  kept(conversation: Iri): ShownMandate | undefined {
    return this.host.get(`${PEER_MANDATE}${conversation}`) as ShownMandate | undefined;
  }

  // ------------------------------------------------------------------ the agent's own gate

  readAction(intent: ActionIntent, conversation: Iri): Promise<void> {
    return this.read(actionDigest(intent), conversation);
  }

  /**
   * Fetch, for one action about to be decided, the status of the agent's own mandate and of
   * the mandate the other party showed in the conversation where the action is taken.
   */
  async read(action: string, conversation: Iri, mandates = this.neededIn(conversation)) {
    this.statuses.delete(action);
    const since = this.host.now();
    this.statuses.set(action, await this.statusOf(mandates, this.ask(since)));
  }

  /** Asks about a mandate since then. The own one is asked about once, for all who need it. */
  private ask(since: string) {
    let own: Promise<MandateStatusResult> | undefined;
    return async ({ shown, own: isOwn }: Needed): Promise<MandateStatusResult> => {
      if (!shown) return { ok: false, reason: "lookup-failed" };
      if (!isOwn) return this.answers.check(shown, since);
      own ??= this.answers.check(shown, since, true);
      return own;
    };
  }

  private async statusOf(
    mandates: readonly Needed[],
    ask: (needed: Needed) => Promise<MandateStatusResult>,
  ): Promise<Status> {
    const inForce: { digest: string; party: Iri }[] = [];
    let validUntil = "";
    for (const needed of mandates) {
      const { party } = needed;
      const status = await ask(needed);
      if (!status.ok) return { refusal: { reason: status.reason, party } };
      inForce.push({ digest: status.mandate, party });
      if (!validUntil || instantBefore(status.validUntil, validUntil))
        validUntil = status.validUntil;
    }
    return { validUntil, mandates: inForce };
  }

  /** The own mandate alone, for an act that no conversation of this agent is about. */
  readOwn(action: string): Promise<void> {
    return this.read(action, action, [this.ownNeeded()]);
  }

  /** Ending access that this agent gave needs no mandate in force (CORE-E-11). */
  notNeeded(intent: ActionIntent): void {
    this.statuses.set(actionDigest(intent), "not-needed");
  }

  has(action: string): boolean {
    return this.statuses.has(action);
  }

  /** The known end of this turn's status, so a record wait cannot outlast it. */
  validUntil(action: string): string | undefined {
    const status = this.statuses.get(action);
    return status && typeof status === "object" && "validUntil" in status
      ? status.validUntil
      : undefined;
  }

  /** Why the action must not go ahead now. Never waits, so it can be the last thing asked. */
  refusal(action: string): MandateStatusRefusal | undefined {
    return this.refusalOf(this.statuses.get(action));
  }

  private refusalOf(status: Status | undefined): MandateStatusRefusal | undefined {
    if (status === "not-needed") return undefined;
    const { party } = this.host;
    const own = this.host.own();
    if (this.host.revoked() || (own && this.withdrawing.has(own.digest)))
      return { reason: "mandate-withdrawn", party };
    if (status && "refusal" in status) return status.refusal;
    if (!status || !instantBefore(this.host.now(), status.validUntil))
      return { reason: "lookup-failed", party };
    const withdrawn = status.mandates.find(({ digest }) => this.isWithdrawn(digest));
    return withdrawn && { reason: "mandate-withdrawn", party: withdrawn.party };
  }

  private ownNeeded(): Needed {
    return { party: this.host.party, shown: this.host.own(), own: true };
  }

  private neededIn(id: Iri): Needed[] {
    const peer = this.kept(id);
    const conversation = this.host.conversation(id);
    const party = peer?.party ?? conversation?.peer.party;
    // Before the peer has proposed, asked for, agreed to or delivered anything there is no
    // mandate of theirs to check. After that, one that was not kept cannot be shown to be in
    // force, whichever version of the profile was in use when they did.
    // Anybody may make a public request. One that named no principal relies on no mandate.
    const relied = conversation?.history.some(
      ({ direction, kind, id }) =>
        direction === "in" &&
        LASTING_KINDS.has(kind) &&
        !(kind === "invoke" && conversation.requests?.[id]?.named === false),
    );
    return [
      this.ownNeeded(),
      ...(party && (peer || relied) ? [{ party, shown: peer, own: false }] : []),
    ];
  }

  /** Whether a later try can read the status: not when the peer's mandate was not kept. */
  canAskLater(conversation: Iri): boolean {
    return this.neededIn(conversation).every(({ shown, own }) => shown || own);
  }

  // ------------------------------------------------------------- messages handed over again

  /**
   * One fresh read for each conversation whose messages of an earlier turn are about to be
   * handed over again. All are asked for together, so a place that is slow or fails holds back
   * its own messages only. An answer that expired while others were awaited is asked for again.
   */
  async readEntries(entries: readonly OutboxEntry[]): Promise<void> {
    const actions = new Map<Iri, string[]>();
    for (const entry of entries)
      if (entry.intent || LASTING_KINDS.has(entry.kind))
        actions.set(entry.conversation, [
          ...(actions.get(entry.conversation) ?? []),
          statusKey(entry),
        ]);
    let conversations = [...actions.keys()];
    for (let round = 0; conversations.length && round < MAX_ROUNDS; round++) {
      const ask = this.ask(this.host.now());
      const read = await Promise.all(
        conversations.map(async (id) => {
          const status = await this.statusOf(this.neededIn(id), ask);
          for (const action of actions.get(id) ?? []) this.statuses.set(action, status);
          return { id, status };
        }),
      );
      const now = this.host.now();
      conversations = read
        .filter(
          ({ status }) =>
            typeof status === "object" &&
            "validUntil" in status &&
            !instantBefore(now, status.validUntil),
        )
        .map(({ id }) => id);
    }
  }

  entryRefusal(entry: OutboxEntry): MandateStatusRefusal | undefined {
    return entry.intent || LASTING_KINDS.has(entry.kind)
      ? this.refusal(statusKey(entry))
      : undefined;
  }

  /** Keep what was read for a message while a provider is called outside the turn. */
  beginSending(entry: OutboxEntry) {
    const key = statusKey(entry);
    let status = this.statuses.get(key);
    return {
      /** Each attempt owns its answer, including its end time, until settlement. */
      check: <T>(check: (refusal: MandateStatusRefusal | undefined) => T): T => {
        const previous = this.statuses.get(key);
        if (status) this.statuses.set(key, status);
        else this.statuses.delete(key);
        try {
          return check(
            entry.intent || LASTING_KINDS.has(entry.kind) ? this.refusalOf(status) : undefined,
          );
        } finally {
          if (previous) this.statuses.set(key, previous);
          else this.statuses.delete(key);
        }
      },
      close: () => {
        status = undefined;
      },
    };
  }

  // ----------------------------------------------------------------- stops and withdrawals

  /**
   * Take a turn for something the principal asked for. A turn that is waiting for a status, or
   * would ask for one, first gets no answer, so nobody can delay the principal by not replying.
   */
  async ahead<T>(applies: Promise<boolean>, turn: () => Promise<T>): Promise<T> {
    let settled = false;
    let allow = () => {};
    const asked = applies.then(
      (yes) => {
        if (yes && !settled) allow = this.answers.interrupt();
      },
      () => {},
    );
    try {
      return await this.host.exclusive(async () => {
        await asked;
        allow();
        return turn();
      });
    } finally {
      settled = true;
      allow();
    }
  }

  /**
   * Obey a withdrawal handed over directly, of the agent's own mandate or of one that a peer
   * showed, as soon as its signature is verified. An action that has not left yet does not
   * leave, although the withdrawal is recorded only after the running turn. One about a mandate
   * that was never seen counts when that mandate comes with it, so that both can be verified.
   */
  async withdraw(jws: unknown, mandate: unknown, saved: () => void): Promise<boolean> {
    // What cannot be read is no withdrawal.
    const read = () => this.withdrawalIn(jws, mandate).catch(() => undefined);
    const take = (withdrawal: VerifiedWithdrawal | undefined): boolean => {
      if (!withdrawal) return false;
      this.answers.accept(withdrawal);
      this.withdrawing.delete(withdrawal.digest);
      saved();
      return true;
    };
    if (this.host.inTurn()) return take(await read());
    const early = read();
    const applies = early.then((withdrawal) => {
      if (withdrawal) this.withdrawing.add(withdrawal.digest);
      // Only the agent's own principal may cut short what the agent is waiting for.
      return withdrawal !== undefined && withdrawal.digest === this.host.own()?.digest;
    });
    return this.ahead(applies, async () => take((await early) ?? (await read())));
  }

  /** The verified withdrawal, when it is about a mandate that is known here or given with it. */
  private async withdrawalIn(
    jws: unknown,
    given: unknown,
  ): Promise<VerifiedWithdrawal | undefined> {
    const about = this.payload(jws)?.mandate;
    if (typeof jws !== "string" || typeof about !== "string") return undefined;
    for (const { digest, ...shown } of this.known(given)) {
      if (digest !== about) continue;
      const withdrawal = await this.answers.withdrawal(shown, jws);
      if (withdrawal) return withdrawal;
    }
    return undefined;
  }

  private known(given: unknown): KnownMandate[] {
    const own = this.host.own();
    const claimed = this.payload(given) as OwnerMandate | undefined;
    const shown = new Map<string, ShownMandate>();
    if (typeof given === "string" && claimed)
      shown.set(given, {
        mandate: given,
        party: claimed.issuer,
        actor: claimed.subject,
        kids: claimed.actorKid ? [claimed.actorKid] : [],
      });
    for (const key of Object.keys(this.host.domain())) {
      const kept = key.startsWith(PEER_MANDATE) && (this.host.get(key) as ShownMandate);
      if (kept && kept.mandate && !shown.has(kept.mandate)) shown.set(kept.mandate, kept);
    }
    return [
      ...(own ? [own] : []),
      ...[...shown.values()].map((each) => ({
        ...each,
        digest: digestOf(this.payload(each.mandate) ?? {}),
      })),
    ];
  }

  /** What a statement claims. It only says where to look: nothing is verified here. */
  private payload(jws: unknown): Readonly<Record<string, unknown>> | undefined {
    return typeof jws === "string" && jws.length <= this.host.limits.maxEnvelopeBytes
      ? decodeJws(jws).payload
      : undefined;
  }

  /** The host withdraws the own mandate without a signed answer. */
  revokeOwn<T>(turn: () => Promise<T>): Promise<T> {
    const digest = this.host.own()?.digest;
    if (digest) this.withdrawing.add(digest);
    return this.ahead(Promise.resolve(true), turn).finally(() => {
      if (digest) this.withdrawing.delete(digest);
    });
  }

  private isWithdrawn(digest: string): boolean {
    return this.withdrawing.has(digest) || this.host.revoked(digest) || this.wasWithdrawn(digest);
  }

  /** Whether a withdrawal was recorded here before the mandate became the agent's own. */
  wasWithdrawn(digest: string): boolean {
    return this.host.get(`${WITHDRAWN_MANDATE}${digest}`) !== undefined;
  }

  private isFull(mandate: OwnerMandate): boolean {
    const until = this.host.get(`${WITHDRAWN_FULL}${grantedTo(mandate)}`);
    return typeof until === "string" && instantBefore(this.host.now(), until);
  }

  /**
   * A withdrawn mandate stays withdrawn, across restarts, for as long as it could be shown.
   * Past the bound none is forgotten: until the last of them ends, no mandate from that
   * principal for that agent counts as in force. Those for this agent have no bound, because
   * only its own principal can sign them and they must not stop the mandate it acts under.
   */
  private remember(digest: string, mandate: OwnerMandate): void {
    if (this.host.own()?.digest === digest) {
      this.host.revoke();
      return;
    }
    const at = this.host.now();
    const domain = this.host.domain();
    const agent = grantedTo(mandate);
    let kept = 0;
    for (const [key, value] of Object.entries(domain)) {
      if (key.startsWith(WITHDRAWN_MANDATE)) {
        const withdrawn = value as Withdrawn;
        if (!instantBefore(at, withdrawn.validUntil)) delete domain[key];
        else if (withdrawn.for === agent) kept++;
      } else if (key.startsWith(WITHDRAWN_FULL) && !instantBefore(at, String(value)))
        delete domain[key];
    }
    if (this.wasWithdrawn(digest)) return;
    const { party: issuer, actor: subject } = this.host;
    if (kept < MAX_WITHDRAWN || agent === grantedTo({ issuer, subject })) {
      this.host.set(`${WITHDRAWN_MANDATE}${digest}`, {
        for: agent,
        validUntil: mandate.validUntil,
      });
      return;
    }
    const full = `${WITHDRAWN_FULL}${agent}`;
    const until = domain[full];
    if (typeof until !== "string" || instantBefore(until, mandate.validUntil))
      this.host.set(full, mandate.validUntil);
  }
}

/** Who gave a mandate to which agent, as one key. */
const grantedTo = ({ issuer, subject }: Pick<OwnerMandate, "issuer" | "subject">): string =>
  JSON.stringify([issuer, subject]);

/** What a status is read for: the action a message carries out, or the message itself. */
const statusKey = (entry: Pick<OutboxEntry, "id" | "intent">): string =>
  entry.intent ? actionDigest(entry.intent) : entry.id;
