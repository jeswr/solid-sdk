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
import type { SignInState, SignInStepRequest } from '../shared/sign-in';
import type { HeldSave } from './save/worker';

const KEY = 'solid:sign-in';
/** After this, "Signed in as" would answer a question nobody is asking any more. */
const CONFIRM_MS = 10 * 60_000;

interface Kept {
  readonly address?: string;
  readonly error?: string;
  readonly held?: HeldSave;
  readonly signedIn?: { readonly as: string; readonly at: number };
}

export interface SignInProgressDependencies {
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
  succeeded(name: string): Promise<void>;
  failed(message: string): Promise<void>;
  /** What comes next, once the new account is ready to use. */
  carryOn(): Promise<void>;
}

/** Whether the surface that asked is still open. Without an answer, it is taken to be. */
async function stillOpen(sender: chrome.runtime.MessageSender | undefined): Promise<boolean> {
  if (!sender?.documentId || !chrome.runtime.getContexts) return true;
  const open = await chrome.runtime
    .getContexts({ documentIds: [sender.documentId] })
    .catch(() => undefined);
  return open === undefined || open.length > 0;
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
    | { readonly with: string; readonly stop: AbortController; windowId?: number }
    | undefined;
  /** Raised at sign-out, so that nothing from before it is written down after it. */
  private epoch = 0;
  private tail: Promise<unknown> = Promise.resolve();
  constructor(private readonly deps: SignInProgressDependencies) {}

  private async kept(): Promise<Kept> {
    return ((await chrome.storage.session?.get(KEY))?.[KEY] as Kept | undefined) ?? {};
  }
  private update(change: (kept: Kept) => Kept): Promise<void> {
    const run = this.tail.then(async () => {
      if (chrome.storage.session)
        await chrome.storage.session.set({ [KEY]: change(await this.kept()) });
    });
    this.tail = run.catch(() => {});
    return this.tail as Promise<void>;
  }

  async begin(
    { address, next }: Pick<SignInRequest, 'address' | 'next'>,
    sender: chrome.runtime.MessageSender | undefined,
  ): Promise<Attempt> {
    const typedAddress = typeof address === 'string' ? address.slice(0, 2_048) : '';
    const stop = new AbortController();
    const mine = {
      with: plainText(spoken(typedAddress), 80),
      stop,
    } as NonNullable<SignInProgress['current']>;
    this.current = mine;
    const { epoch } = this;
    // Read now, while the page is still the one the person is looking at.
    const page = next?.save === 'page' ? this.deps.page(next).catch(() => undefined) : undefined;
    const typed = next?.save === 'typed' ? this.deps.typed(next) : undefined;
    await this.update(({ held }) => ({
      address: typedAddress,
      // Stands if the worker stops before the sign-in ends.
      error: 'Sign-in didn’t finish. Try again.',
      ...((typed ?? held) ? { held: typed ?? held } : {}),
    }));
    let going: HeldSave | undefined;
    const end = () => {
      if (this.current === mine) this.current = undefined;
    };
    return {
      signal: stop.signal,
      opened: (windowId) => {
        mine.windowId = windowId;
        if (this.current === mine) this.deps.changed();
      },
      failed: async (message) => {
        end();
        // A form that is still open says it itself, and still holds what was typed.
        const open = await stillOpen(sender);
        await this.update(({ held }) => ({
          ...(epoch === this.epoch ? { address: typedAddress } : {}),
          ...(open ? {} : { error: message }),
          ...(held && !(open && typed) ? { held } : {}),
        }));
        this.deps.changed();
      },
      succeeded: async (name) => {
        const open = await stillOpen(sender);
        const { held } = await this.kept();
        if (next?.save === 'held') going = held;
        else if (next && !open) going = typed ? held : await page;
        if (epoch !== this.epoch) going = undefined;
        end();
        await this.update(({ held: still }) => ({
          ...(still && !typed && next?.save !== 'held' ? { held: still } : {}),
          ...(going || (next && open)
            ? {}
            : { signedIn: { as: plainText(name, 60), at: Date.now() } }),
        }));
      },
      carryOn: async () => {
        if (going) await this.deps.openSave(going);
        else if (sender?.url?.includes('/popup/') && !(await stillOpen(sender)))
          // Shows who is signed in now. Chrome refuses when no window can hold the popup.
          await chrome.action?.openPopup?.().catch(() => {});
      },
    };
  }

  async state(): Promise<SignInState & { error?: string }> {
    const { address, error, held, signedIn } = await this.kept();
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
      ...(held ? { held: held.draft.title || held.draft.url } : {}),
    };
  }

  async step({ step }: SignInStepRequest): Promise<ActionResult> {
    const { current } = this;
    if (step === 'show') {
      if (current?.windowId === undefined) return { error: 'That window isn’t open.' };
      await chrome.windows.update(current.windowId, { focused: true, drawAttention: true });
    } else if (step === 'cancel') current?.stop.abort();
    else if (step === 'seen') {
      if (!current)
        await this.update(({ address, held }) => ({
          ...(address ? { address } : {}),
          ...(held ? { held } : {}),
        }));
    } else if (step === 'open') {
      const { held } = await this.kept();
      if (!held) return { error: 'That page is no longer waiting to be saved.' };
      await this.deps.openSave(held);
      await this.update(({ held: _opened, ...rest }) => rest);
    } else if (step === 'discard') {
      await this.update(({ held: _dropped, ...rest }) => rest);
      this.deps.changed();
    }
    return { ok: true };
  }

  /** Sign-out: nothing typed before it stays. A sign-in under way goes on by itself. */
  async forget(): Promise<void> {
    this.epoch++;
    await this.update(({ error, signedIn }) => ({
      ...(this.current && error ? { error } : {}),
      ...(this.current && signedIn ? { signedIn } : {}),
    }));
  }
}
