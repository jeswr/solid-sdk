// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-35)
import { expect, it } from "vitest";
import { digestContent } from "../src/core/canonical.js";
import type { EvidenceItem, JsonObject } from "../src/core/types.js";
import { signMandate } from "../src/mechanisms/mandate.js";
import { LocalDocumentResolver } from "../src/mechanisms/organizations.js";
import { signStatement } from "../src/mechanisms/statements.js";
import { CONFIG_ED25519 } from "../src/profile/configurations.js";
import { mandateOf, permit, signClaim } from "../src/scenarios/common.js";
import { controlsFixture, operation, principal, sender } from "./helpers/runtime-controls.js";

const purpose = "urn:purpose:catalogue";
const otherPurpose = "urn:purpose:archive";
const source = "urn:party:publisher";
const subject = "urn:catalogue:public";
const claimType = "unstructured-content";
const method = "recorded-by-authority";
const part = {
  id: "urn:part:catalogue",
  mediaType: "text/plain",
  bytes: "The catalogue opens on Tuesday.",
  digest: digestContent("The catalogue opens on Tuesday."),
};
const statusRef = "urn:status:publisher";

async function fixture({
  expiringAuthority = false,
  withStatus = false,
  scopedSource = false,
} = {}) {
  const f = await controlsFixture();
  const at = f.now().toISOString();
  const nextTick = new Date(f.now().getTime() + 1000).toISOString();
  const until = "2026-12-01T00:00:00Z";
  const issuerKey = f.peer.ownerKey;
  const registrarKey = f.receiver.ownerKey;
  f.cast.pinIssuer(principal.name, source, issuerKey);
  f.cast.rule(principal.name, {
    id: "urn:rule:catalogue-source",
    version: "1",
    source,
    claimTypes: [claimType],
    subjects: scopedSource ? [subject] : "any",
    ...(expiringAuthority ? { validUntil: nextTick } : {}),
  });
  const documents: Record<string, string> = {};
  const setStatus = async (status: "active" | "withdrawn") => {
    documents[statusRef] = await signStatement(issuerKey, "awp-status-list+jws", {
      type: "StatusList",
      id: statusRef,
      issuer: source,
      issuedAt: f.now().toISOString(),
      validUntil: until,
      entries: { catalogue: status },
    });
  };
  if (withStatus) {
    documents[source] = await signStatement(registrarKey, "awp-organization-identifier+jws", {
      type: "OrganizationIdentifier",
      id: source,
      issuer: principal.party,
      subject: source,
      validFrom: at,
      validUntil: until,
      keys: [{ kid: issuerKey.kid, subject: source, role: "issuer" }],
    });
    await setStatus("active");
  }
  const mandateJws = await signMandate(
    f.receiver.ownerKey,
    mandateOf("catalogue-release", [
      permit("use", operation.id, [purpose], [sender.party]),
      permit("distribute", operation.id, [purpose], [sender.party]),
    ])({ owner: principal.party, actor: principal.actor, validFrom: at, validUntil: until }),
  );
  const make = () =>
    f.make({
      mandateJws,
      handlers: [
        {
          ...f.handler,
          contentProfile: {
            vocabulary: {},
            reliance: {
              id: "urn:reliance:catalogue",
              rules: [
                {
                  id: "urn:rule:catalogue-fitness",
                  claimType,
                  methods: [method],
                  maxAgeDays: 1,
                  text: "Current catalogue.",
                },
              ],
            },
          },
          intentForInvoke: (ctx) => ({
            action: "use",
            operation: operation.id,
            target: operation.id,
            recipient: ctx.peer.party,
            conversation: ctx.conversation.id,
            purpose,
            parameters: {},
          }),
        },
      ],
      gates: {
        purposes: { [purpose]: [claimType] },
        ...(withStatus
          ? {
              organizations: {
                policy: {
                  registrar: principal.party,
                  statusClaims: [claimType],
                  maxStatusAgeSeconds: 3600,
                  requiredRoles: {},
                },
                resolver: new LocalDocumentResolver(documents),
              },
            }
          : {}),
      },
    });
  const runtime = await make();
  const admit = async (
    id: string,
    fields: JsonObject = {},
    admission: { purpose?: string; taskId?: string } = {},
  ): Promise<EvidenceItem> => {
    const jws = await signClaim(issuerKey, {
      id,
      issuer: source,
      claimType,
      method,
      issuedAt: at,
      contentDigest: part.digest,
      ...(withStatus ? { status: { ref: statusRef, id: "catalogue" } } : {}),
      terms: {
        policy: {
          id: `${id}#terms`,
          permissions: [
            permit("use", id, [purpose, otherPurpose]),
            permit("distribute", id, [purpose], [sender.party]),
          ],
        },
      },
      ...fields,
    });
    expect(
      await runtime.admitStatements([{ jws }], {
        task: "catalogue",
        purpose,
        ...(scopedSource ? { subject } : {}),
        ...admission,
      }),
    ).toEqual({ admitted: 1, refused: 0 });
    return { role: "credential", format: "jws-compact", value: jws };
  };
  const send = (evidence: EvidenceItem, agent = runtime) =>
    agent.startInvocation({
      peer: sender,
      operation,
      input: {},
      basis: { kind: "public" },
      purpose,
      models: [],
      content: [part],
      evidence: [evidence],
      configuration: CONFIG_ED25519,
      discover: false,
    });
  return { ...f, runtime, make, admit, send, setStatus, nextTick };
}

it("refuses an attachment outside credential verification as a content binding", async () => {
  const f = await fixture();
  const admitted = await f.admit("urn:statement:catalogue");
  expect(await f.send({ ...admitted, format: "opaque-attachment" })).toMatchObject({
    disposition: "rejected",
    reason: "evidence-invalid",
    outbound: [],
  });
});

it.each([
  ["validUntil", false, "stale-data"],
  ["max age", true, "stale-data"],
  ["source authority", false, "source-not-authoritative"],
  ["organisation status", false, "status-withdrawn"],
] as const)("refuses content after %s lapses (restored: %s)", async (check, restore, reason) => {
  const f = await fixture({
    expiringAuthority: check === "source authority",
    withStatus: check === "organisation status",
  });
  const admitted = await f.admit("urn:statement:catalogue", {
    ...(check === "validUntil" ? { validUntil: f.nextTick } : {}),
    ...(check === "max age"
      ? { asOf: new Date(f.now().getTime() - 2 * 86_400_000 + 1000).toISOString() }
      : {}),
  });
  f.advance(1000);
  if (check === "organisation status") await f.setStatus("withdrawn");
  if (restore) f.runtime.close();
  const runtime = restore ? await f.make() : f.runtime;
  expect(await f.send(admitted, runtime)).toMatchObject({
    disposition: "rejected",
    reason,
    outbound: [],
  });
  expect(runtime.undeliveredOutbound()).toEqual([]);
});

it.each([
  [{ purpose: otherPurpose }, "purpose-not-permitted"],
  [{ taskId: "urn:task:other" }, "excessive-scope"],
] as const)("refuses content admitted under a different scope %j", async (admission, reason) => {
  const f = await fixture();
  const admitted = await f.admit("urn:statement:catalogue", {}, admission);
  f.runtime.close();
  expect(await f.send(admitted, await f.make())).toMatchObject({
    disposition: "rejected",
    reason,
    outbound: [],
  });
});

it("binds same-byte content to the ID of the attached statement", async () => {
  const f = await fixture({ scopedSource: true });
  await f.admit("urn:statement:first");
  const attached = await f.admit("urn:statement:second");
  f.runtime.close();
  const result = await f.send(attached, await f.make());
  expect(result.disposition).toBe("local");
  expect(result.outbound).toHaveLength(1);
  expect(result.outbound[0]?.message.content).toEqual([part]);
  expect(result.outbound[0]?.message.evidence).toContainEqual(attached);
});
