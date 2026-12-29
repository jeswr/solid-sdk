// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// @vitest-environment jsdom
import { WalletUnsupportedError } from "@jeswr/solid-wallet";
import { StorageError } from "@jeswr/storage-client";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useWallet, WalletProvider } from "@/apps/wallet/state/wallet-context";
import { ExtensionSessionError } from "@/lib/session/extension-pod-session";
import type { PodSession } from "@/lib/session/pod-session";

const seams = vi.hoisted(() => ({
  open: vi.fn(),
  seed: vi.fn(),
  failure: vi.fn(),
  warning: vi.fn(),
}));
vi.mock("@/apps/wallet/lib/data/client", () => ({ openWallet: seams.open }));
vi.mock("@/apps/wallet/demo/sample", () => ({ ensureWalletSample: seams.seed }));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: { error: seams.failure, warning: seams.warning },
  LoadingSkeleton: () => createElement("p", { role: "status" }, "Loading"),
  ErrorState: ({
    children,
    actions,
  }: {
    children: React.ReactNode;
    actions?: { retry: () => void };
  }) =>
    createElement(
      "div",
      { role: "alert" },
      children,
      actions && createElement("button", { type: "button", onClick: actions.retry }, "Retry"),
    ),
}));
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const subscription = vi.fn((_listener: (url: string) => void) => vi.fn());
const session = {
  mode: "demo",
  fetch: vi.fn(),
  storageUrl: "https://pod.example/",
  webId: "https://pod.example/profile#me",
  displayName: "Sample",
  subscribe: subscription,
  reset: vi.fn(),
} as unknown as PodSession;
let observed: ReturnType<typeof useWallet> | undefined;
function Content() {
  observed = useWallet();
  const { snapshot } = observed;
  return createElement("p", null, `${snapshot.phase}:${snapshot.items.length}`);
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  seams.seed.mockReset().mockResolvedValue(undefined);
  seams.open.mockReset();
  observed = undefined;
  subscription.mockClear();
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});
it("boots, exposes its account state, subscribes and releases the subscription", async () => {
  const stopped = vi.fn();
  subscription.mockReturnValueOnce(stopped);
  const repository = {
    initialise: vi.fn(async () => {}),
    retryRegistration: vi.fn(async () => ({ state: "registered" })),
    list: vi.fn(async () => []),
  };
  seams.open.mockResolvedValue({ repository });
  await act(async () => {
    root.render(
      <WalletProvider session={session}>
        <Content />
      </WalletProvider>,
    );
  });
  expect(container.textContent).toBe("ready:0");
  expect(seams.seed).toHaveBeenCalledWith(session);
  expect(subscription).toHaveBeenCalledOnce();
  await act(async () => root.unmount());
  expect(stopped).toHaveBeenCalledOnce();
  root = createRoot(container);
});
it("shows a privacy error and retries initialisation", async () => {
  const repository = {
    initialise: vi.fn().mockRejectedValueOnce(new Error("shared")).mockResolvedValue(undefined),
    retryRegistration: vi.fn(async () => ({ state: "registered" })),
    list: vi.fn(async () => []),
  };
  seams.open.mockResolvedValue({ repository });
  await act(async () => {
    root.render(
      <WalletProvider session={session}>
        <Content />
      </WalletProvider>,
    );
  });
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("private storage");
  await act(async () => container.querySelector("button")?.click());
  expect(container.textContent).toBe("ready:0");
});
it("ignores a delayed boot after unmount and useWallet requires a provider", async () => {
  let finish: (value: unknown) => void = () => {};
  seams.seed.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  await act(async () => {
    root.render(
      <WalletProvider session={session}>
        <Content />
      </WalletProvider>,
    );
  });
  expect(container.textContent).toBe("Loading");
  await act(async () => root.unmount());
  root = createRoot(container);
  seams.open.mockResolvedValue({
    repository: {
      initialise: vi.fn(async () => {}),
      retryRegistration: vi.fn(async () => ({ state: "registered" })),
    },
  });
  await act(async () => finish(undefined));
  expect(subscription).not.toHaveBeenCalled();
  await expect(
    act(async () => {
      root.render(createElement(Content));
    }),
  ).rejects.toThrow(/provider is required/);
});

it("drops boot results at every async session boundary", async () => {
  for (const stage of ["open", "initialise", "list"] as const) {
    let finish: (value: unknown) => void = () => {};
    const pending = new Promise((resolve) => {
      finish = resolve;
    });
    const repository = {
      initialise: vi.fn(async () => {}),
      retryRegistration: vi.fn(async () => ({ state: "registered" })),
      list: vi.fn(async () => []),
    };
    if (stage === "open") seams.open.mockReturnValue(pending);
    else seams.open.mockResolvedValue({ repository });
    if (stage === "initialise") repository.initialise.mockReturnValue(pending as Promise<void>);
    if (stage === "list") repository.list.mockReturnValue(pending as Promise<never[]>);
    await act(async () => {
      root.render(
        <WalletProvider session={session}>
          <Content />
        </WalletProvider>,
      );
    });
    await act(async () => root.unmount());
    root = createRoot(container);
    await act(async () =>
      finish(stage === "open" ? { repository } : stage === "list" ? [] : undefined),
    );
    expect(container.textContent).toBe("");
  }
});
it("ignores late boot failures, refreshes notifications when idle and reports failed optimistic saves", async () => {
  let fail: (error: unknown) => void = () => {};
  seams.seed.mockReturnValueOnce(
    new Promise((_resolve, reject) => {
      fail = reject;
    }),
  );
  await act(async () => {
    root.render(
      <WalletProvider session={session}>
        <Content />
      </WalletProvider>,
    );
  });
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => fail(new Error("late")));
  seams.seed.mockResolvedValue(undefined);
  const repository = {
    initialise: vi.fn(async () => {}),
    retryRegistration: vi.fn(async () => ({ state: "registered" })),
    list: vi.fn(async () => []),
    save: vi.fn().mockRejectedValueOnce(new Error("write failed")),
  };
  seams.open.mockResolvedValue({ repository });
  await act(async () => {
    root.render(
      <WalletProvider session={session}>
        <Content />
      </WalletProvider>,
    );
  });
  const listener = subscription.mock.calls.at(-1)?.[0] as unknown as (url?: string) => void;
  // What other apps write is none of Wallet's business.
  await act(async () => listener("https://pod.example/tasks/one.ttl"));
  expect(repository.list).toHaveBeenCalledTimes(1);
  // A burst is read at once, and once more for what came while that ran.
  await act(async () => {
    for (let change = 0; change < 20; change++) listener(`https://pod.example/wallet/${change}`);
  });
  expect(repository.list).toHaveBeenCalledTimes(2);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 400));
  });
  expect(repository.list).toHaveBeenCalledTimes(3);
  await act(async () => {
    await observed?.state
      .save({ name: "New", kind: "certificate", created: new Date(), modified: new Date() })
      .catch(() => {});
  });
  expect(seams.failure).toHaveBeenCalled();
  let finish: (value: unknown) => void = () => {};
  repository.save.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  let saving: Promise<unknown> | undefined;
  await act(async () => {
    saving = observed?.state.save({
      name: "Busy",
      kind: "certificate",
      created: new Date(),
      modified: new Date(),
    });
  });
  const reads = repository.list.mock.calls.length;
  await act(async () => listener("https://pod.example/wallet/"));
  expect(repository.list).toHaveBeenCalledTimes(reads);
  await act(async () => {
    finish({
      name: "Busy",
      kind: "certificate",
      created: new Date(),
      modified: new Date(),
      url: "https://pod.example/wallet/one.ttl",
      etag: '"v2"',
    });
    await saving;
  });
});

it("shows an unsupported pod distinctly, without shared-storage or permissions advice", async () => {
  const repository = {
    initialise: vi.fn().mockRejectedValue(new WalletUnsupportedError()),
    list: vi.fn(async () => []),
  };
  seams.open.mockResolvedValue({ repository });
  await act(async () => {
    root.render(
      <WalletProvider session={session}>
        <Content />
      </WalletProvider>,
    );
  });
  const alert = container.querySelector('[role="alert"]')?.textContent ?? "";
  expect(alert).toContain("This pod's access setup isn't supported by Wallet yet.");
  expect(alert).not.toMatch(/shared|private storage|Check Wallet and Settings/);
  expect(container.querySelector("button")).toBeNull();
  expect(repository.list).not.toHaveBeenCalled();
});
it("explains a forbidden pod write when there is no form to show the error", async () => {
  const url = "https://pod.example/wallet/one.ttl";
  const item = {
    name: "Passport",
    kind: "passport" as const,
    created: new Date(),
    modified: new Date(),
    url,
    etag: '"v1"',
  };
  seams.open.mockResolvedValue({
    repository: {
      initialise: vi.fn(async () => {}),
      retryRegistration: vi.fn(async () => ({ state: "registered" })),
      list: vi.fn(async () => [item]),
      save: vi.fn().mockRejectedValue(new StorageError("forbidden", { method: "PUT", url })),
    },
  });
  await act(async () =>
    root.render(
      <WalletProvider session={session}>
        <Content />
      </WalletProvider>,
    ),
  );
  await act(async () => {
    await observed?.state.save({ ...item, favourite: true }, item).catch(() => {});
  });
  expect(seams.failure).toHaveBeenLastCalledWith(expect.stringContaining("You don't have access"));
  expect(observed?.snapshot.items).toEqual([item]);
});
it("says that cards couldn't be moved, not that the others went back too", async () => {
  const item = {
    name: "Passport",
    kind: "passport" as const,
    created: new Date(),
    modified: new Date(),
    url: "https://pod.example/wallet/one.ttl",
    etag: '"v1"',
  };
  seams.open.mockResolvedValue({
    repository: {
      initialise: vi.fn(async () => {}),
      retryRegistration: vi.fn(async () => ({ state: "registered" })),
      list: vi.fn(async () => [item]),
      save: vi.fn(async () => Promise.reject(new Error("refused"))),
    },
  });
  await act(async () => {
    root.render(
      <WalletProvider session={session}>
        <Content />
      </WalletProvider>,
    );
  });
  seams.failure.mockClear();
  await act(async () => observed?.state.arrange([{ item, position: 1 }]));
  expect(seams.failure.mock.calls).toEqual([
    ["Some cards couldn't be moved. Check your connection, then arrange them again."],
  ]);
});
it("keeps delete failures account-neutral after session staleness or an account switch", async () => {
  vi.useFakeTimers();
  try {
    const item = {
      name: "Passport",
      kind: "passport" as const,
      created: new Date(),
      modified: new Date(),
      url: "https://pod.example/wallet/one.ttl",
      etag: '"v1"',
    };
    const stale = new ExtensionSessionError("stale");
    const pendingDelete = Promise.withResolvers<never>();
    const repository = {
      initialise: vi.fn(async () => {}),
      retryRegistration: vi.fn(async () => ({ state: "registered" })),
      list: vi.fn(async () => [item]),
      remove: vi
        .fn()
        .mockRejectedValueOnce(new Error("offline"))
        // storage-client wraps the extension's rejection as a network error.
        .mockRejectedValueOnce(
          new StorageError("network", { method: "DELETE", url: item.url, cause: stale }),
        )
        .mockReturnValueOnce(pendingDelete.promise),
    };
    seams.open.mockResolvedValue({ repository });
    await act(async () => {
      root.render(
        <WalletProvider session={session}>
          <Content />
        </WalletProvider>,
      );
    });
    seams.failure.mockClear();
    await act(async () => {
      observed?.state.remove(item);
      await vi.advanceTimersByTimeAsync(8001);
    });
    expect(seams.failure).toHaveBeenLastCalledWith(expect.stringMatching(/^Couldn't save/));
    await act(async () => {
      observed?.state.remove(item);
      await vi.advanceTimersByTimeAsync(8001);
    });
    const neutralFailure =
      "Delete not completed. Open Wallet with the account where you started the delete to check whether you need to try again.";
    expect(seams.failure).toHaveBeenLastCalledWith(neutralFailure);

    // Switching accounts flushes the queued delete against the previous session.
    await act(async () => {
      observed?.state.remove(item);
    });
    const nextSession = { ...session, webId: "https://other.example/profile#me" };
    seams.open.mockResolvedValue({
      repository: {
        initialise: vi.fn(async () => {}),
        retryRegistration: vi.fn(async () => ({ state: "registered" })),
        list: vi.fn(async () => []),
      },
    });
    await act(async () => {
      root.render(
        <WalletProvider key={nextSession.webId} session={nextSession}>
          <Content />
        </WalletProvider>,
      );
    });
    expect(observed?.session).toBe(nextSession);
    expect(container.textContent).toBe("ready:0");
    expect(repository.remove).toHaveBeenCalledTimes(3);
    expect(seams.failure).toHaveBeenCalledTimes(2);

    await act(async () => pendingDelete.reject(new Error("privacy check failed")));
    expect(seams.failure).toHaveBeenCalledTimes(3);
    expect(seams.failure).toHaveBeenLastCalledWith(neutralFailure);
  } finally {
    vi.useRealTimers();
  }
});
it("opens, and warns once, when the Type Index registration failed", async () => {
  seams.warning.mockClear();
  const repository = {
    initialise: vi.fn(async () => {}),
    retryRegistration: vi.fn(async () => ({ state: "failed", reason: "shared" })),
    list: vi.fn(async () => []),
  };
  seams.open.mockResolvedValue({ repository });
  await act(async () => {
    root.render(
      <WalletProvider session={session}>
        <Content />
      </WalletProvider>,
    );
  });
  expect(container.textContent).toBe("ready:0");
  expect(seams.warning).toHaveBeenCalledOnce();
  expect(String(seams.warning.mock.calls[0]?.[0])).toMatch(
    /Wallet documents.*other apps may not find them yet/,
  );
});
it("shows documents before registration settles and ignores one that settles after unmount", async () => {
  seams.warning.mockClear();
  let settle: (value: { state: string }) => void = () => {};
  const repository = {
    initialise: vi.fn(async () => {}),
    retryRegistration: vi.fn(
      () =>
        new Promise((resolve) => {
          settle = resolve;
        }),
    ),
    list: vi.fn(async () => []),
  };
  seams.open.mockResolvedValue({ repository });
  await act(async () => {
    root.render(
      <WalletProvider session={session}>
        <Content />
      </WalletProvider>,
    );
  });
  expect(repository.initialise).toHaveBeenCalledExactlyOnceWith({ opening: true });
  expect(container.textContent).toBe("ready:0");
  await act(async () => root.unmount());
  await act(async () => settle({ state: "failed" }));
  expect(seams.warning).not.toHaveBeenCalled();
  root = createRoot(container);
});
it("says where a photo may be left when nobody can check whether its card went", async () => {
  const card = {
    name: "Passport",
    kind: "passport" as const,
    created: new Date(),
    modified: new Date(),
    url: "https://pod.example/wallet/one.ttl",
    etag: '"v1"',
    file: "https://pod.example/wallet/files/scan",
  };
  const away = new StorageError("network", { method: "DELETE", url: card.url });
  const repository = {
    initialise: vi.fn(async () => {}),
    retryRegistration: vi.fn(async () => ({ state: "registered" })),
    list: vi.fn(async () => [card]),
    remove: vi.fn().mockRejectedValue(away),
    read: vi.fn().mockRejectedValue(away),
  };
  seams.open.mockResolvedValue({ repository });
  await act(async () => {
    root.render(
      <WalletProvider session={session}>
        <Content />
      </WalletProvider>,
    );
  });
  seams.failure.mockClear();
  observed?.state.remove(card);
  await act(async () => root.unmount());
  root = createRoot(container);
  await vi.waitFor(() =>
    expect(seams.failure).toHaveBeenLastCalledWith(
      "Delete not completed. Open Wallet with the account where you started the delete to check whether you need to try again. If the card has gone, its photo or PDF may still be in your pod: open Drive and look in wallet, files.",
    ),
  );
});
it("says plainly that a removed photo is still there, and where", async () => {
  const file = "https://pod.example/wallet/files/scan";
  const card = {
    name: "Passport",
    kind: "passport" as const,
    created: new Date(),
    modified: new Date(),
    url: "https://pod.example/wallet/one.ttl",
    etag: '"v1"',
  };
  const repository = {
    initialise: vi.fn(async () => {}),
    retryRegistration: vi.fn(async () => ({ state: "registered" })),
    list: vi.fn(async () => [card]),
    save: vi.fn(async (data) => ({ ...card, ...data })),
  };
  const removeFile = vi.fn().mockRejectedValue(new Error("503"));
  seams.open.mockResolvedValue({ repository, removeFile });
  await act(async () => {
    root.render(
      <WalletProvider session={session}>
        <Content />
      </WalletProvider>,
    );
  });
  seams.failure.mockClear();
  await act(async () => void (await observed?.state.save(card, { ...card, file })));
  expect(removeFile).toHaveBeenCalledExactlyOnceWith(file);
  expect(seams.failure).toHaveBeenLastCalledWith(
    "The photo or PDF you removed couldn't be deleted. It is still in your pod: open Drive and look in wallet, files.",
  );
  const elsewhere = "https://pod.example/photos/holiday.png";
  await act(async () => void (await observed?.state.save(card, { ...card, file: elsewhere })));
  expect(seams.failure).toHaveBeenLastCalledWith(
    "The photo or PDF you removed is kept outside Wallet's folder, so Wallet didn't delete it.",
  );
  // The account it belongs to is no longer the one on the screen.
  const saving = Promise.withResolvers<never>();
  removeFile.mockReturnValueOnce(saving.promise);
  await act(async () => void (await observed?.state.save(card, { ...card, file })));
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => saving.reject(new Error("503")));
  expect(seams.failure).toHaveBeenLastCalledWith(
    "A photo or PDF you removed from Wallet couldn't be deleted. Open Drive with the account you removed it from, and look in wallet, files.",
  );
});
