// AUTHORED-BY GPT-6.1 Sol
// AUTHORED-BY Claude Opus 5.5
import type { Profile } from "@jeswr/app-session";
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
import type { ChatRoomsProps } from "@jeswr/pod-chat/ui";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "./App";
import { getPodAuth, legacyCredentials } from "./auth/pod-auth";

const chatRooms = vi.hoisted(() => vi.fn());
vi.mock("@jeswr/pod-chat/ui", () => ({
  ChatRooms: (props: ChatRoomsProps) => {
    chatRooms(props);
    return <p>Your private rooms</p>;
  },
}));

/** The fetch most recently handed to the rooms view. */
function lastFetch(): typeof fetch {
  const props = chatRooms.mock.lastCall?.[0] as ChatRoomsProps | undefined;
  if (!props?.fetch) throw new Error("ChatRooms was not rendered with a fetch");
  return props.fetch;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

const profile: Profile = {
  webId: WEB_ID,
  name: "Alice Chat",
  storages: [POD_ROOT],
  oidcIssuers: [ISSUER],
};

function renderChat(
  auth: ReturnType<typeof fakePodAuth>["auth"],
  readProfile: (webId: string) => Promise<Profile> = async () => profile,
) {
  return render(
    <StrictMode>
      <ThemeProvider storageKey="pod-chat:app-shell-theme">
        <SessionProvider
          getPodAuth={getPodAuth}
          auth={auth}
          appName="Pod Chat"
          dev={import.meta.env.DEV}
          legacyCredentials={legacyCredentials}
          readProfile={readProfile}
        >
          <App />
        </SessionProvider>
      </ThemeProvider>
    </StrictMode>,
  );
}

it("uses shared sign-in and clears only Chat's obsolete stores once under StrictMode", async () => {
  const fake = fakePodAuth();
  const deleteDatabase = vi.fn();
  vi.stubGlobal("indexedDB", { deleteDatabase });
  localStorage.setItem("pod-chat:remembered-account", "obsolete");
  localStorage.setItem("pod-chat:app-shell-theme", "dark");
  localStorage.setItem("pod-docs:remembered-account", "other app");
  sessionStorage.setItem("pod-chat:autologin-attempted", WEB_ID);
  sessionStorage.setItem("pod-chat:pss.autologin.flow", "obsolete");
  sessionStorage.setItem("pod-docs:pss.autologin.flow", "other app");
  const ambientFetch = globalThis.fetch;
  renderChat(fake.auth);

  expect(await screen.findByText("to continue to Pod Chat")).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Account ID" })).toBeEnabled();
  expect(screen.queryByText("Your private rooms")).not.toBeInTheDocument();
  expect(document.querySelector("jeswr-loading")).toBeNull();
  expect(chatRooms).not.toHaveBeenCalled();
  expect(deleteDatabase).toHaveBeenCalledExactlyOnceWith("pod-chat:sessions");
  expect(localStorage.getItem("pod-chat:remembered-account")).toBeNull();
  expect(sessionStorage.getItem("pod-chat:autologin-attempted")).toBeNull();
  expect(sessionStorage.getItem("pod-chat:pss.autologin.flow")).toBeNull();
  expect(localStorage.getItem("pod-chat:app-shell-theme")).toBe("dark");
  expect(localStorage.getItem("pod-docs:remembered-account")).toBe("other app");
  expect(sessionStorage.getItem("pod-docs:pss.autologin.flow")).toBe("other app");
  expect(fake.auth.restore).toHaveBeenCalledTimes(1);
  expect(fake.auth.login).not.toHaveBeenCalled();
  expect(globalThis.fetch).toBe(ambientFetch);
});

it("keeps the host loading labels through restore and profile loading, then signs out of Chat", async () => {
  const fake = fakePodAuth();
  const restored = deferred<typeof identity | null>();
  const readProfile = deferred<Profile>();
  fake.auth.restore.mockReturnValue(restored.promise);
  const ambientFetch = globalThis.fetch;
  const { container } = renderChat(fake.auth, () => readProfile.promise);
  const loading = container.querySelector("jeswr-loading") as HTMLElement & {
    updateComplete: Promise<unknown>;
  };
  expect(screen.getByRole("main")).toHaveAttribute("data-loading", "true");
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Pod Chat");
  expect(
    container.querySelector(
      "main.login-screen[data-loading=true] > section.login-card > h1 + p.login-sub",
    ),
  ).toContainElement(loading);
  await loading.updateComplete;
  expect(loading).toHaveAttribute("label", "Restoring your session…");
  expect(loading.shadowRoot?.querySelector('[part="status"]')).toHaveAttribute(
    "aria-label",
    "Restoring your session…",
  );
  expect(chatRooms).not.toHaveBeenCalled();
  expect(screen.queryByRole("textbox", { name: "Account ID" })).not.toBeInTheDocument();

  await act(async () => restored.resolve(identity));
  await loading.updateComplete;
  expect(loading).toHaveAttribute("label", "Loading your account…");
  expect(loading.shadowRoot?.querySelector('[part="status"]')).toHaveAttribute(
    "aria-label",
    "Loading your account…",
  );
  expect(loading.shadowRoot?.querySelector('[part="label"]')).toHaveTextContent(
    "Loading your account…",
  );
  expect(chatRooms).not.toHaveBeenCalled();
  expect(screen.queryByRole("textbox", { name: "Account ID" })).not.toBeInTheDocument();
  await act(async () => readProfile.resolve(profile));

  expect(await screen.findByText("Your private rooms")).toBeInTheDocument();
  expect(container.querySelector("jeswr-loading")).toBeNull();
  expect(chatRooms).toHaveBeenLastCalledWith(
    expect.objectContaining({ webId: WEB_ID, podRoot: POD_ROOT, fetch: expect.any(Function) }),
  );
  // Chat gets the account-pinned fetch, never the one that follows whoever is current.
  const pinned = lastFetch();
  expect(pinned).not.toBe(fake.auth.fetch);
  await pinned(`${POD_ROOT}pod-chat/rooms/`);
  expect(fake.auth.fetchFor).toHaveBeenLastCalledWith({ webId: WEB_ID, issuer: ISSUER });
  expect(fake.auth.restore).toHaveBeenCalledTimes(1);
  expect(globalThis.fetch).toBe(ambientFetch);

  fireEvent(
    screen.getByRole("button", { name: "Account menu" }),
    new MouseEvent("pointerdown", { bubbles: true }),
  );
  fireEvent.click(await screen.findByRole("menuitem", { name: /sign out/i }));
  await waitFor(() => expect(fake.auth.logout).toHaveBeenCalledTimes(1));
  expect(await screen.findByText("to continue to Pod Chat")).toBeInTheDocument();
  expect(screen.queryByText("Your private rooms")).not.toBeInTheDocument();
  expect(globalThis.fetch).toBe(ambientFetch);
});

const BOB = "https://bob.example/profile/card#me";
const BOB_ROOT = "https://storage.example/bob/";
const bob = { ...identity, webId: BOB, subject: BOB, storages: [BOB_ROOT] };
const profileFor = async (webId: string): Promise<Profile> => ({ ...profile, webId });

it("gives the next account a fresh view with its own WebID and pod root", async () => {
  const fake = fakePodAuth();
  fake.auth.restore.mockResolvedValue(identity);
  renderChat(fake.auth, profileFor);
  await screen.findByText("Your private rooms");
  chatRooms.mockClear();
  await act(async () => fake.emit("login", bob));
  await screen.findByText("Your private rooms");
  // Nothing rendered after the switch still carries the first account.
  for (const [props] of chatRooms.mock.calls)
    expect(props).toMatchObject({ webId: BOB, podRoot: BOB_ROOT });
  expect(chatRooms).toHaveBeenCalled();
});

it("stops a multi-step send started by the first account once another account is signed in", async () => {
  const fake = fakePodAuth();
  fake.auth.restore.mockResolvedValue(identity);
  // pod-auth's real `fetchFor` throws for any account that is not the current one.
  let current: string | null = WEB_ID;
  fake.auth.fetchFor.mockImplementation((account) => {
    if (account.webId !== current) throw new Error("Account session is unavailable");
    return fake.auth.fetch;
  });
  renderChat(fake.auth, profileFor);
  await screen.findByText("Your private rooms");
  const alices = lastFetch();
  // Step 1 of a send, under Alice.
  await alices(`${POD_ROOT}pod-chat/messages/one.ttl`, { method: "PUT" });
  expect(fake.auth.fetch).toHaveBeenCalledTimes(1);

  current = BOB;
  await act(async () => fake.emit("login", bob));
  await screen.findByText("Your private rooms");
  // Steps 2 and 3 are refused instead of running with Bob's session.
  await expect(alices(`${POD_ROOT}pod-chat/rooms/general.ttl`)).rejects.toThrow(
    "Account session is unavailable",
  );
  await expect(alices(`${POD_ROOT}pod-chat/rooms/general.ttl`, { method: "PUT" })).rejects.toThrow(
    "Account session is unavailable",
  );
  expect(fake.auth.fetch).toHaveBeenCalledTimes(1);
  // Bob's own view has a working fetch of its own.
  const bobs = lastFetch();
  expect(bobs).not.toBe(alices);
  await bobs(`${BOB_ROOT}pod-chat/rooms/`);
  expect(fake.auth.fetch).toHaveBeenCalledTimes(2);
});

it("shows no rooms, and says why, when the profile lists no storage", async () => {
  const fake = fakePodAuth();
  fake.auth.restore.mockResolvedValue({ ...identity, storages: [] });
  renderChat(fake.auth, async () => ({ ...profile, storages: [] }));
  const note = await screen.findByRole("note");
  expect(note).toHaveTextContent("Chat has nowhere to keep your rooms");
  expect(note).not.toHaveTextContent("public");
  expect(chatRooms).not.toHaveBeenCalled();
  expect(fake.auth.fetch).not.toHaveBeenCalled();
});
