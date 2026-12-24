// AUTHORED-BY Claude Opus 5.6
import type { ComponentProps } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { click, h, mount } from "./drive-ui-dom";

const { client } = vi.hoisted(() => ({ client: { binaryFetch: vi.fn() } }));
vi.mock("next/link", () => ({ default: (props: ComponentProps<"a">) => h("a", props) }));
vi.mock("../src/apps/mail/state/mail-context", () => ({
  useMail: () => ({ client, session: { storageUrl: "https://pod.example/" } }),
}));

import { MailAttachment } from "../src/apps/mail/components/attachment";

afterEach(() => vi.restoreAllMocks());

it.each([
  ["invoice.html", "text/html"],
  ["diagram.svg", "image/svg+xml"],
  ["photo.png", "image/png"],
])("offers %s as a file to save, never as a page", async (name, contentType) => {
  const published = new Map<string, Blob>();
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
    const url = `blob:${published.size}`;
    published.set(url, blob as Blob);
    return url;
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  client.binaryFetch.mockResolvedValue(
    new Response("bytes", { headers: { "content-type": contentType } }),
  );
  const attachment = {
    url: `https://pod.example/mail/${name}`,
    name,
    contentType,
    size: 5,
  } as Parameters<typeof MailAttachment>[0]["attachment"];
  const view = await mount(h(MailAttachment, { attachment }));
  await click(view.host.querySelector("button") as HTMLButtonElement);
  await vi.waitFor(() => {
    const links = [...document.querySelectorAll<HTMLAnchorElement>("a[download]")];
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link.download).toBe(name);
      expect(published.get(link.getAttribute("href") ?? "")?.type).toBe(
        contentType === "image/png" ? contentType : "application/octet-stream",
      );
    }
  });
  for (const blob of published.values()) expect(blob.type).not.toMatch(/html|svg/);
  await view.unmount();
});
