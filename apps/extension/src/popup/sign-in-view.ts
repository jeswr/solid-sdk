// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/**
 * What the popup and the side panel say about a sign-in that is under way, has just finished,
 * or left a half-filled save behind.
 */
import { plainText } from '../shared/plain-text';
import type { SignInState, SignInStepRequest } from '../shared/sign-in';
import { sendSignIn } from './sign-in-form';

type Step = SignInStepRequest['step'];

export interface SignInView {
  readonly root: HTMLElement;
  /** `active` when somebody is signed in, so a kept save can go on straight away. */
  show(state: SignInState, active: boolean): void;
  /** Take back "Signed in as …": that person has signed out. */
  forget(): void;
}

export function mountSignInView(
  doc: Document,
  step: (step: Step, id?: string) => Promise<{ error?: string } | undefined>,
): SignInView {
  const root = doc.createElement('div');
  root.id = 'sign-in-progress';
  // Static markup only; everything variable below is set as text.
  root.innerHTML = `
    <section id="sign-in-waiting" class="card" aria-labelledby="sign-in-waiting-title" hidden>
      <h2 id="sign-in-waiting-title" tabindex="-1"></h2>
      <p id="sign-in-waiting-with" class="form-hint"></p>
      <div class="save-actions">
        <button type="button" class="primary" data-step="show">Show window</button>
        <button type="button" class="secondary" data-step="cancel">Cancel</button>
      </div>
    </section>
    <section id="sign-in-held" class="card" aria-label="Unfinished save" hidden>
      <p id="sign-in-held-text" class="held-text"></p>
      <div class="save-actions">
        <button type="button" class="primary" data-step="open">Continue saving</button>
        <button type="button" class="secondary" data-step="discard">Discard</button>
      </div>
    </section>
    <p id="sign-in-said" class="said" role="status"></p>`;
  const get = <T extends HTMLElement>(id: string) => root.querySelector(`#${id}`) as T;
  const waiting = get('sign-in-waiting');
  const title = get('sign-in-waiting-title');
  const held = get('sign-in-held');
  const said = get('sign-in-said');
  let owner: string | undefined;
  let draftId: string | undefined;
  const button = (name: Step) => root.querySelector(`[data-step="${name}"]`) as HTMLButtonElement;
  for (const control of root.querySelectorAll<HTMLButtonElement>('[data-step]'))
    control.addEventListener('click', async () => {
      control.disabled = true;
      const action = control.dataset.step as Step;
      const reply =
        action === 'open' && owner && draftId
          ? await sendSignIn(owner, true, { save: 'held', id: draftId })
          : await step(action, action === 'open' || action === 'discard' ? draftId : undefined);
      control.disabled = false;
      if (!reply || reply.error) {
        said.textContent = reply?.error ?? 'The extension didn’t answer. Try again.';
        if (doc.activeElement === doc.body) control.focus();
      }
    });

  return {
    root,
    show({ underway, held: page, heldId, heldFor, signedInAs }, active) {
      owner = heldFor;
      draftId = heldId;
      const was = !waiting.hidden;
      waiting.hidden = !underway;
      if (underway) {
        title.textContent = underway.window
          ? 'Finish signing in in the other window'
          : `Connecting to ${underway.with}…`;
        get('sign-in-waiting-with').textContent = underway.window ? underway.with : '';
        button('show').hidden = !underway.window;
        said.textContent = '';
        // What the person pressed to get here has just gone.
        if (!was && (doc.activeElement === doc.body || !doc.activeElement)) title.focus();
      }
      held.hidden = !page || !!underway;
      get('sign-in-held-text').textContent = '';
      if (page) {
        const name = `“${plainText(page, 80)}”`;
        get('sign-in-held-text').textContent = heldFor
          ? `Sign in to ${plainText(heldFor, 160)} to continue your unfinished save.`
          : active
            ? `You were saving ${name}. Your draft is still here.`
            : `Sign in to go on saving ${name}. Your draft is still here.`;
        button('open').textContent = heldFor ? 'Sign in to continue' : 'Continue saving';
        button('open').hidden = !active;
      }
      if (signedInAs) said.textContent = `Signed in as ${plainText(signedInAs, 60)}`;
    },
    forget() {
      said.textContent = '';
    },
  };
}
