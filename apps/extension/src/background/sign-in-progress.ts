// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/**
 * Follows one sign-in from the click to what comes after it. The provider's window closes the
 * toolbar popup, so the worker keeps what the person was doing: it opens the save window when
 * they were saving, and tells the next popup how it went otherwise.
 *
 * What was typed is kept in session storage only, which Chrome never writes to disk, and goes
 * at sign-out.
 */
import type { ActionResult, SignInRequest } from '../shared/messages';
import { plainText } from '../shared/plain-text';
import type { LocalDraftRequest, SignInState, SignInStepRequest } from '../shared/sign-in';
import type { HeldSave } from './save/worker';
import { SignInError } from './sign-in-address';

const KEY = 'solid:sign-in';
/** After this, "Signed in as" would answer a question nobody is asking any more. */
const CONFIRM_MS = 10 * 60_000;
const NO_DRAFT = 'That page is no longer waiting to be saved.';
const KEEP_FAILED = 'We couldn’t keep your changes for sign-in. Your form is still here.';

interface Pending extends HeldSave {
  readonly id: string;
  readonly owner: string;
  /** A recovery copy stays out of the way until this document closes. */
  readonly documentId?: string;
  readonly profileId?: string;
}

interface Kept {
  readonly address?: string;
  readonly error?: string;
  readonly drafts?: readonly Pending[];
  readonly signedIn?: { readonly as: string; readonly at: number };
}

export interface SignInProgressDependencies {
  /** Owners whose explicit sign-out is still clearing browser storage. */
  readonly clearing?: ReadonlyMap<string, string>;
  /** The verified owner of the selected account, while it is available for saving. */
  owner?(profileId: string): Promise<string | undefined>;
  /** The page behind the popup, read when the sign-in starts. */
  page(request: { tabId: number; address?: string; title?: string }): Promise<HeldSave | undefined>;
  typed(request: { draft: unknown; typed: unknown }): HeldSave | undefined;
  openSave(held: HeldSave): Promise<void>;
  /** Ask the open surfaces to read the state again. */
  changed(): void;
}

/** One sign-in under way. */
export interface Attempt {
  readonly signal: AbortSignal;
  opened(windowId: number): void;
  succeeded(name: string, webId: string): Promise<void>;
  failed(message: string): Promise<void>;
  /** What comes next, once the new account is ready to use. */
  carryOn(): Promise<void>;
}

/** Without a definite answer, keep the draft and let the person reopen it. */
async function stillOpen(
  sender: chrome.runtime.MessageSender | undefined,
): Promise<boolean | undefined> {
  if (!sender?.documentId || !chrome.runtime.getContexts) return undefined;
  const open = await chrome.runtime
    .getContexts({ documentIds: [sender.documentId] })
    .catch(() => undefined);
  return open && open.length > 0;
}

/** The address without its scheme, as the person would say it. */
function spoken(address: string): string {
  try {
    return new URL(address).host || address;
  } catch {
    return address;
  }
}

export class SignInProgress {
  private current:
    | {
        readonly with: string;
        readonly address: string;
        owner?: string;
        readonly stop: AbortController;
        windowId?: number;
      }
    | undefined;

  private tail: Promise<unknown> = Promise.resolve();
  constructor(private readonly deps: SignInProgressDependencies) {}

  private async kept(): Promise<Kept> {
    return ((await chrome.storage.session?.get(KEY))?.[KEY] as Kept | undefined) ?? {};
  }
  private update(change: (kept: Kept) => Kept | Promise<Kept>): Promise<void> {
    const run = this.tail.then(async () => {
      const previous = await this.kept();
      const updated = await change(previous);
      if (updated !== previous && chrome.storage.session)
        await chrome.storage.session.set({ [KEY]: updated });
    });
    this.tail = run.catch(() => {});
    return run;
  }

  // A toolbar popup can disappear on the next click. Keep edits as they arrive, coalescing
  // changes still waiting for storage. A closed window cannot overwrite another window's work.
  private readonly writing = new Map<string, symbol>();
  async remember(documentId: string, form?: LocalDraftRequest['form']): Promise<ActionResult> {
    const turn = Symbol();
    this.writing.set(documentId, turn);
    try {
      await this.update(async (kept) => {
        if (this.writing.get(documentId) !== turn) return kept;
        const drafts = kept.drafts ?? [];
        const rest = drafts.filter((draft) => draft.documentId !== documentId);
        if (!form) return rest.length === drafts.length ? kept : { ...kept, drafts: rest };
        const held = this.deps.typed(form);
        // Once verified this form may keep its edits through expiry. Explicit sign-out
        // drains this same writer and removes the binding before it can be used again.
        const prior = drafts.find(
          (draft) => draft.documentId === documentId && draft.profileId === form.profileId,
        );
        const owner = prior?.owner ?? (await this.deps.owner?.(form.profileId));
        if (
          !chrome.storage.session ||
          !held ||
          !owner ||
          owner !== form.webId ||
          this.deps.clearing?.has(owner)
        )
          throw new Error(NO_DRAFT);
        return {
          ...kept,
          drafts: [
            { ...held, owner, id: crypto.randomUUID(), documentId, profileId: form.profileId },
            ...rest,
          ],
        };
      });
      return { ok: true };
    } catch {
      return { error: 'We couldn’t keep a draft. Keep this form open until you save.' };
    } finally {
      if (this.writing.get(documentId) === turn) this.writing.delete(documentId);
    }
  }

  /** Only discard the exact recovery copy that was being saved. A side panel can
   * have another page or another account in the same document by the time it finishes. */
  async saving<T extends ActionResult>(
    documentId: string,
    profileId: string,
    save: () => Promise<T>,
  ): Promise<T> {
    let id: string | undefined;
    await this.update((kept) => {
      id = kept.drafts?.find((d) => d.documentId === documentId && d.profileId === profileId)?.id;
      return kept;
    }).catch(() => {});
    const result = await save();
    if (result.ok && id) {
      await this.update((kept) => {
        const drafts = kept.drafts?.filter((d) => d.id !== id);
        return drafts?.length === kept.drafts?.length ? kept : { ...kept, drafts };
      }).catch(() => {});
    }
    return result;
  }

  /** Serialize handing a draft to a window with discarding it and signing out. */
  private async resume(id?: string): Promise<ActionResult> {
    let result: ActionResult = { error: NO_DRAFT };
    await this.update(async (kept) => {
      const { drafts = [] } = kept;
      const draft = drafts.find((item) => item.id === id);
      if (!draft || this.deps.clearing?.has(draft.owner)) return kept;
      try {
        await this.deps.openSave(draft);
        result = { ok: true };
        return { drafts: drafts.filter((item) => item !== draft) };
      } catch {
        result = { error: 'We couldn’t open the save window. Your draft is still here.' };
        return { ...kept, error: result.error };
      }
    });
    this.deps.changed();
    return result;
  }

  async begin(
    { address, next }: Pick<SignInRequest, 'address' | 'next'>,
    sender: chrome.runtime.MessageSender | undefined,
  ): Promise<Attempt> {
    if (this.current) throw new SignInError('Finish the sign-in already in progress first.');
    const typedAddress = typeof address === 'string' ? address.slice(0, 2_048) : '';
    const typed = next?.save === 'typed' ? this.deps.typed(next) : undefined;
    if (
      next?.save === 'typed' &&
      (!typed || !typedAddress || address !== typedAddress || !chrome.storage.session)
    )
      throw new SignInError(KEEP_FAILED);
    const stop = new AbortController();
    const mine = {
      with: plainText(spoken(typedAddress), 80),
      address: typedAddress,
      stop,
    } as NonNullable<SignInProgress['current']>;
    this.current = mine;
    const end = () => {
      if (this.current === mine) this.current = undefined;
    };
    // Read now, while the page is still the one the person is looking at.
    const page = next?.save === 'page' ? this.deps.page(next).catch(() => undefined) : undefined;
    let pending: Pending | undefined;
    try {
      await this.update(({ drafts = [] }) => {
        if (typed) {
          const live = drafts.find(
            (d) => d.documentId && d.documentId === sender?.documentId && d.owner === typedAddress,
          );
          pending = { ...live, ...typed, id: crypto.randomUUID(), owner: typedAddress };
        } else if (next?.save === 'held') {
          pending = drafts.find((draft) => draft.id === next.id);
          if (!pending || this.deps.clearing?.has(pending.owner)) throw new SignInError(NO_DRAFT);
          mine.owner = pending.owner;
        }
        return {
          address: typedAddress,
          error: 'Sign-in didn’t finish. Try again.',
          drafts:
            typed && pending
              ? [
                  pending,
                  ...drafts.filter((d) => !d.documentId || d.documentId !== sender?.documentId),
                ]
              : drafts,
        };
      });
    } catch (error) {
      end();
      if (error instanceof SignInError) throw error;
      throw new SignInError(KEEP_FAILED);
    }
    let going: string | undefined;
    return {
      signal: stop.signal,
      opened: (windowId) => {
        mine.windowId = windowId;
        if (this.current === mine) this.deps.changed();
      },
      failed: async (message) => {
        const open = await stillOpen(sender);
        if (this.current !== mine) return;
        try {
          await this.update(({ address, drafts = [] }) => ({
            address,
            ...(open ? {} : { error: message }),
            drafts:
              open && typed && !pending?.documentId
                ? drafts.filter((d) => d.id !== pending?.id)
                : drafts,
          }));
        } finally {
          end();
          this.deps.changed();
        }
      },
      succeeded: async (name, webId) => {
        mine.owner ??= webId;
        const open = await stillOpen(sender);
        if (this.current !== mine) return;
        const ownDraft = pending?.owner === webId ? pending : undefined;
        if (ownDraft && (open === false || !typed)) going = ownDraft.id;
        let newPage: Pending | undefined;
        if (page && open === false) {
          const captured = await page;
          if (this.current !== mine) return;
          // The chosen page can include a selection. Bind it to the account that signed in,
          // and let sign-out cancel the handoff before the window opens.
          if (captured) {
            going = crypto.randomUUID();
            newPage = { ...captured, owner: webId, id: going };
          }
        }
        try {
          await this.update(({ drafts = [] }) => ({
            drafts: newPage
              ? [newPage, ...drafts]
              : open && typed && ownDraft && !ownDraft.documentId
                ? drafts.filter((d) => d.id !== ownDraft.id)
                : drafts,
            ...(going || (next && open)
              ? {}
              : { signedIn: { as: plainText(name, 60), at: Date.now() } }),
          }));
        } finally {
          end();
        }
      },
      carryOn: async () => {
        if (going) await this.resume(going);
        else if (sender?.url?.includes('/popup/') && (await stillOpen(sender)) === false)
          await chrome.action?.openPopup?.().catch(() => {});
      },
    };
  }

  async state(activeWebId?: string): Promise<SignInState & { error?: string }> {
    await this.tail;
    const kept = await this.kept();
    const { clearing } = this.deps;
    const { address, error, signedIn } =
      clearing?.size && (!kept.address || clearing.has(kept.address)) ? {} : kept;
    const ids = (kept.drafts ?? []).flatMap((d) => (d.documentId ? [d.documentId] : []));
    const open = ids.length
      ? await chrome.runtime.getContexts({ documentIds: ids }).catch(() => [])
      : [];
    const drafts = (kept.drafts ?? []).filter(
      ({ owner, documentId }) =>
        !clearing?.has(owner) &&
        (!documentId || !open.some((view) => view.documentId === documentId)),
    );
    const held = drafts.find((draft) => draft.owner === activeWebId) ?? drafts[0];
    const other = held && activeWebId && activeWebId !== held.owner;
    const { current } = this;
    return {
      ...(current
        ? { underway: { with: current.with, window: current.windowId !== undefined } }
        : {
            ...(error ? { error } : {}),
            ...(signedIn && Date.now() - signedIn.at < CONFIRM_MS
              ? { signedInAs: signedIn.as }
              : {}),
          }),
      ...(address ? { address } : {}),
      ...(held
        ? { held: other ? 'a page' : held.draft.title || held.draft.url, heldId: held.id }
        : {}),
      ...(other ? { heldFor: held.owner } : {}),
    };
  }

  async step({ step, id }: SignInStepRequest): Promise<ActionResult> {
    const { current } = this;
    if (step === 'show') {
      if (current?.windowId === undefined) return { error: 'That window isn’t open.' };
      await chrome.windows.update(current.windowId, { focused: true, drawAttention: true });
    } else if (step === 'cancel') current?.stop.abort();
    else if (step === 'seen') {
      if (!current) await this.update(({ address, drafts }) => ({ address, drafts }));
    } else if (step === 'open') return this.resume(id);
    else if (step === 'discard') {
      let discarded = false;
      await this.update((kept) => {
        const drafts = kept.drafts?.filter((draft) => draft.id !== id);
        discarded = drafts?.length !== kept.drafts?.length;
        return discarded ? { ...kept, drafts } : kept;
      });
      this.deps.changed();
      if (!discarded) return { error: NO_DRAFT };
    } else return { error: NO_DRAFT };
    return { ok: true };
  }

  /** Forget only forms belonging to the account that left. */
  async forget(webId?: string): Promise<void> {
    const attempt = this.current;
    const cancel = () => {
      if (!attempt || attempt !== this.current) return;
      if (webId && attempt.address !== webId && attempt.owner !== webId) return;
      this.current = undefined;
      attempt.stop.abort();
    };
    cancel();
    await this.update(({ drafts, address, error }) => {
      // The provider address need not be the owner. A pending lookup can just have found it.
      cancel();
      return {
        drafts: webId ? drafts?.filter((draft) => draft.owner !== webId) : [],
        ...(webId && address && address !== webId && drafts?.some((d) => d.owner === address)
          ? { address, error }
          : {}),
      };
    });
  }
}
