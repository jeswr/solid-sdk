// AUTHORED-BY Claude Fable 5.2
/**
 * The extension's settings page. It holds no authority of its own: it asks the service
 * worker to read and write the setting, and the worker accepts those messages only from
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

async function main(): Promise<void> {
  applyResolvedTheme(resolveTheme(readStoredTheme() ?? 'system'));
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

  async function send(request: SettingsRequest): Promise<Mode> {
    const response = (await chrome.runtime.sendMessage(request)) as SettingsResponse | undefined;
    const mode = response?.clientIdMode;
    if (!response?.ok || (mode !== 'dcr' && mode !== 'document')) {
      throw new Error(response?.error ?? 'The extension did not answer.');
    }
    return mode;
  }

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
    send({ type: 'SOLID_SETTINGS_SET_CLIENT_ID_MODE', clientIdMode: mode })
      .then((saved) => {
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
    stored = await send({ type: 'SOLID_SETTINGS_GET' });
    for (const radio of radios) radio.checked = radio.value === stored;
  } catch (err) {
    // An unreadable stored value blocks sign-in; choosing a mode and saving repairs it.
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
