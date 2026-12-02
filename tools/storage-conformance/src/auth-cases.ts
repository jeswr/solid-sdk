// AUTHORED-BY Claude Opus 5.5
import assert from "node:assert/strict";
import type { ConformanceCase, TargetAuth } from "./types.js";

/** One observed request: never its credential values, only whether credentials were present. */
export interface WireRecord {
  url: string;
  credentialed: boolean;
}

/** Wrap a transport so a scenario can see which requests carried credentials. */
export function observedTransport(base: typeof fetch): {
  fetch: typeof fetch;
  records: WireRecord[];
} {
  const records: WireRecord[] = [];
  const observed: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    records.push({
      url: request.url,
      credentialed: request.headers.has("authorization") || request.headers.has("dpop"),
    });
    return base(request);
  };
  return { fetch: observed, records };
}

async function status(fetcher: typeof fetch, url: string): Promise<number> {
  const response = await fetcher(url, { redirect: "manual" });
  await response.body?.cancel();
  return response.status;
}

/** After logout a session must not reach the private root: it either refuses or is challenged. */
async function assertLoggedOut(fetcher: typeof fetch, url: string): Promise<void> {
  let refused: number | "rejected";
  try {
    refused = await status(fetcher, url);
  } catch {
    refused = "rejected";
  }
  assert(refused === "rejected" || refused === 401 || refused === 403, "Logout must clear access");
}

/**
 * SC-AUTH: anonymous challenge, login and authenticated retry, persisted-credential restore,
 * logout, and the credential boundary (no credentials on a foreign URL of the same server).
 */
export async function authRoundtrip(
  root: string,
  auth: TargetAuth,
  base: typeof fetch = (input, init) => fetch(input, init),
): Promise<void> {
  const challenge = await status(auth.anonymousFetch, root);
  assert(challenge === 401 || challenge === 403, "The private root must challenge anonymous reads");

  const wire = observedTransport(base);
  const session = await auth.login(wire.fetch);
  try {
    assert.equal(await status(session.fetch, root), 200);
    const toRoot = wire.records.filter((record) => record.url === root);
    assert(toRoot.at(-1)?.credentialed, "The successful retry must carry credentials");

    wire.records.length = 0;
    try {
      await status(session.fetch, auth.foreignUrl);
    } catch {
      // A boundary refusal before any request is equally acceptable.
    }
    assert(
      wire.records.every((record) => record.url !== auth.foreignUrl || !record.credentialed),
      "Credentials must never leave the session boundary",
    );

    const restoredWire = observedTransport(base);
    const restored = await auth.restore(restoredWire.fetch);
    try {
      assert.equal(await status(restored.fetch, root), 200);
      assert(restoredWire.records.some((record) => record.url === root && record.credentialed));
    } finally {
      await restored.logout();
    }
    await assertLoggedOut(restored.fetch, root);
  } finally {
    await session.logout();
  }
  await assertLoggedOut(session.fetch, root);
}

export const authCases: readonly ConformanceCase[] = [
  {
    id: "SC-AUTH-login-restore-logout",
    requires: [],
    needs: ["authentication"],
    async run(target) {
      assert(target.auth, "Authentication facility missing");
      await authRoundtrip(target.root, target.auth, target.auth.transport);
    },
  },
];
