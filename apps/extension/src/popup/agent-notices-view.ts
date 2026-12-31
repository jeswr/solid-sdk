// AUTHORED-BY Claude Opus 5.6
import type { SignInNotice } from '@jeswr/agent-vault/browser';
import { AGENT_NOTICES_PORT, type NoticesIntent, type NoticesView } from '../shared/agent-notices';

/** Shows the vault's new sign-ins. Hidden while there is nothing to say. */
export function mountAgentNotices(root: HTMLElement, browser = chrome): void {
  const list = root.querySelector<HTMLUListElement>('#agent-notices-list')!;
  const status = root.querySelector<HTMLElement>('#agent-notices-status')!;
  const pages = root.querySelector<HTMLElement>('#agent-notices-pages')!;
  const port = browser.runtime.connect({ name: AGENT_NOTICES_PORT });
  const send = (intent: NoticesIntent) => port.postMessage(intent);
  const time = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const exact = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });
  const row = ({ site, label, capturedAt }: SignInNotice) =>
    JSON.stringify([site, label, time.format(capturedAt)]);
  const button = (
    text: string,
    label: string,
    key: string,
    disabled: boolean,
    click: () => void,
  ) => {
    const node = document.createElement('button');
    node.dataset.key = key;
    node.type = 'button';
    node.textContent = text;
    node.setAttribute('aria-label', label);
    node.disabled = disabled;
    node.addEventListener('click', click);
    return node;
  };
  const render = ({ notices, message, deciding, page = 1, more = false }: NoticesView) => {
    const focused = root.contains(document.activeElement) ? document.activeElement : undefined;
    const key = focused instanceof HTMLElement ? focused.dataset.key : undefined;
    list.replaceChildren(
      ...notices.map((notice, index) => {
        const { entry, site, persona, capturedAt, current } = notice;
        // Two rows that would read the same also show the persona's ID and the seconds.
        const alike = notices.filter((other) => row(other) === row(notice)).length > 1;
        const label = alike ? `${notice.label} (${persona})` : notice.label;
        const item = document.createElement('li');
        const text = document.createElement('p');
        const when = (alike ? exact : time).format(capturedAt);
        const state = current
          ? 'This is the current saved sign-in for this persona.'
          : 'This sign-in is no longer current for this persona.';
        const position = alike ? ` Notice ${index + 1} of ${notices.length}.` : '';
        text.textContent = `${site} with ${label}, ${when}. ${state}${position}`;
        const about = `the sign-in to ${site} with ${label} of ${when}. ${state}${position}`;
        const decide = (approve: boolean) => () => send({ type: 'decide', entry, approve });
        const wait = deciding !== undefined;
        item.append(
          text,
          button('This was me', `This was me: ${about}`, `approve ${entry}`, wait, decide(true)),
          button('Refuse', `Refuse: ${about}`, `refuse ${entry}`, wait, decide(false)),
        );
        return item;
      }),
    );
    pages.replaceChildren();
    pages.hidden = page === 1 && !more;
    const navigate = (text: string, type: 'older' | 'newer') =>
      button(text, text, type, deciding !== undefined, () => send({ type }));
    if (page > 1) pages.append(navigate('Newer sign-ins', 'newer'));
    if (more) pages.append(navigate('Older sign-ins', 'older'));
    status.textContent = [
      message,
      !pages.hidden && `Page ${page}.`,
      more && 'More sign-ins are available.',
    ]
      .filter(Boolean)
      .join(' ');
    root.hidden = !notices.length && !status.textContent;
    // The list was drawn again, so the keyboard would start at the top of the popup.
    if (focused) {
      const same = [...list.querySelectorAll('button')].find(
        (node) => !node.disabled && node.dataset.key === key,
      );
      (same ?? status).focus();
    }
  };
  port.onMessage.addListener(render);
  port.onDisconnect.addListener(() => {
    void browser.runtime.lastError;
    render({ notices: [], message: 'Reopen the popup to see new sign-ins.' });
  });
  send({ type: 'load' });
}
