// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import {
  type Account,
  accountAccess,
  accountBinding,
  foldBindingControls,
  latestBindingControls,
} from "@jeswr/agent-model";
import { type AgentClient, createAgentClient, isLoaded, type Row, type Unreadable } from "./client";
import type { ProfileSession } from "./profile";
import {
  type DisplayControl,
  type Heartbeat,
  loadedRecords,
  readAccounts,
  readControl,
} from "./readers";
import { createAgentSigner } from "./sign";
import { createAgentVerifier } from "./verify";

// Descriptor selection lives in the SDK so every consumer applies the same precedence.
export {
  accountBinding,
  accountDescriptor,
  accountDescriptorConflict,
} from "@jeswr/agent-model";

const PROVIDER_NAMES: Record<string, string> = {
  google: "Google",
  google_workspace: "Google Workspace",
  gmail: "Gmail",
  microsoft: "Microsoft",
  "graph-mail": "Microsoft Mail",
  "graph-teams": "Microsoft Teams",
  microsoft_teams: "Microsoft Teams",
  email: "Email",
  matrix: "Matrix",
  matrix_bot: "Matrix bot",
  matrix_bridge: "Matrix bridge",
  phone_messages: "Messages",
  github_notifications: "GitHub",
  atproto: "Bluesky",
  email_proxy: "Email notifications",
};
/** The owner-facing name of a provider or channel; unknown identifiers are humanised, never echoed raw. */
export function providerName(value: string) {
  return (
    (Object.hasOwn(PROVIDER_NAMES, value) ? PROVIDER_NAMES[value] : undefined) ??
    (/^[a-z][a-z0-9_-]*$/i.test(value)
      ? value.replaceAll(/[_-]/g, " ").replace(/^./, (c) => c.toUpperCase())
      : "Other")
  );
}
/** One distinct label per provider, in order: a later provider sharing a name gets a number. */
export function providerTabLabels(providers: readonly string[]) {
  const seen = new Map<string, number>();
  return new Map(
    [...new Set(providers)].map((provider) => {
      const name = providerName(provider);
      const count = (seen.get(name) ?? 0) + 1;
      seen.set(name, count);
      return [provider, count === 1 ? name : `${name} (${count})`] as const;
    }),
  );
}

/** Only a plain profile name is placed in a command; secret-store references never leave the model. */
export function accountLoginCommand(account: Pick<Account, "id" | "channel" | "credentialRef">) {
  const plain = account.credentialRef?.replace(/^profile:/, "");
  const slug = new URL(account.id).pathname.split("/").pop() as string;
  const profile =
    plain && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(plain)
      ? plain
      : `${account.channel.replace(/[^A-Za-z0-9_-]/g, "-")}-${slug
          .replace(/\.(?:ttl|trig)$/, "")
          .replace(/[^A-Za-z0-9._-]/g, "-")}`;
  return `awp login ${profile}`;
}

type AccountControl = DisplayControl;
const SWITCHES = ["read", "triage", "draft", "send"] as const;

/** The owner's verified settings for one account, whatever their dates: the fold decides those. */
function accountControls(
  account: Pick<Account, "id">,
  controls: readonly AccountControl[],
  owner: string,
) {
  return controls.filter(
    (control) =>
      control.verification === "verified" &&
      control.attributedTo === owner &&
      control.kind === "SetBindingState" &&
      control.target === account.id,
  );
}
/**
 * The account's settings now, by the same rules the agent applies: a disconnect or a switched-off
 * action stands until a later change allows it again; a change that allows something counts only
 * while it is current.
 */
export function overlayAccountControls(
  account: Account,
  controls: readonly AccountControl[],
  owner: string,
  now: number,
): Account {
  return foldBindingControls(
    account,
    accountControls(account, controls, owner).map((control) => ({
      ...control,
      type: "control-statement" as const,
    })),
    now,
  );
}

/** Something the owner allowed that turns off by itself, and the change that keeps it on. */
export interface SettingsLapse {
  readonly at: number;
  readonly patch: AccountPatch;
}
/** An account as shown: the owner's settings now, and when a permission in them next runs out. */
export type AccountView = Account & { readonly lapse?: SettingsLapse };

/** A permission counts for a year. Find when the next one that matters runs out. */
export function settingsLapse(
  account: Account,
  controls: readonly AccountControl[],
  owner: string,
  now: number,
): SettingsLapse | undefined {
  const relevant = accountControls(account, controls, owner);
  const allowed = (at: number) => {
    const access = accountAccess(
      account,
      relevant.map((control) => ({ ...control, type: "control-statement" as const })),
      at,
    );
    return SWITCHES.filter((name) => access[name]);
  };
  const current = allowed(now);
  const dates = relevant.map((control) => Date.parse(control.expires)).filter((at) => at > now);
  const at = dates
    .toSorted((a, b) => a - b)
    .find((date) => current.some((name) => !allowed(date).includes(name)));
  if (at === undefined) return undefined;
  const view = (time: number) => overlayAccountControls(account, controls, owner, time);
  const [today, then] = [view(now), view(at)];
  // "none" in the account record is a setup observation, not a disconnect.
  const disconnects =
    then.bindingState !== today.bindingState &&
    (then.bindingState === "disabled" ||
      (then.bindingState === "none" && account.bindingState !== "none"));
  const lost = SWITCHES.filter((name) => today.restrictions[name] && !then.restrictions[name]);
  return {
    at,
    patch: {
      ...(disconnects ? { bindingState: "connected" as const } : {}),
      ...(lost.length > 0
        ? { restrictions: Object.fromEntries(lost.map((name) => [name, true])) }
        : {}),
    },
  };
}

/**
 * Whether the agent's computer has said, in its last check-in, that it read the newest change to
 * this account. Undefined when the owner has signed no change.
 */
export function settingsReceived(
  account: Pick<Account, "id">,
  controls: readonly AccountControl[],
  heartbeat: Heartbeat | undefined,
  owner: string,
): boolean | undefined {
  const [latest] = latestBindingControls(accountControls(account, controls, owner));
  return latest && (heartbeat?.applied.includes(latest.id) ?? false);
}

export async function readAccountSettings(
  client: AgentClient,
  session: ProfileSession,
  now = Date.now(),
): Promise<Row<AccountView>[]> {
  const [accounts, controls] = await Promise.all([
    readAccounts(client),
    readControl(
      client,
      createAgentVerifier(session, () => new Date(now)),
    ),
  ]);
  // A missed disconnect would show as connected, so a partial listing is not shown at all.
  if (!controls.complete) throw new Error("There are too many agent controls to check.");
  return [
    ...accounts.map((row) => {
      if (!isLoaded(row)) return row;
      const applied = [row.record, loadedRecords(controls), session.webId, now] as const;
      const lapse = settingsLapse(...applied);
      return {
        ...row,
        record: { ...overlayAccountControls(...applied), ...(lapse ? { lapse } : {}) },
      };
    }),
    ...controls.filter((row): row is Unreadable => !isLoaded(row)),
  ];
}

export type AccountSettings = Pick<Account, "restrictions" | "bindingState">;
export interface AccountPatch {
  restrictions?: Partial<Account["restrictions"]>;
  bindingState?: Account["bindingState"];
}
/** The latest change to the account is dated in this device's future, so nothing can follow it yet. */
export class ClockAheadError extends Error {
  constructor(
    /** The date (epoch ms) on the change that nothing here can follow. */
    readonly until: number,
  ) {
    super(
      "This account was last changed on a device whose clock is ahead of this one. Check the time on your devices, then try again.",
    );
    this.name = "ClockAheadError";
  }
}
export interface PersistOptions {
  /**
   * Take away the owner's changes to this account that are dated in this device's future, after
   * signing again, with today's date, everything they keep off that `patch` doesn't turn on.
   */
  readonly replaceAhead?: boolean;
}
/** Read through HTTP caches, including the listing and the owner's verification keys. */
export async function persistAccountPatch(
  client: AgentClient,
  session: ProfileSession,
  id: string,
  patch: AccountPatch,
  now = () => new Date(),
  { replaceAhead = false }: PersistOptions = {},
): Promise<AccountSettings> {
  const freshIo: ProfileSession["fetch"] = (input, init) =>
    session.fetch(input, { ...init, cache: "no-store" });
  const fresh = createAgentClient({
    fetch: freshIo,
    storage: client.workspace,
    workspace: client.workspace,
  });
  const verifiedSession = { ...session, fetch: freshIo };
  const read = async () => {
    const [row, controls] = await Promise.all([
      fresh.read(id, "account"),
      readControl(fresh, createAgentVerifier(verifiedSession, now)),
    ]);
    if (!controls.complete || controls.some((c) => !isLoaded(c)))
      throw new Error("Couldn't check the latest settings.");
    const relevant = accountControls(row.record, loadedRecords(controls), session.webId);
    return {
      settings: overlayAccountControls(row.record, relevant, session.webId, now().getTime()),
      controls: relevant,
      etags: new Map(controls.filter(isLoaded).map((c) => [c.record.id, c.etag])),
    };
  };
  const signer = createAgentSigner(verifiedSession, fresh, now);
  const sign = (settings: Account, change: AccountPatch, after: number) =>
    signer.signControl(
      "SetBindingState",
      {
        target: id,
        binding: accountBinding(settings),
        // A restriction toggle cannot reconnect an account, even if a disconnect races the signature.
        ...(change.bindingState ? { bindingState: change.bindingState } : {}),
        ...(change.restrictions ? { restrictions: change.restrictions } : {}),
      },
      after,
    );
  let before = await read();
  // Changes apply in signing order, so this one must be later than every one already stored,
  // even one from a device whose clock is ahead.
  const newest = (controls: readonly AccountControl[]) =>
    Math.max(...controls.map((control) => Date.parse(control.createdAt)));
  const permits =
    patch.bindingState === "connected" || Object.values(patch.restrictions ?? {}).includes(true);
  const isAhead = (control: AccountControl) => Date.parse(control.createdAt) > now().getTime();
  const ahead = before.controls.filter(isAhead);
  if (permits && ahead.length > 0) {
    if (!replaceAhead) throw new ClockAheadError(newest(ahead));
    // What stays off is stored first, so a failure part-way can't turn anything else on.
    const kept = applyPatch(before.settings, patch);
    const off = SWITCHES.filter((name) => !kept.restrictions[name]);
    const disconnected = kept.bindingState === "disabled" || kept.bindingState === "none";
    if (disconnected || off.length > 0)
      await sign(
        before.settings,
        {
          ...(disconnected ? { bindingState: kept.bindingState } : {}),
          ...(off.length > 0
            ? { restrictions: Object.fromEntries(off.map((name) => [name, false])) }
            : {}),
        },
        newest(before.controls.filter((control) => !ahead.includes(control))),
      );
    for (const control of ahead)
      await fresh.remove(control.id, before.etags.get(control.id) ?? null);
    before = await read();
  }
  await sign(before.settings, patch, newest(before.controls));
  const after = await read();
  return applyPatch(after.settings, {});
}

function applyPatch(value: AccountSettings, patch: AccountPatch): AccountSettings {
  return {
    bindingState: patch.bindingState ?? value.bindingState,
    restrictions: { ...value.restrictions, ...patch.restrictions },
  };
}

/** Serial writes and field-scoped patches prevent a failed toggle resurrecting another failed edit. */
export class AccountSettingsQueue {
  private pending: AccountPatch[] = [];
  private tail: Promise<unknown> = Promise.resolve();
  private baseline: AccountSettings;
  constructor(
    baseline: AccountSettings,
    private readonly persist: (
      patch: AccountPatch,
      options?: PersistOptions,
    ) => Promise<AccountSettings> | Promise<void>,
    private readonly changed: () => void,
  ) {
    this.baseline = {
      bindingState: baseline.bindingState,
      restrictions: { ...baseline.restrictions },
    };
  }
  get value(): AccountSettings {
    return this.pending.reduce(applyPatch, this.baseline);
  }
  get busy(): boolean {
    return this.pending.length > 0;
  }
  reconcile(settings: AccountSettings): void {
    if (!this.busy)
      this.baseline = {
        bindingState: settings.bindingState,
        restrictions: { ...settings.restrictions },
      };
  }
  /** `renew` signs the patch even when it changes nothing, so that it counts for longer. */
  async change(
    patch: AccountPatch,
    { renew = false, ...options }: PersistOptions & { readonly renew?: boolean } = {},
  ): Promise<void> {
    const value = this.value;
    const next = applyPatch(value, patch);
    if (!renew && JSON.stringify(next) === JSON.stringify(value)) return;
    this.pending.push(patch);
    this.changed();
    const job = this.tail.then(async () => {
      try {
        const confirmed = applyPatch(this.baseline, patch);
        this.baseline = (await this.persist(patch, options)) ?? confirmed;
      } finally {
        this.pending = this.pending.filter((item) => item !== patch);
        this.changed();
      }
    });
    this.tail = job.catch(() => undefined);
    await job;
  }
}
