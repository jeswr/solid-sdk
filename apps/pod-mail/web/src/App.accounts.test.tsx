// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
//
// Account switch and discovery notices, with the real shared session provider and gate.
import { publicFetch } from "@jeswr/app-session";
import { SessionProvider } from "@jeswr/app-session/react";
import { deferred, fakePodAuth, identity, POD_ROOT, WEB_ID } from "@jeswr/app-session/testing";
import { ThemeProvider } from "@jeswr/app-shell";
import { act, cleanup, render, screen } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DiscoveredMailbox } from "./mailbox-discovery";

const seams = vi.hoisted(() => ({
  profile: vi.fn(),
  discover: vi.fn(),
  inbox: vi.fn(),
  lifecycle: vi.fn(),
  // The storages the sign-in core has verified for an account (auth/pod-auth.test.ts covers it).
  storages: vi.fn(),
}));
vi.mock("./auth/pod-auth", async (original) => ({
  ...(await original<typeof import("./auth/pod-auth")>()),
  verifiedStorages: seams.storages,
}));
vi.mock("@jeswr/fetch-rdf", () => ({ fetchRdf: seams.profile }));
vi.mock("./mailbox-discovery", async (original) => ({
  ...(await original<typeof import("./mailbox-discovery")>()),
  discoverMailbox: seams.discover,
}));
vi.mock("@jeswr/pod-mail/ui", () => ({
  Inbox: (props: { mailboxUrl: string }) => {
    seams.inbox(props);
    // biome-ignore lint/correctness/useExhaustiveDependencies: records each mount once.
    useEffect(() => {
      seams.lifecycle("mount", props.mailboxUrl);
      return () => seams.lifecycle("unmount", props.mailboxUrl);
    }, []);
    return <div data-testid="inbox">{props.mailboxUrl}</div>;
  },
}));
vi.mock("@jeswr/solid-elements/react", () => ({
  Loading: ({ label }: { label: string }) => <span role="status">{label}</span>,
}));

import { App } from "./App";

const BOB = "https://bob.example/profile/card#me";
const BOB_ROOT = "https://storage.example/bob/";
const bob = { ...identity, webId: BOB, subject: BOB, storages: [BOB_ROOT] };
const found = (root: string): DiscoveredMailbox => ({
  mailboxUrl: `${root}mail/folders/inbox.ttl`,
  isFallback: false,
  source: "type-index",
});

function mount(fake = fakePodAuth(), signedIn = identity) {
  fake.auth.restore.mockResolvedValue(signedIn);
  render(
    <SessionProvider
      appName="Pod Mail"
      getPodAuth={() => Promise.resolve(fake.auth)}
      auth={fake.auth}
      readProfile={async (webId) => ({ webId, name: "Mail user", storages: [], oidcIssuers: [] })}
    >
      <ThemeProvider>
        <App />
      </ThemeProvider>
    </SessionProvider>,
  );
  return fake;
}

beforeEach(() => {
  for (const seam of Object.values(seams)) seam.mockReset();
  seams.profile.mockResolvedValue({ dataset: [] });
  seams.discover.mockImplementation(async (_webId: string, root: string) => found(root));
  seams.storages.mockImplementation(async (webId: string) =>
    webId === BOB ? [BOB_ROOT] : [POD_ROOT],
  );
});
afterEach(cleanup);

it("mounts a fresh inbox for the second account and never shows it the first one's mailbox", async () => {
  const fake = mount();
  expect(await screen.findByTestId("inbox")).toHaveTextContent(`${POD_ROOT}mail/folders/inbox.ttl`);
  const bobsMailbox = deferred<DiscoveredMailbox>();
  seams.discover.mockImplementation((webId: string, root: string) =>
    webId === BOB ? bobsMailbox.promise : Promise.resolve(found(root)),
  );
  await act(async () => fake.emit("login", bob));
  // Alice's inbox is gone before Bob's mailbox is known.
  expect(screen.queryByTestId("inbox")).toBeNull();
  expect(await screen.findByText("Locating your mailbox…")).toBeVisible();
  expect(seams.lifecycle.mock.calls).toEqual([
    ["mount", `${POD_ROOT}mail/folders/inbox.ttl`],
    ["unmount", `${POD_ROOT}mail/folders/inbox.ttl`],
  ]);
  seams.inbox.mockClear();
  await act(async () => bobsMailbox.resolve(found(BOB_ROOT)));
  expect(screen.getByTestId("inbox")).toHaveTextContent(`${BOB_ROOT}mail/folders/inbox.ttl`);
  for (const [props] of seams.inbox.mock.calls)
    expect(props.mailboxUrl).toBe(`${BOB_ROOT}mail/folders/inbox.ttl`);
  expect(seams.lifecycle.mock.calls.at(-1)).toEqual(["mount", `${BOB_ROOT}mail/folders/inbox.ttl`]);
  expect(seams.discover).toHaveBeenLastCalledWith(
    BOB,
    BOB_ROOT,
    expect.anything(),
    fake.auth.fetch,
    // The credential-free fetch, for a Type Index outside the verified storages.
    publicFetch,
    // Bob's verified storages, never Alice's.
    [BOB_ROOT],
  );
  expect(seams.storages).toHaveBeenLastCalledWith(BOB);
});

it("drops the first account's discovery when it resolves after the switch", async () => {
  const alicesMailbox = deferred<DiscoveredMailbox>();
  seams.discover.mockImplementation((webId: string, root: string) =>
    webId === WEB_ID ? alicesMailbox.promise : Promise.resolve(found(root)),
  );
  const fake = mount();
  await screen.findByText("Locating your mailbox…");
  await act(async () => fake.emit("logout", null));
  await act(async () => fake.emit("login", bob));
  expect(await screen.findByTestId("inbox")).toHaveTextContent(BOB_ROOT);
  await act(async () => alicesMailbox.resolve(found(`${POD_ROOT}private/`)));
  expect(screen.getByTestId("inbox")).toHaveTextContent(`${BOB_ROOT}mail/folders/inbox.ttl`);
  for (const [props] of seams.inbox.mock.calls) expect(props.mailboxUrl).not.toContain(POD_ROOT);
});

it.each([
  ["unregistered", "No schema:EmailMessage entry was found in your Type Index;"],
  ["unreadable", "Mail could not read your Type Index, so a registered mailbox may be missing;"],
  [
    "outside",
    "Your Type Index registers schema:EmailMessage outside your pod, which Mail does not open;",
  ],
  [undefined, "No schema:EmailMessage entry was found in your Type Index;"],
] as const)("words the fallback note for reason %s", async (reason, text) => {
  const mailboxUrl = `${POD_ROOT}mail/folders/inbox.ttl`;
  seams.discover.mockResolvedValue({ mailboxUrl, isFallback: true, source: "convention", reason });
  mount();
  await screen.findByTestId("inbox");
  expect(screen.getByRole("note")).toHaveTextContent(
    `${text} reading the conventional inbox location (${mailboxUrl}).`,
  );
  expect(screen.queryByRole("alert")).toBeNull();
});

it("reports a failed lookup in plain words, without the error's own text", async () => {
  seams.profile.mockRejectedValue(new Error("HTTP 500 Internal Server Error at /secret/path"));
  mount();
  expect(await screen.findByTestId("inbox")).toHaveTextContent(`${POD_ROOT}mail/folders/inbox.ttl`);
  expect(screen.getByRole("alert")).toHaveTextContent(
    `Mail could not look up your mailbox; reading the conventional inbox location (${POD_ROOT}mail/folders/inbox.ttl).`,
  );
  expect(document.body).not.toHaveTextContent("500");
  expect(document.body).not.toHaveTextContent("secret");
  expect(screen.queryByRole("note")).toBeNull();
});

it("offers the session fetch for a Type Index on every storage verified for the account, and only those", async () => {
  const second = "https://second.example/alice/";
  seams.storages.mockResolvedValue([POD_ROOT, second]);
  const fake = mount();
  await screen.findByTestId("inbox");
  expect(seams.storages).toHaveBeenCalledWith(WEB_ID);
  expect(seams.discover).toHaveBeenLastCalledWith(
    WEB_ID,
    POD_ROOT,
    expect.anything(),
    fake.auth.fetch,
    publicFetch,
    [POD_ROOT, second],
  );
});

it("offers the session fetch nowhere when the core verified no storage, the pod root included", async () => {
  seams.storages.mockResolvedValue([]);
  const fake = mount();
  await screen.findByTestId("inbox");
  expect(seams.discover).toHaveBeenLastCalledWith(
    WEB_ID,
    POD_ROOT,
    expect.anything(),
    fake.auth.fetch,
    publicFetch,
    [],
  );
});

it("shows no mailbox and reads nothing when the profile lists no storage", async () => {
  const fake = mount(fakePodAuth(), { ...identity, storages: [] });
  const note = await screen.findByRole("note");
  expect(note).toHaveTextContent("Mail has nowhere to keep your messages");
  expect(note).not.toHaveTextContent("public");
  expect(screen.queryByTestId("inbox")).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(seams.profile).not.toHaveBeenCalled();
  expect(seams.discover).not.toHaveBeenCalled();
  expect(fake.auth.fetch).not.toHaveBeenCalled();
});
