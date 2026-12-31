// AUTHORED-BY Claude Opus 5.6
import { AGENT_NOTICES_PORT, type NoticesIntent, type NoticesView } from '../shared/agent-notices';

/** Shows the vault's new sign-ins. Hidden while there is nothing to say. */
export function mountAgentNotices(root: HTMLElement, browser = chrome): void {
  const list = root.querySelector<HTMLUListElement>('#agent-notices-list')!;
  const status = root.querySelector<HTMLElement>('#agent-notices-status')!;
  const port = browser.runtime.connect({ name: AGENT_NOTICES_PORT });
  const send = (intent: NoticesIntent) => port.postMessage(intent);
  const time = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const button = (text: string, label: string, disabled: boolean, click: () => void) => {
    const node = document.createElement('button');
    node.type = 'button';
    node.textContent = text;
    node.setAttribute('aria-label', label);
    node.disabled = disabled;
    node.addEventListener('click', click);
    return node;
  };
  const render = ({ notices, message, deciding }: NoticesView) => {
    const focused = root.contains(document.activeElement) ? document.activeElement : undefined;
    const name = focused?.getAttribute('aria-label');
    list.replaceChildren(
      ...notices.map(({ entry, site, label, capturedAt, current }) => {
        const item = document.createElement('li');
        const text = document.createElement('p');
        const when = time.format(capturedAt);
        text.textContent = `${site} with ${label}, ${when}. ${
          current ? 'Your agent can use it now.' : 'It is no longer in use.'
        }`;
        const about = `the sign-in to ${site} with ${label} of ${when}`;
        const decide = (approve: boolean) => () => send({ type: 'decide', entry, approve });
        const wait = deciding !== undefined;
        item.append(
          text,
          button('This was me', `This was me: ${about}`, wait, decide(true)),
          button('Refuse', `Refuse: ${about}`, wait, decide(false)),
        );
        return item;
      }),
    );
    status.textContent = message;
    root.hidden = !notices.length && !message;
    // The list was drawn again, so the keyboard would start at the top of the popup.
    if (focused) {
      const same = [...list.querySelectorAll('button')].find(
        (node) => !node.disabled && node.getAttribute('aria-label') === name,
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
