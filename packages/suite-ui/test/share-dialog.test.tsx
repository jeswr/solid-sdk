// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// @vitest-environment jsdom
import { I18nProvider } from "@jeswr/suite-i18n/react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, it, vi } from "vitest";
import { ShareDialog, type ShareDialogProps } from "../src/index.js";

vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

function example() {
  const editor = { onChange: vi.fn(), onRemove: vi.fn(), roles: ["viewer", "editor"] as const };
  const person = { webId: "https://pod.example/ada", displayName: "Ada" };
  const invitation = {
    picker: {
      contacts: { people: [person], state: { kind: "ready" as const } },
      useProfile: () => ({ loading: false }),
      value: [person],
      onChange: vi.fn(),
      query: "",
      onQueryChange: vi.fn(),
    },
    role: { value: "viewer" as const, onChange: vi.fn(), roles: ["viewer", "commenter"] as const },
    duration: { value: "day" as const, onChange: vi.fn() },
    notify: { checked: true, onChange: vi.fn(), message: { value: "Notes", onChange: vi.fn() } },
    purpose: { value: "", onChange: vi.fn() },
    onSubmit: vi.fn(),
  };
  const general = {
    value: { mode: "link" as const, role: "viewer" as const },
    roles: ["viewer", "editor"] as const,
    modes: [
      { mode: "restricted" as const },
      { mode: "link" as const },
      { mode: "signed-in" as const, disabled: true as const, reason: "Unavailable" },
    ],
    onModeChange: vi.fn(),
    onRoleChange: vi.fn(),
  };
  const props = {
    name: "Instructions",
    summary: "Three people",
    open: true,
    onOpenChange: vi.fn(),
    onCopyLink: vi.fn(),
    people: [
      { id: "b", name: "Ben", role: "viewer", editor, expires: "April" },
      { id: "a", name: "Alan", role: "owner", editor },
      {
        id: "c",
        name: "Cy",
        role: "editor",
        editor,
        inheritedFrom: { name: "Work", href: "/work" },
      },
    ],
    invitation,
    general,
  } satisfies ShareDialogProps;
  return { props, editor, invitation, general };
}

it("projects owners, inherited access and role menus with host-specific choices", async () => {
  const user = userEvent.setup();
  const { props, editor, general } = example();
  render(<ShareDialog {...props} />);
  const dialog = screen.getByRole("dialog", {
    name: "Share Instructions",
    description: "Three people",
  });
  const list = within(dialog).getByRole("region", { name: "People with access" });
  expect(within(list).getAllByRole("listitem")[0]?.textContent).toContain("Owner");
  expect(within(list).getByRole("link", { name: "Inherited from Work" }).getAttribute("href")).toBe(
    "/work",
  );
  expect(within(list).getAllByRole("combobox")).toHaveLength(1);
  const select = within(list).getByRole("combobox", { name: "Role for Ben" });
  await user.click(select);
  expect(screen.queryByRole("option", { name: "Manager" })).toBeNull();
  await user.click(screen.getByRole("option", { name: "Editor" }));
  expect(editor.onChange).toHaveBeenCalledExactlyOnceWith("editor");
  expect(select.textContent).toContain("Viewer");
  await user.click(select);
  await user.click(screen.getByRole("option", { name: "Remove access" }));
  expect(editor.onRemove).toHaveBeenCalledOnce();
  await user.click(screen.getByRole("combobox", { name: "Role for General access" }));
  expect(screen.queryByRole("option", { name: "Manager" })).toBeNull();
  await user.click(screen.getByRole("option", { name: "Editor" }));
  expect(general.onRoleChange).toHaveBeenCalledExactlyOnceWith("editor");
  const audience = screen.getByRole("combobox", { name: "General access" });
  await user.selectOptions(audience, "signed-in");
  expect(general.onModeChange).not.toHaveBeenCalled();
  await user.selectOptions(audience, "restricted");
  expect(general.onModeChange).toHaveBeenCalledExactlyOnceWith("restricted");
});

it("keeps the invitation controlled, blocks empty and pending submissions and preserves copy in read-only mode", async () => {
  const user = userEvent.setup();
  const { props, invitation } = example();
  const view = render(<ShareDialog {...props} />);
  await user.click(screen.getByRole("radio", { name: "1 month" }));
  expect(invitation.duration.onChange).toHaveBeenCalledWith("month");
  await user.click(screen.getByRole("checkbox", { name: "Notify people" }));
  expect(invitation.notify.onChange).toHaveBeenCalledWith(false);
  fireEvent.change(screen.getByRole("textbox", { name: "Message" }), {
    target: { value: "New notes" },
  });
  expect(invitation.notify.message.onChange).toHaveBeenCalledWith("New notes");
  fireEvent.change(screen.getByRole("textbox", { name: "What is this for?" }), {
    target: { value: "Review" },
  });
  expect(invitation.purpose.onChange).toHaveBeenCalledWith("Review");
  await user.click(screen.getByRole("button", { name: "Send" }));
  expect(invitation.onSubmit).toHaveBeenCalledOnce();
  view.rerender(<ShareDialog {...props} saving />);
  expect(screen.getByText("Saving…")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Send" }));
  view.rerender(
    <ShareDialog
      {...props}
      invitation={{
        ...invitation,
        picker: { ...invitation.picker, value: [] },
        notify: { ...invitation.notify, checked: false },
      }}
    />,
  );
  expect(screen.queryByRole("textbox", { name: "Message" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Add" }));
  expect(invitation.onSubmit).toHaveBeenCalledOnce();
  view.rerender(<ShareDialog {...props} readOnly="Reconnect to change sharing" />);
  expect(screen.getByText("Reconnect to change sharing")).toBeTruthy();
  expect(screen.getByText("Ben")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
  expect(screen.queryByRole("combobox", { name: "Role for Ben" })).toBeNull();
  expect(
    (screen.getByRole("combobox", { name: "General access" }) as HTMLSelectElement).disabled,
  ).toBe(true);
  await user.click(screen.getByRole("button", { name: "Copy link" }));
  expect(props.onCopyLink).toHaveBeenCalledOnce();
  await user.click(screen.getByRole("button", { name: "Done" }));
  expect(props.onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
});

it("translates composed controls, validation, and changing locale while an error is shown", async () => {
  const user = userEvent.setup();
  const { props } = example();
  const view = render(
    <I18nProvider locale="es">
      <ShareDialog {...props} />
    </I18nProvider>,
  );
  expect(screen.getByRole("dialog", { name: "Compartir Instructions" })).toBeTruthy();
  expect(screen.getByRole("combobox", { name: "Añadir personas" })).toBeTruthy();
  expect(screen.getByRole("combobox", { name: "Rol de Ben" })).toBeTruthy();
  expect(screen.getByRole("radiogroup", { name: "Duración" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Añadir persona" }));
  expect(screen.getByRole("alert").textContent).toContain("Introduce un nombre");
  view.rerender(
    <I18nProvider locale="fr">
      <ShareDialog {...props} />
    </I18nProvider>,
  );
  expect(screen.getByRole("alert").textContent).toContain("Saisissez un nom");
  expect(screen.getByRole("button", { name: "Copier le lien" })).toBeTruthy();
});

it("lets Escape close suggestions before the dialog and restores focus", async () => {
  const user = userEvent.setup();
  const { props } = example();
  function Demo() {
    const [open, onOpenChange] = useState(false);
    return (
      <ShareDialog
        {...props}
        open={open}
        onOpenChange={onOpenChange}
        trigger={<button type="button">Share</button>}
        invitation={{ ...props.invitation, picker: { ...props.invitation.picker, value: [] } }}
      />
    );
  }
  render(<Demo />);
  const trigger = screen.getByRole("button", { name: "Share" });
  await user.click(trigger);
  expect(screen.getByRole("listbox", { name: "Contacts" })).toBeTruthy();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(screen.getByRole("dialog")).toBeTruthy();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(document.activeElement).toBe(trigger));
});

it("exposes the empty contacts prompt in the expanded listbox until Escape", async () => {
  const user = userEvent.setup();
  const { props } = example();
  render(<ShareDialog {...props} />);
  const input = screen.getByRole("combobox", { name: "Add people" });
  await user.click(input);
  const list = screen.getByRole("listbox", { name: "Contacts" });
  expect(input.getAttribute("aria-controls")).toBe(list.id);
  expect(input.getAttribute("aria-expanded")).toBe("true");
  const prompt = within(list).getByRole("option", { name: /No more contacts/ });
  expect(prompt.getAttribute("aria-disabled")).toBe("true");
  expect(input.getAttribute("aria-describedby")?.split(" ")).toContain(prompt.id);
  await user.keyboard("{ArrowDown}{Escape}");
  expect(input.hasAttribute("aria-activedescendant")).toBe(false);
  expect(input.getAttribute("aria-expanded")).toBe("false");
  expect(input.getAttribute("aria-describedby")?.split(" ")).not.toContain(prompt.id);
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(props.onOpenChange).not.toHaveBeenCalled();
});

it.each([
  "loading",
  "empty",
  "unmatched",
] as const)("does not intercept Escape for a hidden contact list (%s)", async (kind) => {
  const user = userEvent.setup();
  const { props, invitation } = example();
  const picker = {
    ...invitation.picker,
    contacts: {
      people: [],
      state: kind === "unmatched" ? ({ kind: "ready" } as const) : { kind },
    },
    query: kind === "unmatched" ? "unknown" : "",
  };
  render(<ShareDialog {...props} invitation={{ ...invitation, picker }} />);
  const input = screen.getByRole("combobox", { name: "Add people" });
  await user.click(input);
  expect(input.getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByRole("listbox")).toBeNull();
  await user.keyboard("{Escape}");
  expect(props.onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
});

it("preserves the focused submit control and picker validation across a save", async () => {
  const user = userEvent.setup();
  const { props, invitation } = example();
  const view = render(<ShareDialog {...props} />);
  const picker = screen.getByRole("combobox", { name: "Add people" });
  await user.click(screen.getByRole("button", { name: "Add person" }));
  const alert = screen.getByRole("alert");
  expect(picker.getAttribute("aria-describedby")?.split(" ")).toContain(alert.id);
  const submit = screen.getByRole("button", { name: "Send" });
  submit.focus();
  await user.keyboard("{Enter}");
  expect(invitation.onSubmit).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(submit);
  view.rerender(<ShareDialog {...props} saving />);
  expect(submit.matches(":disabled")).toBe(true);
  expect(picker.closest("fieldset[inert]")).toBeTruthy();
  expect(screen.getByRole("alert")).toBe(alert);
  view.rerender(<ShareDialog {...props} />);
  expect(screen.getByRole("button", { name: "Send" })).toBe(submit);
  expect(document.activeElement).toBe(submit);
  expect(screen.getByRole("combobox", { name: "Add people" })).toBe(picker);
  expect(screen.getByRole("alert")).toBe(alert);
  expect(picker.getAttribute("aria-invalid")).toBe("true");

  // jsdom does not implement inert. Model a browser moving focus to the dialog.
  view.rerender(<ShareDialog {...props} saving />);
  const dialog = screen.getByRole("dialog");
  dialog.focus();
  expect(document.activeElement).toBe(dialog);
  view.rerender(<ShareDialog {...props} />);
  expect(document.activeElement).toBe(submit);

  view.rerender(<ShareDialog {...props} saving />);
  const copy = screen.getByRole("button", { name: "Copy link" });
  await user.click(copy);
  view.rerender(<ShareDialog {...props} />);
  expect(document.activeElement).toBe(copy);
});

it.each([
  "Role",
  "Role for Ben",
  "Role for General access",
])("closes the portalled menu for %s while saving", async (label) => {
  const user = userEvent.setup();
  const { props } = example();
  const view = render(<ShareDialog {...props} />);
  const trigger = screen.getByRole("combobox", { name: label });
  await user.click(trigger);
  expect(screen.getByRole("option", { name: "Viewer" })).toBeTruthy();
  view.rerender(<ShareDialog {...props} saving />);
  expect(screen.queryByRole("option", { name: "Viewer" })).toBeNull();
  expect(screen.getByRole("button", { name: "Copy link" })).toBeTruthy();
  view.rerender(<ShareDialog {...props} />);
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  await user.click(trigger);
  expect(screen.getByRole("option", { name: "Viewer" })).toBeTruthy();
});
