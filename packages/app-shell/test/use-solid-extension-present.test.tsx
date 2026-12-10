// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate
// AUTHORED-BY Claude Opus 5.5
//
// Unit tests for useSolidExtensionPresent — the presence signal that lets an app hide its own
// <AccountMenu/> when the @jeswr Solid browser extension is installed. Covers the three announce
// channels the extension's inject uses: the sticky <html> marker, the `window.solid` object, and
// the reactive `solid-extension:ready` event.
import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useSolidExtensionPresent } from "../src/hooks/use-solid-extension-present.js";

function Probe() {
  const present = useSolidExtensionPresent();
  return <div data-testid="present">{present ? "yes" : "no"}</div>;
}

afterEach(() => {
  document.documentElement.removeAttribute("data-solid-extension");
  delete (window as unknown as { solid?: unknown }).solid;
});

describe("useSolidExtensionPresent", () => {
  it("is FALSE with no extension signal (app renders its own AccountMenu)", () => {
    render(<Probe />);
    expect(screen.getByTestId("present")).toHaveTextContent("no");
  });

  it("is TRUE synchronously when the sticky <html data-solid-extension> marker is set", () => {
    document.documentElement.setAttribute("data-solid-extension", "1");
    render(<Probe />);
    // Synchronous on first render → no flash of the app's own menu.
    expect(screen.getByTestId("present")).toHaveTextContent("yes");
  });

  it("is TRUE when window.solid is the extension's API stub (belt-and-braces signal)", () => {
    // The inject's permanent stub: login, requestAccess and disconnect, non-configurable.
    const stub = {
      login: async () => {},
      requestAccess: async () => {},
      disconnect: async () => {},
    };
    (window as unknown as { solid: unknown }).solid = stub;
    render(<Probe />);
    expect(screen.getByTestId("present")).toHaveTextContent("yes");
  });

  describe("does not mistake other window.solid values for the extension (sst-b67j)", () => {
    const cleanups: Array<() => void> = [];
    afterEach(() => {
      for (const cleanup of cleanups.splice(0)) cleanup();
    });
    function mount(html: string) {
      const host = document.createElement("div");
      host.innerHTML = html;
      document.body.append(host);
      cleanups.push(() => host.remove());
    }

    it.each([
      ['<div id="solid"></div>'],
      ['<form name="solid"></form>'],
      ['<img name="solid" alt="">'],
      ['<iframe name="solid"></iframe>'],
    ])("an element exposed on window by named access: %s", (html) => {
      mount(html);
      render(<Probe />);
      expect(screen.getByTestId("present")).toHaveTextContent("no");
    });

    it("an element assigned directly to window.solid", () => {
      (window as unknown as { solid: unknown }).solid = Object.assign(
        document.createElement("div"),
        { login: () => {} },
      );
      render(<Probe />);
      expect(screen.getByTestId("present")).toHaveTextContent("no");
    });

    it.each([
      ["undefined", undefined],
      ["null", null],
      ["a string", "solid"],
      ["a function", () => {}],
      ["an object without login", { webId: null }],
      ["an object whose login is not callable", { login: "yes" }],
    ])("%s", (_label, value) => {
      (window as unknown as { solid: unknown }).solid = value;
      render(<Probe />);
      expect(screen.getByTestId("present")).toHaveTextContent("no");
    });

    it("an accessor property, even one returning the API shape", () => {
      Object.defineProperty(window, "solid", {
        configurable: true,
        get: () => ({ login: () => {} }),
      });
      render(<Probe />);
      expect(screen.getByTestId("present")).toHaveTextContent("no");
    });

    it("an object whose login getter throws", () => {
      (window as unknown as { solid: unknown }).solid = {
        get login() {
          throw new Error("boom");
        },
      };
      render(<Probe />);
      expect(screen.getByTestId("present")).toHaveTextContent("no");
    });

    it("an inherited property rather than an own one", () => {
      const proto = Object.getPrototypeOf(window) as { solid?: unknown };
      proto.solid = { login: () => {} };
      cleanups.push(() => delete proto.solid);
      render(<Probe />);
      expect(screen.getByTestId("present")).toHaveTextContent("no");
    });

    it("still honours the sticky marker when a named element also exists", () => {
      mount('<div id="solid"></div>');
      document.documentElement.setAttribute("data-solid-extension", "1");
      render(<Probe />);
      expect(screen.getByTestId("present")).toHaveTextContent("yes");
    });
  });

  it("flips to TRUE reactively when the extension announces after mount (marker + event)", () => {
    render(<Probe />);
    expect(screen.getByTestId("present")).toHaveTextContent("no");
    act(() => {
      // Simulate a late inject: set the marker (observed via MutationObserver) + fire the event.
      document.documentElement.setAttribute("data-solid-extension", "1");
      window.dispatchEvent(new window.CustomEvent("solid-extension:ready"));
    });
    expect(screen.getByTestId("present")).toHaveTextContent("yes");
  });
});
