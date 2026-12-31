// AUTHORED-BY Codex GPT-6
import { digestBytes, digestOf } from "../core/canonical.js";
import { DEFAULT_LIMITS } from "../core/limits.js";
import type { EvidenceItem } from "../core/types.js";
import { type AccessPointer, signAccessPointer } from "../mechanisms/access-pointer.js";
import { type SigningKey, verifyCompact } from "../mechanisms/jws.js";
import {
  type AccessRule,
  accessDocument,
  accessModes,
  hasAccessRule,
} from "../model/solid-storage.js";
import type { FictionalSolidStorage } from "./storage.js";

export const WITHDRAW_ACCESS = "urn:op:pod-access-withdraw";
export const POD_ACCESS_ADAPTER = "urn:scenario:pod-access";
export type WithdrawalReason = "principal" | "expiry" | "release-failed";
type RecordAccess = (event: { type: string; [key: string]: unknown }) => void;
type StoredItem = AccessPointer["item"] & { resource: string; digest: string };
export interface PodGrant {
  pointer: AccessPointer;
  fragment: string;
}
export interface PodGrantAttempt {
  grant: PodGrant;
  before: string;
  beforeEtag: string;
  after: string;
  actionDigest: string;
}

function receipt(response: Response): string {
  const value = response.headers.get("x-fictional-storage-receipt");
  if (!value) throw new Error("The pod did not provide a receipt");
  return value;
}

export class EvidencePod {
  private readonly items = new Map<string, StoredItem>();
  readonly folder: string;

  constructor(
    readonly storage: FictionalSolidStorage,
    readonly owner: string,
    readonly actor: string,
    private readonly key: SigningKey,
  ) {
    this.folder = `${storage.origin}/sam/evidence/`;
  }

  private ownerRules(resource: string): AccessRule[] {
    return [this.owner, this.actor].map((agent) => ({
      agent,
      resource,
      modes: ["Read", "Write", "Control"],
      defaults: resource === this.folder,
    }));
  }

  async setup(): Promise<void> {
    await this.storage.provision(`${this.storage.origin}/sam/`, this.owner, { container: true });
    await this.storage.provision(this.folder, this.owner, {
      container: true,
      rules: this.ownerRules(this.folder).filter((r) => r.agent === this.actor),
    });
  }

  stored(id: string): StoredItem | undefined {
    return this.items.get(id);
  }

  async store(
    item: AccessPointer["item"],
    bytes: string,
    record: RecordAccess,
    check?: () => void,
  ): Promise<void> {
    const resource = this.folder + encodeURIComponent(item.id.slice(item.id.lastIndexOf(":") + 1));
    const client = this.storage.client(this.actor, this.key);
    check?.();
    const put = await client(resource, {
      method: "PUT",
      headers: { "content-type": "application/jose", "if-none-match": "*" },
      body: bytes,
    });
    if (put.status !== 201) throw new Error("The statement could not be stored");
    const acl = await client(`${resource}.acl`, {
      method: "PUT",
      headers: { "content-type": "text/turtle", "if-none-match": "*" },
      body: await accessDocument(`${resource}.acl`, this.ownerRules(resource)),
    });
    if (acl.status !== 201) throw new Error("The statement could not get its own access document");
    const stored = { ...item, resource, digest: digestBytes(bytes) };
    this.items.set(item.id, stored);
    record({ type: "pod-store", ...stored, receipt: receipt(put) });
  }

  private async acl(resource: string, check?: () => void) {
    check?.();
    const response = await this.storage.client(this.actor, this.key)(`${resource}.acl`);
    const etag = response.headers.get("etag");
    if (!response.ok || !etag) throw new Error("The access document is unavailable");
    return { body: await response.text(), etag, response };
  }

  private async writeAcl(
    resource: string,
    etag: string,
    body: string,
    check?: () => void,
  ): Promise<Response> {
    check?.();
    return this.storage.client(this.actor, this.key)(`${resource}.acl`, {
      method: "PUT",
      headers: { "content-type": "text/turtle", "if-match": etag },
      body,
    });
  }

  async withdraw(
    grant: PodGrant,
    reason: WithdrawalReason,
    record: RecordAccess,
    attempt?: PodGrantAttempt,
    check?: () => void,
  ): Promise<void> {
    const { pointer: p, fragment } = grant;
    if (attempt && !attempt.beforeEtag) throw new Error("The original ACL validator is missing");
    const acl = await this.acl(p.resource, check);
    const url = `${p.resource}.acl`;
    let response = acl.response;
    const present = await hasAccessRule(acl.body, url, fragment);
    if (present || attempt?.beforeEtag === acl.etag) {
      // An unchanged validator still allows the original PUT to commit. Advance the
      // ACL revision even when the fragment is absent, so that PUT cannot commit later.
      const removed = !present
        ? acl.body
        : attempt && acl.body === attempt.after
          ? attempt.before
          : await accessDocument(url, [], acl.body, fragment);
      response = await this.writeAcl(p.resource, acl.etag, removed, check);
      if (!response.ok) throw new Error("Withdrawal could not be confirmed");
      const confirmed = await this.acl(p.resource, check);
      if (
        confirmed.etag === attempt?.beforeEtag ||
        (await hasAccessRule(confirmed.body, url, fragment))
      )
        throw new Error("Withdrawal could not be confirmed");
    }
    record({
      type: "access-withdrawn",
      reason,
      pointer: p.id,
      resource: p.resource,
      reader: p.reader,
      receipt: receipt(response),
    });
  }

  async grantAndRelease<T>(
    grants: readonly PodGrant[],
    actionDigest: string,
    record: RecordAccess,
    release: (pointers: ReadonlyMap<string, EvidenceItem>) => Promise<T>,
    journal?: {
      prepare: (attempt: PodGrantAttempt) => void;
      clear: (pointer: string) => void;
      check?: () => void;
    },
  ): Promise<T> {
    const check = journal?.check;
    const attempted: PodGrantAttempt[] = [];
    const records: Parameters<RecordAccess>[0][] = [];
    const pointers = new Map<string, EvidenceItem>();
    let applying = true;
    try {
      for (const grant of grants) {
        const { pointer: p, fragment } = grant;
        record({
          type: "access-grant-intended",
          fragment,
          resource: p.resource,
          reader: p.reader,
          validUntil: p.validUntil,
          actionDigest,
        });
        const url = `${p.resource}.acl`;
        const before = await this.acl(p.resource, check);
        const rule: AccessRule = {
          fragment,
          agent: p.reader.actor,
          modes: ["Read"],
          resource: p.resource,
          ...(p.policies ? { policies: p.policies } : {}),
        };
        const after = await accessDocument(url, [rule], before.body);
        const attempt = {
          grant,
          before: before.body,
          beforeEtag: before.etag,
          after,
          actionDigest,
        };
        journal?.prepare(attempt);
        attempted.push(attempt);
        const response = await this.writeAcl(p.resource, before.etag, after, check);
        if (response.status === 412) {
          attempted.pop();
          journal?.clear(p.id);
        }
        if (!response.ok) throw new Error("The access grant could not be written");
        const confirmed = await this.acl(p.resource, check);
        const modes = await accessModes(confirmed.body, url, p.resource, p.reader.actor, false);
        if (confirmed.body !== after || modes.size !== 1 || !modes.has("Read"))
          throw new Error("The access grant could not be confirmed");
        records.push({
          type: "access-granted",
          resource: p.resource,
          reader: p.reader,
          modes: p.modes,
          validFrom: p.validFrom,
          validUntil: p.validUntil,
          before: digestBytes(before.body),
          after: digestBytes(confirmed.body),
          receipt: receipt(response),
          pointer: p.id,
          actionDigest,
          agreement: p.agreement,
          termsDigest: p.terms.termsDigest,
          ...(p.policies ? { policies: p.policies } : {}),
        });
      }
      applying = false;
      for (const grant of grants) {
        const p = grant.pointer;
        const value = await signAccessPointer(this.key, p);
        pointers.set(p.item.id, { role: "grant", format: "jws-compact", value });
        const entry = records.find((entry) => entry.pointer === p.id);
        if (entry) entry.pointerDigest = digestBytes(value);
      }
      for (const entry of records) record(entry);
      return await release(pointers);
    } catch (error) {
      if (applying) record({ type: "access-grant-failed", actionDigest });
      let rollbackIncomplete = false;
      for (const attempt of attempted.reverse()) {
        const { grant } = attempt;
        try {
          await this.withdraw(grant, "release-failed", record, attempt, check);
          journal?.clear(grant.pointer.id);
        } catch {
          rollbackIncomplete = true;
          record({ type: "access-withdrawal-failed", pointer: grant.pointer.id, actionDigest });
        }
      }
      if (rollbackIncomplete)
        throw new Error("The pod could not confirm release rollback", { cause: error });
      throw error;
    }
  }

  async read(pointer: AccessPointer, actor: string, key: SigningKey) {
    const response = await this.storage.client(actor, key)(pointer.resource);
    const body = await response.text();
    const proof = receipt(response);
    const checked = await verifyCompact(proof, {
      typ: "fictional-solid-response+jws",
      resolve: (kid) => (kid === this.storage.key.kid ? this.storage.key : undefined),
      allowedAlgs: ["EdDSA"],
      limits: DEFAULT_LIMITS,
    });
    const expected = {
      method: "GET",
      url: pointer.resource,
      actor,
      status: response.status,
      bodyDigest: digestBytes(body),
    };
    return {
      status: response.status,
      body,
      receipt: proof,
      receiptValid: checked.outcome === "valid" && digestOf(checked.payload) === digestOf(expected),
      digestMatches: expected.bodyDigest === pointer.digest,
      readOnly: /^user="read",public="[^"]*"$/.test(response.headers.get("wac-allow") ?? ""),
    };
  }
}
