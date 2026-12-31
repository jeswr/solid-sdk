// AUTHORED-BY Codex GPT-6
/** Change the person in the app that owns the document, including its other files. */
import { shareRoleRank, sharingGrantPolicy } from "@jeswr/suite-ui/sharing";
import { appFolderFetch } from "@/lib/app-folder";
import type { PodSession } from "@/lib/session/pod-session";
import type { AgentRef, InsideAccess } from "../../../../shell/share/inside-access";
import type { SharingAdapter, SharingState } from "../../../../shell/share/types";
import type { CommentRoles } from "../../../slides/lib/data/comment-access";
import type { DocumentApp } from "../client/client";
import { DriveSharingAdapter } from "../sharing/share-adapter";
import { appOfDocument } from "./shortcuts";

export interface FolderDocument {
  readonly shortcut: string;
  readonly url: string;
  readonly name: string;
  readonly app: DocumentApp;
}

export interface PersonChange {
  readonly kind?: never;
  readonly webId: string;
  readonly role: "viewer" | "editor" | null;
  /** A downgrade must never invite somebody to a private document. */
  readonly narrowOnly: boolean;
}

export interface DocumentAccess {
  adapter: SharingAdapter;
  /** Check parts the app doesn't include in the people list. */
  check?: (state: SharingState) => Promise<string | undefined>;
}

const incomplete = () => new Error("Couldn't confirm access to every part of the document.");

/** The app's regular sharing action may also catch up every *other* reader and a
 * public link on a picture. A folder change only authorizes the named person. */
async function selectedFiles(session: PodSession, webId: string) {
  const { VerifiedWacSharingAdapter } = await import(
    "../../../../shell/share/verified-wac-adapter"
  );
  const files = new VerifiedWacSharingAdapter(session);
  const seen = new Map<string, SharingState | undefined>();
  const adapter: SharingAdapter = {
    async load(url, signal) {
      seen.set(url, undefined);
      const state = await files.load(url, signal);
      seen.set(url, state);
      return state;
    },
    async setPerson(url, person, role, options) {
      if (person === webId) await files.setPerson(url, person, role, options);
    },
    async setGeneral() {
      // Keep the picture's link access exactly as it was.
    },
  };
  return {
    adapter,
    // Each app reloads its current pictures after a change. A successful call can
    // still leave one private, for instance if the document already had this role.
    check(
      target: string,
      pictures: readonly string[],
      change: PersonChange,
      keptByOtherNotes?: ReadonlySet<string>,
    ) {
      if (change.role && !change.narrowOnly)
        for (const url of pictures) {
          const state = seen.get(url);
          if (!state?.people.some((person) => person.webId === webId)) throw incomplete();
        }
      let remaining: string | undefined;
      if (change.narrowOnly)
        for (const [url, state] of seen) {
          if (url === target) continue;
          if (!state?.canManage || state.readOnly || state.pendingAccess) throw incomplete();
          // A grant may have been restored between the app's write and its final
          // read. A different note can legitimately keep this particular picture.
          const grant = state.people.find((person) => person.webId === webId);
          if (grant && (!change.role || shareRoleRank[grant.role] > shareRoleRank[change.role])) {
            if (!keptByOtherNotes?.has(url)) throw incomplete();
            remaining = "Some pictures are still shared through other notes.";
          }
          if (state.general.mode !== "restricted" || state.groups?.length)
            remaining ??= "Some pictures may still be available through a link or group.";
        }
      return remaining;
    },
  };
}

export async function deckAccess(session: PodSession, url: string, files: SharingAdapter) {
  const [{ connectSlides }, { DeckSharingAdapter }] = await Promise.all([
    import("../../../slides/lib/data/connect"),
    import("../../../slides/lib/sharing"),
  ]);
  const repository = await connectSlides(session);
  const { deck } = await repository.read(url);
  return new DeckSharingAdapter(session, url, deck, () => repository.pictures(url), files);
}

export async function noteAccess(
  session: PodSession,
  url: string,
  files: SharingAdapter,
  removing: boolean,
  others?: SharingAdapter,
) {
  const [
    { createNotesStore },
    { NoteSharingAdapter },
    { picturesShared, picturesToClose },
    { noteImages },
  ] = await Promise.all([
    import("../../../notes/lib/model/store"),
    import("../../../notes/lib/sharing"),
    import("../../../notes/state/share-pictures"),
    import("../../../notes/lib/images"),
  ]);
  await picturesShared(url);
  const store = createNotesStore({
    fetch: appFolderFetch(session, "notes"),
    podRoot: session.storageUrl,
    webId: session.webId,
  });
  const note = await store.read(url);
  if (!note) throw incomplete();
  const revisions = [
    ...note.revisions,
    ...picturesToClose(session.webId, url).map((src) => ({ body: `<img src="${src}">` })),
  ];
  let all: Awaited<ReturnType<typeof store.list>> | undefined;
  const adapter = new NoteSharingAdapter(
    { ...note, revisions },
    session,
    files,
    () => {
      if (!all || store.incomplete) throw incomplete();
      return all;
    },
    others,
  );
  // Some pictures are also in another note. Consult its readers before withdrawing
  // anything. If the list failed, Notes leaves the picture alone and reports it.
  if (removing && (adapter.images.length || revisions.length))
    all = await Promise.all([
      store.list("active"),
      store.list("archived"),
      store.list("trashed"),
    ]).then(
      (lists) => lists.flat(),
      () => undefined,
    );
  function keptPictures() {
    const kept = new Set<string>();
    for (const note of adapter.kept?.notes ?? [])
      for (const { body } of [note, ...(note.revisions ?? [])])
        for (const { src } of noteImages(body, session.storageUrl)) kept.add(src);
    return kept;
  }
  return { adapter, keptPictures };
}

async function documentAccess(
  session: PodSession,
  { app, url }: FolderDocument,
  change: PersonChange,
): Promise<DocumentAccess> {
  const { webId, role } = change;
  switch (app) {
    case "docs": {
      const { loadDocumentSharing, applyDocumentSharing } = await import(
        "../../../docs/lib/sharing/document-sharing"
      );
      const adapter = new DriveSharingAdapter(session, {
        load: loadDocumentSharing,
        apply: async (session, snapshot, selection) => {
          // Matching all the parts of a document can change *other* people's access. The
          // folder checkbox is consent for this person alone. Leave other repairs to Docs.
          if (snapshot.needsSave) {
            const { companions } = snapshot as Awaited<ReturnType<typeof loadDocumentSharing>>;
            const others = (state: typeof snapshot.state) =>
              JSON.stringify([
                state.link,
                state.public,
                state.people
                  .filter((person) => person.webId !== webId)
                  .map((person) => [person.webId, person.role])
                  .sort(),
              ]);
            for (const { state } of companions) {
              if (others(state) !== others(snapshot.state)) throw incomplete();
              // Docs applies the main selection to its history as well. A partial
              // change may have left that history private, or shared more widely
              // with this person. Neither is consent to reverse direction here.
              const prior = state.people.find((person) => person.webId === webId);
              if (
                role &&
                (change.narrowOnly
                  ? !prior
                  : prior && shareRoleRank[prior.role] > shareRoleRank[role])
              )
                throw incomplete();
            }
          }
          return applyDocumentSharing(session, snapshot, selection);
        },
      });
      return {
        adapter,
        check: async () => {
          const fresh = adapter.snapshot(url) as Awaited<ReturnType<typeof loadDocumentSharing>>;
          if (fresh.needsSave) throw incomplete();
          if (change.narrowOnly && fresh.companions.some((part) => part.state.groups?.length))
            return "Some parts of the document may still be available through a group.";
          return undefined;
        },
      };
    }
    case "sheets": {
      const { WorkbookSharingAdapter } = await import("../../../sheets/lib/sharing");
      return { adapter: new WorkbookSharingAdapter(session) };
    }
    case "slides": {
      const [{ CommentSharingAdapter }, { CommentAccess }] = await Promise.all([
        import("../../../slides/lib/comment-sharing"),
        import("../../../slides/lib/data/comment-access"),
      ]);
      const comments = new CommentAccess(session, url);
      const files = await selectedFiles(session, webId);
      const sharing = await deckAccess(session, url, files.adapter);
      // A presentation editor whose comments are private must not gain access when a
      // different person is added. Keep the other roles from the conditional read.
      let before: CommentRoles;
      return {
        adapter: new CommentSharingAdapter(sharing, {
          read: async () => {
            before = await comments.read();
            return before;
          },
          write: (roles) => {
            const next = new Map(before);
            const wanted = roles.get(webId);
            if (before.get(webId) === wanted) return Promise.resolve();
            if (wanted) next.set(webId, wanted);
            else next.delete(webId);
            return comments.write(next);
          },
        }),
        check: async () => {
          if ((await comments.read()).get(webId) !== (role === "editor" ? "editor" : undefined))
            throw incomplete();
          return files.check(url, sharing.pictures, change);
        },
      };
    }
    case "notes": {
      const files = await selectedFiles(session, webId);
      const { adapter, keptPictures } = await noteAccess(session, url, files.adapter, !role);
      return {
        adapter,
        check: async () => files.check(url, adapter.images, change, keptPictures()),
      };
    }
  }
}

export async function checkWorkbook(
  clear: NonNullable<SharingAdapter["clearInside"]>,
  url: string,
  agent: AgentRef,
  signal: AbortSignal,
) {
  let remaining: string | undefined;
  let from: InsideAccess["next"];
  const visited = new Set<string>();
  do {
    signal.throwIfAborted();
    const inside: InsideAccess = await clear(url, agent, {
      signal,
      ...(from ? { from } : {}),
    });
    if (inside.unchecked.length) throw incomplete();
    if (inside.remaining.length) remaining = "Some spreadsheet files have separate access.";
    from = inside.next;
    if (from) {
      const key = JSON.stringify(from);
      if (from.folder !== url || visited.has(key)) throw incomplete();
      visited.add(key);
    }
  } while (from);
  return remaining;
}

export interface AccessResult {
  readonly added: boolean;
  readonly remaining?: string | undefined;
}

/** An adapter returning successfully is insufficient. Read back the person and any warnings. */
export async function changeDocumentAccess(
  session: PodSession,
  document: FolderDocument,
  change: PersonChange,
  signal: AbortSignal,
  confirm: () => Promise<void>,
  {
    open = documentAccess,
    inviting,
  }: {
    open?: typeof documentAccess;
    inviting?: Set<string> | undefined;
  } = {},
): Promise<AccessResult> {
  const { webId, role, narrowOnly } = change;
  const { url, app } = document;
  if (session.webId === webId || appOfDocument(url, session.storageUrl) !== app) throw incomplete();
  signal.throwIfAborted();
  // Some app adapters can create a private ACL while loading a previously
  // unshared document. Check the pointer and folder before even that first write.
  await confirm();
  signal.throwIfAborted();
  const { adapter, check } = await open(session, document, change);
  const current = await adapter.load(url, signal);
  const person = current.people.find((entry) => entry.webId === webId);
  if (!current.canManage || current.readOnly || current.pendingAccess) throw incomplete();
  // Adding someone to a folder doesn't demote an existing editor. Reducing a folder
  // role doesn't add someone to documents they couldn't open before.
  if (role && !narrowOnly && person && shareRoleRank[person.role] > shareRoleRank[role])
    return { added: false };
  const keep = role && narrowOnly && (!person || shareRoleRank[person.role] < shareRoleRank[role]);
  if (
    !keep &&
    (person?.role === "owner" ||
      person?.inherited ||
      !sharingGrantPolicy(current).allowsPerson(person?.role, role))
  )
    throw incomplete();
  await confirm();
  signal.throwIfAborted();
  const adding = !keep && !!role && (!person || shareRoleRank[person.role] < shareRoleRank[role]);
  // A write may land even if a later verification fails. A retry can confirm
  // that invitation without creating one for a reader who was already there.
  if (adding) inviting?.add(url);
  // Also replay a removal when the main document is already clear. A previous attempt
  // may still have left a comment, picture, or other workbook member open.
  if (!keep) await adapter.setPerson(url, webId, role, { signal, narrowOnly });
  // Even a private entry point can have shared sheets, pictures, history or
  // comments. Keep checking the other ways this person might still have access.
  let remaining: string | undefined;
  if (narrowOnly && app === "sheets" && adapter.clearInside) {
    remaining = await checkWorkbook(
      adapter.clearInside.bind(adapter),
      url,
      { type: "webid", id: webId },
      signal,
    );
  }
  // Even when there was nothing to narrow, a grant may have changed while
  // checking the folder and its bookmark. Only the fresh state can settle this.
  const after = await adapter.load(url, signal);
  const verified = after.people.find((entry) => entry.webId === webId);
  if (
    (keep
      ? verified && shareRoleRank[verified.role] > shareRoleRank[role]
      : (verified?.role ?? null) !== role) ||
    !after.canManage ||
    after.readOnly ||
    after.updateWarning ||
    after.pendingAccess ||
    after.behind?.people.includes(webId) ||
    after.grantDisabledReason ||
    after.warning
  )
    throw incomplete();
  remaining = (await check?.(after)) ?? remaining;
  if (narrowOnly && (after.general.mode !== "restricted" || after.groups?.length))
    remaining ??= "Access through a link or group may still apply.";
  // A folder editor could move the pointer or change the person's role while
  // the app is updating pictures or comments. Don't announce a stale result.
  await confirm();
  signal.throwIfAborted();
  return {
    added: adding || (!!role && !!inviting?.has(url)),
    remaining,
  };
}
