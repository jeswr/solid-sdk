// AUTHORED-BY Claude Opus 5.6
import type { SignInNotice } from '@jeswr/agent-vault/browser';

export const AGENT_NOTICES_PORT = 'AGENT_SIGN_IN_NOTICES';

export interface NoticesView {
  notices: readonly SignInNotice[];
  message: string;
  page?: number;
  more?: boolean;
  /** The entry that the vault is deciding about. */
  deciding?: string;
}
export type NoticesIntent =
  | { type: 'load' | 'older' | 'newer' }
  | { type: 'decide'; entry: string; approve: boolean };

/** The popup names an entry of the list that it was shown, and nothing else. */
export function noticesIntent(input: unknown): NoticesIntent | undefined {
  if (!input || typeof input !== 'object' || !('type' in input)) return;
  const keys = Object.keys(input).sort().join(',');
  if (
    (input.type === 'load' || input.type === 'older' || input.type === 'newer') &&
    keys === 'type'
  )
    return { type: input.type };
  if (
    input.type === 'decide' &&
    keys === 'approve,entry,type' &&
    'entry' in input &&
    typeof input.entry === 'string' &&
    'approve' in input &&
    typeof input.approve === 'boolean'
  )
    return { type: 'decide', entry: input.entry, approve: input.approve };
}
