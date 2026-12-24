// AUTHORED-BY Claude Opus 5.6
/**
 * The owner's app, run against a real pod: the suite's own source for permissions, approving a
 * memory and forgetting one. The agent's computer must accept what this code signs and stop at
 * what it deletes, so neither side can change alone. Loaded by path at run time, because the
 * suite is an application and not a dependency of the daemon.
 */
import type { Mandate } from "@jeswr/agent-mandate";
import type { Approval } from "@jeswr/agent-mandate/approval";
import type { forClientCredentials } from "@jeswr/pod-auth/node";
import type { KeyPair } from "@jeswr/solid-vc";
import { vi } from "vitest";

const LIB = "../../suite/src/apps/agent/lib";
const load = <T>(module: string) => vi.importActual<T>(`${LIB}/${module}.ts`);

export interface SuiteMemory {
  readonly id: string;
  readonly slug: string | undefined;
  readonly terms: { readonly pending: string; readonly target: string };
  readonly memory?: { readonly fact: string; readonly source: string };
  /** On what is kept: the signature on exactly this text still holds. */
  readonly approved?: boolean;
  /** On what is kept: the owner refused it or had it forgotten. */
  readonly refused?: boolean;
  readonly termsDigest: string;
}
type Rows<T> = readonly ({ readonly record: T } | { readonly error: unknown })[];
interface Client {
  readonly paths: { readonly mandates: string };
}
interface MemoryModule {
  readMemoryRequests(client: Client, owner: string): Promise<Rows<SuiteMemory>>;
  readMemories(client: Client, owner: string, verifier: unknown): Promise<Rows<SuiteMemory>>;
  decideMemory(
    client: Client,
    request: SuiteMemory,
    decision: "approve" | "deny",
    sign: (claims: Approval) => Promise<string>,
  ): Promise<void>;
  forgetMemory(
    client: Client,
    kept: SuiteMemory,
    verifier: unknown,
    sign: (claims: Approval) => Promise<string>,
  ): Promise<void>;
}
interface MandateModule {
  readAgentIdentity(client: Client): Promise<string | undefined>;
  activateMandate(client: Client, session: unknown, mandate: Mandate): Promise<unknown>;
}

/** The app as the owner has it open, signed in with `fetch` and with `key` on the device. */
export async function openSuite(options: {
  readonly fetch: Awaited<ReturnType<typeof forClientCredentials>>["fetch"];
  readonly webId: string;
  readonly storageUrl: string;
  readonly key: KeyPair;
}) {
  const { key, ...session } = options;
  // A browser keeps the key in its own store, which Node doesn't have. Nothing else is replaced.
  vi.doMock(`${LIB}/keys.ts`, () => ({
    withApprovalKey: <T>(_: unknown, sign: (key: KeyPair) => Promise<T>) => sign(key),
  }));
  const [{ createAgentClient }, { createAgentSigner }, { createAgentVerifier }, memory, mandates] =
    await Promise.all([
      load<{ createAgentClient(options: unknown): Client }>("client"),
      load<{
        createAgentSigner(
          session: unknown,
          client: Client,
        ): { signMemory(claims: Approval): Promise<string> };
      }>("sign"),
      load<{ createAgentVerifier(session: unknown): unknown }>("verify"),
      load<MemoryModule>("memory"),
      load<MandateModule>("mandates"),
    ]);
  const client = createAgentClient({
    fetch: session.fetch,
    storage: session.storageUrl,
    workspace: `${session.storageUrl}agent/`,
  });
  const { signMemory } = createAgentSigner(session, client);
  const verifier = createAgentVerifier(session);
  const records = (rows: Rows<SuiteMemory>) =>
    rows.map((row) => {
      if ("error" in row) throw row.error;
      return row.record;
    });
  return {
    waiting: async () => records(await memory.readMemoryRequests(client, session.webId)),
    kept: async () => records(await memory.readMemories(client, session.webId, verifier)),
    decide: (request: SuiteMemory, decision: "approve" | "deny") =>
      memory.decideMemory(client, request, decision, signMemory),
    forget: (kept: SuiteMemory) => memory.forgetMemory(client, kept, verifier, signMemory),
    async permit(create: (ids: { id: string; subject: string }) => Mandate) {
      const subject = await mandates.readAgentIdentity(client);
      if (!subject) throw new Error("The agent hasn't introduced itself");
      const id = `${client.paths.mandates}${crypto.randomUUID()}.trig`;
      await mandates.activateMandate(client, session, create({ id, subject }));
    },
  };
}
