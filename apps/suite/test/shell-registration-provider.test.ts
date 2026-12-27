// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.5
import { createI18n } from "@jeswr/suite-i18n";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  accountApiUrl,
  chooseRegistrationProvider,
  firstAccountChoices,
  handOffUrl,
  isLoopbackHost,
  type ProviderErrorCode,
  providerFailure,
  providerHost,
  providerProgress,
  registrationProviderUrl,
  SIGN_IN_FAILURES,
  shellStepFor,
  signInPrompt,
  signUpChoices,
} from "../src/shell/lib/registration-provider";
import {
  displayNameProblem,
  PASSWORD_MIN,
  passwordProblem,
  usernameStatus,
} from "../src/shell/lib/registration-rules";
import { messages } from "../src/shell/registration/messages";
import {
  activeProviderRun,
  forgetProviderRuns,
  ProviderRegistration,
  type ProviderRunDeps,
  providerRegistrationFor,
} from "../src/shell/registration/provider-run";
import type { SuiteAccount } from "../src/shell/session/types";

it("keeps provider recovery choices across languages, even for an unknown sign-in code", () => {
  const t = createI18n({ ...messages, locale: "es" }).t;
  const input = {
    code: "registration-failed",
    step: "sign-in",
    host: "pods.example",
    username: "sam",
    created: { webId: "https://sam.example/#me" },
  } as const;
  const denied = providerFailure({ ...input, signInCode: "cancelled" }, t);
  expect(denied.message).toContain("Se canceló");
  expect(denied.recovery).toEqual(["sign-in"]);
  const fallback = providerFailure({ ...input, signInCode: "constructor" }, t);
  expect(fallback.message).toContain("identificador de cuenta");
  expect(signInPrompt({ host: input.host, loginId: "sam@example.com" }, t)).toContain(
    "Entra con sam@example.com",
  );
  const taken = providerFailure(
    { ...input, code: "username-taken", step: "pod", created: { password: true } },
    t,
  );
  expect(taken.message).toContain("Usa el mismo correo");
  expect(taken.recovery).toEqual(["change-details"]);
});

describe("provider URL validation", () => {
  const strict = { allowLoopbackHttp: false };
  const dev = { allowLoopbackHttp: true };
  it("accepts HTTPS and normalises to a directory", () => {
    expect(registrationProviderUrl("https://pods.example", strict)).toBe("https://pods.example/");
    expect(registrationProviderUrl(" https://pods.example/css ", strict)).toBe(
      "https://pods.example/css/",
    );
    expect(registrationProviderUrl("https://pods.example/", strict)).toBe("https://pods.example/");
  });
  it("refuses plain HTTP, other schemes, credentials, queries and fragments", () => {
    for (const raw of [
      "http://pods.example/",
      "javascript:alert(1)",
      "ftp://pods.example/",
      "https://user:pw@pods.example/",
      "https://pods.example/?x=1",
      "https://pods.example/#a",
      "https://pods.example/?",
      "not a url",
      "",
      "   ",
      null,
      undefined,
    ])
      expect(registrationProviderUrl(raw, dev)).toBeNull();
  });
  it("allows HTTP only for loopback hosts in development", () => {
    expect(registrationProviderUrl("http://localhost:3000", dev)).toBe("http://localhost:3000/");
    expect(registrationProviderUrl("http://127.0.0.1:3000/", dev)).toBe("http://127.0.0.1:3000/");
    expect(registrationProviderUrl("http://[::1]:3000/", dev)).toBe("http://[::1]:3000/");
    expect(registrationProviderUrl("http://pods.localhost/", dev)).toBe("http://pods.localhost/");
    expect(registrationProviderUrl("http://localhost:3000/", strict)).toBeNull();
    expect(registrationProviderUrl("http://10.0.0.1/", dev)).toBeNull();
    expect(isLoopbackHost("localhost")).toBe(true);
    expect(isLoopbackHost("example.org")).toBe(false);
  });
  it("finds the account API below the issuer", () => {
    expect(accountApiUrl("https://pods.example/")).toBe("https://pods.example/.account/");
    expect(accountApiUrl("https://pods.example/css/")).toBe("https://pods.example/css/.account/");
    expect(providerHost("https://pods.example:8443/")).toBe("pods.example:8443");
  });
});

describe("choosing the provider", () => {
  const base = {
    configured: "https://idp.example/",
    known: ["https://solidcommunity.net/", "bad"],
    allowLoopbackHttp: false,
  };
  it("defaults to the configured provider", () => {
    expect(chooseRegistrationProvider({ ...base, requested: null })).toBe("https://idp.example/");
    expect(
      chooseRegistrationProvider({ ...base, configured: undefined, requested: null }),
    ).toBeNull();
  });
  it("accepts a requested provider only when it is configured or known", () => {
    expect(chooseRegistrationProvider({ ...base, requested: "https://solidcommunity.net" })).toBe(
      "https://solidcommunity.net/",
    );
    expect(chooseRegistrationProvider({ ...base, requested: "https://evil.example/" })).toBe(
      "https://idp.example/",
    );
    expect(chooseRegistrationProvider({ ...base, requested: "http://localhost:3000/" })).toBe(
      "https://idp.example/",
    );
  });
  it("accepts a loopback provider in development", () => {
    expect(
      chooseRegistrationProvider({
        ...base,
        allowLoopbackHttp: true,
        requested: "http://localhost:3000/",
      }),
    ).toBe("http://localhost:3000/");
    expect(
      chooseRegistrationProvider({
        ...base,
        allowLoopbackHttp: true,
        requested: "https://evil.example/",
      }),
    ).toBe("https://idp.example/");
  });
});

describe("hand-off", () => {
  const directory = [
    { issuer: "https://solidcommunity.net/", signUpUrl: "https://solidcommunity.net/register/" },
    { issuer: "https://teamid.live/" },
    { issuer: "https://bad.example/", signUpUrl: "http://bad.example/register" },
  ];
  it("returns the provider's own HTTPS sign-up page", () => {
    expect(handOffUrl("https://solidcommunity.net/", directory)).toBe(
      "https://solidcommunity.net/register/",
    );
    expect(handOffUrl("https://teamid.live/", directory)).toBeNull();
    expect(handOffUrl("https://bad.example/", directory)).toBeNull();
    expect(handOffUrl("https://unknown.example/", directory)).toBeNull();
  });
});

describe("providers to choose from", () => {
  const directory = [
    {
      issuer: "https://a.example/",
      name: "A",
      description: "Free",
      signUpUrl: "https://a.example/join",
    },
    { issuer: "https://b.example/", name: "B", signUpUrl: "https://start.b.example/" },
    { issuer: "https://none.example/", name: "None" },
  ];
  it("lists each known provider that has a sign-up page, once, in the deployment's order", () => {
    expect(
      signUpChoices(
        [
          "https://b.example",
          "https://none.example/",
          "https://unknown.example/",
          "http://insecure.example/",
          "https://a.example/",
          "https://b.example/",
        ],
        directory,
      ),
    ).toEqual([
      {
        issuer: "https://b.example/",
        host: "b.example",
        name: "B",
        signUpUrl: "https://start.b.example/",
      },
      {
        issuer: "https://a.example/",
        host: "a.example",
        name: "A",
        description: "Free",
        signUpUrl: "https://a.example/join",
      },
    ]);
    expect(signUpChoices([], directory)).toEqual([]);
    // A deployment that chose Inrupt sends people there; nobody else suggests it for a first pod.
    const inrupt = [
      { issuer: "https://login.inrupt.com/", name: "I", signUpUrl: "https://start.inrupt.com/" },
    ];
    expect(signUpChoices(["https://login.inrupt.com/"], inrupt)).toHaveLength(1);
    expect(firstAccountChoices(["https://login.inrupt.com"], inrupt)).toEqual([]);
  });
});

describe("progress mapping", () => {
  it("groups the provider's steps into the shell's three", () => {
    expect(
      (["check", "account", "password", "pod", "webid", "profile", "sign-in"] as const).map(
        shellStepFor,
      ),
    ).toEqual(["pod", "pod", "pod", "pod", "account-id", "sign-in", "sign-in"]);
  });
  it("marks earlier steps done and the current one active, waiting or failed", () => {
    expect(providerProgress("running", "password")).toEqual({
      phase: "running",
      steps: { pod: "active", "account-id": "pending", "sign-in": "pending" },
      error: null,
    });
    expect(providerProgress("awaiting-sign-in", "profile").steps).toEqual({
      pod: "done",
      "account-id": "done",
      "sign-in": "active",
    });
    expect(providerProgress("failed", "webid", "No")).toEqual({
      phase: "failed",
      steps: { pod: "done", "account-id": "failed", "sign-in": "pending" },
      error: { step: "account-id", message: "No" },
    });
    expect(providerProgress("failed", "pod").error).toEqual({ step: "pod", message: "" });
    expect(providerProgress("done", "sign-in")).toEqual({
      phase: "done",
      steps: { pod: "done", "account-id": "done", "sign-in": "done" },
      error: null,
    });
  });
});

describe("failure messages", () => {
  const failure = (
    code: ProviderErrorCode,
    created: Parameters<typeof providerFailure>[0]["created"] = {},
    step: Parameters<typeof providerFailure>[0]["step"] = "account",
    signInCode?: string,
  ) => providerFailure({ code, step, created, username: "sam", host: "pods.example", signInCode });

  it("sends people back to their details for problems they can fix", () => {
    expect(failure("username-taken")).toEqual({
      step: "pod",
      message:
        "sam is already taken at pods.example. Change your details and choose another username.",
      recovery: ["change-details"],
    });
    // The account exists by then: another password could not finish it.
    expect(failure("username-taken", { account: true, password: true }).message).toMatch(
      /another username\. Keep the same email and password\.$/u,
    );
    expect(failure("weak-password", {}, "password").recovery).toEqual(["change-details"]);
    expect(failure("invalid-username").recovery).toEqual(["change-details"]);
    expect(failure("invalid-display-name").recovery).toEqual(["change-details"]);
  });
  it("explains closed registration, a run already going and a wrong account", () => {
    expect(failure("registration-closed").message).toContain("isn't accepting new accounts");
    expect(failure("registration-closed").recovery).toEqual(["provider"]);
    expect(failure("registration-in-progress").recovery).toEqual(["retry"]);
    expect(failure("identity-mismatch", { loginId: "sam@x" }, "profile")).toMatchObject({
      step: "sign-in",
      recovery: ["sign-in"],
    });
    expect(failure("identity-mismatch", {}, "profile").message).toContain("your new account");
    expect(failure("identity-mismatch", { loginId: "sam@x" }, "profile").message).toContain(
      "sam@x",
    );
  });
  it("offers sign-in again once the pod exists, with the session's reason", () => {
    const created = { webId: "https://pods.example/sam/profile/card#me" };
    expect(failure("registration-failed", created, "profile")).toMatchObject({
      step: "sign-in",
      recovery: ["sign-in"],
    });
    expect(failure("registration-failed", created, "profile", "popup-blocked").message).toBe(
      SIGN_IN_FAILURES["popup-blocked"],
    );
    expect(failure("registration-failed", created, "profile", "other").message).toContain(
      "couldn't sign you in",
    );
  });
  it("tries again for the pod once the account exists: the provider goes on from there", () => {
    const result = failure("registration-failed", { password: true, loginId: "sam@x" }, "pod");
    expect(result.recovery).toEqual(["retry", "change-details"]);
    expect(result.message).toContain("Your account at pods.example is ready");
  });
  it("says what to do about an email address", () => {
    expect(failure("email-taken", {}, "password")).toMatchObject({
      step: "pod",
      message: expect.stringContaining("Sign in with it instead"),
      recovery: ["change-details"],
    });
    expect(failure("invalid-email").recovery).toEqual(["change-details"]);
  });
  it("retries when nothing durable was created", () => {
    expect(failure("registration-failed")).toMatchObject({ recovery: ["retry"] });
    expect(failure("registration-failed").message).toContain("couldn't reach");
    expect(failure("invalid-response").message).toContain("don't recognise");
    expect(failure("unsafe-control").recovery).toEqual(["retry"]);
  });
  it("tells people which login ID to use", () => {
    expect(signInPrompt({ host: "pods.example", loginId: "sam@registration.invalid" })).toContain(
      "sam@registration.invalid",
    );
    expect(signInPrompt({ host: "pods.example", loginId: undefined })).toContain("pods.example");
  });
});

describe("form rules for real providers", () => {
  it("checks the password length and edge spaces", () => {
    expect(passwordProblem("short")).toBe(`Use at least ${PASSWORD_MIN} characters.`);
    expect(passwordProblem(" twelve chars long ")).toBe("Remove the spaces at the start or end.");
    expect(passwordProblem("correct horse battery")).toBeNull();
  });
  it("checks the name", () => {
    expect(displayNameProblem("  ")).toBe("Enter your name.");
    expect(displayNameProblem("Sam\u0007")).toContain("letters");
    expect(displayNameProblem("Sam River")).toBeNull();
  });
  it("explains an availability the provider can't confirm", () => {
    expect(usernameStatus("sam", "unknown")).toContain("can't tell");
  });
});

// A fake CSS v7 account API (the controls pod-auth follows) behind an injected fetch.
const provider = "https://pods.example/";
const pod = `${provider}sam/`;
const webId = `${pod}profile/card#me`;
const controls = {
  account: { create: "/create", pod: "/pod", webId: "/webid" },
  password: { create: "/password", login: "/login" },
};
const account: SuiteAccount = {
  id: "solid:sam",
  webId,
  name: "Sam",
  storageUrl: pod,
  issuer: provider,
  kind: "solid",
};

function cssFixture() {
  const responses = new Map<string, () => Response>([
    ["/sam/", () => new Response(null, { status: 404 })],
    ["/.account/", () => Response.json({ controls })],
    ["/create", () => Response.json({ authorization: "account-token" })],
    ["/password", () => Response.json({})],
    ["/login", () => Response.json({ authorization: "login-token" })],
    ["/pod", () => Response.json({ pod, webId })],
    ["/webid", () => Response.json({ webIdLinks: { [webId]: "/link" } })],
  ]);
  const calls: Request[] = [];
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const request = new Request(input, init);
    calls.push(request);
    const respond = responses.get(new URL(request.url).pathname);
    return respond ? respond() : new Response(null, { status: 500 });
  });
  const profileWrites: Request[] = [];
  const profileFetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    profileWrites.push(new Request(input, init));
    return new Response(null, { status: 205 });
  });
  const signIn = vi.fn<ProviderRunDeps["signIn"]>(async () => account);
  const fetchFor = vi.fn(() => profileFetch);
  const showName = vi.fn<NonNullable<ProviderRunDeps["showName"]>>();
  const saveName = vi.fn<NonNullable<ProviderRunDeps["saveName"]>>(async () => {});
  const deps: ProviderRunDeps = {
    provider,
    allowLoopbackHttp: false,
    fetch,
    signIn,
    fetchFor,
    showName,
    saveName,
  };
  return { responses, calls, fetch, profileWrites, signIn, fetchFor, showName, saveName, deps };
}

const request = {
  username: "sam",
  displayName: "Sam River",
  method: "password" as const,
  password: "correct horse battery",
  email: "sam@mail.example",
};

async function until(run: ProviderRegistration, phase: string) {
  await vi.waitFor(() => expect(run.getSnapshot().phase).toBe(phase));
}

describe("provider registration run", () => {
  afterEach(() => forgetProviderRuns());

  it("discovers the account API once and previews the provider's addresses", async () => {
    const f = cssFixture();
    const run = new ProviderRegistration(f.deps);
    expect(run.host).toBe("pods.example");
    expect(await run.available()).toBe(true);
    expect(await run.available()).toBe(true);
    expect(f.fetch).toHaveBeenCalledTimes(1);
    expect(run.previewUrls("sam")).toEqual({ pod, accountId: webId });
    expect(run.previewUrls("Not Valid")).toEqual({ pod: "", accountId: "" });
  });

  it("reports no account API when discovery fails or controls are missing", async () => {
    const failing = cssFixture();
    failing.responses.set("/.account/", () => new Response(null, { status: 404 }));
    expect(await new ProviderRegistration(failing.deps).available()).toBe(false);
    const bare = cssFixture();
    bare.responses.set("/.account/", () => Response.json({ controls: {} }));
    expect(await new ProviderRegistration(bare.deps).available()).toBe(false);
  });

  it("checks usernames through the provider", async () => {
    const f = cssFixture();
    const run = new ProviderRegistration(f.deps);
    const signal = new AbortController().signal;
    expect(await run.checkUsername("sam", signal)).toBe("available");
    f.responses.set("/sam/", () => new Response(null, { status: 200 }));
    expect(await run.checkUsername("sam", signal)).toBe("taken");
    f.responses.set("/sam/", () => new Response(null, { status: 401 }));
    expect(await run.checkUsername("sam", signal)).toBe("unknown");
    expect(await run.checkUsername("NO", signal)).toBe("unknown");
  });

  it("creates the account, waits for the Sign in click, then writes the profile", async () => {
    const f = cssFixture();
    const run = new ProviderRegistration(f.deps);
    const phases: string[] = [];
    const stop = run.subscribe(() => phases.push(run.getSnapshot().phase));
    run.start(request);
    expect(run.getSnapshot()).toMatchObject({ phase: "running", username: "sam" });
    await until(run, "awaiting-sign-in");
    expect(run.getSnapshot()).toMatchObject({
      step: "profile",
      webId,
      loginId: "sam@mail.example",
    });
    expect(f.signIn).not.toHaveBeenCalled();
    run.start(request); // ignored while a run is under way
    run.continueSignIn();
    await until(run, "done");
    stop();
    expect(f.signIn).toHaveBeenCalledWith({ webId }, expect.objectContaining({}));
    expect(f.fetchFor).toHaveBeenCalledWith(account);
    expect(f.profileWrites).toHaveLength(1);
    expect(f.profileWrites[0]?.method).toBe("PATCH");
    expect(await f.profileWrites[0]?.text()).toContain('"Sam River"');
    // The session read the profile before the name was in it: the account shows it at once.
    expect(f.showName).toHaveBeenCalledExactlyOnceWith(account, "Sam River");
    expect(f.saveName).not.toHaveBeenCalled();
    expect(phases).toContain("awaiting-sign-in");
    for (const call of f.calls) {
      expect(call.url).not.toContain(request.password);
      expect(call.headers.has("cookie")).toBe(false);
    }
  });

  it("starts with an empty password when none is given, which the provider refuses", async () => {
    const f = cssFixture();
    const run = new ProviderRegistration(f.deps);
    run.start({ ...request, password: undefined as unknown as string });
    await until(run, "failed");
    expect(run.getSnapshot().failure?.recovery).toEqual(["change-details"]);
  });

  it("reports a taken username with a way back to the form", async () => {
    const f = cssFixture();
    f.responses.set("/sam/", () => new Response(null, { status: 200 }));
    const run = new ProviderRegistration(f.deps);
    run.start(request);
    await until(run, "failed");
    expect(run.getSnapshot().failure).toMatchObject({ step: "pod", recovery: ["change-details"] });
    run.reset();
    expect(run.getSnapshot().phase).toBe("idle");
  });

  it("offers to try again when the pod fails after the login exists", async () => {
    const f = cssFixture();
    f.responses.set("/pod", () => new Response(null, { status: 500 }));
    const run = new ProviderRegistration(f.deps);
    run.start(request);
    await until(run, "failed");
    expect(run.getSnapshot().failure?.recovery).toEqual(["retry", "change-details"]);
    expect(run.getSnapshot().loginId).toBe("sam@mail.example");
  });

  it("explains a blocked sign-in window and signs in again from Retry", async () => {
    const f = cssFixture();
    f.signIn.mockRejectedValueOnce(Object.assign(new Error("blocked"), { code: "popup-blocked" }));
    const run = new ProviderRegistration(f.deps);
    run.start(request);
    await until(run, "awaiting-sign-in");
    run.continueSignIn();
    await until(run, "failed");
    expect(run.getSnapshot().failure).toMatchObject({
      step: "sign-in",
      message: SIGN_IN_FAILURES["popup-blocked"],
      recovery: ["sign-in"],
    });
    const { t } = createI18n({ ...messages, locale: "fr" });
    expect(run.getSnapshot().failure?.messageFor(t)).toContain("Votre navigateur a bloqué");
    expect(f.signIn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(run.getSnapshot())).not.toContain(request.password);
    await run.retrySignIn();
    expect(run.getSnapshot().phase).toBe("done");
    expect(f.signIn).toHaveBeenLastCalledWith({ webId });
    // The run stopped before it wrote the name.
    expect(f.saveName).toHaveBeenCalledExactlyOnceWith(account, "Sam River");
    expect(f.showName).toHaveBeenCalledExactlyOnceWith(account, "Sam River");
  });

  it("lets the person in when their name can't be saved after a second sign-in", async () => {
    const f = cssFixture();
    f.signIn.mockRejectedValueOnce(new Error("cancelled"));
    f.saveName.mockRejectedValueOnce(new Error("stale"));
    const run = new ProviderRegistration(f.deps);
    run.start(request);
    await until(run, "awaiting-sign-in");
    run.continueSignIn();
    await until(run, "failed");
    await run.retrySignIn();
    expect(run.getSnapshot().phase).toBe("done");
    expect(f.showName).not.toHaveBeenCalled();
  });

  it("reports a second sign-in failure or a different account", async () => {
    const f = cssFixture();
    f.signIn.mockRejectedValueOnce(new Error("cancelled"));
    const run = new ProviderRegistration(f.deps);
    run.start(request);
    await until(run, "awaiting-sign-in");
    run.continueSignIn();
    await until(run, "failed");
    f.signIn.mockRejectedValueOnce(Object.assign(new Error(), { code: "cancelled" }));
    await run.retrySignIn();
    expect(run.getSnapshot().failure?.message).toBe(SIGN_IN_FAILURES.cancelled);
    f.signIn.mockResolvedValueOnce({ ...account, webId: "https://other.example/#me" });
    await run.retrySignIn();
    expect(run.getSnapshot().failure?.message).toContain("different account");
    run.reset();
    await run.retrySignIn(); // nothing to retry when idle
    expect(run.getSnapshot().phase).toBe("idle");
  });

  it("abandons a paused run on reset without signing in", async () => {
    const f = cssFixture();
    const run = new ProviderRegistration(f.deps);
    run.start(request);
    await until(run, "awaiting-sign-in");
    run.reset();
    run.continueSignIn();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(run.getSnapshot().phase).toBe("idle");
    expect(f.signIn).not.toHaveBeenCalled();
  });

  it("keeps one run per provider across remounts and uses the newest session callbacks", async () => {
    const f = cssFixture();
    const first = providerRegistrationFor(f.deps);
    const signIn = vi.fn<ProviderRunDeps["signIn"]>(async () => account);
    const again = providerRegistrationFor({ ...f.deps, signIn });
    expect(again).toBe(first);
    expect(activeProviderRun()).toBeUndefined();
    first.start(request);
    expect(activeProviderRun()).toBe(first);
    await until(first, "awaiting-sign-in");
    first.continueSignIn();
    await until(first, "done");
    expect(signIn).toHaveBeenCalled();
    expect(f.signIn).not.toHaveBeenCalled();
  });
});
