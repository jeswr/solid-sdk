// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { issueApproval } from "@jeswr/agent-mandate/approval";
import { issueControlStatement } from "@jeswr/agent-mandate/control";
import {
  approvalEvidenceUrl,
  memoryApprovalExpiry,
  prepareOwnerMemory,
  writeMemoryEvidence,
} from "@jeswr/agent-memory/contract";
import { digestOf, type PodRecord, recordToTurtle } from "@jeswr/agent-model";
import { exampleRecords } from "@jeswr/agent-model/testing";
import { serialize } from "@jeswr/rdf-serialize";
import { type KeyPair, publishVerificationMethod } from "@jeswr/solid-vc";
import { Store } from "n3";
import { LINKS, longDay, storyDates } from "../../../lib/demo-pod/story/facts";
import { type AuditEntry, auditHeadToTurtle, auditToTurtle, sealAudit } from "./audit";
import { chipText } from "./chips";
import { demoAccountHash, demoMandateFiles } from "./demo-mandate";
import {
  addressLine,
  COURIER,
  type DemoMessage,
  type DemoPerson,
  demoMessages,
  emailPreview,
  letter,
  personNamed,
} from "./demo-people";
import { AGENT, metadataNode, PROV, RDF } from "./paths";

/**
 * Structurally the demo pod's DemoSeedFile. Declared here because the native build stages the
 * app without src/lib/demo-pod, and this module must still type-check there.
 */
export interface DemoSeedFile {
  readonly path: string;
  readonly body: Uint8Array | string;
  readonly contentType: string;
  readonly modified?: number;
}

const ROOT = "https://alice.demo.pod/";
const BASE = `${ROOT}agent/`;
const OWNER = `${ROOT}profile/card#me`;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// Publicly known P-256 test scalar 1. ONLY for the synthetic alice.demo.pod seed;
// never persisted in the device keystore or used by the production signing path.
const DEMO_PUBLIC_JWK = {
  kty: "EC",
  crv: "P-256",
  x: "axfR8uEsQkf4vOblY6RA8ncDfYEt6zOg9KE5RdiYwpY",
  y: "T-NC4v4af5uO5-tKfA-eFivOM1drMV7Oy7ZAaDe_UfU",
};
export async function demoApprovalKey(): Promise<KeyPair> {
  const algorithm = { name: "ECDSA", namedCurve: "P-256" };
  return {
    verificationMethod: `${ROOT}profile/card#agent-demo-test-key`,
    publicKey: await crypto.subtle.importKey("jwk", DEMO_PUBLIC_JWK, algorithm, true, ["verify"]),
    privateKey: await crypto.subtle.importKey(
      "jwk",
      { ...DEMO_PUBLIC_JWK, d: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAE" },
      algorithm,
      false,
      ["sign"],
    ),
  };
}
export async function demoApprovalVerificationMethod() {
  return publishVerificationMethod({ controller: OWNER, key: await demoApprovalKey() });
}
/** Build synthetic records, with approvals issued by the real signing library. */
export async function buildAgentSeed(now: number): Promise<DemoSeedFile[]> {
  const at = (offset: number) => new Date(now + offset).toISOString();
  const id = (path: string) => `${BASE}${path}`;
  const authority = await demoMandateFiles(now);
  const records: PodRecord[] = [];
  const account = exampleRecords.account;
  const configs = [
    {
      slug: "gmail",
      provider: "gmail",
      label: "Personal Gmail",
      channel: "email",
      state: "connected",
      read: true,
      // The demo agent writes from this account, and follows these switches.
      send: true,
    },
    {
      slug: "graph-mail",
      provider: "graph-mail",
      label: "Work mail",
      channel: "email",
      state: "setup-required",
      read: true,
      send: false,
    },
    {
      slug: "matrix",
      provider: "matrix",
      label: "Matrix",
      channel: "matrix",
      state: "none",
      read: false,
      send: false,
    },
    {
      slug: "conflict",
      provider: "gmail",
      label: "Old Gmail account",
      channel: "email",
      state: "error",
      read: false,
      send: false,
    },
  ] as const;
  for (const config of configs)
    records.push({
      ...account,
      id: id(`accounts/${config.slug}.ttl`),
      provider: config.provider,
      label: config.label,
      channel: config.channel,
      bindingState: config.state,
      channelHandleHash: demoAccountHash(config.slug),
      restrictions: {
        read: config.read,
        triage: config.read,
        draft: config.send,
        send: config.send,
      },
      inventory: {
        channelHandles:
          config.slug === "conflict"
            ? ["salted-demo-one", "salted-demo-two"]
            : [demoAccountHash(config.slug)],
        credentialRefs: [],
        setupStatus: config.state,
        observedAt: at(-60_000),
        lastTested: at(-60_000),
        evidence: [],
        identityConflicts:
          config.slug === "conflict"
            ? [{ kind: "identity-mismatch", handleHashes: ["salted-demo-one", "salted-demo-two"] }]
            : [],
      },
    });
  for (const binding of ["gmail", "graph-mail"])
    records.push({
      ...exampleRecords["channel-capability"],
      id: id(`descriptors/${binding}.ttl`),
      binding,
      account: id(`accounts/${binding}.ttl`),
      grantedScopes: binding === "gmail" ? ["https://www.googleapis.com/auth/gmail.readonly"] : [],
      credentialState: binding === "gmail" ? "connected" : "setup-required",
      lastIngest: at(-45_000),
    });
  const dates = storyDates(now);
  const messages = demoMessages(dates);
  const dana = messages.find(({ slug }) => slug === "message-1") as DemoMessage;
  const courier = messages.find(({ from }) => from === COURIER) as DemoMessage;
  for (const { slug, account: binding, from, minutesAgo, subject, text, meeting } of messages)
    records.push({
      ...exampleRecords["inbound-message"],
      id: id(`inbox/${binding}/${binding}/${slug}.ttl`),
      binding,
      channelHandleHash: from.hash,
      subject,
      text,
      receivedAt: at(-minutesAgo * MINUTE),
      // The sender's own claim about who they are. It is shown, never relied on.
      structuredPart: [
        { from: addressLine(from) },
        ...(meeting
          ? [
              {
                type: "text/calendar",
                name: meeting.name,
                start: new Date(`${meeting.day}T${meeting.start}:00`).toISOString(),
                end: new Date(`${meeting.day}T${meeting.end}:00`).toISOString(),
                location: meeting.location,
              },
            ]
          : []),
      ],
    });
  const bob = personNamed("Bob") as DemoPerson;
  const Preference = "I prefer afternoon meetings";
  const conversations = [
    {
      slug: "welcome",
      startedAt: -55 * MINUTE,
      turns: [
        ["owner", "Plan my week"],
        [
          "agent",
          `These are the days to plan around:\n\n• ${chipText(LINKS.review)} on ${longDay(dates.review)} at 14:00. The map labels are the last thing to finish before it.\n• ${chipText(LINKS.launch)} on ${longDay(dates.launch)} at 10:00.\n• ${chipText(LINKS.openDay)} on ${longDay(dates.openDay)}, from 10:00.\n\nI would keep the morning before the review free for ${chipText(LINKS.labelsTask)}.`,
        ],
        ["owner", "Can you answer Dana about the helpers' meeting?"],
        [
          "agent",
          "Here is a reply that says yes to the time and to the posters. Nothing is sent until you approve it.",
          "send-reply",
        ],
      ],
    },
    {
      slug: "preferences",
      startedAt: -25 * MINUTE,
      turns: [
        ["owner", `/remember ${Preference}`],
        [
          "agent",
          "I will remember that once you approve it. Then I can use it when I plan your days.",
        ],
      ],
    },
    {
      slug: "map-labels",
      startedAt: -DAY - 4 * MINUTE,
      turns: [
        ["owner", "Tell Bob the map labels look right on my phone"],
        ["agent", "Here is a short message to Bob.", "previous-reply"],
        ["agent", "Sent to Bob. This is a demo, so nothing left your browser.", "previous-reply"],
      ],
    },
  ] as const;
  for (const { slug, startedAt, turns } of conversations)
    turns.forEach(([role, text, proposal], index) => {
      records.push({
        ...exampleRecords["conversation-turn"],
        id: id(`conversations/${slug}/${index}.ttl`),
        conversation: id(`conversations/${slug}/`),
        attributedTo: role === "agent" ? id("#agent") : OWNER,
        role,
        text,
        createdAt: at(startedAt + index * MINUTE),
        refersToProposal: proposal ? [id(`proposals/${proposal}.ttl`)] : [],
      });
    });
  const proposal = (
    slug: string,
    options: {
      conversation: string;
      createdAt: number;
      validUntil: number;
      summary: string;
      preview: string;
      recipient: DemoPerson;
      prohibited?: boolean;
      state?: "proposed" | "sent";
    },
  ) => {
    const intent = {
      ...exampleRecords["action-proposal"].intent,
      conversation: id(`conversations/${options.conversation}/`),
      binding: "gmail",
      action: `${AGENT}SendMessage`,
      recipientHash: options.recipient.hash,
      parameters: {
        summary: options.summary,
        approvalRule: "Ask before sending to another person",
        prohibited: options.prohibited === true,
        // Signed with the terms, so an approval covers exactly the words the owner read.
        previewDigest: digestOf(options.preview),
      },
      termsDigest: "",
    };
    intent.termsDigest = digestOf({ ...intent, termsDigest: "" });
    records.push({
      ...exampleRecords["action-proposal"],
      id: id(`proposals/${slug}.ttl`),
      intent,
      renderedPreview: options.preview,
      createdAt: at(options.createdAt),
      validUntil: at(options.validUntil),
      state: options.state ?? "proposed",
    });
    return intent.termsDigest;
  };
  proposal("send-reply", {
    conversation: "welcome",
    createdAt: -52 * MINUTE,
    validUntil: DAY,
    summary: "Reply to Dana about the helpers' meeting",
    recipient: dana.from,
    preview: emailPreview(
      dana.from,
      `Re: ${dana.subject}`,
      letter(dana.from, dana.reply as string),
    ),
  });
  proposal("prohibited-send", {
    conversation: "welcome",
    createdAt: -80 * MINUTE,
    validUntil: DAY,
    summary: "Reply to the Merewick Courier, who are not on your list",
    recipient: COURIER,
    prohibited: true,
    preview: emailPreview(
      COURIER,
      `Re: ${courier.subject}`,
      "Hello,\n\nThank you for writing. We will share the visitor numbers at the launch.\n\nAlice",
    ),
  });
  const bobPreview = emailPreview(
    bob,
    "The map labels",
    letter(bob, "The labels look right on my phone now. Thank you for moving them so quickly."),
  );
  const previousTerms = proposal("previous-reply", {
    conversation: "map-labels",
    createdAt: -DAY - 3 * MINUTE,
    validUntil: -HOUR,
    summary: "Tell Bob the map labels look right",
    recipient: bob,
    preview: bobPreview,
    state: "sent",
  });
  const mandate = {
    ...exampleRecords["mandate-reference"],
    id: id("mandates/demo.ttl"),
    credential: id("mandates/demo-credential.trig"),
    credentialStatus: id("mandates/status.ttl"),
    digest: authority.digest,
    validFrom: at(-86_400_000),
    validUntil: at(30 * 86_400_000),
  };
  records.push(mandate, { ...mandate, id: id("mandates/current.ttl") });
  records.push({
    ...exampleRecords.transmission,
    id: id("outbox/sent-demo.ttl"),
    proposal: id("proposals/previous-reply.ttl"),
    underMandate: mandate.credential,
    underApproval: id("approvals/previous-reply.trig"),
    status: "sent",
    wireDigest: digestOf(bobPreview),
    startedAt: at(-DAY - 2.5 * MINUTE),
    endedAt: at(-DAY - 2.4 * MINUTE),
  });
  const audit: AuditEntry[] = [];
  let prev = "sha-256:genesis";
  for (let seq = 1; seq <= 12; seq++) {
    const kinds = [
      "ingest",
      "conversation",
      "proposal",
      "decision",
      "approval-seen",
      "control",
      "mandate-change",
      "conversation",
      "ingest",
      "ingest",
      "transmission",
      "receipt",
    ] as const;
    const kind = kinds[seq - 1] as (typeof kinds)[number];
    const connected = [3, 4, 5, 11, 12].includes(seq);
    const entry = sealAudit(seq, at(-DAY - 12 * MINUTE + seq * 45_000), prev, {
      type: kind,
      id:
        seq === 3
          ? id("proposals/previous-reply.ttl")
          : seq === 11
            ? id("outbox/sent-demo.ttl")
            : `urn:demo:activity:${seq}`,
      agent: id("#agent"),
      owner: OWNER,
      accountId: "gmail",
      ...(connected
        ? {
            proposal: id("proposals/previous-reply.ttl"),
            mandate: mandate.credential,
            decisionRecord: "urn:demo:activity:4",
            approval: id("approvals/previous-reply.trig"),
            transmission: id("outbox/sent-demo.ttl"),
            receipt: "urn:demo:activity:12",
          }
        : {}),
      ...(seq === 11 ? { status: "sent" as const, recipientHashes: [bob.hash] } : {}),
    });
    audit.push(entry);
    prev = entry.hash;
  }
  const files: DemoSeedFile[] = await Promise.all(
    records.map(async (record) => ({
      path: record.id.slice(ROOT.length),
      body: await recordToTurtle(record),
      contentType: "text/turtle",
      modified: now,
    })),
  );
  files.push({
    path: "agent/approvals/previous-reply.trig",
    body: await issueApproval(
      {
        id: id("approvals/previous-reply.trig"),
        approves: id("proposals/previous-reply.ttl"),
        termsDigest: previousTerms,
        decision: "approve",
        expires: at(86_400_000),
      },
      await demoApprovalKey(),
      new Date(at(-DAY - 3 * MINUTE + 10_000)),
    ),
    contentType: "application/trig",
    modified: now,
  });
  // One thing it has asked to remember, and one that Alice told it before.
  const remember = (fact: string, source: string, minutesAgo: number) =>
    prepareOwnerMemory({
      ownerWebId: OWNER,
      agentId: id("card#agent"),
      container: id("memory/"),
      source,
      fact,
      batchId: `demo-${minutesAgo}`,
      now: new Date(now - minutesAgo * MINUTE),
    });
  const asked = await remember(Preference, id("conversations/preferences/0.ttl"), 25);
  const told = 3 * 24 * 60 + 47;
  const known = await remember("I travel by train where I can", id("memory/"), told);
  const evidence = approvalEvidenceUrl(known.target);
  const memoryFile = (url: string, body: string, contentType: string) =>
    files.push({ path: url.slice(ROOT.length), body, contentType, modified: now });
  memoryFile(asked.pending, asked.trig, "application/trig");
  memoryFile(known.target, known.trig, "application/trig");
  memoryFile(
    evidence,
    writeMemoryEvidence({
      id: evidence,
      document: await issueApproval(
        {
          id: evidence,
          approves: known.pending,
          termsDigest: known.termsDigest,
          decision: "approve",
          expires: memoryApprovalExpiry(new Date(now)),
        },
        await demoApprovalKey(),
        new Date(at(-told * MINUTE)),
      ),
    }),
    "application/json",
  );
  // Signed like the owner's own, so that Activity can check it.
  const resumed = -DAY - HOUR;
  files.push({
    path: "agent/control/resume.trig",
    body: await issueControlStatement(
      {
        id: id("control/resume.trig"),
        kind: "Resume",
        attributedTo: OWNER,
        createdAt: at(resumed),
        expires: at(DAY),
      },
      await demoApprovalKey(),
      new Date(at(resumed)),
    ),
    contentType: "application/trig",
    modified: now,
  });
  for (const entry of audit)
    files.push({
      path: `agent/audit/${entry.seq}.ttl`,
      body: await auditToTurtle(id(`audit/${entry.seq}.ttl`), entry),
      contentType: "text/turtle",
      modified: now,
    });
  files.push({
    path: "agent/audit/chain.ttl",
    body: await auditHeadToTurtle(id("audit/chain.ttl"), audit.at(-1) as AuditEntry),
    contentType: "text/turtle",
    modified: now,
  });
  const metadata = async (
    path: string,
    configure: (node: ReturnType<typeof metadataNode>) => void,
  ) => {
    const store = new Store();
    const node = metadataNode(store, id(path));
    configure(node);
    files.push({
      path: `agent/${path}`,
      body: await serialize([...store], { format: "text/turtle" }),
      contentType: "text/turtle",
      modified: now,
    });
  };
  files.push(...authority.files);
  await metadata("descriptors/agent.ttl", (node) => {
    node.setIri(`${RDF}type`, `${AGENT}ImplementationDescription`);
    node.setIri(`${AGENT}describes`, id("card#agent"));
  });
  await metadata("control/heartbeat.ttl", (node) => {
    node.setIri(`${RDF}type`, `${AGENT}Heartbeat`);
    node.setText(`${PROV}generatedAtTime`, at(-30_000));
  });
  for (const { slug, account: binding, triage } of messages)
    await metadata(`inbox/${binding}/${binding}/${slug}.triage.ttl`, (node) => {
      node.setIri(`${RDF}type`, `${AGENT}TriageAssessment`);
      node.setIri(`${PROV}wasDerivedFrom`, id(`inbox/${binding}/${binding}/${slug}.ttl`));
      node.setText(`${AGENT}primaryClass`, triage);
      node.setText(`${AGENT}urgency`, "normal");
      node.setText(`${AGENT}confidence`, "0.99");
    });
  return files;
}
