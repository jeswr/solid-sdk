// AUTHORED-BY Claude Opus 5.6
/** The window a right-click save or the keyboard shortcut opens. */
import { applyResolvedTheme, readStoredTheme, resolveTheme } from '@jeswr/solid-elements';
import { mountSignInForm } from '../popup/sign-in-form';
import { mountSaveForm, readState } from './save-form';
import { mountWaitingList } from './waiting-list';

applyResolvedTheme(resolveTheme(readStoredTheme() ?? 'system'));
const root = document.getElementById('save')!;
const draftId = new URLSearchParams(location.search).get('draft') ?? '';
const load = () => form.load({ draftId });
const form = mountSaveForm(root, {
  finish: { label: 'Close', run: () => window.close() },
  onSignedOut: (container) => {
    const signIn = mountSignInForm(container, () => void load());
    void readState().then((state) => signIn.setRecent(state?.recentAccounts ?? []));
  },
});
void load();
mountWaitingList(document.getElementById('waiting')!);
