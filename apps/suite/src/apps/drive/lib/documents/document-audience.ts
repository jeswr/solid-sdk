// AUTHORED-BY Codex GPT-6
/** The selected public or group rule on a real app document, never on its bookmark. */
import type { PodSession } from "@/lib/session/types";
import { isStrongEtag } from "@/lib/strong-etag";
import {
  ShareError,
  type ShareWriteOptions,
  type SharingAdapter,
  type SharingState,
} from "@/shell/share/types";
import type { DocumentSharingSnapshot } from "../../../docs/lib/sharing/document-sharing";
import { loadSharing, type SharingSnapshot } from "../sharing/adapter";
import { DriveSharingAdapter } from "../sharing/share-adapter";
import { type AudienceChange, type AudienceRole, audienceName } from "./audience";
import {
  type AccessResult,
  checkWorkbook,
  deckAccess,
  type FolderDocument,
  noteAccess,
} from "./document-access";
import { changeGroupAccess, checkGroup, checkGroupTarget, groupRole } from "./group-access";
import { appOfDocument } from "./shortcuts";

export class SeparateAccess extends Error {
  constructor(change: AudienceChange, detail?: string) {
    super(
      detail ??
        `${audienceName(change)} has different access here. It hasn't been changed. Review sharing in the document.`,
    );
  }
  static atRole(change: AudienceChange, role: AudienceRole) {
    if (!role) return new SeparateAccess(change);
    return new SeparateAccess(
      change,
      `${audienceName(change)} has different access here and still has ${role === "editor" ? "Editor" : "Viewer"} access. Review sharing in the document.`,
    );
  }
}

const incomplete = () => new Error("Couldn't confirm access to every part of the document.");
const linkRole = (snapshot: SharingSnapshot) =>
  snapshot.state.link === "none" ? null : snapshot.state.link;

function roleAt(snapshot: SharingSnapshot, change: AudienceChange): AudienceRole {
  if (snapshot.contentsDiffer) throw new SeparateAccess(change);
  if (change.kind === "public") {
    if (snapshot.state.general.inherited) throw new SeparateAccess(change);
    return linkRole(snapshot);
  }
  try {
    return groupRole(snapshot, change.id);
  } catch {
    throw new SeparateAccess(change);
  }
}

function editable(state: SharingState) {
  if (
    !state.canManage ||
    state.readOnly ||
    state.pendingAccess ||
    state.grantDisabledReason ||
    state.warning ||
    state.updateWarning
  )
    throw incomplete();
}

type Confirm = () => Promise<void>;

/** The role writer requires a version for each existing access document. Learn that
 * during the read-only check, before changing the folder. */
function requireVersion(etag: string | null) {
  if (!isStrongEtag(etag?.replace(/^W\//, "")))
    throw new Error("The pod didn't provide a version of its sharing rules.");
}

/** A read-only load, including for files that still inherit. Public and group writes have
 * separate paths. An app catching up its other readers must not change any of their grants. */
class AudienceFiles extends DriveSharingAdapter {
  readonly seen = new Map<string, SharingSnapshot>();
  constructor(
    private readonly account: PodSession,
    private readonly target: string,
    private readonly change: AudienceChange,
    private readonly signal: AbortSignal,
  ) {
    super(account, {
      load: (session, url) =>
        loadSharing(
          {
            ...session,
            fetch: async (input, init) => {
              const response = await session.fetch(input, init);
              if (response.ok && (init?.method ?? "GET") === "GET")
                requireVersion(response.headers.get("etag"));
              return response;
            },
          },
          url,
        ),
    });
  }
  override async load(url: string, signal: AbortSignal) {
    this.seen.delete(url);
    if (this.change.kind === "group") await checkGroupTarget(this.account, url);
    const state = await super.load(url, signal);
    const snapshot = this.snapshot(url);
    if (!snapshot) throw incomplete();
    this.seen.set(url, snapshot);
    if (this.change.kind === "group") {
      const role = roleAt(snapshot, this.change);
      state.groupRoles = new Map(role ? [[this.change.id, role]] : []);
    }
    return state;
  }
  override async setPerson() {
    // A link change can ask to catch up individual readers on an image. Leave them alone.
  }
  private beforeWrite(url: string, role: AudienceRole) {
    const { change } = this;
    const prior = this.seen.get(url);
    if (!prior) throw incomplete();
    const previous = roleAt(prior, change);
    if (previous === role) return false;
    // Only the document and the pictures selected by the app's adapter may be written.
    if (url === this.target) {
      if (previous !== change.before || role !== change.role) throw new ShareError("conflict");
    } else if (previous === "editor" || (role && (role !== "viewer" || change.narrowOnly))) {
      throw new ShareError("would-grant");
    }
    this.signal.throwIfAborted();
    return true;
  }
  override async setGeneral(
    url: string,
    general: SharingState["general"],
    opts?: ShareWriteOptions,
  ) {
    if (this.change.kind !== "public") throw new ShareError("unsupported");
    const role = general.mode === "restricted" ? null : general.role;
    if (role !== null && role !== "viewer" && role !== "editor")
      throw new ShareError("unsupported");
    if (this.beforeWrite(url, role))
      await super.setGeneral(url, general, { ...opts, signal: this.signal });
  }
  async setGroup(url: string, id: string, role: AudienceRole) {
    if (this.change.kind !== "group" || this.change.id !== id) throw new ShareError("unsupported");
    if (!this.beforeWrite(url, role)) return;
    const prior = this.seen.get(url);
    if (!prior) throw incomplete();
    await changeGroupAccess(
      this.account,
      url,
      {
        ...this.change,
        before: roleAt(prior, this.change),
        role,
      },
      this.signal,
    );
  }
}

/** The Docs adapter accounts for history, annotations, comments and uploads. Check every
 * policy before writing the first. On a retry only the old and requested roles are valid. */
async function prepareDocs(
  session: PodSession,
  url: string,
  change: AudienceChange,
  signal: AbortSignal,
  confirm: Confirm,
  retry: boolean,
) {
  const { loadDocumentSharing, applyDocumentSharing, documentLinksMatch, documentGroupParts } =
    await import("../../../docs/lib/sharing/document-sharing");
  const adapter = new DriveSharingAdapter(session, {
    load: loadDocumentSharing,
    apply: applyDocumentSharing,
  });
  const load = async () => {
    editable(await adapter.load(url, signal));
    return adapter.snapshot(url) as DocumentSharingSnapshot;
  };
  const doc = await load();
  for (const version of doc.pins.values()) {
    if (version.startsWith("200 ")) requireVersion(version.slice(4));
  }
  const roles = retry ? [change.before, change.role] : [change.before];
  const prior = roleAt(doc, change);
  if (!roles.includes(prior)) throw SeparateAccess.atRole(change, prior);
  const parts = documentGroupParts(doc);
  if (change.kind === "public") {
    if (
      !documentLinksMatch(
        doc,
        roles.map((role) => role ?? "none"),
      )
    )
      throw new SeparateAccess(change);
  } else {
    for (const { part, role } of parts) {
      await checkGroupTarget(session, part.resource);
      if (!roles.map(role).includes(roleAt(part, change))) throw new SeparateAccess(change);
    }
  }
  return async () => {
    await confirm();
    if (change.kind === "public") {
      await adapter.setGeneral(url, generalChoice(change.role), {
        signal,
        narrowOnly: change.narrowOnly,
      });
    } else {
      // Follow Docs' group order. Never open the version history if the entry point
      // refused the group. On withdrawal keep the group listed until all parts close.
      for (const { part, role, handler } of change.narrowOnly ? parts.reverse() : parts) {
        const wanted = role(change.role);
        const before = roleAt(part, change);
        if (before === wanted) continue;
        await confirm();
        if (handler) {
          await checkGroup(session, change);
          await handler.change(change.id, wanted, signal, before);
        } else {
          await changeGroupAccess(
            session,
            part.resource,
            { ...change, before, role: wanted },
            signal,
          );
        }
      }
    }
    const after = await load();
    if (roleAt(after, change) !== change.role) throw incomplete();
    if (change.kind === "public") {
      if (after.needsSave) throw incomplete();
    } else if (
      documentGroupParts(after).some(({ part, role }) => roleAt(part, change) !== role(change.role))
    ) {
      throw incomplete();
    }
    return otherAccess(after, change);
  };
}

function generalChoice(role: AudienceRole): SharingState["general"] {
  return role ? { mode: "link", role } : { mode: "restricted" };
}

function otherAccess(snapshot: SharingSnapshot, change: AudienceChange) {
  if (!change.narrowOnly) return;
  if (change.kind === "group" && snapshot.state.link !== "none")
    return "Anyone with the link can still open this document.";
  if (snapshot.state.groups?.some((id) => change.kind !== "group" || id !== change.id))
    return "Access through another group may still apply.";
}

export async function prepareAudienceDocument(
  account: PodSession,
  document: FolderDocument,
  change: AudienceChange,
  signal: AbortSignal,
  confirm: Confirm,
  retry = false,
): Promise<() => Promise<AccessResult>> {
  const { url, app } = document;
  if (appOfDocument(url, account.storageUrl) !== app) throw incomplete();
  signal.throwIfAborted();
  // An app can write several independent policies. Check the current location
  // and folder access at each actual write, even inside an adapter or SDK call.
  const session: PodSession = {
    ...account,
    fetch: async (input, init) => {
      const method = init?.method ?? (input instanceof Request ? input.method : "GET");
      if (!["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase())) {
        await confirm();
        signal.throwIfAborted();
      }
      return account.fetch(input, init);
    },
  };
  if (app === "docs") {
    const apply = await prepareDocs(session, url, change, signal, confirm, retry);
    return async () => ({ added: false, remaining: await apply() });
  }

  const files = new AudienceFiles(session, url, change, signal);
  let adapter: SharingAdapter;
  let pictures: readonly string[] = [];
  let former: readonly string[] = [];
  let keptPictures: (() => ReadonlySet<string>) | undefined;
  let unseen: ((state: SharingState) => number | undefined) | undefined;
  if (app === "slides") {
    const sharing = await deckAccess(session, url, files);
    adapter = sharing;
    pictures = sharing.pictures;
    if (!change.role) former = await sharing.formerPictures();
  } else if (app === "notes") {
    const note = await noteAccess(
      session,
      url,
      files,
      !change.role,
      new DriveSharingAdapter(session),
    );
    adapter = note.adapter;
    pictures = note.adapter.images;
    if (!change.role) former = note.adapter.earlierImages;
    keptPictures = note.keptPictures;
    unseen = note.adapter.unseenBy.bind(note.adapter);
  } else {
    const { WorkbookSharingAdapter } = await import("../../../sheets/lib/sharing");
    adapter = new WorkbookSharingAdapter(session, files);
  }
  const state = await adapter.load(url, signal);
  editable(state);
  const before = files.seen.get(url);
  if (!before) throw incomplete();
  const prior = roleAt(before, change);
  if (prior !== change.before && !(retry && prior === change.role))
    throw SeparateAccess.atRole(change, prior);
  // Notes holds back pictures that an editor may have linked from a private note.
  // Don't share the note first and then ask the owner to retry an impossible grant.
  if (!change.narrowOnly && unseen && unseen(state) !== 0)
    throw new SeparateAccess(
      change,
      "A picture has different access. The note and its pictures were left unchanged. Review sharing in Notes.",
    );
  for (const picture of former) editable(await files.load(picture, signal));
  for (const picture of [...pictures, ...former]) {
    const part = files.seen.get(picture);
    if (!part) throw incomplete();
    const role = roleAt(part, change);
    if (role === "editor" || (change.role && change.before && !role))
      throw new SeparateAccess(change);
  }
  return async () => {
    await confirm();
    const opts = { signal, narrowOnly: change.narrowOnly };
    if (change.kind === "public") await adapter.setGeneral(url, generalChoice(change.role), opts);
    else {
      if (!adapter.setGroup) throw incomplete();
      await adapter.setGroup(url, change.id, change.role, opts);
    }
    let remaining: string | undefined;
    if (app === "sheets" && change.narrowOnly && adapter.clearInside) {
      const agent =
        change.kind === "group"
          ? { type: "group" as const, id: change.id }
          : { type: "public" as const };
      remaining = await checkWorkbook(adapter.clearInside.bind(adapter), url, agent, signal);
    }
    editable(await adapter.load(url, signal));
    const after = files.seen.get(url);
    if (!after || roleAt(after, change) !== change.role) throw incomplete();
    const kept = keptPictures?.();
    for (const [file, snapshot] of files.seen) {
      if (file === url) continue;
      const role = roleAt(snapshot, change);
      if (!change.role && role) {
        if (!kept?.has(file)) throw incomplete();
        remaining = "Some pictures are still shared through other notes.";
      } else if (change.role && pictures.includes(file) && role !== "viewer") throw incomplete();
    }
    return { added: false, remaining: remaining ?? otherAccess(after, change) };
  };
}
