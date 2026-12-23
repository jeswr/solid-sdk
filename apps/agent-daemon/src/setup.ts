// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Claude Opus 5.6
import { type CredentialStore, HelperError } from "@jeswr/agent-credentials";
import type { GatewayOptions } from "@jeswr/agent-model-gateway";
import { isWithinPodScope } from "@jeswr/guarded-fetch";
import { NamedNodeAs, NamedNodeFrom, SetFrom, TermWrapper } from "@rdfjs/wrapper";
import { existsSync } from "fs";
import { chmod, mkdir, readdir } from "fs/promises";
import { DataFactory, Store } from "n3";
import { join } from "path";
import { ANTHROPIC_MODELS, PROVIDERS } from "./builtin-gateway.js";
import { checkModel, printCheck, runChecks } from "./checks.js";
import { accountPage, createAccountToken, offersAccountLogin } from "./css-account.js";
import { readGate } from "./gate.js";
import { initGate } from "./gate-setup.js";
import { createLocalState } from "./local.js";
import { openPod, openWorkspace, type PodCredentials, type PodLink } from "./pod-link.js";
import {
  advertisedStorage,
  linkPrivateIndex,
  type OwnerProfile,
  planPrivateIndex,
  readOwnerProfile,
  webIdCandidates,
} from "./pod-setup.js";
import type { Prompter } from "./prompter.js";
import {
  type AgentHome,
  type AgentSettings,
  AwpError,
  isLoopback,
  isTimeZone,
  MODEL_ACCOUNT,
  type ModelProvider,
  modelKeyName,
  type SettingsDraft,
  settingsSchema,
} from "./settings.js";
import type { PodWorkspace } from "./workspace.js";

export interface SetupOptions {
  readonly home: AgentHome;
  readonly prompts: Prompter;
  /** Tests only: a scripted model provider. */
  readonly modelFetch?: GatewayOptions["fetch"];
}

const ATTEMPTS = 3;
const safeServer = (value: string) => {
  const { protocol, hostname } = new URL(value);
  return protocol === "https:" || isLoopback(hostname);
};
const heading = (title: string, step: number, print: Prompter["print"]) => {
  print("");
  print(`Step ${step} of 4: ${title}`);
};

async function chooseProfile(prompts: Prompter, typed?: string): Promise<OwnerProfile> {
  let suggestion = typed;
  for (let attempt = 1; ; attempt++) {
    const answer = await prompts.ask("What is your WebID, or the address of your pod?", suggestion);
    suggestion = undefined;
    const candidates = webIdCandidates(answer).filter(safeServer);
    let failure = new AwpError(
      "That isn't an address your agent can use. It should start with https:// and look like https://alice.example/profile/card#me.",
    );
    for (const candidate of candidates) {
      try {
        return await readOwnerProfile(candidate);
      } catch (error) {
        if (!(error instanceof AwpError)) throw error;
        failure = error;
      }
    }
    if (attempt >= ATTEMPTS) throw failure;
    prompts.print(failure.message);
  }
}

async function chooseStorage(prompts: Prompter, profile: OwnerProfile): Promise<string> {
  const listed = profile.storages.filter(safeServer);
  if (listed.length > 1)
    return prompts.choose(
      "Your profile lists more than one pod. Which one is your agent for?",
      listed.map((url) => ({ id: url, label: url })),
    );
  if (listed[0]) return listed[0];
  const advertised = await advertisedStorage(profile.webId);
  if (advertised) return advertised;
  for (;;) {
    const answer = await prompts.ask(
      "Your profile doesn't say where your pod is. What is its address?",
      new URL("../", profile.webId).href,
    );
    if (URL.canParse(answer)) {
      const url = new URL(answer.endsWith("/") ? answer : `${answer}/`);
      if (safeServer(url.href) && !url.username && !url.password && !url.search && !url.hash)
        return url.href;
    }
    prompts.print("That isn't an address your agent can use.");
  }
}

/** Get a token for the WebID, sign in with it, and only then save it. */
async function signIn(
  prompts: Prompter,
  store: CredentialStore,
  profile: OwnerProfile,
  storageRoot: string,
): Promise<PodLink> {
  const target = { ownerWebId: profile.webId, storageRoot };
  const issuers = profile.issuers.filter(safeServer);
  const saved = store.podClient();
  if (saved?.webId === profile.webId && issuers.includes(saved.issuer)) {
    try {
      const link = await openPod(saved, target);
      prompts.print("Still signed in from last time.");
      return link;
    } catch (error) {
      if (!(error instanceof AwpError)) throw error;
      prompts.print("The saved sign-in no longer works, so let's make a new one.");
    }
  }
  if (!issuers[0])
    throw new AwpError(
      "Your profile doesn't name a server that signs you in, so your agent can't sign in either. Ask your pod provider to add one.",
    );
  const issuer = issuers[1]
    ? await prompts.choose(
        "Your profile names more than one sign-in server. Which should your agent use?",
        issuers.map((url) => ({ id: url, label: url })),
      )
    : issuers[0];
  const page = accountPage(issuer);
  prompts.print(
    "Your agent needs its own sign-in token. It gives the same access to your pod as you have, it is kept only on this computer, and you can delete it from your account page at any time.",
  );
  const byPassword =
    (await offersAccountLogin(issuer)) &&
    (await prompts.choose("How do you want to make the token?", [
      {
        id: "password",
        label: `Sign in here with your email and password for ${new URL(issuer).host}. They are used once and not saved.`,
      },
      { id: "paste", label: "Make it yourself on your account page and paste it here." },
    ])) === "password";
  for (let attempt = 1; ; attempt++) {
    try {
      let credentials: PodCredentials;
      if (byPassword) {
        const email = await prompts.ask("Email:");
        const password = await prompts.secret("Password:");
        const token = await createAccountToken(issuer, profile.webId, { email, password });
        credentials = { issuer, clientId: token.id, clientSecret: token.secret };
      } else {
        if (attempt === 1)
          prompts.print(
            `Open ${page}, sign in, and create a token (credential token) for ${profile.webId}. It has an identifier and a secret.`,
          );
        const clientId = await prompts.ask("Token identifier:");
        credentials = { issuer, clientId, clientSecret: await prompts.secret("Token secret:") };
      }
      const link = await openPod(credentials, target);
      try {
        store.putPodClient({
          version: 1,
          provider: "solid",
          webId: profile.webId,
          ...credentials,
          addedAt: new Date().toISOString(),
        });
      } catch (error) {
        await link.close();
        throw error;
      }
      prompts.print("Signed in.");
      return link;
    } catch (error) {
      const known =
        error instanceof AwpError
          ? error
          : error instanceof HelperError
            ? new AwpError("That token doesn't look right. Copy both parts again.")
            : undefined;
      if (!known || attempt >= ATTEMPTS) throw known ?? error;
      prompts.print(known.message);
    }
  }
}

/** Ask for a provider, key and model, trying the key before keeping it. */
async function chooseModel(
  prompts: Prompter,
  store: CredentialStore,
  modelFetch?: GatewayOptions["fetch"],
): Promise<AgentSettings["model"]> {
  prompts.print(
    "To answer questions, your agent uses an AI model you pay for. Your messages, and the items it reads to answer them, are sent to that provider.",
  );
  for (;;) {
    const provider = await prompts.choose<ModelProvider | "none">("Which provider?", [
      { id: "anthropic", label: "Anthropic (Claude)" },
      { id: "openai", label: "OpenAI" },
      { id: "none", label: "None for now. You can add one later." },
    ]);
    if (provider === "none") return null;
    let name: string;
    if (provider === "anthropic") {
      name = await prompts.choose("Which model?", ANTHROPIC_MODELS);
      if (name === "claude-opus-5-6")
        prompts.print("Anthropic keeps requests to this model for 30 days.");
    } else {
      name = await prompts.ask("Which OpenAI model? Type its name as OpenAI shows it:");
      if (!settingsSchema.shape.model.safeParse({ provider, name }).success) {
        prompts.print("That isn't a model name.");
        continue;
      }
    }
    const saved = store.tokenFile(modelKeyName(provider));
    if (!saved || !(await prompts.confirm("Use the key you entered before?", true))) {
      prompts.print(`Make a key at ${PROVIDERS[provider].keys}`);
      const token = await prompts.secret(`${PROVIDERS[provider].name} key:`);
      try {
        store.putTokenFile({
          version: 1,
          name: modelKeyName(provider),
          provider,
          account: MODEL_ACCOUNT,
          purpose: "read",
          token,
          credentialRef: "prompt",
        });
      } catch (error) {
        if (!(error instanceof HelperError)) throw error;
        prompts.print("That doesn't look like a key. Copy all of it and try again.");
        continue;
      }
    }
    const model = { provider, name };
    const check = await checkModel(store, model, modelFetch);
    printCheck(prompts.print)(check);
    if (check.result === "ok" || (await prompts.confirm("Keep these details anyway?", false)))
      return model;
  }
}

class Descriptor extends TermWrapper {
  describes() {
    return SetFrom.subjectPredicate(
      this,
      "https://jeswr.org/ns/agent#describes",
      NamedNodeAs.string,
      NamedNodeFrom.string,
    );
  }
}
/** The identity an earlier agent introduced itself with in this pod, so permissions still fit. */
async function agentIdentity(workspace: PodWorkspace): Promise<string> {
  const url = workspace.url("descriptors/agent.ttl");
  try {
    const { dataset } = await workspace.storage.readRdf(url, { revalidate: true });
    const introduction = new Descriptor(
      DataFactory.namedNode(url),
      new Store([...dataset]),
      DataFactory,
    );
    const [described, ...others] = introduction.describes();
    if (
      described &&
      !others.length &&
      settingsSchema.shape.agentWebId.safeParse(described).success &&
      isWithinPodScope(workspace.root, described)
    )
      return described;
  } catch {
    // None yet.
  }
  return `${url}#agent`;
}

async function prepareGate(home: AgentHome, agentWebId: string, ownerWebId: string) {
  const directory = home.path("gate");
  if (existsSync(directory)) {
    try {
      const { identity } = await readGate(directory);
      if (identity.actor === agentWebId && identity.party === ownerWebId) return;
    } catch {
      // Fall through: neither a damaged nor another agent's gate is ever replaced.
    }
    throw new AwpError(
      `This folder already belongs to a different agent, or its safety checks are damaged: ${home.directory}. Choose another folder with awp --dir <folder> setup.`,
    );
  }
  await mkdir(home.ownerKeyDirectory, { recursive: true, mode: 0o700 });
  // Running setup is the owner's decision to create the agent.
  await initGate({
    directory,
    ownerDir: home.ownerKeyDirectory,
    agentWebId,
    ownerWebId,
    confirm: async () => true,
  });
  // The folder is private already; its public card is no exception to private files.
  for (const entry of await readdir(directory, { withFileTypes: true }))
    if (entry.isFile()) await chmod(join(directory, entry.name), 0o600);
}

async function finish(o: SetupOptions, settings: AgentSettings): Promise<boolean> {
  o.prompts.print("");
  o.prompts.print("Checking everything:");
  const healthy = await runChecks(o.home, settings, printCheck(o.prompts.print), o.modelFetch);
  o.prompts.print("");
  o.prompts.print(
    healthy
      ? "Your agent is ready. Start it with awp run, then say hello in the Agent app. To keep it running in the background, see awp install-launchd (Mac) or awp install-systemd (Linux)."
      : "Your agent is set up, but something above needs fixing. Run awp doctor to check again.",
  );
  return healthy;
}

/** Take a person from nothing to a working agent. Safe to stop and run again at any point. */
export async function runSetup(o: SetupOptions): Promise<boolean> {
  const { home, prompts } = o;
  const store = await home.create();
  if ((await createLocalState(home.directory).status()).leasePresent)
    throw new AwpError(
      "Your agent is running. Stop it first with Ctrl-C (or awp unlock if it was cut off), then run awp setup.",
    );
  const existing = await home.settings();
  if (existing) {
    prompts.print(`Your agent is already set up for ${existing.ownerWebId}.`);
    const action = await prompts.choose("What would you like to do?", [
      { id: "check", label: "Check that everything works" },
      { id: "model", label: "Change the AI model or its key" },
      { id: "signin", label: "Sign in to your pod again" },
    ]);
    if (action === "model") {
      const changed = { ...existing, model: await chooseModel(prompts, store, o.modelFetch) };
      await home.save(changed);
      return finish(o, changed);
    }
    if (action === "signin") {
      const profile = await readOwnerProfile(existing.ownerWebId);
      await (await signIn(prompts, store, profile, existing.storageRoot)).close();
    }
    return finish(o, existing);
  }

  let draft: SettingsDraft = await home.draft();
  const keep = async (answers: SettingsDraft) => {
    draft = { ...draft, ...answers };
    await home.saveDraft(draft);
  };
  prompts.print("This sets up your personal agent on this computer.");
  prompts.print(`It keeps its settings and keys in ${home.directory}, readable only by you.`);
  prompts.print("You can stop at any time and run awp setup again to carry on.");

  heading("your pod", 1, prompts.print);
  const profile = draft.ownerWebId
    ? await readOwnerProfile(draft.ownerWebId)
    : await chooseProfile(prompts);
  if (profile.webId !== draft.ownerWebId) await keep({ ownerWebId: profile.webId });
  const storageRoot = draft.storageRoot ?? (await chooseStorage(prompts, profile));
  await keep({ storageRoot });
  prompts.print(`Your WebID is ${profile.webId}`);
  prompts.print(`Your pod is ${storageRoot}`);

  heading("signing in", 2, prompts.print);
  const link = await signIn(prompts, store, profile, storageRoot);
  let agentWebId: string;
  let privateTypeIndex: string;
  try {
    const plan = await planPrivateIndex(link.storage, profile);
    privateTypeIndex = plan.privateTypeIndex;
    const workspace = openWorkspace(link, {
      ownerWebId: profile.webId,
      privateTypeIndex,
    });
    const editable = isWithinPodScope(storageRoot, profile.webId);
    let editProfile = false;
    if (plan.linkStorage || plan.linkPreferences) {
      const where = [
        ...(plan.linkStorage ? ["where your pod is"] : []),
        ...(plan.linkPreferences ? ["where your private settings are"] : []),
      ].join(" and ");
      if (editable)
        editProfile = await prompts.confirm(
          `Your public profile doesn't say ${where}. Apps need that to find your agent. Add it?`,
          true,
        );
      if (!editProfile)
        prompts.print(
          `Your profile was left alone. The Agent app may ask you to choose a pod, because your profile doesn't say ${where}.`,
        );
    }
    await linkPrivateIndex(workspace, plan, editProfile);
    // Creates the agent's own folders, open to nobody but the owner.
    await workspace.initialize();
    agentWebId = draft.agentWebId ?? (await agentIdentity(workspace));
    await prepareGate(home, agentWebId, profile.webId);
    await workspace.introduce(agentWebId);
  } finally {
    await link.close();
  }
  await keep({ privateTypeIndex, agentWebId });
  prompts.print("Your agent has a private place in your pod.");

  heading("about you", 3, prompts.print);
  let ownerName = draft.ownerName;
  if (ownerName === undefined) {
    const answer = await prompts.ask("What should your agent call you?", profile.name);
    ownerName = answer
      .replace(/[^\p{L}\p{M}\p{N} .,'’-]/gu, "")
      .trim()
      .slice(0, 100);
    if (ownerName) await keep({ ownerName });
  }
  let timeZone = draft.timeZone;
  while (timeZone === undefined) {
    const answer = await prompts.ask(
      "Which time zone are you in?",
      Intl.DateTimeFormat().resolvedOptions().timeZone,
    );
    if (isTimeZone(answer)) timeZone = answer;
    else prompts.print("Type it like this: Europe/London");
  }
  await keep({ timeZone });

  heading("an AI model", 4, prompts.print);
  const model =
    draft.model === undefined ? await chooseModel(prompts, store, o.modelFetch) : draft.model;
  await keep({ model });
  const settings: AgentSettings = {
    version: 1,
    ownerWebId: profile.webId,
    ...(ownerName && { ownerName }),
    storageRoot,
    privateTypeIndex,
    agentWebId,
    timeZone,
    model,
  };
  await home.save(settings);
  return finish(o, settings);
}
