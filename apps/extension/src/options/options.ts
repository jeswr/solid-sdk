// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
/**
 * The extension's settings page. It holds no authority of its own: it asks the service
 * worker to read and write each setting, and the worker accepts those messages only from
 * this document (see `handleSettings` in background/service-worker.ts).
 */
import { applyResolvedTheme, readStoredTheme, resolveTheme } from '@jeswr/solid-elements';
import { PUBLISHED_CLIENT_ID_URL } from '../background/client-id-template';
import type { SettingsRequest, SettingsResponse } from '../shared/messages';

type Mode = NonNullable<SettingsResponse['clientIdMode']>;

const SAVED: Record<Mode, string> = {
  dcr: 'Saved. The extension registers with the sign-in server the next time you sign in.',
  document:
    'Saved. The next sign-in uses the published Client ID Document, and fails until that document is published.',
};

async function ask(request: SettingsRequest): Promise<SettingsResponse> {
  const response = (await chrome.runtime.sendMessage(request)) as SettingsResponse | undefined;
  if (!response?.ok) throw new Error(response?.error ?? 'The extension did not answer.');
  return response;
}

/** What every save starts with. */
function mountSaveDefaults(): (response: SettingsResponse) => void {
  const suggest = document.getElementById('save-suggest') as HTMLInputElement;
  const tags = document.getElementById('save-tags') as HTMLInputElement;
  const button = document.getElementById('save-defaults-save') as HTMLButtonElement;
  const status = document.getElementById('save-status')!;
  const error = document.getElementById('save-error')!;
  let stored = { suggest: true, tags: '' };
  let busy = true;
  const update = () => {
    suggest.disabled = busy;
    tags.disabled = busy;
    button.disabled =
      busy || (suggest.checked === stored.suggest && tags.value.trim() === stored.tags);
  };
  const render = ({ saveDefaults }: SettingsResponse) => {
    if (saveDefaults) stored = saveDefaults;
    suggest.checked = stored.suggest;
    tags.value = stored.tags;
    busy = false;
    update();
  };
  for (const input of [suggest, tags])
    input.addEventListener('input', () => {
      status.textContent = '';
      update();
    });
  document.getElementById('save-defaults')!.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (button.disabled) return;
    busy = true;
    error.hidden = true;
    update();
    try {
      render(
        await ask({
          type: 'SOLID_SETTINGS_SET_SAVE_DEFAULTS',
          saveDefaults: { suggest: suggest.checked, tags: tags.value },
        }),
      );
      status.textContent = 'Saved. Your next save starts with these.';
    } catch {
      busy = false;
      update();
      error.textContent = 'These settings were not saved. Try again.';
      error.hidden = false;
    }
    // Disabling the pressed button dropped the focus.
    suggest.focus();
  });
  return render;
}

/** The shortcut belongs to Chrome: this page can show it and open Chrome's editor. */
async function mountShortcut(): Promise<void> {
  document.getElementById('shortcut-change')!.addEventListener('click', () => {
    void chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
  });
  const show = async () => {
    const commands = await chrome.commands.getAll();
    const shortcut = commands.find(({ name }) => name === 'save-page')?.shortcut;
    document.getElementById('shortcut-key')!.textContent = shortcut || 'not set';
  };
  // Coming back from Chrome's editor should show the new keys.
  window.addEventListener('focus', () => void show());
  await show();
}

async function main(): Promise<void> {
  applyResolvedTheme(resolveTheme(readStoredTheme() ?? 'system'));
  const showDefaults = mountSaveDefaults();
  void mountShortcut().catch(() => {});
  const error = document.getElementById('error')!;
  const status = document.getElementById('status')!;
  const save = document.getElementById('save') as HTMLButtonElement;
  const radios = [
    ...document.querySelectorAll<HTMLInputElement>('input[name="clientIdMode"]'),
  ] as const;
  document.getElementById('document-url')!.textContent = PUBLISHED_CLIENT_ID_URL;

  let stored: Mode | null = null;
  let busy = true;
  const selected = () => radios.find((radio) => radio.checked)?.value as Mode | undefined;
  const update = () => {
    for (const radio of radios) radio.disabled = busy;
    save.disabled = busy || selected() === undefined || selected() === stored;
  };
  const showError = (message: string) => {
    error.textContent = message;
    error.hidden = false;
  };

  const modeOf = ({ clientIdMode: mode }: SettingsResponse): Mode => {
    if (mode !== 'dcr' && mode !== 'document') throw new Error('The extension did not answer.');
    return mode;
  };

  for (const radio of radios)
    radio.addEventListener('change', () => {
      status.textContent = '';
      update();
    });

  document.getElementById('settings')!.addEventListener('submit', (event) => {
    event.preventDefault();
    const mode = selected();
    if (save.disabled || !mode) return;
    busy = true;
    update();
    error.hidden = true;
    status.textContent = 'Saving…';
    ask({ type: 'SOLID_SETTINGS_SET_CLIENT_ID_MODE', clientIdMode: mode })
      .then((response) => {
        const saved = modeOf(response);
        stored = saved;
        for (const radio of radios) radio.checked = radio.value === saved;
        status.textContent = SAVED[saved];
      })
      .catch((err: unknown) => {
        status.textContent = '';
        showError(`The setting was not saved. ${err instanceof Error ? err.message : ''}`.trim());
      })
      .finally(() => {
        busy = false;
        update();
        // Disabling the pressed button drops focus; return it to the chosen mode.
        radios.find((radio) => radio.checked)?.focus();
      });
  });

  try {
    const response = await ask({ type: 'SOLID_SETTINGS_GET' });
    showDefaults(response);
    stored = modeOf(response);
    for (const radio of radios) radio.checked = radio.value === stored;
  } catch (err) {
    // An unreadable stored value blocks sign-in; choosing a mode and saving repairs it.
    showDefaults({});
    (document.getElementById('advanced') as HTMLDetailsElement).open = true;
    showError(
      `The saved setting could not be read. Choose an option and save to replace it. ${
        err instanceof Error ? err.message : ''
      }`.trim(),
    );
  }
  busy = false;
  update();
}

void main();
