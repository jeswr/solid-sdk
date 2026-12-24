// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-pay)
import {
  addressFromKey,
  newTestnetWalletKey,
  readTestnetUsdcBalance,
} from "@jeswr/agent-reference/settlement/x402/browser-payer";
import type { TestRealTransaction } from "../storage.js";

export interface TestWalletView {
  readonly address: string;
  readonly balance?: string;
}

export function testWallet(
  transaction: TestRealTransaction,
  rpcUrl: string,
  fetch?: typeof globalThis.fetch,
) {
  let key: Promise<Uint8Array> | undefined;
  const open = () => {
    key ??= transaction("readwrite", async (store) => {
      const existing = await store.get<Uint8Array>("x402:wallet");
      if (existing !== undefined) {
        if (!(existing instanceof Uint8Array) || existing.length !== 32) throw new Error();
        return existing;
      }
      const secret = newTestnetWalletKey();
      await store.put("x402:wallet", secret);
      return secret;
    }).catch(() => {
      key = undefined;
      throw new Error("The test wallet could not be opened.");
    });
    return key;
  };

  return {
    open,
    /** Drop the key held in memory, once the stored one has been cleared. */
    forget() {
      key = undefined;
    },
    async view(): Promise<TestWalletView> {
      const address = addressFromKey(await open());
      try {
        const atomic = await readTestnetUsdcBalance({ rpcUrl, fetch }, address);
        const padded = atomic.padStart(7, "0");
        const fractional = padded.slice(-6).replace(/0+$/, "");
        return {
          address,
          balance: fractional ? `${padded.slice(0, -6)}.${fractional}` : padded.slice(0, -6),
        };
      } catch {
        return { address };
      }
    },
  };
}
