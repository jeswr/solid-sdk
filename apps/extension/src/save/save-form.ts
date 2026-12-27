// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/**
 * The form that saves a page, shared by the popup, the side panel and the save window. What
 * came from the page is shown and edited as text only: it is never parsed as HTML, followed
 * or loaded.
 */
import { sendSignIn } from '../popup/sign-in-form';
import type { SessionState } from '../shared/messages';
import {
  type CalendarAudience,
  type PageDraft,
  type SaveAccount,
  type SaveCalendar,
  type SaveCalendarsResponse,
  type SaveCheckResponse,
  type SaveCommitResponse,
  type SaveDraftResponse,
  type SaveEditResponse,
  type SaveItem,
  type SaveKind,
  type SaveRequest,
  type SaveUndoResponse,
  UNCONFIRMED,
  UNCONFIRMED_UNDO,
} from '../shared/save';
import type { LocalDraftRequest, TypedSave } from '../shared/sign-in';
import { BookmarkEdit } from './bookmark-edit';
import { mountTagSuggestions, type TagSuggestions } from './tag-suggestions';

const KIND: Record<
  SaveKind,
  { button: string; choice: string; heading: string; saved: string; open: string }
> = {
  bookmark: {
    button: 'Save bookmark',
    choice: 'Bookmark',
    heading: 'Save this page',
    saved: 'Saved to your bookmarks',
    open: 'Open bookmarks',
  },
  recipe: {
    button: 'Save recipe',
    choice: 'Recipe',
    heading: 'Save this recipe',
    saved: 'Saved to your recipes',
    open: 'Open recipe',
  },
  event: {
    button: 'Save event',
    choice: 'Event',
    heading: 'Save this event',
    saved: 'Saved to your calendar',
    open: 'Open event',
  },
};
const CHECK_DELAY_MS = 300;
/** Each check of a large library reads a few seconds' worth of it. */
const MAX_CHECKS = 10;
const PRIVATE = 'Only you can see it.';
const SEEN_BY: Record<CalendarAudience, string> = {
  private: PRIVATE,
  shared: 'Other people can see or change this calendar.',
  public: 'Anyone can see this calendar.',
  unknown: 'We couldn’t check who can see this calendar. We’ll save only if it’s private.',
};

export type SaveSource = { readonly tabId: number } | { readonly draftId: string };
export interface SaveFormOptions {
  /** Shown when nobody is signed in. */
  readonly onSignedOut: (root: HTMLElement) => void;
  /** A last button once saved, such as closing the window. */
  readonly finish?: { readonly label: string; readonly run: () => void };
  /** The account turned out to be signed out, and the form offers to sign in and carry on. */
  readonly onInterrupted?: () => void;
  /** The selected account signed out in another extension view. */
  readonly onCleared?: () => void;
}
export interface SaveForm {
  load(source: SaveSource): Promise<void>;
  /** A change or request in this form must survive account refreshes. */
  inProgress(): boolean;
  /** Empty the form: the person signed out. */
  clear(): void;
  dispose(): void;
}

type Values = Record<string, string>;

export async function sendSave<T extends { error?: string }>(
  message: SaveRequest | LocalDraftRequest,
): Promise<T> {
  const reply = await new Promise<T | undefined>((resolve) => {
    chrome.runtime.sendMessage(message, (answer?: T) =>
      resolve(chrome.runtime.lastError ? undefined : answer),
    );
  }).catch(() => undefined);
  if (reply) return reply;
  // The worker may have stored a save before the channel closed.
  if (['SOLID_SAVE_COMMIT', 'SOLID_SAVE_UPDATE', 'SOLID_SAVE_REMOVE'].includes(message.type))
    return { error: UNCONFIRMED, unconfirmed: true } as unknown as T;
  return {
    error:
      message.type === 'SOLID_SAVE_UNDO'
        ? UNCONFIRMED_UNDO
        : 'The extension didn’t answer. Try again.',
  } as T;
}

export function mountSaveForm(root: HTMLElement, options: SaveFormOptions): SaveForm {
  const doc = root.ownerDocument;
  let generation = 0;
  let touched = false;
  let ownerId: string | undefined;
  let checkTimer: ReturnType<typeof setTimeout> | undefined;
  let resumeChecks: (() => void) | undefined;

  function h<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    props: Partial<Omit<HTMLElementTagNameMap[K], 'style'>> & Record<string, unknown> = {},
    ...children: (Node | string)[]
  ): HTMLElementTagNameMap[K] {
    const element = doc.createElement(tag);
    for (const [name, value] of Object.entries(props)) {
      if (value === undefined) continue;
      if (name.includes('-') || name === 'role' || name === 'for')
        element.setAttribute(name, String(value));
      else (element as unknown as Record<string, unknown>)[name] = value;
    }
    element.append(...children);
    return element;
  }
  const heading = (text: string) =>
    h('h2', { id: 'save-heading', className: 'save-heading', tabIndex: -1 }, text);
  const show = (...children: Node[]) => {
    resumeChecks = undefined;
    root.replaceChildren(...children);
  };
  const say = (title: string, message: string, ...more: Node[]) =>
    show(heading(title), h('p', { className: 'save-message' }, message), ...more);

  const clear = () => {
    generation++;
    ownerId = undefined;
    touched = false;
    clearTimeout(checkTimer);
    root.removeAttribute('aria-busy');
    show();
  };
  const accountChanged = (message: { type?: string; profileId?: string }) => {
    if (message?.type === 'SOLID_STATE_CHANGED') resumeChecks?.();
    if (message?.type !== 'SOLID_SAVE_CLEARED') return;
    if (message.profileId && ownerId && message.profileId !== ownerId) {
      const select = root.querySelector<HTMLSelectElement>('#save-account');
      for (const option of select?.options ?? [])
        if (option.value === message.profileId) option.remove();
      const transfer = root.querySelector<HTMLDialogElement>('#save-transfer');
      if (transfer?.dataset.target === message.profileId) transfer.close();
      return;
    }
    if (!root.childElementCount) return;
    clear();
    say('Signed out', 'This form was cleared when the account signed out.');
    root.querySelector('h2')?.focus();
    options.onCleared?.();
  };
  chrome.runtime.onMessage?.addListener(accountChanged);

  async function load(source: SaveSource): Promise<void> {
    const current = ++generation;
    touched = false;
    ownerId = undefined;
    clearTimeout(checkTimer);
    root.setAttribute('aria-busy', 'true');
    show(
      heading('Save this page'),
      h('p', { className: 'form-hint', role: 'status' }, 'Reading this page…'),
    );
    const reply = await sendSave<SaveDraftResponse>({ type: 'SOLID_SAVE_DRAFT', ...source });
    if (current !== generation) return;
    root.removeAttribute('aria-busy');
    if (!reply.draft) say('This page can’t be saved', reply.error ?? 'Try again.');
    else if (!reply.accounts?.length) options.onSignedOut(root);
    else
      edit(
        reply.draft,
        reply.accounts,
        reply.profileId ?? '',
        reply.defaults?.tags ?? '',
        reply.typed,
      );
  }

  function edit(
    draft: PageDraft,
    accounts: readonly SaveAccount[],
    defaultAccount: string,
    defaultTags: string,
    typed?: TypedSave,
  ): void {
    const view = generation;
    const kinds: SaveKind[] = [
      ...(draft.recipe ? (['recipe'] as const) : []),
      ...(draft.event ? (['event'] as const) : []),
      'bookmark',
    ];
    let kind: SaveKind = typed && kinds.includes(typed.kind) ? typed.kind : kinds[0];
    let profileId = defaultAccount;
    ownerId = profileId;
    let checking = 0;
    let checkPaused = false;
    let calendarsPaused = false;
    /** The account's calendars, once known. Saving an event waits for them. */
    let calendars: readonly SaveCalendar[] | undefined;
    let chosenAudience: SaveCalendar | undefined;
    let calendarsAsked = 0;
    /** Whether this page is already in the pod; undefined until a check has settled it. */
    let known: boolean | undefined;
    let found: SaveCheckResponse['saved'];
    let suggestions: TagSuggestions | undefined;
    /** Offered in place once the account has signed out; stays until it is used. */
    let signIn: HTMLElement | undefined;
    /** The deletion and the following check both lost their answers. */
    let restore: HTMLElement | undefined;
    let myTags: readonly string[] = [];
    let saving = false;
    const tags = (extra: readonly string[] = []) =>
      [...new Set([...extra, ...defaultTags.split(',').map((tag) => tag.trim())])]
        .filter(Boolean)
        .join(', ');
    const values: Record<SaveKind, Values> = {
      bookmark: {
        title: draft.title,
        description: draft.description,
        note: draft.note,
        tags: tags(),
      },
      recipe: {
        title: draft.recipe?.name ?? '',
        description: draft.recipe?.description ?? '',
        tags: tags(draft.recipe?.keywords),
      },
      event: {
        title: draft.event?.name ?? '',
        start: draft.event?.start ?? '',
        end: draft.event?.end ?? '',
        location: draft.event?.location ?? '',
        description: draft.event?.description ?? '',
        calendar: '',
      },
    };
    const bookmark = new BookmarkEdit(values.bookmark);
    touched = !!typed;
    if (typed?.bookmark) bookmark.fill(typed.bookmark);
    for (const each of kinds) Object.assign(values[each], typed?.values[each]);
    if (typed?.bookmarkSources) bookmark.restoreSources(typed.bookmarkSources);
    const noted = !!draft.note || !!typed?.values.bookmark?.note;

    const title = heading('');
    const accountName = (account: SaveAccount) => `${account.label} (${account.host})`;
    // One account of the person's own needs no choice; one a website added always does.
    const onlyAccount = accounts.length === 1 && defaultAccount !== '';
    const accountHint = h('p', { id: 'save-account-hint', className: 'form-hint' });
    const fields = h('div', { className: 'save-fields' });
    const notice = h('div', { className: 'save-notice', role: 'status' });
    const error = h('p', { id: 'save-error', className: 'form-error', role: 'alert' });
    const recovery = h('p', { className: 'form-hint', role: 'status' });
    let edited = !!typed;
    let revision = 0;
    const snapshot = (): TypedSave => {
      const sources = bookmark.sources;
      return {
        kind,
        values,
        ...(bookmark.saved ? { bookmark: bookmark.saved } : {}),
        ...(sources && { bookmarkSources: sources }),
      };
    };
    function remember(): void {
      if (!edited || !chrome.runtime.getContexts || view !== generation || saving) return;
      const webId = accounts.find((account) => account.id === profileId)?.webId;
      if (!webId) return;
      const at = ++revision;
      void sendSave({
        type: 'SOLID_SAVE_LOCAL_DRAFT',
        form: { profileId, webId, draft, typed: snapshot() },
      }).then((reply) => {
        if (view === generation && at === revision)
          recovery.textContent = reply.error
            ? 'We couldn’t keep a draft. Keep this form open until you save.'
            : '';
      });
    }
    const submit = h('button', { type: 'submit', className: 'primary' });
    const actions = h('div', { className: 'save-actions' }, submit);
    submit.addEventListener('click', () => {
      if (submit.type === 'button') void commit();
    });

    /** The heading and buttons for a new save, an edit, or an item that is already there. */
    function drawActions(): void {
      const editing = kind === 'bookmark' && bookmark.saved !== undefined;
      const opens = found !== undefined && kind !== 'bookmark';
      title.textContent = editing ? 'Edit bookmark' : KIND[kind].heading;
      submit.textContent = editing
        ? 'Save changes'
        : known
          ? 'Save another copy'
          : KIND[kind].button;
      submit.className = opens ? 'secondary' : 'primary';
      // Enter in a field never makes a second copy of something the person can open.
      submit.type = opens ? 'button' : 'submit';
      if (!found || (!editing && !opens)) {
        setActions(submit);
        return;
      }
      const open = openLink(kind, found.openUrl, opens ? 'primary' : 'secondary');
      if (opens) {
        setActions(open, submit);
        return;
      }
      const removal = h('button', { type: 'button', className: 'secondary' }, 'Remove bookmark');
      removal.addEventListener('click', () => void remove());
      setActions(submit, open, removal);
    }
    function setActions(...buttons: HTMLElement[]): void {
      const focused = doc.activeElement;
      actions.replaceChildren(
        ...(signIn ? [signIn] : []),
        ...(kind === 'bookmark' && restore ? [restore] : []),
        ...buttons,
      );
      // Moving a button in the page drops its focus.
      if (focused !== doc.activeElement && actions.contains(focused))
        (focused as HTMLElement).focus();
    }
    const openLink = (of: SaveKind, href: string, className: string) =>
      h('a', { className, href, target: '_blank', rel: 'noopener noreferrer' }, KIND[of].open);

    /** Show what the bookmark's fields now hold, without moving anybody's focus. */
    function showValues(): void {
      for (const [name, value] of Object.entries(values.bookmark)) {
        const control = form.querySelector<HTMLInputElement>(`#save-${name}`);
        if (control && control.value !== value) control.value = value;
      }
      suggestions?.offer(myTags, true);
      const { saved: stored } = bookmark;
      const details = form.querySelector('details');
      if (stored?.note && !draft.note && details) details.open = true;
    }

    function field(
      name: string,
      label: string,
      type: 'text' | 'area' | 'date' | 'datetime-local' = 'text',
      hint?: string,
    ): HTMLElement {
      const id = `save-${name}`;
      const held = values[kind];
      const control =
        type === 'area'
          ? h('textarea', { id, rows: 3, value: held[name] })
          : h('input', { id, type, value: held[name], autocomplete: 'off' });
      if (hint) control.setAttribute('aria-describedby', `${id}-hint`);
      control.addEventListener('input', (event) => {
        if (held === values.bookmark && name === 'title')
          bookmark.titleEdited(control.value, event);
        held[name] = control.value;
        edited = true;
        remember();
        if (name === 'start') scheduleCheck();
      });
      return h(
        'div',
        { className: 'field' },
        h('label', { for: id }, label),
        control,
        ...(hint ? [h('p', { id: `${id}-hint`, className: 'form-hint' }, hint)] : []),
        ...(name === 'tags' ? [suggest(control as HTMLInputElement)] : []),
      );
    }
    function suggest(input: HTMLInputElement): HTMLElement {
      suggestions = mountTagSuggestions(input);
      suggestions.offer(myTags);
      return suggestions.element;
    }
    const more = (label: string, ...children: Node[]) =>
      h('details', { className: 'save-more' }, h('summary', {}, label), ...children);

    function drawFields(): void {
      error.textContent = '';
      if (kind === 'bookmark') {
        fields.replaceChildren(
          field('title', 'Title'),
          ...(noted ? [field('note', 'Note', 'area')] : []),
          field('tags', 'Tags', 'text', 'Separate tags with commas.'),
          more(
            noted ? 'Description' : 'Description and note',
            field('description', 'Description', 'area'),
            ...(noted ? [] : [field('note', 'Note', 'area')]),
          ),
        );
      } else if (kind === 'recipe' && draft.recipe) {
        const { ingredients, instructions } = draft.recipe;
        const facts = draft.recipeFacts ?? [];
        const count = (number: number, one: string, many: string) =>
          `${number} ${number === 1 ? one : many}`;
        fields.replaceChildren(
          field('title', 'Name'),
          field('tags', 'Tags', 'text', 'Separate tags with commas.'),
          more(
            `${count(ingredients.length, 'ingredient', 'ingredients')}, ${count(instructions.length, 'step', 'steps')}`,
            h('ul', { className: 'save-lines' }, ...ingredients.map((text) => h('li', {}, text))),
            h('ol', { className: 'save-lines' }, ...instructions.map((text) => h('li', {}, text))),
          ),
          ...(facts.length
            ? [
                more(
                  'Times, picture and more',
                  h(
                    'dl',
                    { className: 'save-facts' },
                    ...facts.map(([name, value]) =>
                      h('div', {}, h('dt', {}, name), h('dd', {}, value)),
                    ),
                  ),
                ),
              ]
            : []),
          more('Description', field('description', 'Description', 'area')),
        );
      } else if (kind === 'event' && draft.event) {
        const type = draft.event.allDay ? 'date' : 'datetime-local';
        fields.replaceChildren(
          field('title', 'Name'),
          h(
            'div',
            { className: 'field-pair' },
            field('start', draft.event.allDay ? 'First day' : 'Starts', type),
            field('end', draft.event.allDay ? 'Last day (optional)' : 'Ends (optional)', type),
          ),
          field('location', 'Where'),
          calendarField,
          more('Description', field('description', 'Description', 'area')),
        );
      }
      drawAccount();
      refreshSubmit();
      if (kind === 'event' && !calendars) void loadCalendars();
      scheduleCheck(0, true);
    }

    /** Where the save goes and who can see it there; a calendar says who for itself. */
    function drawAccount(): void {
      const account = accounts.find(({ id }) => id === profileId);
      accountHint.textContent = account
        ? [
            `Saves to the pod of ${accountName(account)}.`,
            // The bookmark and recipe folders are checked to be private.
            ...(kind === 'event' ? [] : [PRIVATE]),
            ...(account.addedByPage ? ['A website added this account.'] : []),
          ].join(' ')
        : '';
    }
    /** An event waits for its calendars, so nothing is saved before saying who can see it. */
    function refreshSubmit(): void {
      submit.disabled =
        saving ||
        (kind === 'event' &&
          profileId !== '' &&
          (!calendars || !!calendarField.querySelector('#save-calendar-confirm')));
    }

    const calendarField = h('div', { id: 'save-calendar-field', className: 'field' });
    async function loadCalendars(): Promise<void> {
      calendarsPaused = false;
      const id = ++calendarsAsked;
      if (!profileId) {
        calendars = undefined;
        calendarField.replaceChildren();
        return;
      }
      // Asked again after a failed save: the last answer stays on show meanwhile.
      if (!calendars)
        calendarField.replaceChildren(
          h('p', { className: 'form-hint', role: 'status' }, 'Finding your calendars…'),
        );
      const reply = await sendSave<SaveCalendarsResponse>({
        type: 'SOLID_SAVE_CALENDARS',
        profileId,
      });
      if (id !== calendarsAsked || view !== generation || kind !== 'event') return;
      calendarsPaused = !!reply.providerUnavailable;
      // Not being able to read a calendar is not the same as having none.
      const failed = !reply.calendars || (reply.incomplete && reply.calendars.length === 0);
      calendars = failed ? undefined : reply.calendars;
      const account = accounts.find(({ id }) => id === profileId);
      if (calendars) drawCalendars(calendars, reply.incomplete === true);
      else if (reply.signedOut && account) {
        calendarField.replaceChildren(
          h('p', { className: 'form-error', role: 'alert' }, 'Sign in again to choose a calendar.'),
        );
        signIn = signInAgain(account, false);
        drawActions();
        touched = true;
        options.onInterrupted?.();
      } else {
        const retry = h('button', { type: 'button', className: 'secondary' }, 'Try again');
        retry.addEventListener('click', () => void loadCalendars());
        calendarField.replaceChildren(
          h(
            'p',
            { className: 'form-error', role: 'alert' },
            reply.error ?? 'Your calendars couldn’t be loaded.',
          ),
          h('div', { className: 'save-actions' }, retry),
        );
      }
      refreshSubmit();
    }

    function drawCalendars(found: readonly SaveCalendar[], incomplete: boolean): void {
      const held = values.event;
      const chosen = () => found.find(({ url }) => url === held.calendar);
      const gone = !!held.calendar && !chosen();
      // Never silently replace a calendar the person already saw, even with a private one.
      if (gone) held.calendar = '';
      else if (!chosen())
        held.calendar = found.find(({ audience }) => audience === 'private')?.url ?? '';
      const current = chosen();
      const review =
        current &&
        (current.audience === 'shared' || current.audience === 'public') &&
        (chosenAudience?.url !== current.url || chosenAudience.audience !== current.audience);
      if (gone || review || current?.audience === 'private') chosenAudience = undefined;
      const confirm = (label: string) => {
        const button = h(
          'button',
          { type: 'button', id: 'save-calendar-confirm', className: 'secondary' },
          label,
        );
        button.addEventListener('click', () => {
          chosenAudience = chosen();
          touched = true;
          button.remove();
          error.textContent = '';
          refreshSubmit();
          submit.focus();
        });
        return button;
      };
      const missing = incomplete
        ? [h('p', { className: 'form-hint' }, 'Some of your calendars couldn’t be loaded.')]
        : [];
      if (gone)
        missing.push(
          h(
            'p',
            { className: 'form-hint save-warning', role: 'status' },
            found.length
              ? 'Your previous calendar isn’t available. Choose another.'
              : 'Your previous calendar isn’t available.',
          ),
        );
      const only = found.length < 2 ? found.at(0) : undefined;
      if (found.length === 0 || (!gone && only?.audience === 'private')) {
        calendarField.replaceChildren(
          h(
            'p',
            { className: 'form-hint' },
            only
              ? `Goes in your “${only.title}” calendar. ${PRIVATE}`
              : `You don’t have a calendar yet, so this makes one called “My calendar”. ${PRIVATE}`,
          ),
          ...missing,
          ...(gone ? [confirm('Use a new private calendar')] : []),
        );
        return;
      }
      const audience = h('p', {
        id: 'save-calendar-hint',
        className: 'form-hint',
        'aria-live': 'polite',
      });
      const tell = () => {
        const calendar = chosen();
        audience.textContent = calendar ? SEEN_BY[calendar.audience] : '';
        audience.classList.toggle(
          'save-warning',
          calendar !== undefined && calendar.audience !== 'private',
        );
      };
      const select = h(
        'select',
        { id: 'save-calendar', 'aria-describedby': 'save-calendar-hint' },
        ...(chosen() ? [] : [h('option', { value: '', selected: true }, 'Choose a calendar')]),
        ...found.map(({ url, title: name }) =>
          h('option', { value: url, selected: url === held.calendar }, name),
        ),
      );
      select.addEventListener('change', () => {
        held.calendar = select.value;
        chosenAudience = chosen();
        remember();
        calendarField.querySelector('#save-calendar-confirm')?.remove();
        refreshSubmit();
        error.textContent = '';
        tell();
      });
      tell();
      calendarField.replaceChildren(
        h('label', { for: 'save-calendar' }, 'Calendar'),
        select,
        audience,
        ...(review
          ? [
              confirm(
                current.audience === 'public'
                  ? 'Use this public calendar'
                  : 'Use this shared calendar',
              ),
            ]
          : []),
        ...missing,
      );
    }

    function scheduleCheck(delay = CHECK_DELAY_MS, keepEdit = false): void {
      checkPaused = false;
      clearTimeout(checkTimer);
      const id = ++checking;
      known = undefined;
      found = undefined;
      notice.replaceChildren();
      if (bookmark.saved && !keepEdit && kind === 'bookmark') {
        bookmark.leave();
        if (kind === 'bookmark') showValues();
      }
      drawActions();
      if (profileId) checkTimer = setTimeout(() => void check(id), delay);
    }
    /**
     * Says when this page is already in the pod. A first save never waits for the answer. Resolves
     * to whether it is there, or undefined when that isn't known.
     */
    async function check(id: number, verify?: SaveItem): Promise<boolean | undefined> {
      const checked = kind;
      let reply: SaveCheckResponse;
      let asked = 0;
      do {
        reply = await sendSave<SaveCheckResponse>({
          type: 'SOLID_SAVE_CHECK',
          kind: checked,
          profileId,
          url: draft.url,
          ...(checked === 'event' ? { start: values.event.start } : {}),
          ...(verify ? { verify } : {}),
        });
        if (id !== checking || view !== generation || !form.isConnected) return undefined;
      } while (reply.more && ++asked < MAX_CHECKS);
      checkPaused = !verify && !!reply.providerUnavailable;
      myTags = reply.tags ?? [];
      suggestions?.offer(myTags);
      if (reply.error) {
        notice.replaceChildren(h('p', {}, reply.error));
        return undefined;
      }
      known = reply.saved ? true : reply.checked ? false : undefined;
      found = reply.saved;
      const stored = checked === 'bookmark' ? found?.bookmark : undefined;
      const typed = stored !== undefined && !bookmark.saved && bookmark.typed.length > 0;
      if (stored) {
        const previous = bookmark.saved;
        if (previous && previous.url !== stored.url) {
          found = undefined;
          notice.textContent = 'You’re editing a different copy of this bookmark.';
          return true;
        }
        bookmark.fill(stored);
        showValues();
        remember();
        if (previous && previous.etag !== stored.etag && bookmark.typed.length && !saving)
          error.textContent = bookmark.changedElsewhere();
      }
      if (!saving) drawActions();
      if (!found) return known;
      const when = found.savedAt ? new Date(found.savedAt) : undefined;
      const text =
        when && !Number.isNaN(+when)
          ? `You already saved this on ${when.toLocaleDateString(undefined, { dateStyle: 'long' })}. `
          : 'You already saved this. ';
      notice.replaceChildren(
        h(
          'p',
          {},
          text,
          // With no item to edit or open here, this is the way to it.
          ...(checked === 'bookmark' && !stored
            ? [
                h(
                  'a',
                  { href: found.openUrl, target: '_blank', rel: 'noopener noreferrer' },
                  KIND[checked].open,
                ),
              ]
            : []),
        ),
        ...(typed && bookmark.typed.length ? [loadSaved('What you typed is kept.')] : []),
      );
      return verify ? reply.matches : true;
    }

    function loadSaved(text: string): HTMLElement {
      const button = h('button', { type: 'button', className: 'secondary' }, 'Load the saved one');
      button.addEventListener('click', () => {
        if (!bookmark.saved) return;
        bookmark.fill(bookmark.saved, true);
        showValues();
        remember();
        error.textContent = '';
        button.closest('.save-offer')?.remove();
        title.focus();
      });
      return h('div', { className: 'save-offer' }, h('p', {}, text), button);
    }

    /** Asks again after a change that didn't go as planned. False when nothing is there now. */
    async function reread(): Promise<boolean | undefined> {
      clearTimeout(checkTimer);
      const there = await check(++checking);
      if (there === false) {
        bookmark.leave();
        showValues();
      }
      // Without its newest version there is nothing to go on from.
      return there && !found?.bookmark ? undefined : there;
    }

    async function change(): Promise<void> {
      const { saved: stored } = bookmark;
      if (!stored) return;
      const changes = bookmark.changes();
      if (Object.keys(changes).length === 0) {
        if (edited) void sendSave({ type: 'SOLID_SAVE_LOCAL_DRAFT' });
        finished('No changes to save', []);
        return;
      }
      const reply = await send(submit, 'Saving…', {
        type: 'SOLID_SAVE_UPDATE',
        profileId,
        bookmark: { url: stored.url, etag: stored.etag },
        changes,
      });
      if (!reply) return;
      if (reply.ok) {
        finished('Changes saved', []);
        return;
      }
      let message = reply.error ?? 'We couldn’t save this. Try again.';
      let kept = false;
      if (reply.changed || reply.unconfirmed) {
        const there = await reread();
        if (view !== generation) return;
        if (there === false)
          message = 'This bookmark is no longer in your pod. You can save it again.';
        else if (there && bookmark.saved) {
          kept = bookmark.typed.length > 0;
          if (reply.unconfirmed && !kept) {
            finished('Changes saved', []);
            return;
          }
          message = reply.changed
            ? bookmark.changedElsewhere()
            : 'We couldn’t confirm that your changes were saved. Check them, then save again.';
        }
      }
      stopped(message, reply);
      if (kept) notice.append(loadSaved('Your changes are still in the form.'));
    }

    async function remove(): Promise<void> {
      const { saved: stored } = bookmark;
      if (!stored || saving) return;
      const reply = await send(submit, 'Removing…', {
        type: 'SOLID_SAVE_REMOVE',
        profileId,
        bookmark: { url: stored.url, etag: stored.etag },
      });
      if (!reply) return;
      const removed = () =>
        finished('Bookmark removed', reply.undoId ? [putBack(reply.undoId)] : [], false);
      if (reply.ok) {
        removed();
        return;
      }
      let message = reply.error ?? 'We couldn’t remove this. Try again.';
      if (reply.changed || reply.unconfirmed) {
        const there = await reread();
        if (view !== generation) return;
        // A changed page URL also disappears from the list of matches.
        // Only the worker can confirm deletion at the original file address.
        if (reply.unconfirmed && !there && reply.undoId) {
          restore = putBack(reply.undoId);
          message =
            'We couldn’t confirm the removal. Undo can put the bookmark back if it was removed.';
        } else
          message = reply.changed
            ? there
              ? 'This bookmark changed somewhere else, so it wasn’t removed. The newest version is loaded.'
              : 'This bookmark changed or moved. We couldn’t load the newest version.'
            : there
              ? 'This bookmark is still in your pod. Try removing it again.'
              : 'We couldn’t confirm that the bookmark was removed. Check your pod.';
      }
      stopped(message, reply, false);
      restore?.focus();
    }

    /** Sends a change with the form held still. Undefined once the form shows something else. */
    async function send(
      button: HTMLButtonElement,
      label: string,
      message: SaveRequest,
    ): Promise<SaveEditResponse | undefined> {
      error.textContent = '';
      clearTimeout(checkTimer);
      checking++;
      setSaving(true);
      button.textContent = label;
      const reply = await sendSave<SaveEditResponse>(message);
      return view === generation ? reply : undefined;
    }

    function stopped(message: string, reply: SaveEditResponse, retry = true): void {
      setSaving(false);
      signIn = undefined;
      drawActions();
      error.textContent = message;
      const account = accounts.find(({ id }) => id === profileId);
      let focus: HTMLElement = submit;
      if (reply.signedOut && account && retry) {
        focus = signIn = signInAgain(account);
        drawActions();
        options.onInterrupted?.();
      }
      focus.focus();
    }

    function finished(text: string, extra: Node[], open = true): void {
      clearTimeout(checkTimer);
      checking++;
      restore = undefined;
      const name = heading(text);
      show(
        h(
          'div',
          { className: 'save-done' },
          name,
          h('p', { className: 'form-hint' }, values.bookmark.title || draft.url),
        ),
        h(
          'div',
          { className: 'save-actions' },
          ...(open && found ? [openLink('bookmark', found.openUrl, 'primary')] : []),
          ...extra,
          backToForm(),
          ...finishButton(),
        ),
        h('p', { className: 'form-error', role: 'alert' }),
      );
      name.focus();
    }

    function putBack(undoId: string): HTMLElement {
      const undo = h('button', { type: 'button', className: 'secondary' }, 'Undo');
      undo.addEventListener('click', async () => {
        if (undo.disabled) return;
        undo.disabled = true;
        const reply = await sendSave<SaveUndoResponse>({ type: 'SOLID_SAVE_UNDO', undoId });
        if (view !== generation || !undo.isConnected) return;
        if (reply.ok) {
          finished('Bookmark is back', []);
          return;
        }
        undo.disabled = false;
        const status = root.querySelector('[role=alert]');
        if (status) status.textContent = reply.error ?? 'We couldn’t undo this.';
        undo.focus();
      });
      return undo;
    }

    /** The same form, with the account and everything the person had changed. */
    function backToForm(): HTMLElement {
      const again = h('button', { type: 'button', className: 'secondary' }, 'Back to the form');
      again.addEventListener('click', () => {
        showForm();
        setSaving(false);
        if (kind === 'event') {
          calendars = undefined;
          void loadCalendars();
        }
        refreshSubmit();
        scheduleCheck(0);
        title.focus();
      });
      return again;
    }

    function item(): SaveItem {
      const held = values[kind];
      const base = { url: draft.url, title: held.title, description: held.description };
      if (kind === 'recipe' && draft.recipe)
        return { kind, ...base, tags: held.tags, recipe: draft.recipe };
      if (kind === 'event' && draft.event)
        return {
          kind,
          ...base,
          allDay: draft.event.allDay,
          start: held.start,
          end: held.end,
          location: held.location,
          calendarUrl: held.calendar,
          audience: calendars?.find(({ url }) => url === held.calendar)?.audience,
        };
      return { kind: 'bookmark', ...base, note: held.note, tags: held.tags };
    }

    /** Signs the account in again and carries on with the save; everything typed stays. */
    function signInAgain(account: SaveAccount, save = true): HTMLElement {
      const button = h(
        'button',
        { type: 'button', className: 'secondary' },
        save ? 'Sign in and save' : 'Sign in to see calendars',
      );
      button.addEventListener('click', async () => {
        if (button.disabled) return;
        clearTimeout(checkTimer);
        checking++;
        calendarsAsked++;
        setSaving(true);
        error.textContent = '';
        // The provider's window can close this one, so the worker keeps what was typed.
        const reply = await sendSignIn(account.webId, true, {
          save: 'typed',
          draft,
          typed: snapshot(),
        });
        if (view !== generation || !button.isConnected) return;
        setSaving(false);
        remember();
        if (reply.ok && profileId === account.id && reply.webId === account.webId) {
          signIn = undefined;
          drawActions();
          if (save) await commit();
          else {
            // The person has yet to see who can read this event.
            await loadCalendars();
            if (view !== generation || profileId !== account.id || kind !== 'event') return;
            scheduleCheck(0);
            (
              calendarField.querySelector<HTMLElement>('select, button') ??
              signIn ??
              submit
            ).focus();
          }
          return;
        }
        error.textContent = reply.error ?? 'Sign in to the account you started saving with.';
        button.focus();
      });
      return button;
    }

    async function commit(): Promise<void> {
      if (submit.disabled) return;
      error.textContent = '';
      const missing = !profileId
        ? ['save-account', 'Choose an account.']
        : kind === 'event' && calendars?.length && !values.event.calendar
          ? ['save-calendar', 'Choose a calendar.']
          : undefined;
      if (missing) {
        error.textContent = missing[1];
        form.querySelector<HTMLElement>(`#${missing[0]}`)?.focus();
        return;
      }
      if (kind === 'bookmark' && bookmark.saved) {
        await change();
        return;
      }
      const done = kind;
      signIn = undefined;
      drawActions();
      const before = known;
      // An answer that arrives during the save couldn't tell this copy from an earlier one.
      clearTimeout(checkTimer);
      checking++;
      setSaving(true);
      submit.textContent = 'Saving…';
      const sent = item();
      const reply = await sendSave<SaveCommitResponse>({
        type: 'SOLID_SAVE_COMMIT',
        profileId,
        item: sent,
      });
      if (view !== generation) return;
      if (reply.waiting) {
        kept(reply.waiting);
        return;
      }
      if (reply.openUrl) {
        saved(done, reply.openUrl, reply.undoId);
        return;
      }
      let message = reply.error ?? 'We couldn’t save this. Try again.';
      let focus: HTMLElement = submit;
      if (reply.unconfirmed) {
        // Look before offering to save again, or a lost answer would become a second copy.
        submit.textContent = 'Checking your pod…';
        const there = await check(++checking, sent);
        if (view !== generation) return;
        if (there && before === false) {
          message = '';
          focus = title;
          notice.replaceChildren(
            h('p', {}, 'This save reached your pod. ', ...notice.querySelectorAll('a')),
          );
        } else if (there === false) message = 'This page isn’t in your pod. You can save it again.';
      }
      setSaving(false);
      signIn = undefined;
      drawActions();
      error.textContent = message;
      const account = accounts.find(({ id }) => id === profileId);
      if (reply.signedOut && account) {
        focus = signIn = signInAgain(account);
        drawActions();
        options.onInterrupted?.();
      }
      focus.focus();
      if (known === undefined && !reply.unconfirmed) scheduleCheck(0);
      // Who can see a calendar may be the very thing that changed.
      if (done === 'event' && !reply.signedOut) void loadCalendars();
    }
    function setSaving(value: boolean): void {
      if (value) touched = true;
      saving = value;
      for (const control of form.querySelectorAll<HTMLInputElement>(
        'input, textarea, select, button',
      ))
        control.disabled = value;
      refreshSubmit();
    }

    /** Nothing left this computer: the worker sends it when the pod can be reached. */
    function kept(why: NonNullable<SaveCommitResponse['waiting']>): void {
      const text = heading(
        why === 'offline'
          ? 'You’re offline. We’ll save this when you’re back.'
          : why === 'provider'
            ? 'Your save was added to the waiting list.'
            : why === 'reconnecting'
              ? 'You’re back online. We’ll try to save this now.'
              : 'Your pod didn’t answer. We’ll save this when it does.',
      );
      const account = accounts.find(({ id }) => id === profileId);
      show(
        text,
        h(
          'p',
          { className: 'form-hint' },
          `${values[kind].title || draft.url}${account ? ` · ${accountName(account)}` : ''}`,
        ),
        h('div', { className: 'save-actions' }, ...finishButton()),
      );
      text.focus();
    }

    function saved(done: SaveKind, openUrl: string, undoId?: string): void {
      clearTimeout(checkTimer);
      checking++;
      const status = h('p', { className: 'form-error', role: 'alert' });
      const undo = h('button', { type: 'button', className: 'secondary' }, 'Undo');
      undo.addEventListener('click', async () => {
        if (!undoId || undo.disabled) return;
        undo.disabled = true;
        const reply = await sendSave<SaveUndoResponse>({ type: 'SOLID_SAVE_UNDO', undoId });
        if (view !== generation) return;
        if (!reply.ok) {
          undo.disabled = false;
          status.textContent = reply.error ?? 'We couldn’t undo this save.';
          undo.focus();
          return;
        }
        const removed = heading('Removed from your pod');
        show(removed, h('div', { className: 'save-actions' }, backToForm(), ...finishButton()));
        removed.focus();
      });
      const text = heading(KIND[done].saved);
      const account = accounts.find(({ id }) => id === profileId);
      show(
        h(
          'div',
          { className: 'save-done' },
          text,
          h(
            'p',
            { className: 'form-hint' },
            values[done].title || draft.url,
            account ? ` · ${accounts.length > 1 ? accountName(account) : account.label}` : '',
          ),
        ),
        h(
          'div',
          { className: 'save-actions' },
          openLink(done, openUrl, 'primary'),
          ...(undoId ? [undo] : []),
          ...finishButton(),
        ),
        status,
      );
      text.focus();
    }
    const finishButton = (): Node[] => {
      const { finish } = options;
      if (!finish) return [];
      const button = h('button', { type: 'button', className: 'secondary' }, finish.label);
      button.addEventListener('click', finish.run);
      return [button];
    };

    const accountField = h('div', { className: 'field' });
    if (onlyAccount) accountField.append(accountHint);
    else {
      const select = h(
        'select',
        { id: 'save-account', 'aria-describedby': 'save-account-hint' },
        ...(profileId ? [] : [h('option', { value: '', selected: true }, 'Choose an account')]),
        ...accounts.map((account) =>
          h(
            'option',
            { value: account.id, selected: account.id === profileId },
            `${accountName(account)}${account.addedByPage ? ', added by a website' : ''}`,
          ),
        ),
      );
      const switchAccount = () => {
        profileId = select.value;
        ownerId = profileId;
        restore = undefined;
        error.textContent = '';
        signIn = undefined;
        myTags = [];
        suggestions?.offer(myTags);
        bookmark.leave();
        if (kind === 'bookmark') showValues();
        calendarsAsked++;
        calendars = undefined;
        chosenAudience = undefined;
        calendarField.replaceChildren();
        values.event.calendar = '';
        drawAccount();
        remember();
        refreshSubmit();
        if (kind === 'event') void loadCalendars();
        scheduleCheck(0);
      };
      select.addEventListener('change', () => {
        const target = select.selectedOptions[0];
        if (!target || target.value === profileId) return;
        if (!bookmark.carriesDetails) return switchAccount();
        // Keep the old account and all fields intact until the person decides.
        select.value = profileId;
        if (!target.value) return;
        const cancel = h('button', { type: 'button', className: 'secondary' }, 'Keep editing here');
        const take = h('button', { type: 'button', className: 'primary' }, 'Take my edits');
        const dialog = h(
          'dialog',
          {
            id: 'save-transfer',
            'aria-labelledby': 'transfer-title',
            'aria-describedby': 'transfer-detail',
          },
          h('h3', { id: 'transfer-title' }, 'Take your edits to another account?'),
          h(
            'p',
            { id: 'transfer-detail' },
            `Your edits may include private details from this bookmark. They’ll go in the form for ${target.textContent}.`,
          ),
          h('div', { className: 'save-actions' }, cancel, take),
        );
        dialog.dataset.target = target.value;
        cancel.addEventListener('click', () => dialog.close());
        take.addEventListener('click', () => dialog.close('take'));
        dialog.addEventListener('close', () => {
          dialog.remove();
          if (view !== generation || !select.isConnected) return;
          if (dialog.returnValue === 'take' && select.contains(target)) {
            select.value = target.value;
            switchAccount();
          }
          select.focus();
        });
        root.append(dialog);
        dialog.showModal();
        cancel.focus();
      });
      accountField.append(h('label', { for: 'save-account' }, 'Save to'), select, accountHint);
    }

    const form = h(
      'form',
      { id: 'save-form', noValidate: true, 'aria-labelledby': 'save-heading' },
      title,
      h('p', { className: 'save-address', title: draft.url }, readable(draft.url)),
    );
    if (draft.limited)
      form.append(
        h(
          'p',
          { className: 'form-hint' },
          'Your browser doesn’t let extensions read this page, so only its address and title are filled in.',
        ),
      );
    if (kinds.length > 1) {
      const choices = h(
        'fieldset',
        { className: 'save-kinds' },
        h('legend', {}, 'Save as'),
        ...kinds.map((value) => {
          const radio = h('input', {
            type: 'radio',
            name: 'save-kind',
            value,
            checked: value === kind,
          });
          radio.addEventListener('change', () => {
            kind = value;
            signIn = undefined;
            drawFields();
            remember();
          });
          return h('label', {}, radio, h('span', {}, KIND[value].choice));
        }),
      );
      form.append(choices);
    }
    // Kept in view however long the form is.
    form.append(
      notice,
      fields,
      accountField,
      recovery,
      h('div', { className: 'save-bar' }, error, actions),
    );
    const changed = () => {
      touched = true;
    };
    form.addEventListener('input', changed, true);
    form.addEventListener('change', changed, true);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      void commit();
    });
    function showForm(): void {
      show(form);
      // Retry only the blocked reads. Reopening the form would reset the person's edits.
      resumeChecks = () => {
        if (saving || view !== generation || !form.isConnected) return;
        if (calendarsPaused && kind === 'event') void loadCalendars();
        if (checkPaused) scheduleCheck(0, true);
      };
    }
    showForm();
    drawFields();
    remember();
    // Ready to type, or to save with Enter, unless the person has already gone somewhere.
    if (doc.activeElement === doc.body)
      form.querySelector<HTMLElement>('#save-title')?.focus({ preventScroll: true });
  }

  return {
    load,
    inProgress: () => touched && !!root.querySelector('#save-form'),
    clear,
    dispose() {
      generation++;
      clearTimeout(checkTimer);
      resumeChecks = undefined;
      chrome.runtime.onMessage?.removeListener(accountChanged);
    },
  };
}

/** The address without its scheme, for reading; the full one is in the tooltip. */
function readable(address: string): string {
  const url = new URL(address);
  return `${url.host}${url.pathname === '/' ? '' : url.pathname}${url.search}`;
}

/** Whether someone is signed in, for surfaces that show their own sign-in form. */
export function readState(): Promise<SessionState> {
  return new Promise((resolve) => chrome.runtime.sendMessage({ type: 'SOLID_GET_STATE' }, resolve));
}
