// AUTHORED-BY Codex GPT-6.1-Sol
import {
  type CaptureIntent,
  type CaptureView,
  readyToReview,
  terminalCapturePhase,
  unconfirmed,
} from '../shared/agent-capture';
import { CAPTURE_PERMISSION_PORT, capturePermissions } from '../shared/agent-capture-permissions';

const expired = 'Sharing expired. Review sign-in sharing again.';

/** A port-backed view. The only local capability is the gesture-bound cookie request. */
export function mountAgentSignIn(root: HTMLElement, browser = chrome): void {
  const element = <T extends HTMLElement>(id: string) => root.querySelector<T>(`#${id}`)!;
  const status = element('agent-sign-in-status');
  const warning = element('agent-permission-warning');
  const warningMessage = element('agent-permission-warning-message');
  const remove = element<HTMLButtonElement>('agent-remove-cookie-access');
  const profile = element<HTMLSelectElement>('agent-profile');
  const persona = element<HTMLSelectElement>('agent-persona');
  const review = element<HTMLButtonElement>('agent-review');
  const confirm = element<HTMLButtonElement>('agent-confirm');
  const cancel = element<HTMLButtonElement>('agent-cancel');
  const preview = element('agent-preview');
  const port = browser.runtime.connect({ name: CAPTURE_PERMISSION_PORT });
  let view: CaptureView = {
    phase: 'loading',
    message: 'Loading sign-in sharing…',
    warning: false,
    cleanupFailed: false,
  };
  let closed = false;
  let confirmed: number | undefined;
  const send = (intent: CaptureIntent) => {
    if (!closed) port.postMessage(intent);
  };
  let choices: CaptureView['choices'];
  const option = (value: string, label: string) => {
    const node = document.createElement('option');
    node.value = value;
    node.textContent = label;
    return node;
  };
  /** Every push brings the choices again, which must not undo what the person chose. */
  const fill = (select: HTMLSelectElement, options: HTMLOptionElement[]) => {
    const chosen = select.value;
    select.replaceChildren(...options);
    if (options.some((o) => o.value === chosen)) select.value = chosen;
  };
  const fillPersonas = () =>
    fill(persona, [
      option('', 'Choose a persona'),
      ...(choices?.personas
        .filter((p) => p.profile === profile.value)
        .map((p) => option(p.id, p.label)) ?? []),
    ]);
  // This synchronous snapshot is updated only by worker pushes; no await can precede
  // the gesture-bound request. An armed lease must match both the latest push and view.
  let validated: CaptureView | undefined;
  let acknowledgementDeadline: number | undefined;
  let armExpired = false;
  let expiryTimer: ReturnType<typeof setTimeout> | undefined;
  const armed = () =>
    !closed &&
    !armExpired &&
    acknowledgementDeadline === undefined &&
    !view.warning &&
    view.phase === 'permission' &&
    view.lease !== undefined &&
    validated?.phase === 'permission' &&
    view.expiresAt !== undefined &&
    Date.now() < view.expiresAt &&
    validated.armedLease === view.lease &&
    validated.lease === view.lease;
  const render = (next: CaptureView) => {
    // Cancellation is visible immediately, even while the worker awaits removal/native I/O.
    // Delayed progress or a native response cannot resurrect a terminal view for this lease.
    if (view.lease !== undefined && view.lease === next.lease && terminalCapturePhase(view.phase)) {
      next = {
        ...view,
        warning: next.warning,
        cleanupFailed: next.cleanupFailed,
        retry: next.retry,
      };
    }
    view = next;
    clearTimeout(expiryTimer);
    const deadline =
      acknowledgementDeadline === undefined
        ? view.expiresAt
        : Math.min(acknowledgementDeadline, view.expiresAt ?? Infinity);
    if (
      (acknowledgementDeadline !== undefined || ['reviewing', 'permission'].includes(view.phase)) &&
      deadline !== undefined
    ) {
      expiryTimer = setTimeout(
        () => {
          armExpired = true;
          acknowledgementDeadline = undefined;
          const lease = view.lease;
          render({
            ...view,
            phase: 'failed',
            message: expired,
          });
          if (lease !== undefined) send({ type: 'cancel', lease });
        },
        Math.max(0, deadline - Date.now()),
      );
    }
    status.textContent = view.message;
    warning.hidden = !view.warning;
    warningMessage.textContent = view.cleanupFailed
      ? "Cookie access could not be removed or its absence verified. Sharing is blocked. Remove it from Chrome's extension settings before sharing."
      : 'Cleaning up a previous sharing. Cookie access is being removed before sharing a sign-in.';
    if (view.site) element('agent-site').textContent = view.site;
    if (view.choices !== choices) {
      choices = view.choices;
      fill(profile, choices?.profiles.map((p) => option(p.id, p.label)) ?? []);
      fillPersonas();
    }
    const ready = !closed && readyToReview(view) && !view.warning;
    profile.disabled = !ready;
    persona.disabled = !ready;
    review.textContent =
      view.phase === 'permission' ? 'Allow cookies and review' : 'Review sign-in sharing';
    review.disabled = !(ready && persona.value) && !armed();
    confirm.disabled = view.phase !== 'confirming' || view.warning;
    preview.hidden = view.phase !== 'confirming';
    if (view.preview && !preview.hidden) {
      const { count, persona: person, profile: vault } = view.preview;
      preview.textContent = `Share ${count} ${count === 1 ? 'cookie' : 'cookies'} for ${view.site} with ${person} (${vault})? This gives your agent this site’s sign-in.`;
    }
    remove.disabled =
      !view.warning ||
      (!view.cleanupFailed && !['ready', 'failed', 'cancelled', 'shared'].includes(view.phase));
    cancel.disabled =
      view.lease === undefined || view.sent === true || terminalCapturePhase(view.phase);
  };
  port.onMessage.addListener((next: CaptureView) => {
    if (['reviewing', 'permission'].includes(next.phase)) {
      if (acknowledgementDeadline !== undefined && Date.now() >= acknowledgementDeadline)
        armExpired = true;
      if (armExpired) {
        render({
          ...next,
          phase: 'failed',
          message: expired,
        });
        if (next.lease !== undefined) send({ type: 'cancel', lease: next.lease });
        return;
      }
      if (
        next.phase === 'permission' &&
        next.lease !== undefined &&
        next.armedLease === next.lease &&
        next.expiresAt !== undefined &&
        Date.now() < next.expiresAt
      )
        acknowledgementDeadline = undefined;
    }
    validated = next;
    render(next);
  });
  port.onDisconnect.addListener(() => {
    void browser.runtime.lastError;
    closed = true;
    clearTimeout(expiryTimer);
    if (!terminalCapturePhase(view.phase))
      render({
        ...view,
        phase: 'failed',
        // While the worker cleans up, its message already says how the sharing ended.
        message:
          view.phase === 'cleaning'
            ? view.message
            : confirmed !== undefined && confirmed === view.lease
              ? unconfirmed
              : 'Sharing disconnected. Reopen the popup to check cookie access.',
      });
    else render(view);
  });
  profile.addEventListener('change', () => {
    fillPersonas();
    render(view);
  });
  persona.addEventListener('change', () => render(view));
  cancel.addEventListener('click', () => {
    if (view.lease === undefined || terminalCapturePhase(view.phase)) return;
    send({ type: 'cancel', lease: view.lease });
    // Only the worker knows whether the sign-in has left for the vault already.
    if (view.phase !== 'sending')
      render({ ...view, phase: 'cancelled', message: 'Sharing cancelled.', preview: undefined });
  });
  review.addEventListener('click', () => {
    if (readyToReview(view) && !view.warning && persona.value) {
      armExpired = false;
      acknowledgementDeadline = Date.now() + 10000;
      render({
        ...view,
        phase: 'reviewing',
        lease: undefined,
        retry: undefined,
        armedLease: undefined,
        expiresAt: undefined,
        message: 'Checking the current site…',
      });
      send({ type: 'start', profile: profile.value, persona: persona.value });
    } else if (armed()) {
      const lease = view.lease!;
      send({ type: 'requesting', lease });
      if (!armed() || view.lease !== lease) {
        send({ type: 'permission', lease, granted: false });
        return;
      }
      render({ ...view, phase: 'prompt', message: 'Waiting for cookie permission…' });
      // No await/message round trip before this API: it executes INSIDE this click gesture,
      // and only after the worker has exclusively acquired and validated the lease.
      try {
        void browser.permissions.request(capturePermissions()).then(
          (granted) => send({ type: 'permission', lease, granted }),
          () => send({ type: 'permission', lease, granted: false }),
        );
      } catch {
        send({ type: 'permission', lease, granted: false });
      }
    }
  });
  confirm.addEventListener('click', () => {
    if (view.phase !== 'confirming' || view.lease === undefined || view.warning) return;
    if (view.expiresAt === undefined || Date.now() >= view.expiresAt) {
      send({ type: 'cancel', lease: view.lease });
      render({ ...view, phase: 'failed', message: expired, preview: undefined });
      return;
    }
    confirmed = view.lease;
    send({ type: 'confirm', lease: view.lease });
    render({ ...view, phase: 'sending', message: 'Sharing sign-in…' });
  });
  remove.addEventListener('click', () => {
    if (!remove.disabled) send({ type: 'removeCookieAccess' });
  });
  render(view);
  send({ type: 'load' });
}
