// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.5
// sst-cfb6: a 403 on a document offers Request access only with the accessRequests capability.
import { CapabilityProvider } from "@jeswr/suite-ui/sync";
import { createElement, type ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  render,
  screen,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import type { PodSession } from "../src/lib/session/pod-session";
import { accessRequestProps } from "../src/shell/share";
import { WacSharingAdapter } from "../src/shell/share/wac-adapter";

const failure = vi.hoisted(() => ({ error: null as unknown }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/docs/d/test",
}));
vi.mock("@/components/interim-shell/suite-frame", () => ({
  SuiteFrame: ({ children }: { children: ReactNode }) => createElement("div", null, children),
}));
vi.mock("../src/apps/docs/hooks/use-document", () => ({
  useDocument: () => ({ runtime: null, error: failure.error, recover: vi.fn() }),
}));

import { DocumentEditor } from "../src/apps/docs/components/document-editor";

afterEach(cleanup);
const resource = "https://owner.example/docs/plan/";
const session = {
  mode: "solid",
  webId: "https://me.example/profile#me",
  displayName: "Me",
  storageUrl: "https://me.example/",
  fetch: vi.fn(),
  publicFetch: vi.fn(),
  subscribe: () => () => {},
} as unknown as PodSession;
const forbidden = () => Object.assign(new Error("Forbidden"), { status: 403 });

function show(capabilities: Record<string, boolean>, error: unknown = forbidden()) {
  failure.error = error;
  render(
    <CapabilityProvider capabilities={capabilities}>
      <DocumentEditor session={session} resource={resource} />
    </CapabilityProvider>,
  );
}

it("keeps the 403 view unchanged while access requests are off", () => {
  show({});
  expect(screen.getByText("You don't have access to this")).toBeTruthy();
  expect(screen.queryByRole("form", { name: "Request access" })).toBeNull();
});

it("offers the request form on a 403 with the accessRequests capability", () => {
  show({ accessRequests: true });
  expect(screen.getByRole("form", { name: "Request access" })).toBeTruthy();
});

it("never offers it for other failures", () => {
  show({ accessRequests: true }, Object.assign(new Error("Gone"), { status: 404 }));
  expect(screen.queryByRole("form", { name: "Request access" })).toBeNull();
});

it("builds request props with the session's credential-free fetch and the capability", async () => {
  const off = accessRequestProps(session, resource, {});
  expect(off).toMatchObject({ url: resource, caps: { accessRequests: false } });
  expect(off.adapter).toBeInstanceOf(WacSharingAdapter);
  expect(accessRequestProps(session, resource, { accessRequests: true }).caps).toEqual({
    accessRequests: true,
    grantPurpose: false,
    managerRole: false,
  });
});
