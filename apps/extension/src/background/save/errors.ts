// AUTHORED-BY Claude Opus 5.6
import { BookmarkPrivacyError } from '@jeswr/solid-bookmark/pod';
import { RecipePrivacyError } from '@jeswr/solid-recipe';
import { StorageError } from '@jeswr/storage-client';

const MESSAGES = {
  'signed-out': 'That account is signed out. Sign in again, then save.',
  unreachable: 'Your pod didn’t answer. Check your connection, then try again.',
  'no-storage': 'We couldn’t find a pod for this account.',
  private: 'Your pod couldn’t confirm that only you can see this, so nothing was saved.',
  forbidden: 'Your pod refused the save. Check that this account can write to it.',
  busy: 'Your pod is busy. Wait a moment, then try again.',
  full: 'Your pod is full. Free some space, then try again.',
  changed: 'This has changed since it was saved, so it was left in your pod.',
  invalid: 'Check what you entered, then try again.',
  failed: 'Something went wrong and we can’t confirm the save. Check your pod before trying again.',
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

const STATUS: Record<number, SaveErrorCode> = {
  401: 'signed-out',
  403: 'forbidden',
  412: 'changed',
  429: 'busy',
  507: 'full',
};

/** Plain words for the person. Server text, addresses and stack details never reach the form. */
export function saveErrorMessage(error: unknown): string {
  if (error instanceof SaveError) return error.message;
  if (
    error instanceof BookmarkPrivacyError ||
    error instanceof RecipePrivacyError ||
    (error instanceof Error && /^Calendar(?:Privacy|Unconfirmed)Error$/.test(error.name))
  )
    return error.name === 'CalendarUnconfirmedError' ? error.message : MESSAGES.private;
  if (error instanceof StorageError) {
    switch (error.code) {
      case 'unauthenticated':
        return MESSAGES['signed-out'];
      case 'forbidden':
        return MESSAGES.forbidden;
      case 'rate-limited':
        return MESSAGES.busy;
      case 'network':
        return MESSAGES.unreachable;
      case 'precondition-failed':
        return MESSAGES.changed;
      case 'insufficient-storage':
        return MESSAGES.full;
      case 'payload-too-large':
        return MESSAGES.invalid;
    }
    return MESSAGES.failed;
  }
  const status = (error as { status?: unknown } | null)?.status;
  if (typeof status === 'number' && STATUS[status]) return MESSAGES[STATUS[status]];
  return MESSAGES.failed;
}
