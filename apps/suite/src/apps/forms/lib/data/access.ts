// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { refuseRedirects } from "@jeswr/guarded-fetch";
import { createAccessClient, wacViewRefusal } from "@jeswr/pod-access";
import {
  type AgentRef,
  isRoleError,
  type PrincipalModes,
  readAccessModes,
  setGrants,
} from "@jeswr/pod-access/roles";
import type { StorageClient } from "@jeswr/storage-client";
import type { PodSession } from "@/lib/session/pod-session";
import { answersFolder, formDocument, PICTURE_NAME, picturesFolder } from "../form-url";
import { formFrom, picturesOf } from "../questions";
import { isPictureFile, exists as isThere, MAX_FORM_BYTES, makeFolder } from "./store";

/** Who may read a form and add an answer to it. */
export type Audience =
  | { kind: "anyone" }
  | { kind: "signed-in" }
  | { kind: "people"; webIds: readonly string[] };
export type FormAccess =
  /** `unopened`: nobody has ever been able to answer it. */
  /** `was`: who could answer until it closed just now, to offer them again. */
  | { status: "closed"; unopened?: true; was?: Audience }
  | { status: "open"; audience: Audience }
  /** Shared some other way, such as from Files. Nothing is changed until the owner says so. */
  | { status: "custom" };

export type FormAccessProblem =
  | "unsupported"
  | "unknown"
  | "custom"
  | "not-private"
  | "failed"
  | "stuck-open"
  | "pictures"
  | "folder-shared";
export class FormAccessError extends Error {
  constructor(
    readonly problem: FormAccessProblem,
    options?: ErrorOptions,
  ) {
    super(
      {
        unsupported:
          "Your storage can't let people add answers without also letting them see other people's, so this form can't be opened here.",
        unknown: "Couldn't check who can answer. Try again.",
        custom: "This form is already shared in another way. Make it private first, then open it.",
        "not-private":
          "Your storage didn't keep answers private when we checked, so the form was closed again.",
        failed: "Couldn't change who can answer. Below is how the form is shared now. Try again.",
        "stuck-open":
          "We couldn't close this form, so people may still be able to answer. Close it again, or check its sharing in Files.",
        pictures:
          "There are other files in this form's pictures folder. Check the folder in Files before sharing.",
        "folder-shared":
          "Your Forms folder is shared, and this form with it. Stop sharing that folder in Files.",
      }[problem],
      options,
    );
    this.name = "FormAccessError";
  }
}
export const MAX_PEOPLE = 50;

type Mode = PrincipalModes["modes"][number];
const agents = (audience: Audience): AgentRef[] =>
  audience.kind === "anyone"
    ? [{ type: "public" }]
    : audience.kind === "signed-in"
      ? [{ type: "authenticated" }]
      : audience.webIds.map((id) => ({ type: "webid", id }));
const kindOf = (url: string) => ({
  kind: url.endsWith("/") ? ("folder" as const) : ("resource" as const),
});
const nameOf = (agent: AgentRef) => ("id" in agent ? `${agent.type}:${agent.id}` : agent.type);

/** Who other than the owner has access, provided each has exactly `mode` and nothing else. */
function onlyWith(principals: readonly PrincipalModes[], owner: string, mode: Mode) {
  const others = principals.filter(
    ({ agent, modes }) => modes.length && !(agent.type === "webid" && agent.id === owner),
  );
  return others.every(({ modes }) => modes.length === 1 && modes[0] === mode)
    ? others.map(({ agent }) => agent)
    : undefined;
}
function audienceOf(found: readonly AgentRef[]): Audience | undefined {
  const [first] = found;
  if (found.length === 1 && first?.type === "public") return { kind: "anyone" };
  if (found.length === 1 && first?.type === "authenticated") return { kind: "signed-in" };
  const webIds = found.flatMap((agent) => (agent.type === "webid" ? [agent.id] : []));
  return webIds.length === found.length ? { kind: "people", webIds } : undefined;
}

export interface FormAccessControl {
  read(shape: string): Promise<FormAccess>;
  open(shape: string, audience: Audience): Promise<FormAccess>;
  /** Only the owner can open the form or its answers afterwards, whoever could before. */
  close(shape: string): Promise<void>;
  /**
   * Make the form's folder for pictures ready, before one is put there: whoever can see the form
   * now can see what is in it, and nobody else.
   */
  pictures(shape: string): Promise<void>;
}

/**
 * Opens a form for answers: its audience can read the form's own document, and can add documents
 * to its answers folder. They cannot list that folder, or read, change or remove what is in it:
 * what is inside inherits access for the owner alone. Its pictures are in a folder of their own,
 * which the audience can read. This is written as Web Access Control, where
 * adding is a permission of its own (Append). `session` and `storage` show a pod with ACP that way
 * too (`wacView`); every other storage is refused.
 */
export function createFormAccess(
  storage: StorageClient,
  session: Pick<PodSession, "fetch" | "webId" | "storageUrl" | "mode"> & {
    publicFetch?: typeof fetch;
  },
): FormAccessControl {
  const { webId, storageUrl: root } = session;
  const fetch = refuseRedirects(session.fetch);
  const roles = { fetch, root, webId, model: "wac" as const };
  // Every change below goes through the role functions first, which refuse anything but WAC, so the
  // storage is known to use it by the time this client writes.
  const grants = createAccessClient({
    storage: {
      ...storage,
      features: {
        ...storage.features,
        accessControl: {
          state: "available",
          evidence: "pod-access:setGrants(wac)",
          detail: { model: "wac" },
        },
      },
    },
  });
  const seal = async (url: string) => {
    // An open answers folder gives people Append on itself but nothing inside it, which the role
    // functions refuse to edit as one folder. Take those people out first.
    const { resource, members, governedBy } = await readAccessModes(url, {
      ...roles,
      ...kindOf(url),
    });
    const listed = new Map(
      [...resource, ...members].map(({ agent }) => [nameOf(agent), agent] as const),
    );
    if (governedBy === url)
      for (const agent of listed.values())
        if (agent.type === "public") await grants.revoke(url, { public: true });
        else if (agent.type === "authenticated") await grants.revoke(url, { authenticated: true });
        else if (agent.id !== webId) await grants.revoke(url, agent.id);
    const { failed } = await setGrants(
      [url],
      [{ agent: { type: "webid", id: webId }, role: "manager", inherited: false, source: url }],
      { ...roles, ...kindOf(url), ownOnly: true },
    );
    if (failed[0]) throw failed[0].error;
  };
  const exists = (url: string) => isThere(storage, url);
  const places = (shape: string) => ({
    form: formDocument(shape),
    folder: answersFolder(shape),
    pictures: picturesFolder(shape),
  });
  const share = async (url: string, audience: Audience, mode: Mode, inherit = false) => {
    for (const agent of agents(audience))
      await grants.share(
        url,
        {
          agent:
            agent.type === "public"
              ? { public: true }
              : agent.type === "authenticated"
                ? { authenticated: true }
                : (agent as { id: string }).id,
          modes: [mode],
        },
        { inherit },
      );
  };

  /** `behind`: some of the people who can see the form can't see its pictures yet. */
  async function look(shape: string): Promise<{ access: FormAccess; behind: boolean }> {
    const { form, folder, pictures } = places(shape);
    const [hasFolder, hasPictures] = await Promise.all([exists(folder), exists(pictures)]);
    const [document, answers, shown] = await Promise.all([
      readAccessModes(form, roles),
      hasFolder ? readAccessModes(folder, { ...roles, ...kindOf(folder) }) : undefined,
      hasPictures ? readAccessModes(pictures, { ...roles, ...kindOf(pictures) }) : undefined,
    ]);
    const access = accessOf(document, answers);
    const invited = access.status === "open" ? agents(access.audience).map(nameOf) : [];
    const seeing = [shown?.resource ?? [], shown?.members ?? []].map((principals) =>
      onlyWith(principals, webId, "read")?.map(nameOf),
    );
    // Fewer people is a step that didn't finish. Anyone else is something that was done elsewhere.
    if (!seeing.every((names) => names?.every((name) => invited.includes(name))))
      return { access: { status: "custom" }, behind: false };
    return {
      access,
      behind: hasPictures && seeing.some((names) => names?.length !== invited.length),
    };
  }
  const read = async (shape: string) => (await look(shape)).access;
  type Modes = Awaited<ReturnType<typeof readAccessModes>>;
  function accessOf(document: Modes, answers: Modes | undefined): FormAccess {
    const readers = onlyWith(document.resource, webId, "read");
    const senders = onlyWith(answers?.resource ?? [], webId, "append");
    // Nobody but the owner may have any access to what is inside the folder.
    const inside = onlyWith(answers?.members ?? [], webId, "append");
    if (!readers || !senders || !inside || inside.length) return { status: "custom" };
    const names = (found: readonly AgentRef[]) => found.map(nameOf).sort().join("\n");
    if (names(readers) !== names(senders)) return { status: "custom" };
    // Opening a form for the first time makes its answers folder.
    if (!senders.length)
      return answers ? { status: "closed" } : { status: "closed", unopened: true };
    const audience = audienceOf(senders);
    return audience ? { status: "open", audience } : { status: "custom" };
  }

  /** Ask the storage as a visitor would, rather than trusting the rules that were written. */
  async function check(shape: string, audience: Audience): Promise<boolean> {
    const { publicFetch } = session;
    // The demo's storage is this browser's own: there is no visitor to ask as.
    if (session.mode === "demo" || !publicFetch) return true;
    const { form, folder, pictures } = places(shape);
    const visit = refuseRedirects(publicFetch);
    const sees = async (url: string, method = "GET") =>
      (await visit(url, { method, credentials: "omit", cache: "no-store" })).ok;
    if ((await sees(form)) !== (audience.kind === "anyone")) return false;
    if (await sees(folder)) return false;
    if (await exists(pictures))
      for await (const { url } of storage.listAll(pictures, { revalidate: true })) {
        if (!url.startsWith(pictures) || !PICTURE_NAME.test(url.slice(pictures.length)))
          return false;
        if ((await sees(url, "HEAD")) !== (audience.kind === "anyone")) return false;
        break;
      }
    // Add a stand-in answer in the way the audience will, and look for it as a visitor.
    const name = `check-${crypto.randomUUID()}.ttl`;
    const sent = await (audience.kind === "anyone" ? visit : fetch)(folder, {
      method: "POST",
      headers: { "content-type": "text/turtle", slug: name },
      body: "",
      ...(audience.kind === "anyone" ? { credentials: "omit" as const } : {}),
    });
    if (!sent.ok) return false;
    // A Location header can point to somebody's real answer, even in this folder.
    // Only our own one-use name and the version we checked are ours to remove.
    const stored = new URL(name, folder).href;
    const { etag } = await storage.head(stored, { revalidate: true });
    if (!etag) return false;
    try {
      return !(await sees(stored));
    } finally {
      await storage.delete(stored, { ifMatch: etag });
    }
  }

  async function sharePictures(shape: string, audience: Audience) {
    // A default read grant reaches everything in the folder. Check what is
    // actually in the saved form before letting anyone else read the folder.
    const folder = picturesFolder(shape);
    const { dataset } = await storage.readRdf(formDocument(shape), {
      revalidate: true,
      maxBytes: MAX_FORM_BYTES,
    });
    const saved = picturesOf(formFrom(dataset, shape));
    for await (const { kind, url } of storage.listAll(folder, { revalidate: true })) {
      const name = url.slice(folder.length);
      if (
        kind !== "resource" ||
        !url.startsWith(folder) ||
        !saved.has(name) ||
        !isPictureFile(name, (await storage.head(url, { revalidate: true })).contentType)
      )
        throw new FormAccessError("pictures");
    }
    await share(folder, audience, "read", true);
  }
  async function close(shape: string) {
    const { form, folder, pictures } = places(shape);
    // Answers stop first. All are tried even if one fails, so that as little as possible is left.
    // Pictures come after the form: whoever adds one meanwhile looks at the form again afterwards.
    const sealFolder = async (url: string) => {
      if (await exists(url)) await seal(url);
    };
    const done = [
      await settle(sealFolder(folder)),
      await settle(seal(form)),
      await settle(sealFolder(pictures)),
    ];
    const failure = done.find((result) => result.status === "rejected");
    if (failure) throw failure.reason;
    if ((await read(shape)).status !== "closed") throw new FormAccessError("stuck-open");
  }

  /**
   * The pod's rules have become ones that can't be shown here, and a form opened before that still
   * is. Without an answers folder it never was.
   */
  async function mayBeOpen(shape: string, cause: unknown): Promise<boolean> {
    const refused = refusalUnder(cause);
    if (refused !== "open" && refused !== "unsupported") return false;
    return await exists(places(shape).folder).catch(() => true);
  }

  return {
    async read(shape) {
      try {
        return await read(shape);
      } catch (cause) {
        if (await mayBeOpen(shape, cause)) throw new FormAccessError("unknown", { cause });
        throw refusal(cause, "unknown");
      }
    },
    async close(shape) {
      try {
        await close(shape);
      } catch (cause) {
        if (await mayBeOpen(shape, cause)) throw new FormAccessError("stuck-open", { cause });
        throw refusal(cause, "stuck-open");
      }
    },
    async open(shape, audience) {
      const { form, folder, pictures } = places(shape);
      if (storage.protocol !== "solid") throw new FormAccessError("unsupported");
      const wanted = agents(audience);
      let hasPictures = false;
      if (!wanted.length || wanted.length > MAX_PEOPLE) throw new FormAccessError("failed");
      try {
        // This also finds out, before anything is made, whether the storage can do it at all.
        if ((await read(shape)).status === "custom") throw new FormAccessError("custom");
        await makeFolder(storage, folder);
        // Start from private, so that anyone who is not in the new audience loses access.
        await seal(folder);
        await seal(form);
        hasPictures = await exists(pictures);
        if (hasPictures) await seal(pictures);
      } catch (cause) {
        throw refusal(cause, "failed");
      }
      try {
        // Answers can be added, and pictures seen, before anyone can see the form, never the other
        // way round.
        await share(folder, audience, "append");
        if (hasPictures) await sharePictures(shape, audience);
        await share(form, audience, "read");
        const { access: now, behind } = await look(shape);
        // The first picture may have been added on another device in the meantime.
        if (behind) throw new FormAccessError("failed");
        if (
          now.status !== "open" ||
          agents(now.audience).map(nameOf).sort().join() !== wanted.map(nameOf).sort().join() ||
          !(await check(shape, audience))
        )
          throw new FormAccessError("not-private");
        return now;
      } catch (cause) {
        try {
          await close(shape);
        } catch {
          throw new FormAccessError("stuck-open", { cause });
        }
        throw refusal(cause, "failed");
      }
    },
    async pictures(shape) {
      const { pictures } = places(shape);
      try {
        await makeFolder(storage, pictures);
        const { access, behind } = await look(shape);
        if (access.status === "custom") throw new FormAccessError("custom");
        if (access.status !== "open" || !behind) return;
        await seal(pictures);
        await sharePictures(shape, access.audience);
        const now = await look(shape);
        if (now.access.status === "open" && !now.behind) return;
        // Closed, or opened to other people, while this was going on.
        await seal(pictures);
      } catch (cause) {
        const problem = refusal(cause, "failed");
        // Where no form can be opened, only its author ever sees the picture.
        if (problem.problem === "unsupported" && !(await mayBeOpen(shape, cause))) return;
        throw problem;
      }
      throw new FormAccessError("failed");
    },
  };
}

async function settle(work: Promise<void>): Promise<PromiseSettledResult<void>> {
  const [result] = await Promise.allSettled([work]);
  return result;
}
/** Why the pod's rules could not be shown as Web Access Control, under what the caller made of it. */
function refusalUnder(cause: unknown): ReturnType<typeof wacViewRefusal> {
  for (let error = cause; error instanceof Error; error = error.cause) {
    const refused = wacViewRefusal(error);
    if (refused) return refused;
  }
  return undefined;
}
function refusal(cause: unknown, otherwise: FormAccessProblem): FormAccessError {
  if (cause instanceof FormAccessError) return cause;
  const refused = refusalUnder(cause);
  if (
    (isRoleError(cause) && cause.code === "unsupported") ||
    refused === "unsupported" ||
    refused === "open"
  )
    return new FormAccessError("unsupported", { cause });
  return new FormAccessError(refused === "inherited" ? "folder-shared" : otherwise, { cause });
}
