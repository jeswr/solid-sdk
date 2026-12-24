// AUTHORED-BY Claude Opus 5.6
import type { Unsaved } from "@/shell/lib/unsaved";
import { FormChangedError, type FormsStore, type StoredForm } from "../lib/data/store";
import type { FormModel } from "../lib/questions";

export interface DraftState {
  model: FormModel;
  /** "changed": someone else saved this form, and the person has to choose which to keep. */
  status: "saved" | "saving" | "failed" | "changed";
}
export const AUTOSAVE_MS = 800;

/** Saves a form as it is written: one save at a time, always of the latest words. */
export class FormDraft {
  private state: DraftState;
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | undefined;
  private dirty = false;
  private closing = false;
  private latest: StoredForm | undefined;
  /** Takes back what was said of words that couldn't be saved, once they are. */
  private withdraw: (() => void) | undefined;

  constructor(
    private readonly store: Pick<FormsStore, "save">,
    private stored: StoredForm,
    private onSaved: (stored: StoredForm) => void = () => {},
  ) {
    this.state = { model: stored.model, status: "saved" };
  }
  getState = (): DraftState => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private set(patch: Partial<DraftState>) {
    this.state = { ...this.state, ...patch };
    if (patch.status === "saved") {
      this.withdraw?.();
      this.withdraw = undefined;
    }
    for (const listener of this.listeners) listener();
  }
  /** Whether this draft is at least as new as `stored`, so opening the form again shows it. */
  covers(stored: StoredForm): boolean {
    return this.unsaved || this.stored.etag === stored.etag;
  }
  tell(onSaved: (stored: StoredForm) => void) {
    this.onSaved = onSaved;
  }
  /** Whether closing the page now could lose something. */
  get unsaved(): boolean {
    return this.dirty || this.running !== undefined;
  }
  change(model: FormModel) {
    this.dirty = true;
    this.set({ model, ...(this.state.status === "changed" ? {} : { status: "saving" }) });
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), AUTOSAVE_MS);
  }
  /** Save now. `keepalive` lets the last save finish while the page closes. */
  flush(keepalive = false): Promise<void> {
    clearTimeout(this.timer);
    this.closing ||= keepalive;
    this.running ??= this.saveAll().finally(() => {
      this.running = undefined;
      // The page may come back (a phone switching apps, the Back button) and go on saving.
      this.closing = false;
    });
    return this.running;
  }
  /**
   * The page that shows this draft has closed: save the last words, and `tell` of them if they
   * can't be saved and the form isn't on screen again by then. What `tell` returns is called when
   * they are saved after all.
   */
  async leave(tell: (unsaved: Unsaved) => (() => void) | undefined): Promise<void> {
    await this.flush(true);
    const lost = this.lost();
    if (!lost || this.listeners.size) return;
    const old = this.withdraw;
    this.withdraw = tell(lost);
    // After the new one, so that a message they share stays.
    old?.();
  }
  private lost(): Unsaved | undefined {
    const { model, status } = this.state;
    const unsaved = { app: "Forms", what: `form ${model.label?.trim() || "without a name"}` };
    if (status === "changed") return { ...unsaved, changed: true };
    if (status !== "failed") return undefined;
    return {
      ...unsaved,
      retry: async () => {
        await this.flush();
        return this.lost();
      },
    };
  }
  private async saveAll() {
    while (this.dirty && this.state.status !== "changed") {
      this.dirty = false;
      this.set({ status: "saving" });
      try {
        this.stored = await this.store.save(this.stored, this.state.model, this.closing);
        this.onSaved(this.stored);
      } catch (error) {
        this.dirty = true;
        if (error instanceof FormChangedError) {
          this.latest = error.latest;
          this.set({ status: "changed" });
        } else this.set({ status: "failed" });
        return;
      }
      if (!this.dirty) this.set({ status: "saved" });
    }
  }
  /** Settle a clash with what was saved elsewhere, keeping one of the two. */
  async settle(keep: "mine" | "theirs"): Promise<void> {
    if (!this.latest) return;
    this.stored = this.latest;
    this.latest = undefined;
    this.set({ status: "saved" });
    if (keep === "theirs") {
      this.dirty = false;
      this.set({ model: this.stored.model });
      this.onSaved(this.stored);
    } else await this.flush();
  }
}

const drafts = new WeakMap<object, Map<string, FormDraft>>();
/**
 * The one draft of a form. It outlives the page that shows it, so that coming back while the last
 * words are still being saved carries on from those words.
 */
export function openDraft(
  store: Pick<FormsStore, "save">,
  stored: StoredForm,
  onSaved: (stored: StoredForm) => void,
): FormDraft {
  const known = drafts.get(store) ?? new Map<string, FormDraft>();
  drafts.set(store, known);
  const kept = known.get(stored.url);
  if (kept?.covers(stored)) {
    kept.tell(onSaved);
    return kept;
  }
  const draft = new FormDraft(store, stored, onSaved);
  known.set(stored.url, draft);
  return draft;
}
