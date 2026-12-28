// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { Dialog } from "radix-ui";
import { useEffect, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DropZoneOverlay } from "../src/components/drop-zone-overlay.js";
import { ConsentSheet, type ConsentSheetProps } from "../src/sharing/consent-sheet.js";
import { DurationChips } from "../src/sharing/duration-chips.js";
import {
  PeoplePicker,
  type SharingPerson,
  type SharingProfile,
  type UseSharingProfile,
  validatePersonEntry,
} from "../src/sharing/people-picker.js";
import { PermissionRow, type PermissionRowProps } from "../src/sharing/permission-row.js";
import { RoleSelect } from "../src/sharing/role-select.js";
import type { SharingState } from "../src/sharing/state.js";

afterEach(cleanup);
Element.prototype.scrollIntoView = vi.fn();
const contact = {
  webId: "https://bram.example/profile#me",
  displayName: "Bram Kerst",
  emails: ["bram@example.com"],
};
const useProfile = () => ({ displayName: "Bram from profile", loading: false });
function Picker({
  state = { kind: "ready" },
  people = [contact],
  useProfile: profile = useProfile,
}: {
  state?: SharingState;
  people?: readonly SharingPerson[];
  useProfile?: UseSharingProfile;
}) {
  const [value, onChange] = useState<SharingPerson[]>([]);
  const [query, onQueryChange] = useState("");
  return (
    <PeoplePicker
      contacts={{ people, state }}
      {...{ value, onChange, query, onQueryChange }}
      useProfile={profile}
    />
  );
}
const consent: ConsentSheetProps = {
  open: true,
  onOpenChange: vi.fn(),
  name: "MaraCoach",
  purpose: "suggest running playlists",
  dataTypes: [
    {
      id: "music",
      label: "Music interests",
      description: "Artists you follow.",
      count: 12,
      sources: ["Spotify"],
    },
    {
      id: "activity",
      label: "Activity",
      description: "Your exercise sessions.",
      count: 1,
      sources: ["Strava"],
    },
  ],
  selected: ["music", "activity"],
  onSelectionChange: vi.fn(),
  duration: { value: "until-revoked", onChange: vi.fn() },
  accounts: [
    { id: "personal", label: "Personal" },
    { id: "work", label: "Work" },
  ],
  accountId: "personal",
  onAccountChange: vi.fn(),
  onCancel: vi.fn(),
  onShare: vi.fn(),
};
const permission: PermissionRowProps = {
  name: "MaraCoach",
  since: "2 Oct 2026",
  expanded: true,
  onExpandedChange: vi.fn(),
  onItemChange: vi.fn(),
  onRevoke: vi.fn(),
  items: [
    {
      id: "music",
      label: "Music interests",
      feature: "Playlist suggestions",
      duration: "Until revoked",
      checked: true,
    },
  ],
};

describe("people validation", () => {
  it.each([
    "https://person.example/profile#me",
    "http://localhost:3000/me",
    " https://person.example/me ",
  ])("accepts an http(s) account ID: %s", (value) => {
    expect(validatePersonEntry(value, []).valid).toBe(true);
  });
  it.each([
    "https://id.example/users/alice@example.org#me",
    "https://id.example/profile?email=alice@example.org",
    "https://id.example/profile#alice@example.org",
  ])("accepts an account ID containing an email: %s", (webId) => {
    expect(validatePersonEntry(webId, [])).toEqual({ valid: true, person: { webId } });
    const person = { ...contact, webId };
    expect(validatePersonEntry(webId, [person])).toEqual({ valid: true, person });
  });
  it.each([
    "",
    "https://",
    "ftp://person.example",
    "javascript:alert(1)",
    "https://user:pass@example.com",
    "https://exa mple.com",
    "https:person.example",
    "person",
  ])("rejects an invalid or unsafe account ID: %s", (value) => {
    expect(validatePersonEntry(value, []).valid).toBe(false);
  });
  it("resolves email only through known contacts and validates the resolved ID", () => {
    expect(validatePersonEntry("BRAM@example.com", [contact])).toEqual({
      valid: true,
      person: contact,
    });
    expect(validatePersonEntry("nobody@example.com", [contact])).toEqual({
      valid: false,
      message: "No account found for this email — paste their account ID",
    });
    expect(
      validatePersonEntry("bram@example.com", [{ ...contact, webId: "javascript:alert(1)" }]).valid,
    ).toBe(false);
  });
  it("asks which person is meant when several contacts have the same email", () => {
    const other = { ...contact, webId: "https://bram.elsewhere/profile#me", displayName: "Bram T" };
    expect(validatePersonEntry("bram@example.com", [contact, contact])).toMatchObject({
      valid: true,
    });
    render(<Picker people={[contact, other]} />);
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "bram@example.com" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByRole("alert").textContent).toContain("Choose the person you mean");
    expect(screen.queryByRole("list", { name: "Selected people" })).toBeNull();
    expect(screen.getAllByRole("option")).toHaveLength(2);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByRole("list", { name: "Selected people" }).textContent).toContain(
      "bram.elsewhere",
    );
  });
  it("chooses the one matching name on Enter, with no arrow key or repeated press", () => {
    render(<Picker />);
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: " BrAM " } });
    expect(screen.getAllByRole("option")).toHaveLength(1);
    fireEvent.keyDown(input, { key: "Enter", repeat: true });
    expect(screen.queryByRole("list", { name: "Selected people" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.keyDown(input, { key: "Enter" });
    const selected = screen.getByRole("list", { name: "Selected people" });
    expect(within(selected).getByText(`Account ID: ${contact.webId}`)).toBeDefined();
    expect(input.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it.each([
    "",
    "bram@ex",
    "bram.example",
    "Bram",
  ])("never guesses from an empty, partial address or dismissed search (%s)", (query) => {
    render(<Picker />);
    const input = screen.getByRole("combobox");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: query } });
    expect(screen.getAllByRole("option")).toHaveLength(1);
    if (query === "Bram") fireEvent.keyDown(input, { key: "Escape" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.queryByRole("list", { name: "Selected people" })).toBeNull();
  });
  it("takes the sole visible name on Enter without first needing an arrow", () => {
    render(<Picker />);
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "bram" } });
    expect(screen.getAllByRole("option")).toHaveLength(1);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByRole("list", { name: "Selected people" }).textContent).toContain(
      contact.webId,
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(input.getAttribute("aria-expanded")).toBe("false");
    expect((input as HTMLInputElement).value).toBe("");
  });
  it.each([
    "",
    "bram@",
    "https://",
    "bram",
  ])("does not guess when a name is empty, looks like an address or the list was closed (%s)", (value) => {
    render(<Picker />);
    const input = screen.getByRole("combobox");
    fireEvent.focus(input);
    if (value) fireEvent.change(input, { target: { value } });
    if (value === "bram") fireEvent.keyDown(input, { key: "Escape" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.queryByRole("list", { name: "Selected people" })).toBeNull();
    expect(screen.getByRole("alert")).toBeDefined();
  });
  it("selects a contact using keyboard and renders the supplied profile and Account ID", () => {
    render(<Picker />);
    const input = screen.getByRole("combobox");
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input.getAttribute("aria-activedescendant")).toBe(screen.getByRole("option").id);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByRole("list", { name: "Selected people" }).textContent).toContain(
      "Bram from profile",
    );
    expect(screen.getByText(`Account ID: ${contact.webId}`)).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Remove Bram Kerst" }));
    expect(screen.queryByRole("list", { name: "Selected people" })).toBeNull();
  });
  describe.each([
    { name: "isComposing", composition: { isComposing: true } },
    { name: "keyCode 229", composition: { isComposing: false, keyCode: 229 } },
  ])("IME composition via $name", ({ composition }) => {
    it.each(["ArrowDown", "ArrowUp"])("ignores %s navigation", (key) => {
      render(
        <Picker people={[contact, { webId: "https://alice.example/me", displayName: "Alice" }]} />,
      );
      const input = screen.getByRole("combobox");
      fireEvent.focus(input);
      expect(fireEvent.keyDown(input, { key, ...composition })).toBe(true);
      expect(input.getAttribute("aria-activedescendant")).toBeNull();

      fireEvent.keyDown(input, { key: "ArrowDown" });
      const highlighted = screen.getByRole("option", { selected: true });
      expect(fireEvent.keyDown(input, { key, ...composition })).toBe(true);
      expect(screen.getByRole("option", { selected: true })).toBe(highlighted);
      expect(input.getAttribute("aria-activedescendant")).toBe(highlighted.id);
    });
    it("ignores Enter on a highlighted contact until composition ends", () => {
      render(<Picker />);
      const input = screen.getByRole("combobox");
      fireEvent.focus(input);
      fireEvent.keyDown(input, { key: "ArrowDown" });
      const highlighted = screen.getByRole("option", { selected: true });
      expect(fireEvent.keyDown(input, { key: "Enter", ...composition })).toBe(true);
      expect(screen.queryByRole("list", { name: "Selected people" })).toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(input.getAttribute("aria-activedescendant")).toBe(highlighted.id);

      fireEvent.keyDown(input, { key: "Enter" });
      expect(screen.getByRole("list", { name: "Selected people" }).textContent).toContain(
        contact.webId,
      );
    });
    it.each([
      "https://raw.example/me",
      "入力中",
    ])("ignores Enter on raw entry %s until composition ends", (query) => {
      render(<Picker people={[]} />);
      const input = screen.getByRole("combobox") as HTMLInputElement;
      fireEvent.change(input, { target: { value: query } });
      expect(fireEvent.keyDown(input, { key: "Enter", ...composition })).toBe(true);
      expect(input.value).toBe(query);
      expect(screen.queryByRole("list", { name: "Selected people" })).toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();

      fireEvent.keyDown(input, { key: "Enter" });
      if (query.startsWith("https://")) {
        expect(screen.getByRole("list", { name: "Selected people" }).textContent).toContain(query);
        expect(input.value).toBe("");
      } else {
        expect(screen.getByRole("alert").textContent).toContain("Enter an account ID");
      }
    });
  });
  it.each([1, 3])("selects the last contact with initial ArrowUp among %i suggestions", (count) => {
    const people = ["Alice", "Bob", "Chris"].slice(0, count).map((displayName) => ({
      webId: `https://${displayName.toLowerCase()}.example/profile#me`,
      displayName,
    }));
    render(<Picker people={people} useProfile={() => ({ loading: false })} />);
    const input = screen.getByRole("combobox");
    fireEvent.focus(input);
    const options = screen.getAllByRole("option");
    expect(input.getAttribute("aria-activedescendant")).toBeNull();
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(input.getAttribute("aria-activedescendant")).toBe(options.at(-1)?.id);
    expect(screen.getByRole("option", { selected: true })).toBe(options.at(-1));
    fireEvent.keyDown(input, { key: "Enter" });
    expect(
      within(screen.getByRole("list", { name: "Selected people" })).getByText(
        `Account ID: ${people.at(-1)?.webId}`,
      ),
    ).toBeDefined();
  });
  it.each([
    undefined,
    "Old contact name",
  ])("searches the displayed profile name with contact name %s", (displayName) => {
    const person = { webId: contact.webId, ...(displayName ? { displayName } : {}) };
    render(<Picker people={[person]} />);
    const input = screen.getByRole("combobox");
    fireEvent.focus(input);
    expect(screen.getByRole("option").textContent).toContain("Bram from profile");
    fireEvent.change(input, { target: { value: "bRaM fRoM pRoFiLe" } });
    expect(screen.getByRole("option").textContent).toContain("Bram from profile");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input.getAttribute("aria-activedescendant")).toBe(screen.getByRole("option").id);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByRole("list", { name: "Selected people" }).textContent).toContain(
      "Bram from profile",
    );
  });
  it("matches the account ID, which is shown, and an email only from its start", () => {
    render(<Picker />);
    const input = screen.getByRole("combobox");
    fireEvent.focus(input);
    const found = (value: string) => {
      fireEvent.change(input, { target: { value } });
      return screen.queryAllByRole("option").length;
    };
    expect(found("bram")).toBe(1);
    expect(found("bram@ex")).toBe(1);
    expect(found("bram.example/")).toBe(1);
    expect(found("example.com")).toBe(0);
  });
  it("finds people by name first, then by the part of an address that is theirs", () => {
    const at = (id: string, displayName: string) => ({
      webId: `https://${id}/profile/card#me`,
      displayName,
    });
    render(
      <Picker
        people={[
          at("ana.pod.example", "Ana Vale"),
          at("pod.example/carlos", "C. Ruiz"),
          at("oscar.pod.example", "Oscar Lind"),
          at("cg.pod.example", "Carol Green"),
        ]}
        useProfile={() => ({ loading: false })}
      />,
    );
    const input = screen.getByRole("combobox");
    const found = (query: string) => {
      fireEvent.change(input, { target: { value: query } });
      return screen
        .queryAllByRole("option")
        .map((option) => option.querySelector("strong")?.textContent);
    };
    // Every address here ends in "/profile/card#me".
    expect(found("Car")).toEqual(["Carol Green", "Oscar Lind", "C. Ruiz"]);
    expect(found("green")).toEqual(["Carol Green"]);
    expect(found("cg")).toEqual(["Carol Green"]);
    expect(found("profile")).toEqual([]);
    expect(found("https://ana.pod.example/profile/card#me")).toEqual(["Ana Vale"]);
  });
  it("says who was chosen, not that they were added", () => {
    render(<Picker />);
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "bram" } });
    fireEvent.click(screen.getByRole("option"));
    expect(screen.getByRole("status").textContent).toBe("Bram Kerst chosen");
  });
  it("updates search results when a filtered contact's profile resolves or changes", () => {
    const updates = new Map<string, (profile: SharingProfile) => void>();
    function useLiveProfile(webId: string) {
      const [profile, setProfile] = useState<SharingProfile>({ loading: true });
      useEffect(() => {
        updates.set(webId, setProfile);
        return () => {
          updates.delete(webId);
        };
      }, [webId]);
      return profile;
    }
    const people = [{ webId: contact.webId }, { webId: "https://other.example/me" }];
    const { rerender } = render(<Picker people={people} useProfile={useLiveProfile} />);
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "Amelia" } });
    expect(screen.queryByRole("option")).toBeNull();
    act(() => updates.get(contact.webId)?.({ displayName: "Amelia Rivers", loading: false }));
    expect(screen.getByRole("option").textContent).toContain("Amelia Rivers");
    fireEvent.change(input, { target: { value: "Ada" } });
    expect(screen.queryByRole("option")).toBeNull();
    act(() => updates.get(contact.webId)?.({ displayName: "Ada Rivers", loading: false }));
    expect(screen.getByRole("option").textContent).toContain("Ada Rivers");
    rerender(<Picker people={[people[0] as SharingPerson]} useProfile={useLiveProfile} />);
    expect(screen.getByRole("option").textContent).toContain("Ada Rivers");
    expect(updates.has("https://other.example/me")).toBe(false);
  });
  it.each([
    [undefined, "https://bram.example/profile#me"],
    ["ArrowUp", "https://alice.example/me"],
    ["ArrowDown", "https://chris.example/me"],
  ])("preserves the highlighted contact after profile resolution before %s", (key, expectedId) => {
    const updates = new Map<string, (profile: SharingProfile) => void>();
    const people = [
      { webId: "https://alice.example/me" },
      { webId: contact.webId, displayName: "Amelia Rivers" },
      { webId: "https://chris.example/me", displayName: "Chris Rivers" },
    ];
    function useLiveProfile(webId: string) {
      const [profile, setProfile] = useState<SharingProfile>({ loading: true });
      useEffect(() => {
        updates.set(webId, setProfile);
        return () => {
          updates.delete(webId);
        };
      }, [webId]);
      return profile;
    }
    render(<Picker people={people} useProfile={useLiveProfile} />);
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "Rivers" } });
    expect(screen.getAllByRole("option")).toHaveLength(2);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.getByRole("option", { selected: true }).textContent).toContain(contact.webId);

    act(() =>
      updates.get("https://alice.example/me")?.({ displayName: "Ada Rivers", loading: false }),
    );
    expect(screen.getAllByRole("option")).toHaveLength(3);
    const highlighted = screen.getByRole("option", { selected: true });
    expect(highlighted.textContent).toContain(contact.webId);
    expect(input.getAttribute("aria-activedescendant")).toBe(highlighted.id);
    if (key) fireEvent.keyDown(input, { key });
    fireEvent.keyDown(input, { key: "Enter" });
    const selected = screen.getByRole("list", { name: "Selected people" });
    expect(within(selected).getAllByRole("listitem")).toHaveLength(1);
    expect(within(selected).getByText(`Account ID: ${expectedId}`)).toBeDefined();
  });
  it("clears the highlight when its profile stops matching instead of selecting another contact", () => {
    let displayName = "Amelia Rivers";
    const people = [
      { webId: contact.webId },
      { webId: "https://chris.example/me", displayName: "Chris Rivers" },
    ];
    const useChangingProfile = (webId: string) => ({
      ...(webId === contact.webId ? { displayName } : {}),
      loading: false,
    });
    const { rerender } = render(<Picker people={people} useProfile={useChangingProfile} />);
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "Rivers" } });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.getByRole("option", { selected: true }).textContent).toContain(contact.webId);
    displayName = "Amelia Brooks";
    rerender(<Picker people={people} useProfile={useChangingProfile} />);
    expect(screen.getAllByRole("option")).toHaveLength(1);
    expect(screen.queryByRole("option", { selected: true })).toBeNull();
    expect(input.getAttribute("aria-activedescendant")).toBeNull();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.queryByRole("list", { name: "Selected people" })).toBeNull();
    fireEvent.keyDown(input, { key: "ArrowUp" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(
      within(screen.getByRole("list", { name: "Selected people" })).getByText(
        "Account ID: https://chris.example/me",
      ),
    ).toBeDefined();
  });
  it("adds a raw account ID containing an email", () => {
    const webId = "https://id.example/users/alice@example.org#me";
    render(<Picker people={[]} useProfile={() => ({ loading: false })} />);
    const input = screen.getByRole("combobox") as HTMLInputElement;
    fireEvent.change(input, { target: { value: webId } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(
      within(screen.getByRole("list", { name: "Selected people" })).getByText(
        `Account ID: ${webId}`,
      ),
    ).toBeDefined();
    expect(input.value).toBe("");
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("validates raw entry, duplicate entry, unknown email and dismisses suggestions", () => {
    render(<Picker />);
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "nobody@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Add person" }));
    expect(screen.getByRole("alert").textContent).toContain("No account found");
    expect(input.getAttribute("aria-describedby")).toContain(screen.getByRole("alert").id);
    fireEvent.change(input, { target: { value: "https://raw.example/me" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByRole("list", { name: "Selected people" }).textContent).toContain(
      "raw.example",
    );
    fireEvent.change(input, { target: { value: "https://raw.example/me" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByRole("alert").textContent).toBe("This person is already added");
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.getAttribute("aria-expanded")).toBe("false");
  });
  it.each([0, 1])("dismisses only suggestions on the first Escape with %i contacts", (count) => {
    const onOpenChange = vi.fn();
    render(
      <Dialog.Root defaultOpen onOpenChange={onOpenChange}>
        <Dialog.Portal>
          <Dialog.Content onOpenAutoFocus={(event) => event.preventDefault()}>
            <Dialog.Title>Share a file</Dialog.Title>
            <Dialog.Description>Choose who can access this file.</Dialog.Description>
            <Picker people={[contact].slice(0, count)} />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>,
    );
    const input = screen.getByRole("combobox");
    act(() => input.focus());
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input.getAttribute("aria-expanded")).toBe("true");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.getByRole("dialog", { name: "Share a file" })).toBeDefined();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(input.getAttribute("aria-expanded")).toBe("false");
    expect(input.getAttribute("aria-activedescendant")).toBeNull();
    expect(document.activeElement).toBe(input);

    fireEvent.keyDown(input, { key: "Escape" });
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  // AUTHORED-BY Claude Opus 5.6
  it("floats suggestions in the top layer, inside the modal dialog they belong to", async () => {
    // jsdom has no popovers: record what a browser would be asked to do.
    const shown = new Set<HTMLElement>();
    const prototype = HTMLElement.prototype;
    prototype.showPopover = vi.fn(function (this: HTMLElement) {
      shown.add(this);
    });
    prototype.hidePopover = vi.fn(function (this: HTMLElement) {
      shown.delete(this);
    });
    try {
      const onOpenChange = vi.fn();
      render(
        <Dialog.Root defaultOpen onOpenChange={onOpenChange}>
          <Dialog.Portal>
            <Dialog.Content onOpenAutoFocus={(event) => event.preventDefault()}>
              <Dialog.Title>Share a file</Dialog.Title>
              <Dialog.Description>Choose who can access this file.</Dialog.Description>
              <Picker />
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>,
      );
      const input = screen.getByRole("combobox", { name: "Add people" });
      act(() => input.focus());
      const list = screen.getByRole("listbox");
      expect(shown.has(list)).toBe(true);
      expect((list as HTMLElement & { popover: string }).popover).toBe("manual");
      expect(list.style.top).not.toBe("");
      // Still the dialog's own content, so neither aria-hidden nor inert, and not "outside" it.
      expect(screen.getByRole("dialog").contains(list)).toBe(true);
      expect(list.closest("[aria-hidden='true'], [inert]")).toBeNull();
      // A press on the list or its scrollbar does not take focus from the field.
      expect(fireEvent.mouseDown(list)).toBe(false);

      fireEvent.keyDown(input, { key: "Escape" });
      expect(shown.size).toBe(0);
      expect(onOpenChange).not.toHaveBeenCalled();
      fireEvent.keyDown(input, { key: "ArrowDown" });
      expect(shown.has(list)).toBe(true);
      fireEvent.click(screen.getByRole("option", { name: /Bram/ }));
      expect(shown.size).toBe(0);
      expect(screen.getByRole("list", { name: "Selected people" }).textContent).toContain("Bram");
    } finally {
      Reflect.deleteProperty(prototype, "showPopover");
      Reflect.deleteProperty(prototype, "hidePopover");
    }
  });
  it("lets Tab leave empty suggestions without the dialog stealing focus on blur", async () => {
    const user = userEvent.setup();
    render(
      <Dialog.Root defaultOpen>
        <Dialog.Portal>
          <Dialog.Content onOpenAutoFocus={(event) => event.preventDefault()}>
            <Dialog.Title>Share a file</Dialog.Title>
            <Dialog.Description>Choose who can access this file.</Dialog.Description>
            <Picker people={[]} />
            <select aria-label="Who can access">
              <option>Restricted</option>
            </select>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>,
    );
    const input = screen.getByRole("combobox", { name: "Add people" });
    act(() => input.focus());
    expect(screen.getByText("No more contacts. Enter an account ID to add someone.")).toBeDefined();
    // Chromium can deliver mutations between native Tab's blur and its next focus.
    // Removing a suggestion status here makes Radix focus the dialog and restart Tab.
    await act(async () => input.blur());
    expect(document.activeElement).toBe(document.body);
    act(() => input.focus());
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add person" }));
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "Who can access" }));
    await user.tab({ shift: true });
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(input);
  });
  it("makes sharing read-only offline and explains why", () => {
    render(<Picker state={{ kind: "offline", cached: true }} />);
    expect((screen.getByRole("combobox") as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText("Reconnect to change sharing")).toBeDefined();
  });
});

describe("roles and durations", () => {
  it("disables each role independently and exposes the reason as its description", () => {
    const onChange = vi.fn();
    const { rerender } = render(<RoleSelect value="viewer" onChange={onChange} />);
    for (const role of ["viewer", "commenter", "editor", "manager"] as const) {
      rerender(
        <RoleSelect
          value="viewer"
          onChange={onChange}
          options={{ [role]: { disabled: true, reason: "Not available on this storage" } }}
        />,
      );
      if (!screen.queryByRole("listbox"))
        fireEvent.keyDown(screen.getByRole("combobox"), { key: "ArrowDown" });
      const disabled = screen.getByRole("option", {
        name: new RegExp(role, "i"),
      }) as HTMLButtonElement;
      expect(disabled.getAttribute("aria-disabled")).toBe("true");
      expect(
        document.getElementById(disabled.getAttribute("aria-describedby") ?? "")?.textContent,
      ).toContain("Not available on this storage");
      fireEvent.click(disabled);
      expect(onChange).not.toHaveBeenCalled();
    }
    fireEvent.click(screen.getByRole("option", { name: "Editor" }));
    expect(onChange).toHaveBeenCalledWith("editor");
  });
  it("keeps the open role menu axe clean with disabled reasons", async () => {
    render(
      <RoleSelect
        value="viewer"
        onChange={vi.fn()}
        options={{ manager: { disabled: true, reason: "Not available on this storage" } }}
      />,
    );
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "ArrowDown" });
    expect(screen.getByRole("option", { name: "Manager" }).getAttribute("aria-disabled")).toBe(
      "true",
    );
    const result = await axe.run(document.body, {
      rules: { "color-contrast": { enabled: false } },
    });
    expect(
      result.violations.filter((item) => item.impact === "serious" || item.impact === "critical"),
    ).toEqual([]);
  });
  it("disables the entire duration group including its custom date", () => {
    const onChange = vi.fn();
    render(
      <DurationChips value="custom" onChange={onChange} disabled reason="Expiry isn't supported" />,
    );
    for (const radio of screen.getAllByRole("radio")) {
      expect((radio as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(radio);
    }
    expect((screen.getByLabelText("Access ends on") as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText("Expiry isn't supported")).toBeDefined();
    expect(onChange).not.toHaveBeenCalled();
  });
  it("emits preset and custom date changes", () => {
    const onChange = vi.fn();
    const onCustomDateChange = vi.fn();
    render(
      <DurationChips value="custom" onChange={onChange} onCustomDateChange={onCustomDateChange} />,
    );
    fireEvent.click(screen.getByRole("radio", { name: "1 month" }));
    expect(onChange).toHaveBeenCalledWith("month");
    fireEvent.change(screen.getByLabelText("Access ends on"), { target: { value: "2027-01-02" } });
    expect(onCustomDateChange).toHaveBeenCalledWith("2027-01-02");
  });
  it("limits durations to the consuming API's supported presets", () => {
    const onChange = vi.fn();
    render(
      <DurationChips
        value="until-revoked"
        onChange={onChange}
        durations={["until-revoked", "day", "month", "year"]}
      />,
    );
    expect(screen.queryByRole("radio", { name: "Custom" })).toBeNull();
    expect(screen.getAllByRole("radio")).toHaveLength(4);
    fireEvent.click(screen.getByRole("radio", { name: "1 day" }));
    expect(onChange).toHaveBeenCalledWith("day");
  });
});

describe("consent", () => {
  it("shows purpose, sources and count, toggles all cards and switches account", () => {
    const onSelectionChange = vi.fn();
    const onAccountChange = vi.fn();
    const { rerender } = render(
      <ConsentSheet
        {...consent}
        onSelectionChange={onSelectionChange}
        onAccountChange={onAccountChange}
      />,
    );
    expect(screen.getByRole("heading").textContent).toBe(
      "To suggest running playlists, MaraCoach requests access to:",
    );
    expect(screen.getByText("Provided by Spotify")).toBeDefined();
    expect(screen.getByText("12 items")).toBeDefined();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
    expect(onSelectionChange).toHaveBeenLastCalledWith([]);
    rerender(
      <ConsentSheet {...consent} selected={["music"]} onSelectionChange={onSelectionChange} />,
    );
    expect(screen.getByRole("checkbox", { name: "Select all" }).getAttribute("aria-checked")).toBe(
      "mixed",
    );
    fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
    expect(onSelectionChange).toHaveBeenLastCalledWith(["music", "activity"]);
    rerender(<ConsentSheet {...consent} onAccountChange={onAccountChange} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Change account" }), {
      target: { value: "work" },
    });
    expect(onAccountChange).toHaveBeenCalledWith("work");
  });
  it("blocks empty selections and incomplete custom dates, hides a single account switcher", () => {
    const { rerender } = render(
      <ConsentSheet
        {...consent}
        selected={[]}
        accounts={[{ id: "personal", label: "Personal" }]}
        purpose=""
      />,
    );
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByRole("heading").textContent).toBe("MaraCoach requests access to:");
    expect((screen.getByRole("button", { name: "Share" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    rerender(<ConsentSheet {...consent} duration={{ value: "custom", onChange: vi.fn() }} />);
    expect((screen.getByRole("button", { name: "Share" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });
  it.each([
    false,
    true,
  ])("requires a custom date when duration editing is disabled=%s", (disabled) => {
    const onShare = vi.fn();
    const duration = {
      value: "custom" as const,
      onChange: vi.fn(),
      ...(disabled ? { disabled: true as const, reason: "Duration is fixed" } : {}),
    };
    const { rerender } = render(
      <ConsentSheet {...consent} duration={duration} onShare={onShare} />,
    );
    const share = screen.getByRole("button", { name: "Share" }) as HTMLButtonElement;
    expect((screen.getByLabelText("Access ends on") as HTMLInputElement).disabled).toBe(disabled);
    expect(share.disabled).toBe(true);
    fireEvent.click(share);
    expect(onShare).not.toHaveBeenCalled();

    rerender(
      <ConsentSheet
        {...consent}
        duration={{ ...duration, customDate: "2027-01" }}
        onShare={onShare}
      />,
    );
    expect(share.disabled).toBe(true);
    fireEvent.click(share);
    expect(onShare).not.toHaveBeenCalled();

    rerender(
      <ConsentSheet
        {...consent}
        duration={{ ...duration, customDate: "2027-01-02" }}
        onShare={onShare}
      />,
    );
    expect(share.disabled).toBe(false);
    fireEvent.click(share);
    expect(onShare).toHaveBeenCalledOnce();
  });
  it("calls Share only on activation and asks before denying via Cancel", () => {
    const onCancel = vi.fn();
    const onShare = vi.fn();
    render(<ConsentSheet {...consent} onCancel={onCancel} onShare={onShare} />);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    expect(onShare).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Keep reviewing" }));
    expect(onCancel).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Deny" }));
    expect(onCancel).toHaveBeenCalledOnce();
  });
  it.each([true, false])("blocks consent denial offline (cached=%s)", (cached) => {
    const onCancel = vi.fn();
    render(<ConsentSheet {...consent} state={{ kind: "offline", cached }} onCancel={onCancel} />);
    const trigger = screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement;
    expect(trigger.disabled).toBe(true);
    fireEvent.click(trigger);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(onCancel).not.toHaveBeenCalled();
  });
  it.each([
    true,
    false,
  ])("dismisses offline consent without deciding (cached=%s)", async (cached) => {
    const onOpenChange = vi.fn();
    const onCancel = vi.fn();
    const onShare = vi.fn();
    function OfflineConsent() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Review request
          </button>
          <ConsentSheet
            {...consent}
            open={open}
            onOpenChange={(next) => {
              onOpenChange(next);
              setOpen(next);
            }}
            state={{ kind: "offline", cached }}
            onCancel={onCancel}
            onShare={onShare}
          />
        </>
      );
    }
    render(<OfflineConsent />);
    const trigger = screen.getByRole("button", { name: "Review request" });
    trigger.focus();
    fireEvent.click(trigger);
    for (const name of ["Cancel", "Share"]) {
      const action = screen.getByRole("button", { name }) as HTMLButtonElement;
      expect(action.disabled).toBe(true);
      fireEvent.click(action);
    }
    const close = screen.getByRole("button", { name: "Close" }) as HTMLButtonElement;
    expect(close.disabled).toBe(false);
    fireEvent.click(close);
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(onCancel).not.toHaveBeenCalled();
    expect(onShare).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });
  it.each([true, false])("blocks a pending consent denial offline (cached=%s)", (cached) => {
    const onCancel = vi.fn();
    const { rerender } = render(<ConsentSheet {...consent} onCancel={onCancel} />);
    const trigger = screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement;
    fireEvent.click(trigger);
    rerender(<ConsentSheet {...consent} state={{ kind: "offline", cached }} onCancel={onCancel} />);
    const action = screen.getByRole("button", { name: "Deny" }) as HTMLButtonElement;
    expect(trigger.disabled).toBe(true);
    expect(action.disabled).toBe(true);
    fireEvent.click(action);
    expect(onCancel).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog")).toBeDefined();

    rerender(<ConsentSheet {...consent} onCancel={onCancel} />);
    expect(trigger.disabled).toBe(false);
    expect(action.disabled).toBe(false);
    fireEvent.click(action);
    expect(onCancel).toHaveBeenCalledOnce();
  });
  it("gives Cancel and Share identical computed style weight", () => {
    const style = document.createElement("style");
    style.textContent = readFileSync("src/styles/sharing.css", "utf8");
    document.head.append(style);
    render(<ConsentSheet {...consent} />);
    const actions = document.querySelector("[data-consent-actions]");
    expect(actions).not.toBeNull();
    const buttons = within(actions as HTMLElement).getAllByRole("button");
    const styles = buttons.map((button) => {
      const computed = getComputedStyle(button);
      return Object.fromEntries(
        [
          "width",
          "min-height",
          "font-weight",
          "background-color",
          "color",
          "border",
          "padding",
        ].map((key) => [key, computed.getPropertyValue(key)]),
      );
    });
    expect(styles[0]).toEqual(styles[1]);
    expect(buttons.map((button) => button.className)).toEqual(["su-button ", "su-button "]);
    style.remove();
  });
});

describe("permission rows", () => {
  it("leaves the date out when it is unknown", () => {
    const { rerender } = render(<PermissionRow {...permission} since="3 May 2026" />);
    expect(document.body.textContent).toContain("Access since 3 May 2026");
    rerender(<PermissionRow {...permission} since="" />);
    expect(document.body.textContent).not.toMatch(/Access since|unknown/i);
  });
  it.each([
    true,
    false,
  ])("focuses the row header after revoking all access (expanded=%s)", async (expanded) => {
    const onRevoke = vi.fn();
    function RevocableRow() {
      const [items, setItems] = useState(permission.items);
      return (
        <PermissionRow
          {...permission}
          expanded={expanded}
          items={items}
          onRevoke={() => {
            onRevoke();
            setItems(items.map((item) => ({ ...item, checked: false })));
          }}
        />
      );
    }
    render(<RevocableRow />);
    const header = screen.getByRole("button", { name: /MaraCoach.*details/ });
    const trigger = screen.getByRole("button", { name: "Revoke all" }) as HTMLButtonElement;
    act(() => trigger.focus());
    fireEvent.click(trigger);
    const action = screen.getByRole("button", { name: "Remove access" });
    act(() => action.focus());
    fireEvent.click(action);
    expect(onRevoke).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(trigger.disabled).toBe(true);
    await waitFor(() => expect(document.activeElement).toBe(header));
  });
  it("focuses the row header after confirming even before the row disables Revoke all", async () => {
    // The caller's save state can arrive after the dialog closes; focus must not wait for it.
    const onRevoke = vi.fn();
    render(<PermissionRow {...permission} onRevoke={onRevoke} />);
    const header = screen.getByRole("button", { name: /MaraCoach.*details/ });
    const trigger = screen.getByRole("button", { name: "Revoke all" }) as HTMLButtonElement;
    act(() => trigger.focus());
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("button", { name: "Remove access" }));
    expect(onRevoke).toHaveBeenCalledOnce();
    expect(trigger.disabled).toBe(false);
    await waitFor(() => expect(document.activeElement).toBe(header));
    // A later dismissal without confirming still returns to Revoke all.
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });
  it.each(["Cancel", "Escape"])("returns focus to Revoke after %s", async (dismissal) => {
    const onRevoke = vi.fn();
    render(<PermissionRow {...permission} onRevoke={onRevoke} />);
    const trigger = screen.getByRole("button", { name: "Revoke all" });
    act(() => trigger.focus());
    fireEvent.click(trigger);
    if (dismissal === "Cancel") fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    else fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Escape" });
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(onRevoke).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });
  it.each([true, false])("blocks a pending revocation offline (cached=%s)", (cached) => {
    const onRevoke = vi.fn();
    const { rerender } = render(<PermissionRow {...permission} onRevoke={onRevoke} />);
    fireEvent.click(screen.getByRole("button", { name: "Revoke all" }));
    rerender(
      <PermissionRow {...permission} state={{ kind: "offline", cached }} onRevoke={onRevoke} />,
    );
    const action = screen.getByRole("button", { name: "Remove access" }) as HTMLButtonElement;
    expect(action.disabled).toBe(true);
    fireEvent.click(action);
    expect(onRevoke).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog")).toBeDefined();

    rerender(<PermissionRow {...permission} onRevoke={onRevoke} />);
    expect(action.disabled).toBe(false);
    fireEvent.click(action);
    expect(onRevoke).toHaveBeenCalledOnce();
  });
  it("emits expansion, toggles and confirmed revoke, with fallback consequence and undo", () => {
    const onItemChange = vi.fn();
    const onRevoke = vi.fn();
    const onExpandedChange = vi.fn();
    const { rerender } = render(
      <PermissionRow {...permission} {...{ onItemChange, onRevoke, onExpandedChange }} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /MaraCoach.*Hide details/ }));
    expect(onExpandedChange).toHaveBeenCalledWith(false);
    fireEvent.click(screen.getByRole("switch"));
    expect(onItemChange).toHaveBeenCalledWith("music", false);
    rerender(
      <PermissionRow
        {...permission}
        items={[
          { ...(permission.items[0] as NonNullable<(typeof permission.items)[0]>), checked: false },
        ]}
        onItemChange={onItemChange}
      />,
    );
    expect(screen.getByRole("status").textContent).toContain(
      "Playlist suggestions will stop working in MaraCoach",
    );
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(onItemChange).toHaveBeenLastCalledWith("music", true);
    rerender(<PermissionRow {...permission} onRevoke={onRevoke} />);
    fireEvent.click(screen.getByRole("button", { name: "Revoke all" }));
    expect(onRevoke).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog").textContent).toContain(
      "Remove all access for MaraCoach?",
    );
    fireEvent.click(screen.getByRole("button", { name: "Remove access" }));
    expect(onRevoke).toHaveBeenCalledOnce();
  });
  it("uses caller-supplied revoke confirmation copy", () => {
    const onRevoke = vi.fn();
    render(
      <PermissionRow
        {...permission}
        onRevoke={onRevoke}
        revokeLabel="Make private"
        revokeConfirmation={{
          title: "Make private?",
          description: "Remove all public and signed-in access.",
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Make private" }));
    const dialog = screen.getByRole("alertdialog");
    expect(dialog.textContent).toContain("Make private?");
    expect(dialog.textContent).toContain("Remove all public and signed-in access.");
    expect(dialog.textContent).not.toContain("Remove all access for MaraCoach?");
    fireEvent.click(screen.getByRole("button", { name: "Remove access" }));
    expect(onRevoke).toHaveBeenCalledOnce();
  });
  it("keeps inherited toggles disabled with a reason and blocks Revoke", () => {
    render(
      <PermissionRow
        {...permission}
        items={[
          {
            ...(permission.items[0] as NonNullable<(typeof permission.items)[0]>),
            disabled: true,
            reason: "Inherited from Health",
          },
        ]}
      />,
    );
    const toggle = screen.getByRole("switch") as HTMLButtonElement;
    expect(toggle.disabled).toBe(true);
    expect(
      document.getElementById(toggle.getAttribute("aria-describedby") ?? "")?.textContent,
    ).toBe("Inherited from Health");
    expect((screen.getByRole("button", { name: "Revoke all" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });
});

describe("sharing button styles", () => {
  function expectStyle(button: Element, expected: Record<string, string>) {
    const style = getComputedStyle(button);
    expect(
      Object.fromEntries(Object.keys(expected).map((key) => [key, style.getPropertyValue(key)])),
      button.outerHTML,
    ).toEqual(expected);
  }

  // Substitute tokens so these assertions exercise the cascade in jsdom.
  function css(name: "components" | "sharing") {
    return readFileSync(`src/styles/${name}.css`, "utf8")
      .replaceAll("var(--primary)", "blue")
      .replaceAll("var(--primary-foreground)", "white")
      .replaceAll("var(--surface)", "white")
      .replaceAll("var(--surface-2)", "lightgray")
      .replaceAll("var(--destructive-soft)", "pink")
      .replaceAll("var(--foreground)", "black")
      .replaceAll("var(--foreground-muted)", "gray")
      .replaceAll("var(--destructive)", "red")
      .replaceAll("var(--input)", "gray")
      .replaceAll("var(--control-h)", "36px")
      .replaceAll("var(--space-1)", "4px")
      .replaceAll("var(--space-3)", "12px");
  }

  it.each([
    false,
    true,
  ])("preserves upload buttons when sharing CSS loads last (disabled=%s)", (disabled) => {
    render(
      <>
        <style>{css("components")}</style>
        <style>{css("sharing")}</style>
        <DropZoneOverlay folderName="Documents" onFiles={vi.fn()} disabled={disabled} />
      </>,
    );
    // Muted text can't be read on the primary colour, so an unavailable button leaves it.
    const fill = disabled ? "rgb(211, 211, 211)" : "rgb(0, 0, 255)";
    expectStyle(screen.getByRole("button", { name: "Upload files" }), {
      "background-color": fill,
      color: disabled ? "rgb(128, 128, 128)" : "rgb(255, 255, 255)",
      "border-top-color": fill,
      "padding-top": "4px",
      "padding-bottom": "4px",
      cursor: disabled ? "default" : "pointer",
    });
    expectStyle(screen.getByRole("button", { name: "Upload folder" }), {
      "padding-top": "4px",
      "padding-bottom": "4px",
      cursor: disabled ? "default" : "pointer",
    });
  });

  it.each([
    false,
    true,
  ])("keeps sharing buttons styled, including portals (shared CSS=%s)", (shared) => {
    render(
      <>
        {shared && <style>{css("components")}</style>}
        <style>{css("sharing")}</style>
        <Picker />
        <PermissionRow {...permission} />
        <ConsentSheet {...consent} />
      </>,
    );
    function expectSharingButtons(root: ParentNode = document) {
      const buttons = root.querySelectorAll(".su-button");
      expect(buttons.length).toBeGreaterThan(0);
      for (const button of buttons) {
        expectStyle(button, {
          display: "inline-flex",
          "background-color": "rgb(255, 255, 255)",
          color: button.classList.contains("su-destructive") ? "rgb(255, 0, 0)" : "rgb(0, 0, 0)",
          "min-height": "36px",
          "padding-top": "0px",
          "padding-right": "12px",
          "font-weight": "500",
          cursor: "pointer",
        });
      }
    }
    expectSharingButtons();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expectSharingButtons(screen.getByRole("alertdialog"));
  });
});

const states: SharingState[] = [
  { kind: "ready" },
  { kind: "loading" },
  { kind: "empty" },
  { kind: "filtered", query: "Nothing" },
  ...(["reauth", "forbidden", "not-found", "unreachable", "unsupported", "unknown"] as const).map(
    (code) => ({ kind: "error" as const, code }),
  ),
  { kind: "offline", cached: true },
  { kind: "offline", cached: false },
];
describe("accessibility", () => {
  for (const state of states) {
    it(`has no serious or critical axe issues: ${JSON.stringify(state)}`, async () => {
      render(
        <main>
          <Picker state={state} />
          <RoleSelect
            value="viewer"
            onChange={vi.fn()}
            options={{ manager: { disabled: true, reason: "Not available" } }}
          />
          <DurationChips
            value="custom"
            onChange={vi.fn()}
            disabled
            reason="Expiry isn't supported"
          />
          <PermissionRow {...permission} state={state} />
        </main>,
      );
      const result = await axe.run(document.body, {
        rules: { "color-contrast": { enabled: false } },
      });
      expect(
        result.violations.filter(
          (violation) => violation.impact === "serious" || violation.impact === "critical",
        ),
      ).toEqual([]);
      render(<ConsentSheet {...consent} state={state} onRetry={vi.fn()} onClear={vi.fn()} />);
      const modalResult = await axe.run(document.body, {
        rules: { "color-contrast": { enabled: false } },
      });
      expect(
        modalResult.violations.filter(
          (item) => item.impact === "serious" || item.impact === "critical",
        ),
      ).toEqual([]);
    });
  }
});

it("labels a group recipient picker separately from people", () => {
  render(
    <PeoplePicker
      label="Add groups"
      addLabel="Add group"
      contacts={{ people: [], state: { kind: "ready" } }}
      value={[]}
      onChange={() => {}}
      query=""
      onQueryChange={() => {}}
      useProfile={() => ({ loading: false })}
    />,
  );
  expect(screen.getByRole("combobox", { name: "Add groups" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Add group" })).toBeTruthy();
});

describe("contacts without an account", () => {
  const amir = { displayName: "Amir Vale", emails: ["amir.vale@example.org"] };
  function WithoutAccount({
    people = [],
    found = [amir],
  }: {
    people?: SharingPerson[];
    found?: (typeof amir)[];
  }) {
    const [value, onChange] = useState<SharingPerson[]>([]);
    const [query, onQueryChange] = useState("");
    return (
      <PeoplePicker
        contacts={{ people, withoutAccount: found, state: { kind: "ready" } }}
        {...{ value, onChange, query, onQueryChange }}
        useProfile={() => ({ loading: false })}
        instead={(person) => (
          <a href={`/mail/compose?to=${person.emails?.[0]}`}>Email {person.displayName}</a>
        )}
      />
    );
  }
  const type = (value: string) => {
    const input = screen.getByRole("combobox");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value } });
    return input;
  };
  it("does not build the address book or request profiles just to open a dialog", () => {
    const profile = vi.fn(useProfile);
    render(
      <PeoplePicker
        contacts={{ people: [contact], state: { kind: "ready" } }}
        value={[]}
        onChange={() => {}}
        query=""
        onQueryChange={() => {}}
        useProfile={profile}
        openOnFocus={false}
      />,
    );
    const input = screen.getByRole("combobox");
    const suggestions = screen.getByRole("listbox", { hidden: true });
    fireEvent.focus(input);
    fireEvent.blur(input);
    expect(profile).not.toHaveBeenCalled();
    expect(suggestions.childElementCount).toBe(0);
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(profile).toHaveBeenCalledWith(contact.webId);
    expect(screen.getByRole("option", { selected: true }).textContent).toContain(
      "Bram from profile",
    );
    fireEvent.blur(input);
    // Keep mounted options when Tab leaves the input, so the dialog won't take focus.
    expect(suggestions.hidden).toBe(true);
    expect(suggestions.childElementCount).toBe(1);
  });
  it("can wait for a click, a key or a letter before it lists anybody", () => {
    function Waiting() {
      const [query, onQueryChange] = useState("");
      return (
        <PeoplePicker
          contacts={{ people: [], state: { kind: "ready" } }}
          value={[]}
          onChange={() => {}}
          {...{ query, onQueryChange }}
          useProfile={() => ({ loading: false })}
          openOnFocus={false}
        />
      );
    }
    render(<Waiting />);
    const input = screen.getByRole("combobox");
    fireEvent.focus(input);
    expect(input.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(input);
    expect(input.getAttribute("aria-expanded")).toBe("true");
  });
  // AUTHORED-BY Claude Opus 5.6
  it("says how many people were found, and keeps the list out of the Tab order", () => {
    render(
      <WithoutAccount
        people={[{ webId: "https://ann.example/profile/card#me", displayName: "Amira Khan" }]}
      />,
    );
    const statuses = () => screen.getAllByRole("status").map((status) => status.textContent);
    type("ami");
    expect(statuses()).toContain("2 results");
    type("amira");
    expect(statuses()).toContain("1 result");
    // Browsers put a scrolling list in the Tab order, where it has no name and nothing to do.
    expect(screen.getByRole("listbox").tabIndex).toBe(-1);
    expect(screen.getByRole("listbox").getAttribute("tabindex")).toBe("-1");
  });
  it("asks who is meant when somebody with an account has the same email", () => {
    const ann = {
      webId: "https://ann.example/#me",
      displayName: "Ann Vale",
      emails: ["amir.vale@example.org"],
    };
    render(<WithoutAccount people={[ann]} />);
    const input = type("Amir.Vale@example.org");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.queryByRole("list", { name: "Selected people" })).toBeNull();
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getAllByRole("option")).toHaveLength(2);
  });
  it.each(["Amir", "vale", "amir.vale@"])("finds them by %s and says why", (typed) => {
    render(<WithoutAccount />);
    expect(screen.queryByText("Amir Vale")).toBeNull();
    type(typed);
    expect(screen.getByRole("option").textContent).toContain("No Solid account yet");
    expect(screen.queryByText(/No results/)).toBeNull();
  });
  it.each([
    ["a click", (_input: HTMLElement) => fireEvent.click(screen.getByRole("option"))],
    ["Enter on what was typed", (input: HTMLElement) => fireEvent.keyDown(input, { key: "Enter" })],
    [
      "the arrow keys",
      (input: HTMLElement) => {
        fireEvent.keyDown(input, { key: "ArrowDown" });
        fireEvent.keyDown(input, { key: "Enter" });
      },
    ],
    ["the button", () => fireEvent.click(screen.getByRole("button", { name: "Add person" }))],
  ])("offers what to do instead after %s, and never adds them", (_how, press) => {
    render(<WithoutAccount />);
    const input = type("amir.vale@example.org");
    press(input);
    expect(
      screen.getByText("Amir Vale has no Solid account yet, so they can't be added here."),
    ).toBeDefined();
    expect(screen.getByRole("link", { name: "Email Amir Vale" })).toBeDefined();
    expect(screen.queryByRole("list", { name: "Selected people" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(input.getAttribute("aria-expanded")).toBe("false");
    fireEvent.change(input, { target: { value: "b" } });
    expect(screen.queryByRole("link")).toBeNull();
  });
  it("speaks of names, not http addresses, when a name is typed", () => {
    render(
      <WithoutAccount people={[{ webId: "https://amira.example/me", displayName: "Amira" }]} />,
    );
    const input = type("Nobody");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByRole("alert").textContent).toBe(
      "No contact has this name. Enter an account ID to add someone else",
    );
    type("ami");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByRole("alert").textContent).toBe("Choose the person you mean from the list");
    expect(screen.getAllByRole("option")).toHaveLength(2);
    type("https:nowhere");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByRole("alert").textContent).toContain("starting with http://");
  });
});

it("keeps the search field in view however many people are chosen, and shows the newest", () => {
  const style = document.createElement("style");
  style.textContent = readFileSync("src/styles/sharing.css", "utf8");
  document.head.append(style);
  const height = vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(3000);
  const chosen = Array.from({ length: 51 }, (_, index) => ({
    webId: `https://person-${index}.example/me`,
    displayName: `Person ${index}`,
  }));
  const picker = (value: SharingPerson[]) => (
    <PeoplePicker
      contacts={{ people: [], state: { kind: "ready" } }}
      value={value}
      onChange={() => {}}
      query=""
      onQueryChange={() => {}}
      useProfile={() => ({ loading: false })}
    />
  );
  try {
    const view = render(picker(chosen.slice(0, 50)));
    const list = screen.getByRole("list", { name: "Selected people" });
    expect(getComputedStyle(list).overflowY).toBe("auto");
    expect(style.textContent).toMatch(/\.su-chosen \{[^}]*max-height: min\(/);
    expect(list.contains(screen.getByRole("combobox"))).toBe(false);
    list.scrollTop = 0;
    view.rerender(picker(chosen));
    expect(list.scrollTop).toBe(3000);
    // Taking somebody away leaves the list where the person was looking.
    list.scrollTop = 40;
    view.rerender(picker(chosen.slice(1)));
    expect(list.scrollTop).toBe(40);
  } finally {
    height.mockRestore();
    style.remove();
  }
});
