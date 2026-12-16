// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY Claude Opus 5.5
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const calls: string[] = [];
const sharing = vi.hoisted(() => ({
  listRoleAssignments: vi.fn(),
  assignRole: vi.fn(),
  revokeAccess: vi.fn(),
  revokeCopiedAccess: vi.fn(),
  lowerCopiedAccess: vi.fn(),
  extendCopiedAccess: vi.fn(),
  holdsAccess: vi.fn(),
}));
vi.mock("@/lib/sharing", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/sharing")>()),
  ...sharing,
}));
vi.mock("@/components/person", () => ({
  PersonAvatar: () => null,
  PersonName: ({ webId }: { webId: string }) => <span>{webId}</span>,
}));
vi.mock("@jeswr/suite-ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@jeswr/suite-ui")>()),
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { toast } from "@jeswr/suite-ui";
import { ShareDialog } from "@/components/share-dialog";
import { PartialSharingError } from "@/lib/sharing";

const OWNER = "https://pod.example/alice/profile/card#me";
const BOB = "https://pod.example/bob/profile/card#me";
const TRACKER = "https://pod.example/alice/issues/";
const CONFIG = "https://pod.example/alice/issues/config.ttl";
const ISSUE = "https://pod.example/alice/issues/1.ttl";

afterEach(() => {
  cleanup();
  calls.length = 0;
  for (const fn of Object.values(sharing)) fn.mockReset();
  vi.mocked(toast.error).mockReset();
});

function setup(role: "editor" | "admin" = "editor") {
  sharing.listRoleAssignments.mockResolvedValue([{ subject: BOB, kind: "agent", role }]);
  sharing.holdsAccess.mockResolvedValue(true);
  sharing.revokeCopiedAccess.mockImplementation(async () => void calls.push("copies"));
  sharing.revokeAccess.mockImplementation(async (url: string) => void calls.push(`revoke:${url}`));
  sharing.lowerCopiedAccess.mockImplementation(async () => void calls.push("lower-copies"));
  sharing.assignRole.mockImplementation(async (url: string) => void calls.push(`assign:${url}`));
  sharing.extendCopiedAccess.mockImplementation(async () => void calls.push("extend-copies"));
  render(
    <ShareDialog
      open
      onOpenChange={() => {}}
      resourceUrl={TRACKER}
      extraResourceUrls={[CONFIG]}
      memberUrls={[ISSUE]}
      ownerWebId={OWNER}
    />,
  );
}

describe("ShareDialog", () => {
  it("revokes the copies first and the tracker last", async () => {
    setup();
    const button = await screen.findByRole("button", { name: /remove/i });
    fireEvent.click(button);
    await waitFor(() => expect(calls).toContain(`revoke:${TRACKER}`));
    expect(calls).toEqual(["copies", `revoke:${CONFIG}`, `revoke:${TRACKER}`]);
  });

  it("keeps the tracker grant and refreshes when copy revocation fails part-way", async () => {
    setup();
    const partial = new PartialSharingError([ISSUE], "removed");
    sharing.revokeCopiedAccess.mockRejectedValue(partial);
    fireEvent.click(await screen.findByRole("button", { name: /remove/i }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(partial.message));
    expect(sharing.revokeAccess).not.toHaveBeenCalled();
    await waitFor(() => expect(sharing.listRoleAssignments).toHaveBeenCalledTimes(2));
  });

  it("lowers the copies before the tracker when the role is lowered", async () => {
    setup("admin");
    await screen.findByText(BOB);
    fireEvent.change(screen.getByPlaceholderText(/webid|https/i), { target: { value: BOB } });
    fireEvent.click(screen.getByRole("button", { name: /^(share|grant|add)/i }));
    await waitFor(() => expect(calls).toContain(`assign:${CONFIG}`));
    expect(calls[0]).toBe("lower-copies");
    expect(sharing.lowerCopiedAccess).toHaveBeenCalledWith([ISSUE], OWNER, BOB, "editor");
  });

  it("extends a share to every current member with its own ACL, read at share time (int10 625 I-8)", async () => {
    sharing.listRoleAssignments.mockResolvedValue([]);
    sharing.holdsAccess.mockResolvedValue(false);
    sharing.assignRole.mockImplementation(async (url: string) => void calls.push(`assign:${url}`));
    sharing.extendCopiedAccess.mockImplementation(async () => void calls.push("extend-copies"));
    sharing.revokeCopiedAccess.mockImplementation(async () => void calls.push("copies"));
    const Later = "https://pod.example/alice/issues/2.ttl";
    const members = vi.fn(async () => [ISSUE, Later]);
    render(
      <ShareDialog
        open
        onOpenChange={() => {}}
        resourceUrl={TRACKER}
        extraResourceUrls={[CONFIG]}
        memberUrls={members}
        ownerWebId={OWNER}
      />,
    );
    await screen.findByText(/Not shared with anyone yet/);
    expect(members).not.toHaveBeenCalled();
    fireEvent.change(screen.getByPlaceholderText(/webid|https/i), { target: { value: BOB } });
    fireEvent.click(screen.getByRole("button", { name: /^(share|grant|add)/i }));
    await waitFor(() => expect(calls).toContain("extend-copies"));
    expect(calls).toEqual([`assign:${TRACKER}`, `assign:${CONFIG}`, "extend-copies"]);
    expect(sharing.extendCopiedAccess).toHaveBeenCalledWith([ISSUE, Later], OWNER, BOB, "editor", {
      trackerUrl: TRACKER,
      newGrantee: true,
    });
  });

  it("tells the copies an existing collaborator's raise is not a new share", async () => {
    setup("editor");
    await screen.findByText(BOB);
    fireEvent.change(screen.getByPlaceholderText(/webid|https/i), { target: { value: BOB } });
    fireEvent.click(screen.getByRole("button", { name: /^(share|grant|add)/i }));
    await waitFor(() => expect(calls).toContain("extend-copies"));
    expect(sharing.extendCopiedAccess).toHaveBeenCalledWith([ISSUE], OWNER, BOB, "editor", {
      trackerUrl: TRACKER,
      newGrantee: false,
    });
  });

  it("derives a new grantee from the tracker's actual access, not the role list (sst-ea42)", async () => {
    // Bob holds modes that map to no role (or was added in another tab): not listed, not new.
    sharing.listRoleAssignments.mockResolvedValue([]);
    sharing.holdsAccess.mockResolvedValue(true);
    sharing.assignRole.mockImplementation(async (url: string) => void calls.push(`assign:${url}`));
    sharing.extendCopiedAccess.mockImplementation(async () => void calls.push("extend-copies"));
    render(
      <ShareDialog
        open
        onOpenChange={() => {}}
        resourceUrl={TRACKER}
        extraResourceUrls={[CONFIG]}
        memberUrls={[ISSUE]}
        ownerWebId={OWNER}
      />,
    );
    await screen.findByText(/Not shared with anyone yet/);
    fireEvent.change(screen.getByPlaceholderText(/webid|https/i), { target: { value: BOB } });
    fireEvent.click(screen.getByRole("button", { name: /^(share|grant|add)/i }));
    await waitFor(() => expect(calls).toContain("extend-copies"));
    expect(sharing.holdsAccess).toHaveBeenCalledWith(TRACKER, OWNER, BOB);
    expect(sharing.extendCopiedAccess).toHaveBeenCalledWith([ISSUE], OWNER, BOB, "editor", {
      trackerUrl: TRACKER,
      newGrantee: false,
    });
  });

  it("refreshes the list when the config grant fails after the tracker grant", async () => {
    setup();
    sharing.assignRole.mockImplementation(async (url: string) => {
      if (url === CONFIG) throw new Error("config failed");
    });
    await screen.findByText(BOB);
    fireEvent.change(screen.getByPlaceholderText(/webid|https/i), { target: { value: BOB } });
    fireEvent.click(screen.getByRole("button", { name: /^(share|grant|add)/i }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    await waitFor(() => expect(sharing.listRoleAssignments).toHaveBeenCalledTimes(2));
  });

  it("shows a generic message, never raw parser or network text (int10 625 I-7)", async () => {
    setup();
    sharing.revokeCopiedAccess.mockRejectedValue(new TypeError("Unsafe RDF IRI"));
    fireEvent.click(await screen.findByRole("button", { name: /remove/i }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Could not remove access."));
    sharing.assignRole.mockRejectedValue(new TypeError("Unsafe RDF IRI"));
    fireEvent.change(screen.getByPlaceholderText(/webid|https/i), { target: { value: BOB } });
    fireEvent.click(screen.getByRole("button", { name: /^(share|grant|add)/i }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Could not grant access."));
    cleanup();
    sharing.listRoleAssignments.mockRejectedValue(new TypeError("Unsafe RDF IRI"));
    render(<ShareDialog open onOpenChange={() => {}} resourceUrl={TRACKER} ownerWebId={OWNER} />);
    expect(await screen.findByText(/Could not read who this is shared with\./)).toBeTruthy();
  });
});
