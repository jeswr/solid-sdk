// AUTHORED-BY Codex GPT-6.1-Sol
import assert from "node:assert/strict";
import { afterAll, afterEach, beforeAll, beforeEach, test, vi } from "vitest";
import { challengeContext } from "../src/challenge.js";
import {
  ClientCredentialsTokenProvider,
  SolidUmaTokenProvider,
  WebIdRequestCancelledError,
  XASProvider,
} from "../src/mod.js";

// A small DOM event seam: the elements' actual implementation owns their state,
// validation, abort handling and popup lifecycle. Real browser tests run separately.
class Node {
  listeners = new Map();
  value = "";
  returnValue = "";
  children = [];
  addEventListener(type, callback, options) {
    const list = this.listeners.get(type) ?? [];
    list.push({ callback, once: options?.once });
    this.listeners.set(type, list);
  }
  removeEventListener(type, callback) {
    this.listeners.set(
      type,
      (this.listeners.get(type) ?? []).filter((x) => x.callback !== callback),
    );
  }
  async emit(type, event = {}) {
    for (const listener of [...(this.listeners.get(type) ?? [])]) {
      if (listener.once) this.removeEventListener(type, listener.callback);
      await listener.callback(event);
    }
  }
  appendChild(child) {
    this.children.push(child);
  }
  cloneNode() {
    return { cloned: this };
  }
  showModal() {
    this.open = true;
  }
  close() {
    this.open = false;
    void this.emit("close");
  }
  focus() {
    this.focused = true;
  }
  setSelectionRange(...range) {
    this.selection = range;
  }
}

class Element extends Node {
  nodes = new Map();
  view = new Node();
  options = [new Node()];
  webIdPicker = null;
  ownerDocument = {
    defaultView: this.view,
    createElement: () => (this.template = { content: {} }),
    importNode: (value) => value,
  };
  node(selector) {
    if (!this.nodes.has(selector)) this.nodes.set(selector, new Node());
    return this.nodes.get(selector);
  }
  attachShadow() {
    return { appendChild() {}, querySelector: (selector) => this.node(selector) };
  }
  querySelector() {
    return this.webIdPicker;
  }
  querySelectorAll() {
    return this.options;
  }
}

const browserLocks = navigator.locks;
let AuthorizationCodeFlow, IdpPicker, WebIdPicker;
beforeAll(async () => {
  vi.stubGlobal("HTMLElement", Element);
  ({ AuthorizationCodeFlow, IdpPicker, WebIdPicker } = await import("../src/elements.js"));
});
beforeEach(() => {
  vi.stubGlobal("navigator", {
    locks: {
      request: async (_name, options, body) => {
        if (body) options.signal?.throwIfAborted();
        return (body ?? options)();
      },
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
});
afterAll(() => {
  vi.unstubAllGlobals();
});

test("reconnecting an element reuses its shadow tree and submit listener", () => {
  for (const Component of [AuthorizationCodeFlow, IdpPicker, WebIdPicker]) {
    const element = new Component();
    const attach = vi.spyOn(element, "attachShadow");
    element.connectedCallback();
    element.connectedCallback();
    assert.equal(attach.mock.calls.length, 1, Component.name);
    assert.equal(element.node("form").listeners.get("submit").length, 1);
  }
});

test("each dialog takes its accessible name from visible slotted text", () => {
  for (const Component of [AuthorizationCodeFlow, IdpPicker, WebIdPicker]) {
    const element = new Component();
    element.connectedCallback();
    const dialogs = [
      ...element.template.innerHTML.matchAll(/<dialog([^>]*)>([\s\S]*?)<\/dialog>/g),
    ];
    assert.equal(dialogs.length, Component === AuthorizationCodeFlow ? 2 : 1);
    for (const [, attributes, content] of dialogs) {
      const label = attributes.match(/aria-labelledby="([^"]+)"/)?.[1];
      assert.ok(label);
      const title = content.match(
        /<(?:legend|p) id="([^"]+)"[^>]*>\s*<slot name="(?:legend|new-text|switch-text)">[^<]+<\/slot>/,
      );
      assert.equal(title?.[1], label);
    }
  }
});

for (const kind of ["UMA", "client credentials"]) {
  test(`${kind} logout cancels issuer lookup and releases the picker lock for the next upgrade`, async () => {
    vi.stubGlobal("navigator", { locks: browserLocks });
    const picker = new IdpPicker();
    picker.connectedCallback();
    const opened = Promise.withResolvers();
    const nextOpened = Promise.withResolvers();
    const dialog = picker.node("dialog");
    let shown = 0;
    vi.spyOn(dialog, "showModal").mockImplementation(() => {
      dialog.open = true;
      if (++shown === 1) opened.resolve();
      else nextOpened.resolve();
    });
    const unexpected = vi.fn(async () => {
      throw new Error("cancelled issuer lookup must not acquire credentials");
    });
    const as = new XASProvider(picker, { fetch: unexpected });
    const provider =
      kind === "UMA"
        ? new SolidUmaTokenProvider(
            "https://app.example/callback",
            { getCode: unexpected },
            as,
            { getClient: unexpected },
            { context: unexpected },
          )
        : new ClientCredentialsTokenProvider(as, "client", "fixture-secret");
    const challenge = challengeContext(
      new Response(null, {
        status: 401,
        headers: {
          "www-authenticate":
            kind === "UMA"
              ? 'UMA as_uri="https://pod.example", ticket="fixture-ticket"'
              : 'DPoP algs="ES256"',
        },
      }),
    );
    const caller = new AbortController();
    const nextCaller = new AbortController();
    const request = new Request("https://pod.example/private", { signal: caller.signal });
    const pending = provider.upgrade(request, challenge).catch((error) => error);
    let next;
    try {
      await opened.promise;
      await provider.forget();
      assert.equal(request.signal.aborted, false, "logout does not abort the caller's signal");
      assert.equal(dialog.open, false, "logout closes the active issuer picker");
      assert.equal((await pending).name, "SessionSupersededError");
      next = provider
        .upgrade(new Request(request.url, { signal: nextCaller.signal }), challenge)
        .catch((error) => error);
      await nextOpened.promise;
      assert.equal(shown, 2, "the next generation obtains the picker's Web Lock");
      assert.equal(dialog.open, true);
      const reason = new Error("caller cancelled the next attempt");
      nextCaller.abort(reason);
      assert.equal(await next, reason);
      assert.equal(dialog.open, false);
      assert.equal(unexpected.mock.calls.length, 0, "no discovery, login, context or grant");
    } finally {
      caller.abort();
      nextCaller.abort();
      await Promise.all([pending, next]);
      await provider.forget();
    }
  });
}

for (const kind of ["issuer", "webid"]) {
  test(`${kind} picker aborts queued requests without opening or blocking the next dialog`, async () => {
    vi.stubGlobal("navigator", { locks: browserLocks });
    const picker = kind === "issuer" ? new IdpPicker() : new WebIdPicker();
    const method = kind === "issuer" ? "getIssuer" : "getWebId";
    picker.connectedCallback();
    const opened = Promise.withResolvers();
    const nextOpened = Promise.withResolvers();
    const dialog = picker.node("dialog");
    let shown = 0;
    vi.spyOn(dialog, "showModal").mockImplementation(() => {
      dialog.open = true;
      if (++shown === 1) opened.resolve();
      else nextOpened.resolve();
    });
    const first = picker[method](new Request("https://pod.example/first"));
    await opened.promise;
    const controller = new AbortController();
    const reason = new Error("queued request cancelled");
    const second = picker[method](
      new Request("https://pod.example/second", { signal: controller.signal }),
    );
    const rejected = assert.rejects(second, (error) => error === reason);
    const third = picker[method](new Request("https://pod.example/third"));
    controller.abort(reason);
    await rejected;
    assert.equal(shown, 1);
    assert.equal(dialog.open, true, "cancelling a waiter leaves the active dialog open");
    picker.node("input").value = "https://identity.example/";
    await picker.node("form").emit("submit");
    dialog.close();
    assert.equal((await first).href, "https://identity.example/");
    await nextOpened.promise;
    assert.equal(shown, 2, "the cancelled request never opened a dialog");
    assert.equal(picker.node("code").innerText, "https://pod.example/third");
    picker.node("input").value = "https://next.example/";
    await picker.node("form").emit("submit");
    dialog.close();
    assert.equal((await third).href, "https://next.example/");
    await assert.rejects(
      picker[method](new Request("https://pod.example/aborted", { signal: controller.signal })),
      (error) => error === reason,
    );
    assert.equal(shown, 2);
  });

  test(`${kind} picker rechecks cancellation when its lock is granted`, async () => {
    const picker = kind === "issuer" ? new IdpPicker() : new WebIdPicker();
    const method = kind === "issuer" ? "getIssuer" : "getWebId";
    picker.connectedCallback();
    const controller = new AbortController();
    const reason = new Error("cancelled at lock grant");
    const request = new Request("https://pod.example/private", { signal: controller.signal });
    vi.stubGlobal("navigator", {
      locks: {
        request: async (_name, options, callback) => {
          assert.equal(options.signal, request.signal);
          controller.abort(reason);
          return await callback();
        },
      },
    });
    const show = vi.spyOn(picker.node("dialog"), "showModal");
    await assert.rejects(picker[method](request), (error) => error === reason);
    assert.equal(show.mock.calls.length, 0);
  });
}

test("WebID picker selects username templates, confirms, cancels and aborts", async () => {
  const picker = new WebIdPicker();
  picker.connectedCallback();
  assert.equal(picker.node("datalist").children[0].cloned, picker.options[0]);
  const input = picker.node("input");
  input.value = "https://example/YOUR_USERNAME/profile";
  await input.emit("change");
  assert.deepEqual(input.selection, [16, 29, "forward"]);
  input.value = "https://example/alice/profile";
  await input.emit("change");
  const pending = picker.getWebId(new Request("https://pod.example/private"));
  input.value = "https://example/alice#me";
  await picker.node("form").emit("submit");
  picker.node("dialog").close();
  assert.equal((await pending).href, input.value);
  const cancelled = picker.getWebId(new Request("https://pod.example/private"));
  const rejected = assert.rejects(cancelled, { name: "WebIdRequestCancelledError" });
  await picker.node("#cancel").emit("click");
  await rejected;
  const controller = new AbortController();
  const aborted = picker.getWebId(
    new Request("https://pod.example/private", { signal: controller.signal }),
  );
  const reason = new Error("navigation");
  const abortedCheck = assert.rejects(aborted, (error) => error === reason);
  controller.abort(reason);
  await abortedCheck;
});

test("issuer picker confirms suggestions and handles cancellation and abort", async () => {
  const picker = new IdpPicker();
  picker.connectedCallback();
  assert.equal(picker.node("#webid").hidden, true);
  picker.suggest(new URL("https://issuer.example/"));
  const pending = picker.getIssuer(new Request("https://pod.example/private"));
  assert.equal(picker.node("input").value, "https://issuer.example/");
  await picker.node("form").emit("submit");
  picker.node("dialog").close();
  assert.equal((await pending).href, "https://issuer.example/");
  const cancelled = picker.getIssuer(new Request("https://pod.example/private"));
  const rejected = assert.rejects(cancelled, { name: "IssuerRequestCancelledError" });
  await picker.node("#cancel").emit("click");
  await rejected;
  const controller = new AbortController();
  const aborted = picker.getIssuer(
    new Request("https://pod.example/private", { signal: controller.signal }),
  );
  const rejectedAbort = assert.rejects(aborted, /navigation/);
  controller.abort(new Error("navigation"));
  await picker.node("#webid").emit("click");
  await rejectedAbort;
});

test("issuer picker ignores WebID actions outside an active operation", async () => {
  const picker = new IdpPicker();
  const getWebId = vi.fn();
  picker.webIdPicker = { getWebId };
  picker.connectedCallback();
  const focus = vi.spyOn(picker.node("input"), "focus");
  await picker.node("#webid").emit("click");
  const pending = picker.getIssuer(new Request("https://pod.example/private"));
  const rejected = assert.rejects(pending, { name: "IssuerRequestCancelledError" });
  picker.node("dialog").close();
  await rejected;
  await picker.node("#webid").emit("click");
  assert.equal(getWebId.mock.calls.length, 0);
  assert.equal(focus.mock.calls.length, 0);
  assert.equal(picker.node("#webid").disabled, false);
});

test("issuer picker reads a slotted WebID and restores controls after profile errors", async () => {
  const picker = new IdpPicker();
  picker.webIdPicker = { getWebId: async () => new URL("https://alice.example/#me") };
  picker.connectedCallback();
  assert.equal(picker.node("#webid").hidden, false);
  const pending = picker.getIssuer(new Request("https://pod.example/private"));
  picker.http = {
    fetch: async () =>
      new Response(
        "<https://alice.example/#me> <http://www.w3.org/ns/solid/terms#oidcIssuer> <https://issuer.example/> .",
      ),
  };
  await picker.node("#webid").emit("click");
  assert.equal(picker.node("input").value, "https://issuer.example/");
  picker.http = { fetch: async () => new Response("") };
  await picker.node("#webid").emit("click");
  assert.match(picker.node("#lookup-error").textContent, /enter.*issuer/i);
  assert.match(picker.template.innerHTML, /id="lookup-error" role="alert"/);
  assert.equal(picker.node("dialog").open, true);
  picker.webIdPicker.getWebId = async (request) => {
    throw new WebIdRequestCancelledError(request);
  };
  await picker.node("#webid").emit("click");
  assert.equal(picker.node("#lookup-error").textContent, "");
  assert.equal(picker.node("#webid").disabled, false);
  assert.equal(picker.node("input").focused, true);
  await picker.node("form").emit("submit");
  picker.node("dialog").close();
  assert.equal((await pending).href, "https://issuer.example/");
});

test("issuer picker discards a fully read profile when the request aborts before it applies", async () => {
  const picker = new IdpPicker();
  picker.webIdPicker = { getWebId: async () => new URL("https://alice.example/#me") };
  picker.connectedCallback();
  const controller = new AbortController();
  const pending = picker.getIssuer(
    new Request("https://pod.example/private", { signal: controller.signal }),
  );
  const rejected = assert.rejects(pending, /navigation/);
  const input = picker.node("input");
  input.value = "https://typed.example/";
  const focus = vi.spyOn(input, "focus");
  picker.http = {
    fetch: async () => {
      const response = new Response(
        "<https://alice.example/#me> <http://www.w3.org/ns/solid/terms#oidcIssuer> <https://issuer.example/> .",
      );
      const body = response.body;
      // The body is delivered and parsed in full; the abort lands as the reader is released, i.e.
      // after every in-read cancellation check, so only the picker's own post-lookup check sees it.
      Object.defineProperty(response, "body", {
        value: {
          getReader: () => {
            const reader = body.getReader();
            return {
              read: () => reader.read(),
              cancel: (reason) => reader.cancel(reason),
              releaseLock: () => {
                reader.releaseLock();
                controller.abort(new Error("navigation"));
              },
            };
          },
        },
      });
      return response;
    },
  };
  await picker.node("#webid").emit("click");
  await rejected;
  assert.equal(input.value, "https://typed.example/", "the late issuer is not applied");
  assert.equal(focus.mock.calls.length, 0);
});

for (const end of ["cancel", "abort", "confirm"]) {
  for (const stage of ["webid", "profile", "profile-body", "profile-error"]) {
    test(`issuer picker ignores stale ${stage} completion after ${end}`, async () => {
      vi.stubGlobal("navigator", { locks: browserLocks });
      const picker = new IdpPicker();
      const oldWebId = Promise.withResolvers();
      const oldProfile = Promise.withResolvers();
      const profileStarted = Promise.withResolvers();
      const nextWebId = Promise.withResolvers();
      const childRequests = [];
      picker.webIdPicker = {
        getWebId: (request) => {
          childRequests.push(request);
          return childRequests.length === 1 ? oldWebId.promise : nextWebId.promise;
        },
      };
      const profiles = [];
      picker.http = {
        fetch: async (url, init) => {
          profiles.push({ url: url.href, signal: init.signal });
          if (profiles.length === 1 && stage === "profile-body") {
            // The profile response arrives in time; only its body completes after the request ends.
            const pull = async (body) => {
              profileStarted.resolve();
              body.enqueue(new TextEncoder().encode(await oldProfile.promise));
              body.close();
            };
            return new Response(new ReadableStream({ pull }, { highWaterMark: 0 }));
          }
          if (profiles.length === 1 && stage !== "webid") {
            profileStarted.resolve();
            return await oldProfile.promise;
          }
          return new Response(
            "<https://next.example/#me> <http://www.w3.org/ns/solid/terms#oidcIssuer> <https://next-issuer.example/> .",
          );
        },
      };
      picker.connectedCallback();
      const input = picker.node("input");
      const button = picker.node("#webid");
      const focus = vi.spyOn(input, "focus");
      const dialog = picker.node("dialog");
      const opened = [Promise.withResolvers(), Promise.withResolvers()];
      let shown = 0;
      vi.spyOn(dialog, "showModal").mockImplementation(() => {
        dialog.open = true;
        opened[shown++].resolve();
      });
      const controller = new AbortController();
      const first = picker.getIssuer(
        new Request("https://pod.example/first", { signal: controller.signal }),
      );
      const firstResult =
        end === "confirm"
          ? first
          : assert.rejects(first, {
              name: end === "cancel" ? "IssuerRequestCancelledError" : "AbortError",
            });
      await opened[0].promise;
      const staleLookup = button.emit("click");
      if (stage !== "webid") {
        oldWebId.resolve(new URL("https://old.example/#me"));
        await profileStarted.promise;
      }
      const second = picker.getIssuer(new Request("https://pod.example/second"));
      if (end === "abort") controller.abort();
      else {
        if (end === "confirm") {
          input.value = "https://confirmed.example/";
          await picker.node("form").emit("submit");
        }
        dialog.close();
      }
      await firstResult;
      await opened[1].promise;
      assert.equal(childRequests[0].signal.aborted, true, "the completed lookup is cancelled");
      if (stage !== "webid") {
        assert.equal(profiles[0].signal.aborted, true, "profile retrieval uses the same context");
      }
      assert.equal(button.disabled, false, "the next dialog can start its own lookup");
      input.value = "https://chosen.example/";
      const currentLookup = button.emit("click");
      assert.equal(childRequests[1].url, "https://pod.example/second");
      assert.equal(childRequests[1].signal.aborted, false);
      assert.equal(button.disabled, true);
      if (stage === "webid") oldWebId.resolve(new URL("https://old.example/#me"));
      else if (stage === "profile-error") oldProfile.reject(new Error("late profile failure"));
      else if (stage === "profile-body") {
        oldProfile.resolve(
          "<https://old.example/#me> <http://www.w3.org/ns/solid/terms#oidcIssuer> <https://old-issuer.example/> .",
        );
      } else {
        oldProfile.resolve(
          new Response(
            "<https://old.example/#me> <http://www.w3.org/ns/solid/terms#oidcIssuer> <https://old-issuer.example/> .",
          ),
        );
      }
      await staleLookup;
      assert.equal(input.value, "https://chosen.example/", "stale lookup cannot select an issuer");
      assert.equal(button.disabled, true, "stale cleanup cannot enable the current lookup");
      assert.equal(focus.mock.calls.length, 0, "stale cleanup cannot focus the current dialog");
      assert.equal(profiles.length, stage === "webid" ? 0 : 1);
      nextWebId.resolve(new URL("https://next.example/#me"));
      await currentLookup;
      assert.equal(input.value, "https://next-issuer.example/");
      assert.equal(button.disabled, false);
      assert.equal(focus.mock.calls.length, 1);
      assert.equal(profiles.at(-1).signal.aborted, false);
      await picker.node("form").emit("submit");
      dialog.close();
      assert.equal((await second).href, "https://next-issuer.example/");
      assert.equal(childRequests[1].signal.aborted, true);
      assert.equal(profiles.at(-1).signal.aborted, true);
    });
  }
}

function flow() {
  const element = new AuthorizationCodeFlow();
  element.connectedCallback();
  const popup = { closed: false, close: vi.fn(), focus: vi.fn() };
  vi.stubGlobal(
    "open",
    vi.fn(() => popup),
  );
  return { element, popup };
}
const authorization = new URL(
  "https://issuer.example/authorize?redirect_uri=https://app.example/callback",
);

test("a flow that has never connected cannot open an orphan popup", async () => {
  vi.useFakeTimers();
  const element = new AuthorizationCodeFlow();
  const open = vi.fn(() => ({ close: vi.fn() }));
  vi.stubGlobal("open", open);
  await assert.rejects(element.getCode(authorization, new AbortController().signal), /connected/);
  assert.equal(open.mock.calls.length, 0);
  assert.equal(vi.getTimerCount(), 0);
});

for (const step of ["open", "retry", "dialog", "blocked dialog"]) {
  test(`popup setup failure at ${step} releases listeners and timers`, async () => {
    vi.useFakeTimers();
    const { element, popup } = flow();
    const failure = new Error("popup unavailable");
    const fail = () => {
      throw failure;
    };
    if (step === "retry" || step === "blocked dialog") globalThis.open.mockReturnValueOnce(null);
    if (step === "open" || step === "retry") globalThis.open.mockImplementationOnce(fail);
    else {
      const part = step === "dialog" ? "switch" : "new";
      vi.spyOn(element.node(`dialog[part *= '${part}']`), "showModal").mockImplementationOnce(fail);
    }
    const controller = new AbortController();
    const remove = vi.spyOn(controller.signal, "removeEventListener");
    const result = element.getCode(authorization, controller.signal);
    if (step === "retry") {
      await element
        .node("form")
        .emit("submit", { preventDefault() {}, submitter: { value: "open" } });
    }
    await assert.rejects(result, (error) => error === failure);
    assert.equal(element.view.listeners.get("message").length, 0);
    assert.equal(remove.mock.calls[0][0], "abort");
    assert.equal(vi.getTimerCount(), 0);
    if (step === "dialog") assert.equal(popup.close.mock.calls.length, 1);
    const next = element.getCode(authorization, controller.signal);
    controller.abort();
    await assert.rejects(next, { name: "AbortError" });
  });
}

test("authorization popup validates messages and disposes the completed popup", async () => {
  const { element, popup } = flow();
  const pending = element.getCode(authorization, new AbortController().signal);
  const send = (data, source = popup, origin = "https://app.example") =>
    element.view.emit("message", { data, source, origin });
  for (const [data, source, origin] of [
    ["https://app.example/callback", null],
    ["https://app.example/callback", {}],
    ["https://app.example/callback", popup, "https://evil.example"],
    [42],
    ["x".repeat(8193)],
    ["invalid"],
    ["https://evil.example/callback"],
  ])
    await send(data, source, origin);
  await send("https://app.example/callback?code=c&state=s");
  const result = await pending;
  assert.equal(result.value, "https://app.example/callback?code=c&state=s");
  assert.equal(popup.close.mock.calls.length, 1, "the popup closes before getCode resolves");
  result[Symbol.dispose]();
  result[Symbol.dispose]();
  assert.equal(popup.close.mock.calls.length, 1, "disposal has no remaining popup work");
  element.cleanup();
  assert.equal(popup.close.mock.calls.length, 2);
  await assert.rejects(
    element.getCode(new URL("https://issuer.example/a"), new AbortController().signal),
    /redirect_uri/,
  );
});

for (const disposal of ["immediate", "delayed"]) {
  test(`${disposal} disposal of a completed flow leaves the queued authorization popup open`, async () => {
    vi.stubGlobal("navigator", { locks: browserLocks });
    const { element, popup } = flow();
    popup.close.mockImplementation(() => {
      popup.closed = true;
    });
    const nextPopup = {
      closed: false,
      close: vi.fn(() => {
        nextPopup.closed = true;
      }),
    };
    const opened = Promise.withResolvers();
    const nextOpened = Promise.withResolvers();
    let closedBeforeNextOpen;
    globalThis.open
      .mockImplementationOnce(() => {
        opened.resolve();
        return popup;
      })
      .mockImplementationOnce(() => {
        closedBeforeNextOpen = popup.closed;
        nextOpened.resolve();
        return nextPopup;
      });
    const first = element.getCode(authorization, new AbortController().signal).then((result) => {
      if (disposal === "immediate") result[Symbol.dispose]();
      return result;
    });
    await opened.promise;
    const controller = new AbortController();
    const next = element.getCode(authorization, controller.signal);
    try {
      await element.view.emit("message", {
        source: popup,
        origin: "https://app.example",
        data: "https://app.example/callback?code=first",
      });
      await nextOpened.promise;
      const result = await first;
      assert.equal(result.value, "https://app.example/callback?code=first");
      result[Symbol.dispose]();
      assert.equal(nextPopup.closed, false, "the first result cannot close the next popup");
      assert.equal(closedBeforeNextOpen, true, "the completed popup closes before lock release");
      assert.equal(popup.close.mock.calls.length, 1);
      assert.equal(nextPopup.close.mock.calls.length, 0);
      await element.view.emit("message", {
        source: nextPopup,
        origin: "https://app.example",
        data: "https://app.example/callback?code=second",
      });
      const nextResult = await next;
      assert.equal(nextResult.value, "https://app.example/callback?code=second");
      assert.equal(nextPopup.close.mock.calls.length, 1);
      nextResult[Symbol.dispose]();
      assert.equal(nextPopup.close.mock.calls.length, 1);
    } finally {
      controller.abort();
      await next.catch(() => {});
    }
  });
}

test("popup blocking, open/focus buttons, cancellation and user closure release the flow", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const { element, popup } = flow();
  globalThis.open.mockReturnValueOnce(null);
  const pending = element.getCode(authorization, new AbortController().signal);
  assert.equal(element.node("dialog[part *= 'new']").open, true);
  await vi.advanceTimersByTimeAsync(500);
  const submit = (value) =>
    element.node("form").emit("submit", { preventDefault() {}, submitter: { value } });
  await submit("open");
  await submit("focus");
  assert.equal(popup.focus.mock.calls.length, 1);
  await submit("other");
  const rejected = assert.rejects(pending, { name: "CodeRequestCancelledError" });
  await submit("cancel");
  await rejected;
  const second = element.getCode(authorization, new AbortController().signal);
  const closed = assert.rejects(second, { name: "CodeRequestCancelledError" });
  popup.closed = true;
  await vi.advanceTimersByTimeAsync(500);
  await closed;
  const controller = new AbortController();
  popup.closed = false;
  const third = element.getCode(authorization, controller.signal);
  const aborted = assert.rejects(third, /navigation/);
  controller.abort(new Error("navigation"));
  await aborted;
});

test("element registration preserves all three public tag names", async () => {
  const define = vi.fn();
  vi.stubGlobal("customElements", { define });
  await import("../src/registerElements.js");
  assert.deepEqual(define.mock.calls, [
    ["authorization-code-flow", AuthorizationCodeFlow],
    ["idp-picker", IdpPicker],
    ["webid-picker", WebIdPicker],
  ]);
});
