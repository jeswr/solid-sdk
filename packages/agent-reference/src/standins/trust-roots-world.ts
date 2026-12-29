// AUTHORED-BY Claude Opus 5.6 (sst-ans.338)
/**
 * The fictional parties of the trust-root recordings: a national root, the lenders' register it
 * delegates to, a sector body, North Bank with its agent, and Robin, whom Sam knows directly.
 */
import type { Iri } from "../core/types.js";
import type { SigningKey } from "../mechanisms/jws.js";
import { testKey } from "../reference/keys.js";
import type { AcceptedRoot, RootStoreData } from "../trust/roots/entry.js";
import type { RootQuestion } from "../trust/roots/question.js";
import { RootResolver, type RootSettings } from "../trust/roots/resolver.js";
import type { RootProfile } from "../trust/roots/settings.js";
import { type FictionalReply, FictionalTrustWeb } from "./trust-roots.js";

export const WEB = {
  sam: "https://sam.example/#me",
  root: "https://national-root.example/#root",
  register: "https://lenders.example/#register",
  body: "https://sector-body.example/#body",
  fourth: "https://fourth.example/#body",
  bank: "https://northbank.example/#bank",
  bankAgent: "https://agents.northbank.example/#agent",
  robin: "https://robin.example/#me",
  robinAgent: "https://robin.example/agent#agent",
} as const satisfies Record<string, Iri>;
export type WebName = keyof typeof WEB;

export const PURPOSE = "urn:purpose:mortgage-application";
export const CLAIM = "lender.registration";
export const APPLY = "urn:operation:submit-application";
export const START = "2026-12-28T09:00:00.000Z";

const DAY = 86_400_000;
export const later = (instant: string, seconds: number) =>
  new Date(Date.parse(instant) + seconds * 1000).toISOString();

export class TrustWorld {
  readonly web = new FictionalTrustWeb();
  at = START;
  settings: RootSettings;
  private constructor(
    private readonly keys: ReadonlyMap<string, SigningKey>,
    roots: readonly AcceptedRoot[],
  ) {
    this.settings = {
      store: { version: 1, principal: WEB.sam, roots },
      policy: { ownList: [], sourceAuthority: [] },
      continuity: [],
    };
  }

  /** Every party published, the root and the register answering, and one accepted root. */
  static async create(): Promise<TrustWorld> {
    const labels = [...Object.keys(WEB), "new", "other"];
    const keys = await Promise.all(
      labels.map(async (label) => [label, await testKey(`trust-roots ${label}`)] as const),
    );
    const world = new TrustWorld(new Map(keys), [acceptedRoot()]);
    const { web } = world;
    for (const name of ["root", "register", "body", "fourth", "bank", "robin"] as const)
      await web.publish(WEB[name], [{ key: world.key(name), for: "assertionMethod" }]);
    for (const name of ["bankAgent", "robinAgent"] as const)
      await web.publish(WEB[name], [{ key: world.key(name), for: "authentication" }]);
    await world.says("root", "register");
    await world.says("register", "bank");
    return world;
  }

  key(name: WebName | "new" | "other"): SigningKey {
    return this.keys.get(name) as SigningKey;
  }
  /** `issuer` answers a question about North Bank with a reply about `about`. */
  reply(issuer: WebName, about: WebName, more: Partial<FictionalReply> = {}): FictionalReply {
    return {
      issuer: WEB[issuer],
      by: this.key(issuer),
      about: WEB[about],
      keys: [this.key(about)],
      purposes: [PURPOSE],
      claimTypes: [CLAIM],
      signedAt: this.at,
      expiresAt: new Date(Date.parse(this.at) + DAY).toISOString(),
      ...more,
    };
  }
  says(issuer: WebName, about: WebName, more: Partial<FictionalReply> = {}): Promise<void> {
    return this.web.reply(WEB.bank, this.reply(issuer, about, more));
  }
  /** The principal's store, own list and record are replaced, never changed in place. */
  accept(...roots: readonly AcceptedRoot[]): void {
    this.settings = { ...this.settings, store: { ...this.settings.store, roots } };
  }
  set(settings: Partial<RootSettings>): void {
    this.settings = { ...this.settings, ...settings };
  }
  pass(seconds: number): void {
    this.at = later(this.at, seconds);
  }
  resolver(
    profile?: RootProfile,
    principal: Iri = WEB.sam,
    store?: RootStoreData,
    retained?: ConstructorParameters<typeof RootResolver>[1],
  ): RootResolver {
    return new RootResolver(
      {
        principal,
        settings: () => (store ? { ...this.settings, store } : this.settings),
        dereferencer: this.web,
        now: () => this.at,
        ...(profile && { profile }),
      },
      retained,
    );
  }
  ask(name: "bank" | "bankAgent" | "robin" | "robinAgent", more: Partial<RootQuestion> = {}) {
    const agent = name.endsWith("Agent");
    return {
      party: name.startsWith("bank") ? WEB.bank : WEB.robin,
      identifier: WEB[name],
      role: agent ? "actor" : "party",
      kid: this.key(name).kid,
      purpose: PURPOSE,
      claimTypes: [CLAIM],
      actions: [],
      ...more,
    } satisfies RootQuestion;
  }
}

export function acceptedRoot(more: Partial<AcceptedRoot> = {}): AcceptedRoot {
  return {
    root: WEB.root,
    kind: "root-authority",
    purposes: [PURPOSE],
    claimTypes: [CLAIM],
    actions: [APPLY],
    addedBy: WEB.sam,
    addedAt: "2026-12-01T09:00:00.000Z",
    expiresAt: "2027-12-01T09:00:00.000Z",
    approval: "urn:approval:national-root",
    ...more,
  };
}
export const robinRoot = (more: Partial<AcceptedRoot> = {}): AcceptedRoot =>
  acceptedRoot({
    root: WEB.robin,
    kind: "direct-party",
    approval: "urn:approval:robin",
    ...more,
  });
