// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Claude Opus 5.6
import { issueApproval, issueControlStatement } from "@jeswr/agent-mandate";
import { type ConversationTurn, fromRdf, recordToTurtle } from "@jeswr/agent-model";
import { parseRdf } from "@jeswr/fetch-rdf";
import { createNodeGuardedFetch } from "@jeswr/guarded-fetch/node";
import { forClientCredentials } from "@jeswr/pod-auth/node";
import { type KeyPair, publishVerificationMethod } from "@jeswr/solid-vc";
import { createPodClient, type StorageClient } from "@jeswr/storage-client";
import { createAt } from "@jeswr/storage-client/helpers";
import { createHash } from "crypto";
import { mkdtemp, readdir, readFile, rm, stat } from "fs/promises";
import { createServer } from "http";
import { DataFactory, Store } from "n3";
import type { AddressInfo } from "net";
import { tmpdir } from "os";
import { join } from "path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { runAwp } from "../src/awp.js";
import { createAccountToken } from "../src/css-account.js";
import type { Prompter } from "../src/prompter.js";
import { EMAIL, freePort, PASSWORD, registerPod, startServer } from "./css-accounts.js";

/** Without any sign-in. */
const loopback = createNodeGuardedFetch({ allowLoopback: true, maxRedirects: 0 });
const MODEL_KEY = "sk-scripted-provider-key-0001";
let directory: string;
let home: string;
let server: Awaited<ReturnType<typeof startServer>>;
let pod: string;
let webId: string;
let owner: StorageClient;
let ownerAuth: Awaited<ReturnType<typeof forClientCredentials>>;
let key: KeyPair;
const provider = { requests: [] as Record<string, unknown>[], refuse: false };
const model = createServer(async (request, response) => {
  let text = "";
  for await (const chunk of request) text += chunk;
  const body = JSON.parse(text);
  provider.requests.push(body);
  if (provider.refuse || request.headers.authorization !== `Bearer ${MODEL_KEY}`) {
    response.writeHead(401).end("{}");
    return;
  }
  const outputs = body.input.filter(
    (item: { type?: string }) => item.type === "function_call_output",
  );
  const call = (name: string, args: unknown) => ({
    type: "function_call",
    call_id: `call-${outputs.length}`,
    name,
    arguments: JSON.stringify(args),
  });
  let output: unknown[];
  if (body.instructions.includes("connection check"))
    output = outputs.length ? [] : [call("reply", { text: "Ready" })];
  else if (!outputs.length) output = [call("pod_search", { query: "dentist" })];
  else if (outputs.length === 1)
    output = [
      call("reply", {
        text: outputs[0].output.includes("dentist")
          ? "You wrote it down in your note Appointments."
          : "I found nothing.",
      }),
    ];
  else output = [];
  response.writeHead(200, { "content-type": "application/json" }).end(
    JSON.stringify({
      status: "completed",
      output,
      usage: { input_tokens: 10, output_tokens: 5 },
    }),
  );
});
/** Stands in for the provider's address; the gateway's own origin check still applies. */
const modelFetch = async (url: string | URL | Request, init?: RequestInit) => {
  const target = new URL(url instanceof Request ? url.url : url);
  expect(target.origin).toBe("https://api.openai.com");
  const { port } = model.address() as AddressInfo;
  return loopback(`http://127.0.0.1:${port}${target.pathname}`, init);
};

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "awp-setup-"));
  home = join(directory, "agent");
  model.listen(0, "127.0.0.1");
  server = await startServer(directory, await freePort());
  ({ pod, webId } = await registerPod(server.root, "alice"));
  // The owner's own app: a separate sign-in, an approval key in the profile, and a note.
  const token = await createAccountToken(server.root, webId, { email: EMAIL, password: PASSWORD });
  ownerAuth = await forClientCredentials({
    issuer: server.root,
    clientId: token.id,
    clientSecret: token.secret,
    boundary: [pod],
    allowInsecureLoopback: true,
  });
  ({ storage: owner } = await createPodClient({ fetch: ownerAuth.fetch, storage: pod }));
  key = {
    ...(await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
      "sign",
      "verify",
    ])),
    verificationMethod: `${webId.split("#")[0]}#approval-key`,
  };
  const card = webId.split("#")[0] as string;
  const { dataset, etag } = await owner.readRdf(card);
  const published = await publishVerificationMethod({ controller: webId, key });
  await owner.writeRdf(card, [...dataset, ...published.quads], { ifMatch: etag as string });
  await createAt(owner, `${pod}notes/appointments.ttl`, NOTE, { contentType: "text/turtle" });
}, 120_000);
const NOTE =
  '<> a <https://schema.org/TextDigitalDocument>; <https://schema.org/name> "Appointments"; <https://schema.org/text> "Call the dentist on Friday" .';
afterAll(async () => {
  await ownerAuth?.logout();
  await server?.stop();
  model.close();
  await rm(directory, { recursive: true, force: true });
});

const printed: string[] = [];
/** Answers each question by what it asks, so a new or reworded question fails the test. */
function person(answers: Record<string, string | boolean>): Prompter {
  const answer = (question: string) => {
    const match = Object.keys(answers).find((part) => question.includes(part));
    if (match === undefined) throw new Error(`Unexpected question: ${question}`);
    printed.push(question);
    return answers[match];
  };
  return {
    print: (line) => printed.push(line),
    ask: async (question, suggestion) => String(answer(question) || suggestion),
    secret: async (question) => String(answer(question)),
    confirm: async (question) => answer(question) === true,
    choose: async (question, options) => {
      const wanted = answer(question);
      const option = options.find(({ id }) => id === wanted);
      if (!option) throw new Error(`No option for: ${question}`);
      return option.id;
    },
  };
}
const answers = {
  "What is your WebID": "",
  "How do you want to make the token": "password",
  "Email:": EMAIL,
  "Password:": PASSWORD,
  "Your public profile doesn't say": true,
  "call you": "Alice",
  "time zone": "Europe/London",
  "Which provider": "openai",
  "Which OpenAI model": "scripted-1",
  "OpenAI key:": MODEL_KEY,
};
const awp = (args: string[], signal = new AbortController().signal, prompts = person({})) =>
  runAwp(
    ["--dir", home, ...args],
    { print: (line) => printed.push(line), confirm: async () => true, signal },
    { prompts: () => prompts, modelFetch },
  );
async function filesUnder(path: string): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(path, { withFileTypes: true, recursive: true }))
    files.push(join(entry.parentPath, entry.name));
  return files;
}
async function ownerSays(conversation: string, n: number, text: string) {
  const turn: ConversationTurn = {
    type: "conversation-turn",
    id: `${conversation}${n}.ttl`,
    conversation,
    attributedTo: webId,
    role: "owner",
    text,
    createdAt: new Date().toISOString(),
    refersToProposal: [],
  };
  await createAt(owner, turn.id, await recordToTurtle(turn), { contentType: "text/turtle" });
}
async function turnAt(url: string): Promise<ConversationTurn | undefined> {
  try {
    const text = await (await owner.read(url, { accept: "text/turtle" })).text();
    const record = fromRdf(new Store(await parseRdf(text, "text/turtle", { baseIRI: url })), url);
    return record.type === "conversation-turn" ? record : undefined;
  } catch {
    return undefined;
  }
}
const reply = (url: string, timeout = 45_000) =>
  vi.waitFor(
    async () => {
      const turn = await turnAt(url);
      expect(turn?.role, `${url}\n${printed.slice(-12).join("\n")}`).toBe("agent");
      return turn as ConversationTurn;
    },
    { timeout, interval: 250 },
  );
async function sign(kind: "Halt" | "Resume") {
  const at = new Date();
  const id = `${pod}agent/control/${at.getTime()}-${kind}-${crypto.randomUUID()}.trig`;
  const document = await issueControlStatement(
    {
      id,
      kind,
      attributedTo: webId,
      createdAt: at.toISOString(),
      expires: new Date(at.getTime() + 365 * 86_400_000).toISOString(),
    },
    key,
    at,
  );
  await createAt(owner, id, document, { contentType: "application/trig" });
}

it("goes from nothing to an agent that answers, remembers, stops and resumes", async () => {
  // Before setup, the command says what to do.
  expect(await awp(["run"])).toBe(1);
  expect(printed.at(-1)).toContain("Run awp setup first");

  // A wrong password first, then stopped before the end: nothing is lost.
  const interrupted = person({ ...answers, "What is your WebID": pod, "Which provider": "stop" });
  let tries = 0;
  const secret = interrupted.secret;
  interrupted.secret = async (question) =>
    question.startsWith("Password") && tries++ === 0 ? "not the password" : secret(question);
  await awp(["setup"], undefined, interrupted);
  expect(printed.join("\n")).toContain("That email and password didn't match");
  expect(await readdir(home)).not.toContain("agent.json");

  // The second run asks only what is left, and ends with every check passing.
  const { "Email:": _email, "Password:": _password, ...left } = answers;
  const { "What is your WebID": _webId, "time zone": _zone, "call you": _name, ...rest } = left;
  const outcome = await awp(["setup"], undefined, person(rest));
  expect(printed.filter((line) => line.includes("PROBLEM"))).toEqual([]);
  expect(outcome).toBe(0);
  expect(printed.join("\n")).toContain("Your agent is ready");

  // The profile now leads other apps to the private index, which nobody else can open.
  const { dataset: card } = await owner.readRdf(webId.split("#")[0] as string);
  const me = DataFactory.namedNode(webId);
  const link = (graph: Iterable<unknown>, predicate: string) =>
    new Store([...(graph as Store)]).getObjects(me, DataFactory.namedNode(predicate), null)[0]
      ?.value as string;
  expect(link(card, "http://www.w3.org/ns/pim/space#storage")).toBe(pod);
  const preferences = link(card, "http://www.w3.org/ns/pim/space#preferencesFile");
  const { dataset: prefs } = await owner.readRdf(preferences);
  const index = link(prefs, "http://www.w3.org/ns/solid/terms#privateTypeIndex");
  for (const url of [preferences, index, `${pod}agent/`, `${pod}agent/descriptors/agent.ttl`]) {
    expect((await ownerAuth.fetch(url)).status).toBe(200);
    expect((await loopback(url)).status).toBe(401);
  }

  // Private files, and no secret where it doesn't belong.
  for (const path of [
    home,
    ...(await filesUnder(home)),
    ...(await filesUnder(`${home}-owner-key`)),
  ])
    expect((await stat(path)).mode & 0o077, path).toBe(0);
  const saved = JSON.parse(await readFile(join(home, "clients/pod.json"), "utf8"));
  const visible = printed.join("\n");
  for (const value of [PASSWORD, MODEL_KEY, saved.clientSecret]) {
    expect(visible).not.toContain(value);
    expect(await readFile(join(home, "agent.json"), "utf8")).not.toContain(value);
  }
  for (const path of await filesUnder(home))
    if ((await stat(path)).isFile())
      expect((await readFile(path, "utf8")).includes(PASSWORD), path).toBe(false);

  const controller = new AbortController();
  const running = awp(["run"], controller.signal);
  try {
    // A question answered from the owner's note.
    const conversation = `${pod}agent/conversations/first/`;
    await ownerSays(conversation, 0, "When am I calling the dentist?");
    expect(await reply(`${conversation}1.ttl`)).toMatchObject({
      text: "You wrote it down in your note Appointments.",
    });
    const asked = provider.requests.at(-1) as { instructions: string; tools: { name: string }[] };
    expect(asked.instructions).toContain("personal agent of Alice");
    expect(asked.instructions).toContain("Europe/London");
    expect(asked.instructions).toContain(`- notes: ${pod}notes/`);
    expect(asked.tools.map(({ name }) => name).sort()).toEqual([
      "memory_recall",
      "pod_read",
      "pod_search",
      "reply",
    ]);

    // A further turn in the same conversation is picked up quickly.
    const at = Date.now();
    await ownerSays(conversation, 2, "Thanks, and which dentist?");
    await reply(`${conversation}3.ttl`, 12_000);
    expect(Date.now() - at).toBeLessThan(12_000);

    // /remember writes nothing until the owner signs for the exact words.
    await ownerSays(conversation, 4, "/remember I prefer morning appointments");
    expect((await reply(`${conversation}5.ttl`)).text).toContain("until you approve it");
    const pendingFolder = `${pod}agent/memory/pending/`;
    const pending = (await owner.list(pendingFolder)).items[0]?.url as string;
    const target = `${pod}agent/memory/${pending.slice(pendingFolder.length)}`;
    const trig = await (await owner.read(pending, { accept: "application/trig" })).text();
    expect(trig).toContain("I prefer morning appointments");
    expect((await ownerAuth.fetch(target)).status).toBe(404);
    const terms = JSON.stringify([
      "remember",
      webId,
      `${pod}agent/descriptors/agent.ttl#agent`,
      pending,
      target,
      trig,
    ]);
    const approval = `${pod}agent/approvals/${crypto.randomUUID()}.trig`;
    await createAt(
      owner,
      approval,
      await issueApproval(
        {
          id: approval,
          approves: pending,
          termsDigest: `sha-256:${createHash("sha256").update(terms).digest("hex")}`,
          expires: new Date(Date.now() + 86_400_000).toISOString(),
          decision: "approve",
        },
        key,
        new Date(),
      ),
      { contentType: "application/trig" },
    );
    await vi.waitFor(async () => expect((await ownerAuth.fetch(target)).status).toBe(200), {
      timeout: 60_000,
      interval: 500,
    });

    // Stopped in the app: turns wait. Resumed: they are answered.
    await sign("Halt");
    await ownerSays(conversation, 6, "Are you there?");
    await new Promise((resolve) => setTimeout(resolve, 10_000));
    expect(await turnAt(`${conversation}7.ttl`)).toBeUndefined();
    await sign("Resume");
    await reply(`${conversation}7.ttl`);

    // Stopped on this computer: the same, and only a fresh signed resume undoes it.
    expect(await awp(["halt"])).toBe(0);
    await ownerSays(conversation, 8, "And now?");
    await new Promise((resolve) => setTimeout(resolve, 6_000));
    expect(await turnAt(`${conversation}9.ttl`)).toBeUndefined();
    expect(await awp(["resume"])).toBe(1);
    expect(printed.at(-1)).toContain("Press Resume in the Agent app first");
    await sign("Resume");
    expect(await awp(["resume"])).toBe(0);

    // A key the provider refuses is said in the conversation, not left silent.
    provider.refuse = true;
    await ownerSays(conversation, 10, "Hello?");
    expect((await reply(`${conversation}11.ttl`)).text).toContain("refused the key");
    provider.refuse = false;

    expect(await awp(["status"])).toBe(0);
    expect(printed.join("\n")).toContain("Your agent is running.");
    expect(await awp(["run"])).toBe(1);
    expect(printed.at(-1)).toContain("already running");
  } finally {
    controller.abort();
  }
  expect(await running).toBe(0);
  expect(await awp(["doctor"])).toBe(0);
  expect(await awp(["stats"])).toBe(0);
  expect(JSON.parse(printed.at(-1) as string)).toBeTruthy();
  expect(printed.join("\n")).not.toMatch(/\bat .*\.(js|ts):\d+/);
}, 400_000);
