// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { BookmarkPrivacyError } from '@jeswr/solid-bookmark/pod';
import { RecipePrivacyError } from '@jeswr/solid-recipe';
import { StorageError } from '@jeswr/storage-client';
import { UNCONFIRMED } from '../../shared/save';
import { PROVIDER_UNAVAILABLE } from '../../shared/sign-in';

const MESSAGES = {
  'signed-out': 'That account is signed out. Sign in again, then save.',
  provider: PROVIDER_UNAVAILABLE,
  unreachable: 'Your pod didn’t answer. Check your connection, then try again.',
  // Nothing was sent, so this save can wait on this computer.
  offline: 'Your pod didn’t answer. Check your connection, then try again.',
  'no-storage': 'We couldn’t find a pod for this account.',
  private: 'Your pod couldn’t confirm that only you can see this, so nothing was saved.',
  forbidden: 'Your pod refused the save. Check that this account can write to it.',
  busy: 'Your pod is busy. Wait a moment, then try again.',
  full: 'Your pod is full. Free some space, then try again.',
  changed: 'This has changed since it was saved, so it was left in your pod.',
  version:
    'Your pod didn’t give the new file a usable version. Your entry wasn’t sent. An empty file may remain.',
  gone: 'This is no longer in your pod.',
  invalid: 'Check what you entered, then try again.',
  stopped: 'The save was interrupted before anything was stored. Try again.',
  calendars: 'Some of your calendars couldn’t be loaded, so nothing was saved. Try again.',
  failed: 'Something went wrong. Try again.',
  unconfirmed: UNCONFIRMED,
} as const;
export type SaveErrorCode = keyof typeof MESSAGES;

/** An error whose message is written for the person saving. */
export class SaveError extends Error {
  constructor(
    readonly code: SaveErrorCode,
    message: string = MESSAGES[code],
  ) {
    super(message);
    this.name = 'SaveError';
  }
}

/** A request that got no answer at all, unlike one this extension refused to make. */
export class NoAnswerError extends TypeError {}

const STATUS: Record<number, SaveErrorCode> = {
  401: 'signed-out',
  403: 'forbidden',
  412: 'changed',
  429: 'busy',
  507: 'full',
};

/** Plain words for the person. Server text, addresses and stack details never reach the form. */
export function saveErrorMessage(error: unknown): string {
  if (error instanceof SaveError || calendarUnconfirmed(error)) return error.message;
  return MESSAGES[saveErrorCode(error)];
}

function calendarUnconfirmed(error: unknown): error is Error {
  return error instanceof Error && error.name === 'CalendarUnconfirmedError';
}

export function saveErrorCode(error: unknown): SaveErrorCode {
  if (error instanceof SaveError) return error.code;
  if (
    error instanceof BookmarkPrivacyError ||
    error instanceof RecipePrivacyError ||
    (error instanceof Error && /^Calendar(?:Privacy|Unconfirmed)Error$/.test(error.name))
  )
    return 'private';
  if (error instanceof StorageError) {
    if (error.cause instanceof SaveError && error.cause.code === 'version') return 'version';
    switch (error.code) {
      case 'unauthenticated':
        return 'signed-out';
      case 'forbidden':
        return 'forbidden';
      case 'rate-limited':
        return 'busy';
      case 'network':
        return 'unreachable';
      case 'precondition-failed':
        return 'changed';
      case 'insufficient-storage':
        return 'full';
      case 'payload-too-large':
        return 'invalid';
    }
    return 'failed';
  }
  const status = (error as { status?: unknown } | null)?.status;
  if (typeof status === 'number' && STATUS[status]) return STATUS[status];
  return 'failed';
}
