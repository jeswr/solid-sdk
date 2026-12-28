// AUTHORED-BY Claude Opus 5.6
// An empty Health in a demo pod, mounted, and the few things a person does with it.
import { expect, vi } from "vitest";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, h, mount } from "./drive-ui-dom";
import { withoutHealthSample } from "./health-no-sample";

type Fetch = typeof globalThis.fetch;
/** `through` sees what the pages ask of the pod, and may answer instead. */
export async function healthUi(root: string, through?: (pod: Fetch) => Fetch) {
  vi.stubGlobal("matchMedia", window.matchMedia);
  const owner = `${root}profile#me`;
  const pod = createDemoPod({ root });
  const store = await withoutHealthSample(pod.fetch, root, owner);
  const session: PodSession = {
    mode: "demo",
    webId: owner,
    displayName: "Alice",
    storageUrl: root,
    fetch: through?.(pod.fetch) ?? pod.fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  const { HealthProvider } = await import("../src/apps/health/state/health-context");
  const show = (child: ReturnType<typeof h>) =>
    mount(h(HealthProvider, { session, children: child }));
  return { pod, store, session, owner, show };
}
export const eventually = (assert: () => unknown) =>
  vi.waitFor(
    async () => {
      await act(async () => {});
      await assert();
    },
    { timeout: 10_000 },
  );
export const says = (host: HTMLElement, text: string) =>
  eventually(() => expect(host.textContent).toContain(text));
/** A button or link by the name it has for a screen reader. */
export function control(name: string, base: ParentNode = document) {
  const found = [...base.querySelectorAll<HTMLElement>("button, a")].find(
    (element) => (element.getAttribute("aria-label") ?? element.textContent?.trim()) === name,
  );
  if (!found) throw new Error(`Missing control: ${name}`);
  return found;
}
/** The field with this label. */
export function field<T extends HTMLElement = HTMLInputElement>(
  name: string,
  base: ParentNode = document,
): T {
  const label = [...base.querySelectorAll("label")].find(
    (element) => element.textContent?.trim() === name,
  );
  const found = label && document.getElementById(label.htmlFor);
  if (!found) throw new Error(`Missing field: ${name}`);
  return found as T;
}
export const fill = (element: HTMLElement, value: string) =>
  act(async () => {
    const prototype = Object.getPrototypeOf(element);
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
  });
