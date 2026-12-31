// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { createHash } from "node:crypto";
import type { ConsentContext } from "@jeswr/mcp-oauth";
import { expect, it } from "vitest";
import { consentContent, consentDetails } from "./consent.js";
import { page, secureResponse } from "./security.js";

function context(client: Partial<ConsentContext["client"]> = {}): ConsentContext {
  return {
    request: new Request("https://mcp.example/authorize"),
    client: {
      client_id: "opaque",
      client_id_issued_at: 100,
      client_name: "Claude",
      redirect_uris: [],
      grant_types: ["authorization_code"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      ...client,
    },
    authorization: {
      clientId: "opaque",
      redirectUri: "https://claude.ai/api/mcp/auth_callback",
      resource: "https://mcp.example/mcp",
      state: "state",
      scope: "mcp",
      challenge: "pkce",
    },
    session: { id: "session", webId: "https://pod.example/#me" },
  };
}
const split = (html: string) => html.split("<h2>It won't be able to</h2>") as [string, string];

it("lists changes as allowed only when the server permits them", () => {
  const [canRead, cannotWrite] = split(consentContent(context(), true));
  expect(canRead).toContain("Read your calendar, tasks, contacts, notes and saved links");
  expect(canRead).not.toMatch(/<li>(?:Add|Create|Save)/);
  expect(cannotWrite).toContain("Add, change or remove");
  const [canWrite, never] = split(consentContent(context(), false));
  expect(canWrite).toContain(
    "Add, change and remove calendar events, tasks, contacts, notes and saved links",
  );
  expect(canWrite).toContain("removed events, tasks and links can&#39;t be brought back");
  expect(cannotWrite).not.toContain("Trash");
  expect(canWrite).toContain("replace what is in an existing file");
  expect(never).not.toContain("Add, change");
  expect(never).toContain("Delete any other files");
  for (const html of [cannotWrite, never]) expect(html).toContain("Change who can see your files");
});

it.each([
  true,
  false,
])("explains the limits on who can see saved records before approval (read-only %s)", (readOnly) => {
  const html = consentContent(context(), readOnly);
  expect(html).toContain("connection record");
  expect(html).toMatch(/Community Solid Server.*ACP/);
  expect(html).toMatch(/above your pod.*signed-in.*named people/);
  expect(html).toMatch(/even (?:briefly|for a moment)/);
  if (!readOnly) {
    expect(html).toMatch(/chats.*facts.*audit/);
    expect(html).toContain("remove existing access");
  }
});

it("says that files from other apps can be read, Money included, and that the Health app's can't", () => {
  for (const readOnly of [true, false]) {
    const [can, cannot] = split(consentContent(context(), readOnly));
    expect(can).toContain("files kept by your other apps, including Money");
    expect(can).toContain("facts assistants have saved about you");
    expect(can).not.toContain("health details");
    expect(cannot).toContain("Open the files your Health app keeps");
    expect(cannot).toContain("health readings and workouts imported from services such as Fitbit");
  }
});

it("promises health facts only where the server can record that they were read", () => {
  // health_query refuses on a read-only server, because its audit entry could not be saved.
  expect(split(consentContent(context(), true))[0]).not.toMatch(/health/i);
  expect(split(consentContent(context(), false))[0]).toContain("such as your address or health");
});

it("warns that what it writes may be seen by others, but only when it can write", () => {
  const warning = "Put text where other people can see it, if you share the place it saves to";
  expect(split(consentContent(context(), false))[0]).toContain(warning);
  expect(consentContent(context(), true)).not.toContain(warning);
});

it("says that a name proves nothing, and always shows where the person will be sent", () => {
  const html = consentContent(context(), true);
  expect(html).toContain("calls itself <strong><bdi>Claude</bdi></strong>");
  expect(html).toContain("Anyone can use any name");
  expect(html).toContain("<strong><bdi>claude.ai</bdi></strong>");
  expect(consentContent(context({ client_name: undefined }), true)).toContain("gave no name");
  const known = consentContent(context({ client_id: "https://bücher.example/c.json" }), true);
  expect(known).toContain("The app at <strong><bdi>xn--bcher-kva.example</bdi></strong>");
  expect(known).toContain("It calls itself <strong><bdi>Claude</bdi></strong>");
  expect(
    consentContent(
      context({ client_id: "https://app.example/c.json", client_name: undefined }),
      true,
    ),
  ).not.toContain("calls itself");
});

it("keeps a hostile name as inert text", () => {
  const value = context({ client_name: "Your bank\u202e</bdi><script>x</script>\n" });
  for (const html of [consentContent(value, true), consentDetails(value)]) {
    expect(html).not.toMatch(/<script|\u202e/);
    expect(html).toContain("Your bank&lt;/bdi&gt;&lt;script&gt;");
  }
});

it("permits exactly the page's own style sheet and nothing else", async () => {
  const response = secureResponse(page("Title", "<p>x</p>"));
  const style = (await response.text()).match(/<style>([\s\S]*?)<\/style>/)?.[1] as string;
  const hash = createHash("sha256").update(style).digest("base64");
  expect(response.headers.get("content-security-policy")).toBe(
    `default-src 'none'; style-src 'sha256-${hash}'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`,
  );
});
