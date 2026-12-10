// AUTHORED-BY Claude Opus 5.5
//
// The account avatar is a profile-supplied URL fetched as soon as the menu renders (sst-s4oq):
// only an absolute HTTPS URL without credentials on a non-loopback host is used, and the image
// (including Radix's load probe) never sends a referrer.
import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountMenu } from "../src/components/account-menu.js";
import { Avatar, AvatarImage } from "../src/components/primitives.js";
import { safeAvatarUrl } from "../src/lib/avatar-url.js";

/** Records every probe image Radix creates and reports it loaded at once. */
const probes: Array<{ src: string; referrerPolicy: string }> = [];
class LoadedImage extends EventTarget {
  complete = true;
  naturalWidth = 1;
  referrerPolicy = "";
  crossOrigin: string | null = null;
  set src(value: string) {
    probes.push({ src: value, referrerPolicy: this.referrerPolicy });
  }
}

beforeEach(() => {
  probes.length = 0;
  vi.stubGlobal("Image", LoadedImage);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("safeAvatarUrl", () => {
  it.each([
    ["https://img.example/a.png", "https://img.example/a.png"],
    ["https://IMG.example:8443/a b.png?x=1", "https://img.example:8443/a%20b.png?x=1"],
    ["https://localhost.example/a.png", "https://localhost.example/a.png"],
    ["https://128.0.0.1/a.png", "https://128.0.0.1/a.png"],
    ["https://[2001:db8::1]/a.png", "https://[2001:db8::1]/a.png"],
    ["https://[::ffff:8.8.8.8]/a.png", "https://[::ffff:808:808]/a.png"],
  ])("accepts %s", (input, expected) => {
    expect(safeAvatarUrl(input)).toBe(expected);
  });

  it.each([
    [undefined],
    [null],
    [""],
    ["/relative/a.png"],
    ["not a url"],
    ["http://img.example/a.png"],
    ["http://localhost:3000/a.png"],
    ["http://127.0.0.1/a.png"],
    ["data:image/png;base64,AAAA"],
    ["javascript:alert(1)"],
    ["blob:https://img.example/uuid"],
    ["ftp://img.example/a.png"],
    ["https://user:pass@img.example/a.png"],
    ["https://user@img.example/a.png"],
    ["https://localhost/a.png"],
    ["https://LOCALHOST./a.png"],
    ["https://pod.localhost/a.png"],
    ["https://127.0.0.1/a.png"],
    ["https://127.255.0.9:8443/a.png"],
    ["https://2130706433/a.png"],
    ["https://0x7f.1/a.png"],
    ["https://0.0.0.0/a.png"],
    ["https://[::1]/a.png"],
    ["https://[0:0:0:0:0:0:0:1]/a.png"],
    ["https://[::]/a.png"],
    ["https://[::ffff:127.0.0.1]/a.png"],
    ["https://[::ffff:0.0.0.0]/a.png"],
  ])("refuses %s", (input) => {
    expect(safeAvatarUrl(input)).toBeUndefined();
  });
});

describe("AccountMenu avatar", () => {
  it("renders a safe avatar without a referrer, probe included", () => {
    render(
      <AccountMenu displayName="Ada" onSignOut={() => {}} avatarUrl="https://img.example/a.png" />,
    );
    const img = screen.getByRole("presentation", { hidden: true }) as HTMLImageElement;
    expect(img.getAttribute("src")).toBe("https://img.example/a.png");
    expect(img.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(probes).toEqual([{ src: "https://img.example/a.png", referrerPolicy: "no-referrer" }]);
  });

  it.each([
    "http://img.example/a.png",
    "http://localhost:3000/a.png",
    "https://localhost/a.png",
    "https://[::1]/a.png",
    "https://user:pass@img.example/a.png",
    "javascript:alert(1)",
  ])("never fetches %s and shows the initials", (avatarUrl) => {
    const { container } = render(
      <AccountMenu displayName="Ada Lovelace" onSignOut={() => {}} avatarUrl={avatarUrl} />,
    );
    expect(container.querySelector("img")).toBeNull();
    expect(probes).toEqual([]);
    expect(screen.getByText("AL")).toBeInTheDocument();
  });
});

describe("AvatarImage", () => {
  it("defaults to no-referrer", () => {
    const { container } = render(
      <Avatar>
        <AvatarImage src="https://img.example/a.png" alt="" />
      </Avatar>,
    );
    expect(container.querySelector("img")?.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(probes[0]?.referrerPolicy).toBe("no-referrer");
  });

  it("lets a caller choose another policy explicitly", () => {
    const { container } = render(
      <Avatar>
        <AvatarImage src="https://img.example/a.png" alt="" referrerPolicy="origin" />
      </Avatar>,
    );
    expect(container.querySelector("img")?.getAttribute("referrerpolicy")).toBe("origin");
  });
});
