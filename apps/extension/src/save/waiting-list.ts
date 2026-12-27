// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/**
 * The saves kept on this computer until they can be sent, for the popup, the side panel and the
 * save window. Titles came from web pages, so they are only ever shown as text. Hidden while
 * nothing waits.
 */
import { sendSignIn } from '../popup/sign-in-form';
import type { SaveRequest, SaveWaiting, SaveWaitingResponse } from '../shared/save';
import { sendSave } from './save-form';

const STORED = 'solid:save-waiting';
type Action = Extract<SaveRequest, { type: 'SOLID_SAVE_WAITING' }>['action'];

/** Shows the list, has what can be sent sent, and follows changes until the returned cleanup. */
export function mountWaitingList(root: HTMLElement): () => void {
  const doc = root.ownerDocument;
  let mounted = true;
  let latest = 0;
  let failedRead = false;
  let shown: readonly SaveWaiting[] | undefined;
  let expanded: boolean | undefined;

  const make = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className: string,
    ...children: (Node | string)[]
  ) => {
    const element = doc.createElement(tag);
    element.className = className;
    element.append(...children);
    return element;
  };
  const summary = make('summary', '');
  const groups = make('div', '');
  const details = make('details', '', summary, groups);
  details.hidden = true;
  const error = make('p', 'form-error');
  error.setAttribute('role', 'alert');
  const status = make('p', '');
  status.tabIndex = -1;
  status.setAttribute('role', 'status');
  root.replaceChildren(details, error, status);
  summary.addEventListener('click', () => {
    expanded = !details.open;
  });

  async function ask(action: Action, id?: string): Promise<void> {
    const mine = ++latest;
    const reply = await sendSave<SaveWaitingResponse>({
      type: 'SOLID_SAVE_WAITING',
      action,
      ...(id ? { id } : {}),
    });
    if (!mounted || mine !== latest) return;
    if (action === 'send' || action === 'remove' || reply.error || failedRead)
      error.textContent = reply.error ?? '';
    failedRead = !reply.waiting;
    if (!reply.waiting) {
      root.hidden = false;
      for (const control of root.querySelectorAll('[aria-disabled]'))
        control.removeAttribute('aria-disabled');
    } else draw(reply.waiting);
  }

  function button(label: string, title: string, key: string, run: () => void): HTMLButtonElement {
    const element = make('button', 'secondary', label);
    element.type = 'button';
    element.dataset.key = key;
    element.setAttribute('aria-label', `${label}: ${title}`);
    element.addEventListener('click', () => {
      if (element.getAttribute('aria-disabled') === 'true') return;
      element.setAttribute('aria-disabled', 'true');
      run();
    });
    return element;
  }

  function row(item: SaveWaiting): HTMLLIElement {
    const li = make('li', '', make('p', 'save-waiting-title', item.title));
    if (item.reason) li.append(make('p', 'form-hint', item.reason));
    if (item.sending) li.append(make('p', 'form-hint', 'Saving…'));
    else
      li.append(
        make(
          'div',
          'save-actions',
          ...(item.signedOut
            ? []
            : [button('Save now', item.title, `send ${item.id}`, () => void ask('send', item.id))]),
          button('Remove', item.title, `remove ${item.id}`, () => void ask('remove', item.id)),
        ),
      );
    return li;
  }

  function signIn(webId: string, account: string): HTMLElement {
    const start = button('Sign in', account, `sign-in ${webId}`, async () => {
      error.textContent = '';
      const reply = await sendSignIn(webId, true);
      if (!mounted) return;
      if (!reply.ok) error.textContent = reply.error ?? 'We couldn’t sign you in. Try again.';
      void ask('open');
    });
    return make(
      'div',
      '',
      make('p', 'form-hint', 'Sign in to save these.'),
      make('div', 'save-actions', start),
    );
  }

  function draw(waiting: readonly SaveWaiting[]): void {
    // Redrawing the same list would only disturb the focus, unless a button is waiting for it.
    if (
      JSON.stringify(waiting) === JSON.stringify(shown) &&
      !groups.querySelector('[aria-disabled]')
    )
      return;
    shown = [...waiting];
    if (!waiting.length) error.textContent = '';
    const buttons = () => [...groups.querySelectorAll<HTMLElement>('button')];
    const focused = buttons().includes(doc.activeElement as HTMLElement);
    const key = (doc.activeElement as HTMLElement | null)?.dataset?.key;
    const count = `${waiting.length} ${waiting.length === 1 ? 'page' : 'pages'} waiting to be saved`;
    // The summary already shows the count, so this copy is only read out.
    status.className = waiting.length ? 'save-waiting-status' : 'form-hint';
    status.textContent = waiting.length
      ? count
      : root.hidden
        ? ''
        : 'Nothing is waiting to be saved.';
    summary.textContent = count;
    const accounts = new Map<string, SaveWaiting[]>();
    for (const item of waiting)
      accounts.set(item.webId, [...(accounts.get(item.webId) ?? []), item]);
    const hosts = [...accounts.keys()].map((webId) => new URL(webId).host);
    groups.replaceChildren(
      ...[...accounts].map(([webId, items]) => {
        const { account, signedOut } = items[0];
        const host = new URL(webId).host;
        const sameSite = hosts.indexOf(host) !== hosts.lastIndexOf(host);
        const label = `${account} (${sameSite ? webId : host})`;
        const group = make(
          'div',
          'save-waiting-account',
          make('p', 'form-hint', `For ${label}`),
          ...(signedOut ? [signIn(webId, sameSite ? label : account)] : []),
          make('ul', '', ...items.map(row)),
        );
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', label);
        return group;
      }),
    );
    // Something needs the person, so it is in view until they fold it away.
    details.open = expanded ?? waiting.some(({ signedOut, reason }) => signedOut || reason);
    details.hidden = waiting.length === 0;
    root.hidden &&= waiting.length === 0;
    if (!focused) return;
    const same = buttons().find((element) => element.dataset.key === key);
    (same ?? (waiting.length ? summary : status)).focus();
  }

  const changed = (changes: Record<string, unknown>, area: string) => {
    if (area === 'local' && STORED in changes) void ask('list');
  };
  const online = () => void ask('open');
  // The session can end while the queued pages themselves stay unchanged.
  const account = (message: { type?: string; profileId?: string }) => {
    if (message?.type === 'SOLID_SAVE_CLEARED') {
      // A delayed list can still include a departed account, and the next read may fail.
      latest++;
      draw(
        shown?.filter(({ profileId }) => message.profileId && profileId !== message.profileId) ??
          [],
      );
    }
    if (message?.type === 'SOLID_STATE_CHANGED') void ask('list');
  };
  chrome.runtime.onMessage?.addListener(account);
  chrome.storage?.onChanged?.addListener(changed);
  globalThis.addEventListener?.('online', online);
  void ask('open');
  return () => {
    mounted = false;
    chrome.runtime.onMessage?.removeListener(account);
    chrome.storage?.onChanged?.removeListener(changed);
    globalThis.removeEventListener?.('online', online);
  };
}
