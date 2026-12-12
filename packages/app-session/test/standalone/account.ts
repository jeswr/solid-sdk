// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { forClientCredentials } from "@jeswr/pod-auth/node";

// The test's isolated Playwright request context owns the CSS account cookies.
// No browser storage injection, persistent account files or raw response logs.
interface AccountClient {
  fetch(
    url: string,
    options: {
      method: string;
      headers: Record<string, string>;
      data?: object;
      maxRedirects: number;
    },
  ): Promise<{ ok(): boolean; status(): number; json(): Promise<unknown> }>;
}

export async function createAccount(client: AccountClient, issuer: string, displayName: string) {
  const origin = new URL(issuer);
  assert(["localhost", "127.0.0.1"].includes(origin.hostname));
  const name = `standalone-${randomUUID()}`;
  const email = `${name}@example.com`;
  const password = randomUUID();
  const podRoot = new URL(`${name}/`, origin).href;
  const webId = `${podRoot}profile/card#me`;
  const json = async (address: string, data?: object) => {
    const url = new URL(address, origin);
    assert(url.origin === origin.origin && !url.username && !url.password);
    const response = await client.fetch(url.href, {
      method: data ? "POST" : "GET",
      headers: { accept: "application/json" },
      data,
      maxRedirects: 0,
    });
    assert(response.ok(), `Local CSS account request failed (${response.status()})`);
    return response.json();
  };
  await json("/.account/account/", {});
  const { controls } = (await json("/.account/")) as {
    controls: { password: { create: string }; account: { pod: string; clientCredentials: string } };
  };
  await json(controls.password.create, { email, password });
  // CSS templates write the name, issuer and pim:storage into the public profile.
  await json(controls.account.pod, { name, settings: { name: displayName, linkStorage: true } });

  async function seed(documents: Record<string, string>) {
    const credentials = (await json(controls.account.clientCredentials, {
      name: "seed",
      webId,
    })) as {
      id: string;
      secret: string;
    };
    const auth = await forClientCredentials({
      issuer: origin.href,
      clientId: credentials.id,
      clientSecret: credentials.secret,
      boundary: [podRoot],
      allowInsecureLoopback: true,
    });
    try {
      for (const [url, body] of Object.entries(documents)) {
        assert(url.startsWith(podRoot));
        const response = await auth.fetch(url, {
          method: "PUT",
          headers: { "content-type": "text/turtle" },
          body,
        });
        await response.body?.cancel();
        assert(response.ok, `Local CSS seed write failed (${response.status})`);
      }
    } finally {
      await auth.logout();
    }
  }
  return { webId, email, password, podRoot, seed };
}
