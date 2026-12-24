// AUTHORED-BY Claude Opus 5.5 (Brief 60-80b)
// AUTHORED-BY Claude Opus 5.6
import { createExecutor, type ExecutorOptions, type SendBinding } from "@jeswr/agent-executor";
import { createMemoryStores } from "@jeswr/agent-executor/testing";
import { canonicalJson, digestBytes } from "@jeswr/agent-model";

/** A footer-only send binding whose wire is the canonical renderable and whose preview is the wire. */
export function fixtureBinding(id: string): SendBinding {
  return {
    id,
    carriage: { id: "fixture", structured: "footer-url-only", footer: "none", maxBytes: 65536 },
    send: {
      render: async (renderable) => {
        const bytes = canonicalJson(renderable);
        return { bytes, mediaType: "application/json", digest: digestBytes(bytes) };
      },
      preview: async (wire) => wire.bytes,
      validate: async () => ({ ok: true }),
      transmit: async () => {
        throw new Error("The fixture binding never transmits");
      },
    },
  };
}

/** Bindings for the ids the daemon fixtures project to. */
export function fixtureBindings(...ids: string[]): Record<string, SendBinding> {
  return Object.fromEntries(ids.map((id) => [id, fixtureBinding(id)]));
}

/** The real executor's projection check over fixture bindings, for daemons with a fake executor. */
export function fixtureEntryCheck(
  bindings: Record<string, SendBinding>,
  accountRecord?: ExecutorOptions["accountRecord"],
) {
  const stores = createMemoryStores();
  const unused = async () => {
    throw new Error("The fixture executor only checks entries");
  };
  return createExecutor({
    ownerWebId: "https://pod.example/profile/card#me",
    agentWebId: "https://pod.example/profile/agent#me",
    proposals: stores.proposals,
    approvals: stores.approvalStore,
    controls: stores.controls,
    clock: stores.clock,
    transmissions: stores.transmissions,
    audit: stores.audit,
    accountRecord: accountRecord ?? stores.accountRecord,
    mandates: { load: unused },
    policy: { id: "unused", evaluate: unused },
    tokens: { send: unused },
    bindings,
    summarize: () => "Fixture preview",
  }).checkEntry;
}
