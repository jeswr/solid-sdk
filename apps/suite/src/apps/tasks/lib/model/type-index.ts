// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// Ported from Pod Manager's type-index(-write) typed registration/bootstrap pattern.
import type { OwnerOnlySweep } from "@jeswr/pod-access";
import { canonicalize, termsEqual } from "@jeswr/suite-vocab";
import { DatasetWrapper } from "@rdfjs/wrapper";
import { ModelError } from "./errors";
import { type RdfIO, type Resource, readEach } from "./io";
import { DataFactory, documentUrl, Node, NS, node, Store } from "./rdf";
/**
 * Establish or verify effective owner-only ACL/ACP access, including inherited
 * policy. Return true only when access is confirmed; unsupported or unreadable
 * policy must fail closed. The callback uses the caller's scoped access client.
 * Bootstrap also verifies Preferences before persisting/linking its private pointer.
 */
export type PrivateIndexAccess = (
  url: string,
  owner: string,
  /** Reads shared by one observation's checks; one that guards a write never shares with another. */
  sweep?: OwnerOnlySweep,
) => Promise<boolean>;

export interface Registration {
  forClass: string;
  location: string;
  kind: "instance" | "instanceContainer";
}
export class Index extends DatasetWrapper {
  *locations(forClass: string): Iterable<Registration> {
    for (const { subject, object } of this.match(
      undefined,
      this.factory.namedNode(`${NS.SOLID}forClass`),
    )) {
      if (object.termType !== "NamedNode" || !termsEqual(object.value, forClass)) continue;
      const reg = new Node(subject, this, this.factory);
      const typed = reg.types.has(`${NS.SOLID}TypeRegistration`);
      for (const kind of ["instance", "instanceContainer"] as const) {
        for (const target of reg.nodes(`${NS.SOLID}${kind}`)) {
          if (target.termType !== "NamedNode") continue;
          const location = target.value;
          // solid-ui 5.1.0 login.ts:247-253 writes only forClass and the tracker subject.
          if (
            typed ||
            (forClass === `${NS.WF}Tracker` && kind === "instance" && location.endsWith("#this"))
          )
            yield { forClass, kind, location };
        }
      }
    }
  }
  registers(desired: Registration): boolean {
    return [...this.locations(desired.forClass)].some(
      (reg) => reg.kind === desired.kind && reg.location === desired.location,
    );
  }
}
export class TypeIndex {
  constructor(
    private readonly io: RdfIO,
    private readonly storage: string,
    private readonly webId: string,
    private readonly ensurePrivateAccess?: PrivateIndexAccess,
  ) {}
  /** `reading` is the caller's own read of the profile, when it needs that document too. */
  async locations(forClass: string, reading?: Promise<Resource>): Promise<Registration[]> {
    const profile = await (reading ?? this.io.read(documentUrl(this.webId)));
    const anchor = node(this.webId, profile.dataset);
    const preferencesUrl = anchor.iri(`${NS.PIM}preferencesFile`);
    const preferences = preferencesUrl ? await this.io.optional(preferencesUrl) : undefined;
    const urls = [
      preferences && node(this.webId, preferences.dataset).iri(`${NS.SOLID}privateTypeIndex`),
      anchor.iri(`${NS.SOLID}privateTypeIndex`),
      anchor.iri(`${NS.SOLID}publicTypeIndex`),
    ].filter((url) => url !== undefined);
    const result: Registration[] = [];
    for (const read of await readEach(new Set(urls), (url) => this.io.optional(url))) {
      if (read.status === "rejected") throw read.reason;
      const resource = read.value;
      if (!resource) continue;
      result.push(...new Index(resource.dataset, DataFactory).locations(forClass));
    }
    return result;
  }
  private async privateIndex(): Promise<Resource> {
    if (!this.ensurePrivateAccess)
      throw new TypeError("A private Type Index ACL/ACP access verifier is required.");
    const profile = await this.io.read(documentUrl(this.webId));
    const anchor = node(this.webId, profile.dataset);
    const settings = new URL("settings/", this.storage).href;
    const preferencesLink = anchor.iri(`${NS.PIM}preferencesFile`);
    const preferencesUrl = preferencesLink ?? new URL("prefs.ttl", settings).href;
    const legacy = anchor.iri(`${NS.SOLID}privateTypeIndex`);
    // Inspect unlinked default preferences before creating anything, but retain
    // legacy profile indexes when no Preferences Document was advertised.
    let preferences =
      preferencesLink || !legacy ? await this.io.optional(preferencesUrl) : undefined;
    const existing =
      (preferences && node(this.webId, preferences.dataset).iri(`${NS.SOLID}privateTypeIndex`)) ??
      legacy;
    if (existing) {
      const checking = this.ensurePrivateAccess(existing, this.webId);
      // A document that cannot be read is reported first.
      checking.catch(() => {});
      const resource = await this.io.read(existing);
      if ((await checking) !== true) throw new ModelError(403, resource.url);
      if (!preferencesLink && preferences) {
        if ((await this.ensurePrivateAccess(preferences.url, this.webId)) !== true)
          throw new ModelError(403, preferences.url);
        anchor.setIri(`${NS.PIM}preferencesFile`, preferences.url);
        await this.io.write(profile.url, profile.dataset, { etag: profile.etag });
      }
      return this.io.read(resource.url);
    }
    const url = new URL("privateTypeIndex.ttl", settings).href;
    await this.io.folder(settings);
    const dataset = new Store();
    const value = node(url, dataset);
    value.types.add(`${NS.SOLID}TypeIndex`);
    value.types.add(`${NS.SOLID}UnlistedDocument`);
    try {
      await this.io.write(url, dataset, { create: true });
    } catch (error) {
      if (!(error instanceof ModelError && error.status === 412)) throw error;
    }
    const resource = await this.io.read(url);
    if ((await this.ensurePrivateAccess(resource.url, this.webId)) !== true)
      throw new ModelError(403, resource.url);
    // Protect preferences before it contains the private pointer. A failed read
    // is never treated as absence, and races are reconciled by register's loop.
    if (!preferences)
      preferences = await this.io.write(preferencesUrl, new Store(), { create: true });
    if ((await this.ensurePrivateAccess(preferences.url, this.webId)) !== true)
      throw new ModelError(403, preferences.url);
    // Access-control writes may advance the document validator.
    preferences = await this.io.read(preferences.url);
    const concurrentIndex = node(this.webId, preferences.dataset).iri(
      `${NS.SOLID}privateTypeIndex`,
    );
    if (concurrentIndex && concurrentIndex !== resource.url)
      throw new ModelError(412, preferences.url, preferences.etag);
    node(this.webId, preferences.dataset).setIri(`${NS.SOLID}privateTypeIndex`, resource.url);
    await this.io.write(preferences.url, preferences.dataset, { etag: preferences.etag });
    if (!preferencesLink) {
      anchor.setIri(`${NS.PIM}preferencesFile`, preferences.url);
      await this.io.write(profile.url, profile.dataset, { etag: profile.etag });
    }
    return this.io.read(resource.url);
  }
  /**
   * Whether every registration is already in the owner-only private index the profile leads to,
   * using reads alone. An index that exists but is not private is refused, as `register` does;
   * false means there is something to write, which is `register`'s job.
   */
  async registered(
    registrations: readonly Registration[],
    sweep?: OwnerOnlySweep,
  ): Promise<boolean> {
    if (!this.ensurePrivateAccess)
      throw new TypeError("A private Type Index ACL/ACP access verifier is required.");
    const profile = await this.io.read(documentUrl(this.webId));
    const anchor = node(this.webId, profile.dataset);
    const preferencesUrl = anchor.iri(`${NS.PIM}preferencesFile`);
    const legacy = anchor.iri(`${NS.SOLID}privateTypeIndex`);
    // Nothing advertised: default Preferences may exist unlinked, and linking them is a write.
    if (!preferencesUrl && !legacy) return false;
    const preferences = preferencesUrl ? await this.io.optional(preferencesUrl) : undefined;
    const url =
      (preferences && node(this.webId, preferences.dataset).iri(`${NS.SOLID}privateTypeIndex`)) ??
      legacy;
    if (!url) return false;
    const resource = await this.io.read(url);
    if ((await this.ensurePrivateAccess(resource.url, this.webId, sweep)) !== true)
      throw new ModelError(403, resource.url);
    const index = new Index(resource.dataset, DataFactory);
    return registrations.every((desired) => index.registers(desired));
  }
  /** Idempotent by (class, predicate, location). Re-read and merge on bounded 412 conflicts. */
  async register(
    registrations: readonly Registration[],
    members: readonly { tracker: string; url: string; remove?: boolean }[] = [],
  ): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      try {
        const resource = await this.privateIndex();
        const index = new Index(resource.dataset, DataFactory);
        let changed = false;
        for (const desired of registrations) {
          if (index.registers(desired)) continue;
          // Full encoded tuple avoids hash collisions while leaving foreign subjects untouched.
          const id = `${resource.url}#tasks-${encodeURIComponent(`${desired.forClass}|${desired.kind}|${desired.location}`)}`;
          const reg = node(id, resource.dataset);
          reg.types.add(`${NS.SOLID}TypeRegistration`);
          reg.setIri(`${NS.SOLID}forClass`, canonicalize(desired.forClass));
          reg.setIri(`${NS.SOLID}${desired.kind}`, desired.location);
          changed = true;
        }
        for (const member of members) {
          const links = node(member.tracker, resource.dataset).iris(`${NS.RDFS}seeAlso`);
          if (member.remove) changed = links.delete(member.url) || changed;
          else if (!links.has(member.url)) {
            links.add(member.url);
            changed = true;
          }
        }
        if (changed) await this.io.write(resource.url, resource.dataset, { etag: resource.etag });
        return;
      } catch (error) {
        if (!(error instanceof ModelError && error.status === 412 && attempt < 2)) throw error;
      }
    }
  }
}
