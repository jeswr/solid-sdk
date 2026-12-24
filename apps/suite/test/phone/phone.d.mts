// AUTHORED-BY Claude Opus 5.6
import type { Browser, BrowserContext, Page } from "@playwright/test";

export const APP: "https://localhost";
export interface PhoneOptions {
  account?: { email: string; password: string };
  platform?: "android" | "ios";
  insets?: { top: number; bottom: number };
  viewport?: { width: number; height: number };
  colorScheme?: "light" | "dark";
}
export interface Phone {
  context: BrowserContext;
  page: Page;
  inset(page: Page): Promise<void>;
  /** Every plugin call the page made. */
  calls: { name: string; method: string; args?: unknown }[];
  insets: { top: number; bottom: number };
  launch(): Promise<unknown>;
  open(path: string): Promise<unknown>;
  back(): Promise<void>;
  /** Waits until the app has sent nothing to the pod for a while. */
  settled(pod: string, quiet?: number): Promise<void>;
  /** Connects the phone, or takes its network away. */
  network(connected: boolean): Promise<void>;
  /** From now on reading a stored sign-in is refused with this code, or allowed again. */
  refuseUnlock(code?: "cancelled" | "lockout"): void;
  signIn(webId: string): Promise<void>;
  close(): Promise<void>;
}
export function openPhone(browser: Browser, options?: PhoneOptions): Promise<Phone>;
