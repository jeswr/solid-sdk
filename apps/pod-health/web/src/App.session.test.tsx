// AUTHORED-BY GPT-6.1 Sol
import { SessionProvider } from "@jeswr/app-session/react";
import {
  deferred,
  fakePodAuth,
  ISSUER,
  identity,
  POD_ROOT,
  WEB_ID,
} from "@jeswr/app-session/testing";
import { ThemeProvider } from "@jeswr/app-shell";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { APP_NAME, LEGACY_CREDENTIALS } from "./auth/pod-auth";

// The WebID profile is read with the credential-free fetch, never the session's.
const publicFetch = vi.hoisted(() => vi.fn<typeof fetch>());
vi.mock("@jeswr/app-session", async (original) => ({
  ...(await original<typeof import("@jeswr/app-session")>()),
  publicFetch,
}));

// Observe the host spinner's labels without Lit's node-export prop limitations.
vi.mock("@jeswr/solid-elements/react", () => ({
  Loading: ({ label }: { label: string }) => <span role="status">{label}</span>,
}));

const profile = {
  webId: WEB_ID,
  name: "Alice Health",
  storages: [POD_ROOT],
  oidcIssuers: [ISSUER],
};
const readProfile = async () => profile;
const index = `${POD_ROOT}settings/privateTypeIndex.ttl`;
const record = `${POD_ROOT}records/private.ttl`;
const recordTurtle = `@prefix health: <https://jeswr.org/ns/sectors/health#>.
@prefix xsd: <http://www.w3.org/2001/XMLSchema#>.
<#record> a health:HealthRecord.
<#pulse> a health:Observation; health:value "72"^^xsd:decimal.`;

function renderHost(
  fake: ReturnType<typeof fakePodAuth>,
  reader: (webId: string) => Promise<typeof profile> = readProfile,
) {
  return render(
    <StrictMode>
      <ThemeProvider storageKey="pod-health:app-shell-theme">
        <SessionProvider
          auth={fake.auth}
          getPodAuth={async () => fake.auth}
          appName={APP_NAME}
          legacyCredentials={LEGACY_CREDENTIALS}
          readProfile={reader}
        >
          <App />
        </SessionProvider>
      </ThemeProvider>
    </StrictMode>,
  );
}

const turtle = (body: string) => new Response(body, { headers: { "content-type": "text/turtle" } });
beforeEach(() => {
  // A profile that advertises no Type Index, unless a test says otherwise.
  publicFetch.mockReset().mockImplementation(async () => turtle(""));
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  document.documentElement.removeAttribute("data-solid-extension");
  delete (window as unknown as { solid?: unknown }).solid;
});

describe("Health with the shared session provider", () => {
  it("uses the host spinner while restoring identity and loading its profile", async () => {
    const fake = fakePodAuth();
    const restoring = deferred<typeof identity | null>();
    const readingProfile = deferred<typeof profile>();
    fake.auth.restore.mockReturnValue(restoring.promise);
    const { container } = renderHost(fake, () => readingProfile.promise);
    expect(await screen.findByRole("status")).toHaveTextContent("Restoring your session…");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(APP_NAME);
    expect(
      container.querySelector(
        "main.login-screen[data-loading=true] > section.login-card > h1 + p.login-sub",
      ),
    ).toContainElement(screen.getByRole("status"));
    expect(screen.queryByRole("heading", { name: "Sign in" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Account menu" })).toBeNull();
    expect(fake.auth.fetch).not.toHaveBeenCalled();

    await act(async () => restoring.resolve(identity));
    expect(screen.getByRole("status")).toHaveTextContent("Loading your account…");
    expect(screen.queryByRole("heading", { name: "Sign in" })).toBeNull();
    expect(document.querySelector(".app-shell")).toBeNull();
    expect(fake.auth.fetch).not.toHaveBeenCalled();

    fake.auth.fetch.mockResolvedValue(
      new Response("", { headers: { "content-type": "text/turtle" } }),
    );
    await act(async () => readingProfile.resolve(profile));
    expect(await screen.findByRole("button", { name: "Account menu" })).toBeInTheDocument();
    expect(container.querySelector(".login-screen")).toBeNull();
  });

  it("shows the configured login when restore finds no session", async () => {
    renderHost(fakePodAuth());
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Pod Health sign-in" })).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
    expect(document.querySelector(".pod-health-records")).toBeNull();
  });

  it("restores once and passes auth.fetch through private discovery and the records store", async () => {
    const fake = fakePodAuth();
    const restoring = deferred<typeof identity | null>();
    fake.auth.restore.mockReturnValue(restoring.promise);
    publicFetch.mockImplementation(async () =>
      turtle(`<${WEB_ID}> <http://www.w3.org/ns/solid/terms#privateTypeIndex> <${index}>.`),
    );
    const documents: Record<string, string> = {
      [index]: `@prefix solid: <http://www.w3.org/ns/solid/terms#>.
<#health> a solid:TypeRegistration;
  solid:forClass <https://jeswr.org/ns/sectors/health#HealthRecord>;
  solid:instance <${record}>.`,
      [record]: recordTurtle,
    };
    fake.auth.fetch.mockImplementation(async (input) => {
      const url = input instanceof Request ? input.url : String(input);
      const body = documents[url];
      if (!body) throw new Error(`Unexpected pod read: ${url}`);
      return new Response(body, { headers: { "content-type": "text/turtle" } });
    });
    const ambientFetch = globalThis.fetch;
    sessionStorage.setItem("pod-health:pss.autologin.flow", "old flow");
    localStorage.setItem("pod-health:remembered-account", "old account");
    renderHost(fake);
    expect(document.querySelector('main[data-loading="true"]')).not.toBeNull();
    await act(async () => restoring.resolve(identity));
    await waitFor(() => expect(document.querySelectorAll("tr.pod-health-row")).toHaveLength(2));
    expect(screen.getByText("72")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Account menu" })).toBeInTheDocument();
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
    expect(fake.auth.restore).toHaveBeenCalledTimes(1);
    // The session credential goes to the private index and the record, never to the profile.
    expect([...new Set(fake.auth.fetch.mock.calls.map(([url]) => String(url)))]).toEqual([
      index,
      record,
    ]);
    expect([...new Set(publicFetch.mock.calls.map(([url]) => String(url)))]).toEqual([WEB_ID]);
    expect(globalThis.fetch).toBe(ambientFetch);
    expect(sessionStorage.getItem("pod-health:pss.autologin.flow")).toBeNull();
    expect(localStorage.getItem("pod-health:remembered-account")).toBeNull();
  });

  it("keeps the conventional record fallback and its explanatory note", async () => {
    const fake = fakePodAuth();
    fake.auth.restore.mockResolvedValue(identity);
    fake.auth.fetch.mockImplementation(
      async (input) =>
        new Response(String(input) === WEB_ID ? "" : recordTurtle, {
          headers: { "content-type": "text/turtle" },
        }),
    );
    renderHost(fake);
    await screen.findByText("72");
    expect(screen.getByRole("note")).toHaveTextContent(`${POD_ROOT}health/record.ttl`);
    expect(fake.auth.fetch).toHaveBeenCalledWith(`${POD_ROOT}health/record.ttl`, expect.anything());
  });

  it.each([
    false,
    true,
  ])("signs in and clears records on sign-out (extension: %s)", async (extension) => {
    if (extension) document.documentElement.setAttribute("data-solid-extension", "1");
    const fake = fakePodAuth();
    fake.auth.remembered.mockResolvedValue([
      { webId: WEB_ID, issuer: ISSUER, displayName: "Alice Health" },
    ]);
    fake.auth.fetch.mockImplementation(
      async (input) =>
        new Response(String(input) === WEB_ID ? "" : recordTurtle, {
          headers: { "content-type": "text/turtle" },
        }),
    );
    renderHost(fake);
    const account = await screen.findByRole("button", { name: /Alice Health/ });
    expect(screen.getByRole("group", { name: "Pod Health sign-in" })).toBeInTheDocument();
    fireEvent.click(account);
    await screen.findByText("72");
    expect(fake.auth.login).toHaveBeenCalledWith(
      { webId: WEB_ID, issuer: ISSUER },
      { signal: expect.any(AbortSignal) },
    );
    if (extension) {
      expect(screen.queryByRole("button", { name: "Account menu" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    } else {
      expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
      fireEvent.keyDown(screen.getByRole("button", { name: "Account menu" }), { key: "Enter" });
      fireEvent.click(await screen.findByRole("menuitem", { name: "Sign out" }));
    }
    expect(fake.auth.logout).toHaveBeenCalledTimes(1);
    await screen.findByRole("heading", { name: "Sign in" });
    expect(document.querySelector(".pod-health-records")).toBeNull();
  });

  it("never reads a registered record outside the pod with the session fetch", async () => {
    const fake = fakePodAuth();
    fake.auth.restore.mockResolvedValue(identity);
    const foreign = "https://evil.example/records/planted.ttl";
    const publicIndex = "https://alice.example/settings/publicTypeIndex.ttl";
    publicFetch.mockImplementation(async (input) =>
      turtle(
        String(input) === WEB_ID
          ? `<${WEB_ID}> <http://www.w3.org/ns/solid/terms#publicTypeIndex> <${publicIndex}>.`
          : `@prefix solid: <http://www.w3.org/ns/solid/terms#>.
<#health> a solid:TypeRegistration;
  solid:forClass <https://jeswr.org/ns/sectors/health#HealthRecord>;
  solid:instance <${foreign}>.`,
      ),
    );
    fake.auth.fetch.mockImplementation(async () => turtle(recordTurtle));
    renderHost(fake);
    await screen.findByText("72");
    const credentialed = [...new Set(fake.auth.fetch.mock.calls.map(([url]) => String(url)))];
    // An index outside the pod is read publicly; only the conventional record gets the session.
    expect(credentialed).toEqual([`${POD_ROOT}health/record.ttl`]);
    expect(publicFetch.mock.calls.map(([url]) => String(url))).not.toContain(foreign);
    expect(screen.getByRole("note")).toHaveTextContent(
      `Your Type Index registers a health:HealthRecord outside your pod, which Health does not open; reading the conventional ${POD_ROOT}health/record.ttl path instead.`,
    );
  });

  it("says the Type Index could not be read instead of reporting no registration", async () => {
    const fake = fakePodAuth();
    fake.auth.restore.mockResolvedValue(identity);
    publicFetch.mockImplementation(async () =>
      turtle(`<${WEB_ID}> <http://www.w3.org/ns/solid/terms#privateTypeIndex> <${index}>.`),
    );
    fake.auth.fetch.mockImplementation(async (input) =>
      String(input) === index ? new Response(null, { status: 403 }) : turtle(recordTurtle),
    );
    renderHost(fake);
    await screen.findByText("72");
    expect(screen.getByRole("note")).toHaveTextContent(
      "Health could not read your Type Index, so a registered record may be missing;",
    );
  });

  it("drops the first account's pending discovery when another account signs in", async () => {
    const BOB = "https://bob.example/profile/card#me";
    const BOB_ROOT = "https://storage.example/bob/";
    const fake = fakePodAuth();
    fake.auth.restore.mockResolvedValue(identity);
    const aliceProfile = deferred<Response>();
    publicFetch.mockImplementation(async (input) =>
      String(input) === WEB_ID ? aliceProfile.promise : turtle(""),
    );
    fake.auth.fetch.mockImplementation(async () => turtle(recordTurtle));
    renderHost(fake, async (webId: string) => ({ ...profile, webId }));
    await screen.findByText("Finding your health records…");
    await act(async () => fake.emit("logout", null));
    await act(async () => fake.emit("login", { ...identity, webId: BOB, storages: [BOB_ROOT] }));
    await screen.findByText("72");
    // Alice's discovery lands late, pointing at her own record: it must not be read as Bob.
    await act(async () =>
      aliceProfile.resolve(
        turtle(`<${WEB_ID}> <http://www.w3.org/ns/solid/terms#privateTypeIndex> <${index}>.`),
      ),
    );
    await act(async () => undefined);
    const credentialed = [...new Set(fake.auth.fetch.mock.calls.map(([url]) => String(url)))];
    expect(credentialed.filter((url) => !url.startsWith(BOB_ROOT) && url !== index)).toEqual([]);
    expect(credentialed).toContain(`${BOB_ROOT}health/record.ttl`);
    expect(credentialed).not.toContain(record);
    expect(credentialed).not.toContain(`${POD_ROOT}health/record.ttl`);
  });
});
