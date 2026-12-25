// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.1 Sol
// AUTHORED-BY Claude Fable 5.2 (which fetch reads an index on another storage)

import type { SignedInSession } from "@jeswr/app-session/react";
import { POD_ROOT, WEB_ID } from "@jeswr/app-session/testing";
import { ThemeProvider } from "@jeswr/app-shell";
import { cleanup, render, screen } from "@testing-library/react";
import { DataFactory, Writer } from "n3";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

const session = { webId: WEB_ID, podRoot: POD_ROOT, podRootIsFallback: false };
// `current` lets one test replace the session in a single render, with no signed-out step.
const seams = vi.hoisted(() => ({
  fetch: vi.fn<typeof fetch>(),
  current: null as { webId: string; podRoot: string; podRootIsFallback: boolean } | null,
  // The storages the sign-in core has verified; null means the session's own pod root.
  storages: null as string[] | null,
  // The credential-free fetch the host gives discovery for reads outside the verified storages.
  open: vi.fn<typeof fetch>(),
}));
vi.mock("@jeswr/app-session", async (original) => ({
  ...(await original<typeof import("@jeswr/app-session")>()),
  publicFetch: seams.open,
}));
// The provider keeps one array per account, so the fixture must not make a new one per render.
const ownRoot = new Map<string, string[]>();
function verified(): string[] {
  const { podRoot } = seams.current ?? session;
  if (!ownRoot.has(podRoot)) ownRoot.set(podRoot, [podRoot]);
  return seams.storages ?? ownRoot.get(podRoot) ?? [];
}
vi.mock("@jeswr/app-session/react", async (original) => ({
  ...(await original<typeof import("@jeswr/app-session/react")>()),
  // This test supplies a signed-in fixture; App.extension.test.tsx exercises the real gate.
  SessionGate: ({ children }: { children: (signedIn: SignedInSession) => ReactNode }) =>
    children({
      webId: (seams.current ?? session).webId,
      session: seams.current ?? session,
    }),
  useSession: () => ({
    webId: (seams.current ?? session).webId,
    session: seams.current ?? session,
    fetch: seams.fetch,
    verifiedStorages: verified(),
    logout: vi.fn(),
    restoringSession: false,
    ready: true,
    error: null,
  }),
}));
vi.mock("@jeswr/solid-elements/react", () => ({
  Loading: ({ label }: { label: string }) => <span role="status">{label}</span>,
}));

import { App } from "./App";

afterEach(() => {
  vi.unstubAllGlobals();
  seams.current = null;
  seams.storages = null;
  seams.open.mockReset();
  seams.fetch.mockReset();
  cleanup();
});

it("threads session fetch through profile, private Type Index and the real Inbox store", async () => {
  const ambient = vi.fn<typeof fetch>(async () => new Response("public", { status: 401 }));
  vi.stubGlobal("fetch", ambient);
  const indexUrl = `${POD_ROOT}settings/privateTypeIndex.ttl`;
  const mailRoot = `${POD_ROOT}custom-mail/`;
  const mailboxUrl = `${mailRoot}folders/inbox.ttl`;
  const { namedNode: n, literal, quad } = DataFactory;
  const solid = "http://www.w3.org/ns/solid/terms#";
  const message = n(`${mailboxUrl}#message`);
  const registration = n(`${indexUrl}#mail`);
  const documents = new Map([
    [WEB_ID, [quad(n(WEB_ID), n(`${solid}privateTypeIndex`), n(indexUrl))]],
    [
      indexUrl,
      [
        quad(
          registration,
          n("http://www.w3.org/1999/02/22-rdf-syntax-ns#type"),
          n(`${solid}TypeRegistration`),
        ),
        quad(registration, n(`${solid}forClass`), n("http://schema.org/EmailMessage")),
        quad(registration, n(`${solid}instanceContainer`), n(mailRoot)),
      ],
    ],
    [
      mailboxUrl,
      [
        quad(
          message,
          n("http://www.w3.org/1999/02/22-rdf-syntax-ns#type"),
          n("http://schema.org/EmailMessage"),
        ),
        quad(message, n("http://schema.org/headline"), literal("A private message")),
      ],
    ],
  ]);
  seams.fetch.mockImplementation(async (input) => {
    const url = input instanceof Request ? input.url : String(input);
    const quads = documents.get(url);
    if (!quads) throw new Error(`Unexpected pod read: ${url}`);
    const writer = new Writer();
    writer.addQuads(quads);
    const turtle = await new Promise<string>((resolve, reject) =>
      writer.end((error, value) => (error ? reject(error) : resolve(value))),
    );
    return new Response(turtle, { headers: { "content-type": "text/turtle" } });
  });
  render(
    <ThemeProvider>
      <App />
    </ThemeProvider>,
  );
  expect(await screen.findByRole("button", { name: "A private message" })).toBeVisible();
  expect(seams.fetch.mock.calls.map(([input]) => String(input))).toEqual([
    WEB_ID,
    indexUrl,
    mailboxUrl,
  ]);
  expect(screen.queryByRole("note")).not.toBeInTheDocument();
  expect(ambient).not.toHaveBeenCalled();
  expect(globalThis.fetch).toBe(ambient);
  expect((await globalThis.fetch(mailboxUrl)).status).toBe(401);
});

it("never reads the previous account's mailbox when the session is replaced in one render", async () => {
  // Defence in depth: the shared provider always signs out between accounts, but the app
  // must not rely on that to keep one account's mailbox away from the next.
  const bob = {
    webId: "https://bob.example/profile/card#me",
    podRoot: "https://storage.example/bob/",
    podRootIsFallback: false,
  };
  const turtle = (body = "") => new Response(body, { headers: { "content-type": "text/turtle" } });
  seams.fetch.mockImplementation(async () => turtle());
  const view = render(
    <ThemeProvider>
      <App />
    </ThemeProvider>,
  );
  const alices = `${POD_ROOT}mail/folders/inbox.ttl`;
  await vi.waitFor(() =>
    expect(seams.fetch.mock.calls.map(([input]) => String(input))).toContain(alices),
  );
  seams.fetch.mockClear();
  seams.current = bob;
  view.rerender(
    <ThemeProvider>
      <App />
    </ThemeProvider>,
  );
  const bobs = `${bob.podRoot}mail/folders/inbox.ttl`;
  await vi.waitFor(() =>
    expect(seams.fetch.mock.calls.map(([input]) => String(input))).toContain(bobs),
  );
  // Under Bob's session nothing of Alice's is requested: not even for one commit.
  expect(seams.fetch.mock.calls.map(([input]) => String(input))).toEqual([bob.webId, bobs]);
});

// sst-t0ke L3: which fetch reads a private Type Index the profile places on another storage.
it.each([
  ["a second verified storage", true],
  ["a storage the core has not verified", false],
] as const)("reads a private Type Index on %s with the session fetch: %s", async (_where, verified) => {
  const second = "https://second.example/alice/";
  const indexUrl = `${second}settings/privateTypeIndex.ttl`;
  const mailboxUrl = `${POD_ROOT}custom-mail/folders/inbox.ttl`;
  const solid = "http://www.w3.org/ns/solid/terms#";
  const turtle = (body: string) =>
    new Response(body, { headers: { "content-type": "text/turtle" } });
  seams.open.mockImplementation(async () => new Response("public", { status: 401 }));
  seams.storages = verified ? [POD_ROOT, second] : [POD_ROOT];
  seams.fetch.mockImplementation(async (input) => {
    const url = String(input);
    if (url === WEB_ID) return turtle(`<${WEB_ID}> <${solid}privateTypeIndex> <${indexUrl}> .`);
    if (url === indexUrl)
      return turtle(
        `<#mail> a <${solid}TypeRegistration> ; <${solid}forClass> <http://schema.org/EmailMessage> ; <${solid}instanceContainer> <${POD_ROOT}custom-mail/> .`,
      );
    return turtle("");
  });
  render(
    <ThemeProvider>
      <App />
    </ThemeProvider>,
  );
  const sessionReads = () => seams.fetch.mock.calls.map(([input]) => String(input));
  if (verified) {
    await vi.waitFor(() => expect(sessionReads()).toContain(mailboxUrl));
    expect(sessionReads().slice(0, 2)).toEqual([WEB_ID, indexUrl]);
    expect(seams.open).not.toHaveBeenCalled();
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
  } else {
    // The index is asked for without credentials, is refused, and the convention is used.
    expect(await screen.findByRole("note")).toHaveTextContent(
      "Mail could not read your Type Index",
    );
    expect(sessionReads()).not.toContain(indexUrl);
    expect(seams.open.mock.calls.map(([input]) => String(input))).toEqual([indexUrl]);
  }
});
