// AUTHORED-BY Codex GPT-6.1-Sol
import type { NativeRequest, NativeResult } from '@jeswr/agent-vault/browser';

export type VaultRequest = NativeRequest extends infer R
  ? R extends NativeRequest
    ? Omit<R, 'id'>
    : never
  : never;
export type CaptureChoices = Extract<NativeResult, { type: 'list' }>;
export type CapturePhase =
  | 'loading'
  | 'ready'
  | 'reviewing'
  | 'permission'
  | 'prompt'
  | 'confirming'
  | 'sending'
  | 'cleaning'
  | 'cancelled'
  | 'shared'
  | 'failed'
  | 'busy';
export interface CaptureView {
  phase: CapturePhase;
  message: string;
  warning: boolean;
  cleanupFailed: boolean;
  lease?: number;
  /** The sign-in is on its way to the vault, so that nothing can cancel it any more. */
  sent?: boolean;
  /** A failed or cancelled sharing left nothing behind, so a new review may start. */
  retry?: boolean;
  armedLease?: number;
  expiresAt?: number;
  site?: string;
  choices?: CaptureChoices;
  preview?: { count: number; persona: string; profile: string };
}
export type CaptureIntent =
  | { type: 'load' | 'removeCookieAccess' }
  | { type: 'start'; profile: string; persona: string }
  | { type: 'requesting' | 'confirm' | 'cancel'; lease: number }
  | { type: 'permission'; lease: number; granted: boolean };

/** The vault did not take a request. After any other failure nobody knows whether it did. */
export class VaultRefusal extends Error {}

export const unconfirmed =
  'Your vault did not confirm. The sign-in may have been shared, so check your vault first.';

export const readyToReview = (view: CaptureView): boolean =>
  view.phase === 'ready' || (terminalCapturePhase(view.phase) && view.retry === true);

export const terminalCapturePhase = (phase: CapturePhase) =>
  phase === 'cancelled' || phase === 'shared' || phase === 'failed';

/** Closed intent protocol. Cookies and native requests are never accepted from the popup. */
export function captureIntent(input: unknown): CaptureIntent | undefined {
  if (!input || typeof input !== 'object' || !('type' in input)) return;
  const keys = Object.keys(input).sort().join(',');
  if ((input.type === 'load' || input.type === 'removeCookieAccess') && keys === 'type')
    return input as CaptureIntent;
  if (
    input.type === 'start' &&
    keys === 'persona,profile,type' &&
    'profile' in input &&
    typeof input.profile === 'string' &&
    input.profile.length <= 128 &&
    'persona' in input &&
    typeof input.persona === 'string' &&
    input.persona.length <= 128
  )
    return input as CaptureIntent;
  if (!('lease' in input) || !Number.isSafeInteger(input.lease) || Number(input.lease) <= 0) return;
  if (['requesting', 'confirm', 'cancel'].includes(String(input.type)) && keys === 'lease,type')
    return input as CaptureIntent;
  if (
    input.type === 'permission' &&
    keys === 'granted,lease,type' &&
    'granted' in input &&
    typeof input.granted === 'boolean'
  )
    return input as CaptureIntent;
}
