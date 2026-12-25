// AUTHORED-BY GPT-6.1 Sol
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
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { APP_NAME, getPodAuth, LEGACY_CREDENTIALS } from "../src/auth/pod-auth";

vi.mock("@jeswr/solid-elements/react", () => ({
  Loading: ({ label }: { label: string }) => <span role="status">{label}</span>,
}));

beforeEach(() => {
  history.replaceState(null, "", "/");
  localStorage.clear();
  sessionStorage.clear();
  vi.stubEnv("VITE_HOME_IDP", ISSUER);
  vi.stubEnv("VITE_HOME_IDP_NAME", "Home provider");
  // jsdom has no native dialog lifecycle; preserve its observable open/close events.
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
});
afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute("data-solid-extension");
  delete (window as unknown as { solid?: unknown }).solid;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const profile: Profile = {
  webId: WEB_ID,
  name: "Alice Store",
  storages: [POD_ROOT],
  oidcIssuers: [ISSUER],
};

function mount(fake = fakePodAuth(), readProfile = async () => profile) {
  render(
    <StrictMode>
      <ThemeProvider>
        <SessionProvider
          auth={fake.auth}
          getPodAuth={getPodAuth}
          appName={APP_NAME}
          dev={import.meta.env.DEV}
          legacyCredentials={LEGACY_CREDENTIALS}
          readProfile={readProfile}
        >
          <App />
        </SessionProvider>
      </ThemeProvider>
    </StrictMode>,
  );
  return fake;
}

async function openSignIn() {
  const trigger = await screen.findByRole("button", { name: "Sign in" });
  await waitFor(() => expect(trigger).toBeEnabled());
  fireEvent.click(trigger);
  return screen.findByRole("dialog", { name: "Sign in to App Store" });
}

describe("public App Store with shared sign-in", () => {
  it("clears only the App Store's obsolete credentials once under StrictMode", async () => {
    const deleteDatabase = vi.fn();
    vi.stubGlobal("indexedDB", { deleteDatabase });
    localStorage.setItem("solid-app-store:remembered-account", "obsolete pointer");
    localStorage.setItem("app-store:app-shell-theme", "dark");
    localStorage.setItem("pod-docs:remembered-account", "another app");
    sessionStorage.setItem("app-store:pss.autologin.flow", "obsolete private flow");
    sessionStorage.setItem("app-store:autologin-attempted", WEB_ID);
    sessionStorage.setItem("pod-docs:autologin-attempted", WEB_ID);
    mount();
    await waitFor(() => expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled());
    expect(deleteDatabase.mock.calls).toEqual([["solid-app-store:sessions"]]);
    expect(localStorage.getItem("solid-app-store:remembered-account")).toBeNull();
    expect(sessionStorage.getItem("app-store:pss.autologin.flow")).toBeNull();
    expect(sessionStorage.getItem("app-store:autologin-attempted")).toBeNull();
    expect(localStorage.getItem("app-store:app-shell-theme")).toBe("dark");
    expect(localStorage.getItem("pod-docs:remembered-account")).toBe("another app");
    expect(sessionStorage.getItem("pod-docs:autologin-attempted")).toBe(WEB_ID);
  });

  it("offers inbound account links in the modal without starting login", async () => {
    history.replaceState(null, "", `/#autologin/${encodeURIComponent(WEB_ID)}`);
    const fake = mount();
    await openSignIn();
    expect(location.hash).toBe("");
    expect(fake.auth.login).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "Discover the Solid app suite" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /alice.example/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(fake.auth.login).toHaveBeenCalledWith(
      { webId: WEB_ID },
      { signal: expect.any(AbortSignal) },
    );
  });

  it("keeps the catalog and plain launch links available while restore is pending", async () => {
    const fake = fakePodAuth();
    const restore = deferred<null>();
    fake.auth.restore.mockReturnValue(restore.promise);
    const ambient = globalThis.fetch;
    mount(fake);
    expect(screen.getByRole("heading", { name: "Discover the Solid app suite" })).toBeVisible();
    expect(screen.getByRole("link", { name: /Open Pod Docs/ })).toHaveAttribute("href");
    expect(screen.getByRole("status")).toHaveTextContent("Restoring your session…");
    await act(async () => restore.resolve(null));
    await openSignIn();
    expect(screen.getByRole("textbox", { name: "Account ID" })).toBeVisible();
    expect(fake.auth.fetch).not.toHaveBeenCalled();
    expect(globalThis.fetch).toBe(ambient);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps the catalog available while loading the restored account's profile", async () => {
    const fake = fakePodAuth();
    const readProfile = deferred<Profile>();
    fake.auth.restore.mockResolvedValue(identity);
    mount(fake, () => readProfile.promise);
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("Loading your account…"),
    );
    expect(screen.getByRole("heading", { name: "Discover the Solid app suite" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Account menu" })).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await act(async () => readProfile.resolve(profile));
    expect(await screen.findByRole("button", { name: "Account menu" })).toBeVisible();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it.each([
    false,
    true,
  ])("signs in and out with WebID launch links (extension: %s)", async (extensionPresent) => {
    if (extensionPresent) document.documentElement.setAttribute("data-solid-extension", "1");
    const fake = mount();
    const modal = await openSignIn();
    fireEvent.click(screen.getByRole("button", { name: "Home provider" }));
    await waitFor(() => expect(modal).not.toHaveAttribute("open"));
    expect(fake.auth.login).toHaveBeenCalledWith(
      { issuer: ISSUER },
      { signal: expect.any(AbortSignal) },
    );
    const launch = screen.getByRole("link", { name: /Launch Pod Docs/ });
    expect(launch.getAttribute("href")).toContain(`#autologin/${encodeURIComponent(WEB_ID)}`);
    expect(screen.getByRole("button", { name: /feedback/i })).toBeVisible();
    if (extensionPresent) {
      expect(screen.queryByRole("button", { name: "Account menu" })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    } else {
      expect(screen.queryByRole("button", { name: "Sign out" })).not.toBeInTheDocument();
      const account = screen.getByRole("button", { name: "Account menu" });
      fireEvent(account, new MouseEvent("pointerdown", { bubbles: true }));
      fireEvent.click(await screen.findByRole("menuitem", { name: /Sign out/i }));
    }
    await waitFor(() => expect(fake.auth.logout).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole("link", { name: /Open Pod Docs/ })).not.toHaveAttribute(
      "href",
      expect.stringContaining("#autologin/"),
    );
    expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Account menu" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sign out" })).not.toBeInTheDocument();
    expect(fake.auth.restore).toHaveBeenCalledTimes(1);
  });

  it("keeps the Linked Data route and filters available without signing in", async () => {
    mount();
    fireEvent.click(screen.getByRole("link", { name: "View the catalog as Linked Data" }));
    act(() => {
      history.replaceState(null, "", "/#/catalog");
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(screen.getByRole("heading", { name: "Solid App Store — catalog" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Turtle" })).toHaveAttribute("href");
    expect(screen.getByRole("link", { name: "JSON-LD" })).toHaveAttribute("href");
    await waitFor(() => expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled());
  });
});

// AUTHORED-BY Claude Fable 5.2 (sign-in batch review follow-ups)
describe("sign-in dialog follow-ups", () => {
  it("moves focus to a sign-in status when the dialog closes on success", async () => {
    mount();
    const modal = await openSignIn();
    fireEvent.click(screen.getByRole("button", { name: "Home provider" }));
    await waitFor(() => expect(modal).not.toHaveAttribute("open"));
    // The "Sign in" button that opened the dialog is gone; focus must not fall to <body>.
    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent("Signed in as Alice Store.");
    await waitFor(() => expect(status).toHaveFocus());
    expect(screen.queryByRole("button", { name: "Sign in" })).not.toBeInTheDocument();
  });

  it("does not announce a session that was restored without the dialog", async () => {
    const fake = fakePodAuth();
    fake.auth.restore.mockResolvedValue(identity);
    mount(fake);
    expect(await screen.findByRole("button", { name: "Account menu" })).toBeVisible();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByText(/Signed in as/)).not.toBeInTheDocument();
  });

  it("drops the sign-in status again after sign-out", async () => {
    const fake = mount();
    const modal = await openSignIn();
    fireEvent.click(screen.getByRole("button", { name: "Home provider" }));
    await waitFor(() => expect(modal).not.toHaveAttribute("open"));
    await screen.findByText("Signed in as Alice Store.");
    await act(async () => fake.emit("logout", null));
    expect(screen.queryByText(/Signed in as/)).not.toBeInTheDocument();
  });

  it("does not leave a cancelled sign-in's error on the public page after the dialog closes", async () => {
    const fake = fakePodAuth();
    fake.auth.login.mockRejectedValue(new DOMException("closed", "AbortError"));
    mount(fake);
    await openSignIn();
    fireEvent.click(screen.getByRole("button", { name: "Home provider" }));
    // The card shows it while the dialog is open.
    expect(await screen.findByText("Sign-in was cancelled.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByText("Sign-in was cancelled.")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows a later, different error on the page even after one was dismissed", async () => {
    const fake = fakePodAuth();
    fake.auth.login.mockRejectedValueOnce(new DOMException("closed", "AbortError"));
    mount(fake);
    await openSignIn();
    fireEvent.click(screen.getByRole("button", { name: "Home provider" }));
    await screen.findByText("Sign-in was cancelled.");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    // Sign in, then the session expires elsewhere: that message is new and must be seen.
    const modal = await openSignIn();
    fireEvent.click(screen.getByRole("button", { name: "Home provider" }));
    await waitFor(() => expect(modal).not.toHaveAttribute("open"));
    await act(async () => fake.emit("expired", null));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Your session ended. Sign in again.",
    );
  });

  it("still shows a start-up or restore failure on the page before the dialog is opened", async () => {
    const fake = fakePodAuth();
    fake.auth.restore.mockRejectedValue(new Error("SECRET"));
    mount(fake);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "We couldn't restore your last session. Sign in again.",
    );
  });

  it("names an account suggested by an inbound link as such", async () => {
    history.replaceState(null, "", `/#autologin/${encodeURIComponent(WEB_ID)}`);
    mount();
    await openSignIn();
    expect(screen.getByRole("button", { name: /Suggested by the link you opened/ })).toBeVisible();
  });

  // AUTHORED-BY Claude Opus 5.5 (sst-ris3)
  it("keeps a single main landmark while the dialog is open", async () => {
    mount();
    const modal = await openSignIn();
    expect(screen.getAllByRole("main", { hidden: true })).toHaveLength(1);
    expect(modal.querySelector("main")).toBeNull();
    expect(modal.querySelector(".login-screen")).not.toBeNull();
  });

  it.each([
    ["the Close button", () => fireEvent.click(screen.getByRole("button", { name: "Close" }))],
    [
      "Escape",
      () =>
        fireEvent(
          screen.getByRole("dialog", { name: "Sign in to App Store" }),
          new Event("cancel", { cancelable: true }),
        ),
    ],
  ])("closes with %s while a sign-in is under way, abandoning it", async (_label, close) => {
    const fake = fakePodAuth();
    const login = deferred<typeof identity>();
    fake.auth.login.mockReturnValue(login.promise);
    mount(fake);
    await openSignIn();
    fireEvent.click(screen.getByRole("button", { name: "Home provider" }));
    await waitFor(() => expect(fake.auth.login).toHaveBeenCalledTimes(1));
    const signal = fake.auth.login.mock.calls[0]?.[1]?.signal;
    expect(screen.getByRole("button", { name: "Close" })).toBeEnabled();
    close();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(signal?.aborted).toBe(true);
    // A late answer from the abandoned attempt neither signs in nor leaves an error behind.
    await act(async () => login.resolve(identity));
    expect(screen.queryByText(/Signed in as/)).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(fake.auth.logout).not.toHaveBeenCalled();
    // The dialog opens again ready for a fresh attempt.
    await openSignIn();
    expect(screen.getByRole("button", { name: "Home provider" })).toBeEnabled();
  });

  it("Escape with nothing under way closes the dialog without touching the session", async () => {
    const fake = mount();
    const modal = await openSignIn();
    const cancel = new Event("cancel", { cancelable: true });
    fireEvent(modal, cancel);
    expect(cancel.defaultPrevented).toBe(true);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(fake.auth.login).not.toHaveBeenCalled();
  });
});
