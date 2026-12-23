// AUTHORED-BY Claude Opus 5.6
/**
 * The form that saves a page, shared by the popup, the side panel and the save window. What
 * came from the page is shown and edited as text only: it is never parsed as HTML, followed
 * or loaded.
 */
import type { SessionState } from '../shared/messages';
import type {
  PageDraft,
  SaveAccount,
  SaveCheckResponse,
  SaveCommitResponse,
  SaveDraftResponse,
  SaveItem,
  SaveKind,
  SaveRequest,
  SaveUndoResponse,
} from '../shared/save';

const KIND: Record<SaveKind, { button: string; choice: string; saved: string; open: string }> = {
  bookmark: {
    button: 'Save bookmark',
    choice: 'Bookmark',
    saved: 'Saved to your bookmarks',
    open: 'Open bookmarks',
  },
  recipe: {
    button: 'Save recipe',
    choice: 'Recipe',
    saved: 'Saved to your recipes',
    open: 'Open recipes',
  },
  event: {
    button: 'Save event',
    choice: 'Event',
    saved: 'Saved to your calendar',
    open: 'Open calendar',
  },
};
const CHECK_DELAY_MS = 300;

export type SaveSource = { readonly tabId: number } | { readonly draftId: string };
export interface SaveFormOptions {
  /** Shown when nobody is signed in. */
  readonly onSignedOut: (root: HTMLElement) => void;
  /** A last button once saved, such as closing the window. */
  readonly finish?: { readonly label: string; readonly run: () => void };
}
export interface SaveForm {
  load(source: SaveSource): Promise<void>;
  dispose(): void;
}

type Values = Record<string, string>;

export function sendSave<T extends { error?: string }>(message: SaveRequest): Promise<T> {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(message, (reply?: T) =>
      resolve(
        chrome.runtime.lastError || !reply
          ? ({ error: 'The extension didn’t answer. Try again.' } as T)
          : reply,
      ),
    );
  });
}

export function mountSaveForm(root: HTMLElement, options: SaveFormOptions): SaveForm {
  const doc = root.ownerDocument;
  let generation = 0;
  let checkTimer: ReturnType<typeof setTimeout> | undefined;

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
  const show = (...children: Node[]) => root.replaceChildren(...children);
  const say = (title: string, message: string, ...more: Node[]) =>
    show(heading(title), h('p', { className: 'save-message' }, message), ...more);

  async function load(source: SaveSource): Promise<void> {
    const current = ++generation;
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
    else if (!reply.accounts?.length || !reply.profileId) options.onSignedOut(root);
    else edit(reply.draft, reply.accounts, reply.profileId, reply.defaults?.tags ?? '');
  }

  function edit(
    draft: PageDraft,
    accounts: readonly SaveAccount[],
    defaultAccount: string,
    defaultTags: string,
  ): void {
    const view = generation;
    const kinds: SaveKind[] = [
      ...(draft.recipe ? (['recipe'] as const) : []),
      ...(draft.event ? (['event'] as const) : []),
      'bookmark',
    ];
    let kind: SaveKind = kinds[0];
    let profileId = defaultAccount;
    let checking = 0;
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

    const title = heading('');
    const accountName = (account: SaveAccount) => `${account.label} (${account.host})`;
    const accountHint = accounts.length === 1 ? h('p', { className: 'form-hint' }) : undefined;
    const fields = h('div', { className: 'save-fields' });
    const notice = h('div', { className: 'save-notice', role: 'status' });
    const error = h('p', { id: 'save-error', className: 'form-error', role: 'alert' });
    const submit = h('button', { type: 'submit', className: 'primary' });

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
      control.addEventListener('input', () => {
        held[name] = control.value;
        if (name === 'start') scheduleCheck();
      });
      return h(
        'div',
        { className: 'field' },
        h('label', { for: id }, label),
        control,
        ...(hint ? [h('p', { id: `${id}-hint`, className: 'form-hint' }, hint)] : []),
      );
    }
    const more = (label: string, ...children: Node[]) =>
      h('details', { className: 'save-more' }, h('summary', {}, label), ...children);

    function drawFields(): void {
      title.textContent = {
        bookmark: 'Save this page',
        recipe: 'Save this recipe',
        event: 'Save this event',
      }[kind];
      error.textContent = '';
      if (kind === 'bookmark') {
        fields.replaceChildren(
          field('title', 'Title'),
          ...(draft.note ? [field('note', 'Note', 'area')] : []),
          field('tags', 'Tags', 'text', 'Separate tags with commas.'),
          more(
            draft.note ? 'Description' : 'Description and note',
            field('description', 'Description', 'area'),
            ...(draft.note ? [] : [field('note', 'Note', 'area')]),
          ),
        );
      } else if (kind === 'recipe' && draft.recipe) {
        const { ingredients, instructions } = draft.recipe;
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
          h('div', { id: 'save-calendar-field', className: 'field' }),
          more('Description', field('description', 'Description', 'area')),
        );
      }
      if (accountHint)
        // The bookmark and recipe folders are checked to be private; a calendar may be shared.
        accountHint.textContent = `Saves to ${accountName(accounts[0])}.${kind === 'event' ? '' : ' Only you can see it.'}`;
      scheduleCheck(0);
    }

    function drawCalendars(calendars: NonNullable<SaveCheckResponse['calendars']>): void {
      const holder = fields.querySelector('#save-calendar-field');
      if (!holder) return;
      const held = values.event;
      if (!calendars.some(({ url }) => url === held.calendar))
        held.calendar = calendars.at(0)?.url ?? '';
      if (calendars.length < 2) {
        holder.replaceChildren(
          h(
            'p',
            { className: 'form-hint' },
            calendars.length === 0
              ? 'You don’t have a calendar yet, so this makes one called “My calendar”.'
              : `Goes in your “${calendars[0].title}” calendar.`,
          ),
        );
        return;
      }
      const select = h(
        'select',
        { id: 'save-calendar' },
        ...calendars.map(({ url, title: name }) =>
          h('option', { value: url, selected: url === held.calendar }, name),
        ),
      );
      select.addEventListener('change', () => {
        held.calendar = select.value;
      });
      holder.replaceChildren(h('label', { for: 'save-calendar' }, 'Calendar'), select);
    }

    function scheduleCheck(delay = CHECK_DELAY_MS): void {
      clearTimeout(checkTimer);
      const id = ++checking;
      notice.replaceChildren();
      submit.textContent = KIND[kind].button;
      checkTimer = setTimeout(() => void check(id), delay);
    }
    /** Says when this page is already in the pod. Saving never waits for the answer. */
    async function check(id: number): Promise<void> {
      const checked = kind;
      const reply = await sendSave<SaveCheckResponse>({
        type: 'SOLID_SAVE_CHECK',
        kind: checked,
        profileId,
        url: draft.url,
        ...(checked === 'event' ? { start: values.event.start } : {}),
      });
      if (id !== checking || view !== generation || !form.isConnected) return;
      if (reply.calendars) drawCalendars(reply.calendars);
      else if (reply.error) {
        notice.replaceChildren(h('p', {}, reply.error));
        return;
      }
      if (!reply.saved) return;
      const when = reply.saved.savedAt ? new Date(reply.saved.savedAt) : undefined;
      notice.replaceChildren(
        h(
          'p',
          {},
          when && !Number.isNaN(+when)
            ? `You already saved this on ${when.toLocaleDateString(undefined, { dateStyle: 'long' })}. `
            : 'You already saved this. ',
          h(
            'a',
            { href: reply.saved.openUrl, target: '_blank', rel: 'noopener noreferrer' },
            KIND[checked].open,
          ),
        ),
      );
      if (!submit.disabled) submit.textContent = 'Save another copy';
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
        };
      return { kind: 'bookmark', ...base, note: held.note, tags: held.tags };
    }

    async function commit(): Promise<void> {
      if (submit.disabled) return;
      const saving = kind;
      const label = submit.textContent;
      const controls = [...form.querySelectorAll<HTMLInputElement>('input, textarea, select')];
      error.textContent = '';
      submit.disabled = true;
      submit.textContent = 'Saving…';
      for (const control of controls) control.disabled = true;
      const reply = await sendSave<SaveCommitResponse>({
        type: 'SOLID_SAVE_COMMIT',
        profileId,
        item: item(),
      });
      if (view !== generation) return;
      if (reply.openUrl) {
        saved(saving, reply.openUrl, reply.undoId);
        return;
      }
      submit.disabled = false;
      submit.textContent = label;
      for (const control of controls) control.disabled = false;
      error.textContent = reply.error ?? 'We couldn’t save this. Try again.';
      submit.focus();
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
          undo.remove();
          status.textContent = reply.error ?? 'We couldn’t undo this save.';
          return;
        }
        const again = h('button', { type: 'button', className: 'secondary' }, 'Back to the form');
        again.addEventListener('click', () => edit(draft, accounts, defaultAccount, defaultTags));
        const removed = heading('Removed from your pod');
        show(removed, h('div', { className: 'save-actions' }, again, ...finishButton()));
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
            account ? ` · ${account.label}` : '',
          ),
        ),
        h(
          'div',
          { className: 'save-actions' },
          h(
            'a',
            { className: 'primary', href: openUrl, target: '_blank', rel: 'noopener noreferrer' },
            KIND[done].open,
          ),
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
    if (accountHint) accountField.append(accountHint);
    else {
      const select = h(
        'select',
        { id: 'save-account' },
        ...accounts.map((account) =>
          h(
            'option',
            { value: account.id, selected: account.id === profileId },
            accountName(account),
          ),
        ),
      );
      select.addEventListener('change', () => {
        profileId = select.value;
        scheduleCheck(0);
      });
      accountField.append(h('label', { for: 'save-account' }, 'Save to'), select);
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
          'Chrome doesn’t let extensions read this page, so only its address and title are filled in.',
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
            drawFields();
          });
          return h('label', {}, radio, h('span', {}, KIND[value].choice));
        }),
      );
      form.append(choices);
    }
    form.append(
      notice,
      fields,
      accountField,
      error,
      h('div', { className: 'save-actions' }, submit),
    );
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      void commit();
    });
    show(form);
    drawFields();
  }

  return {
    load,
    dispose() {
      generation++;
      clearTimeout(checkTimer);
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
