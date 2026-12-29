// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// @vitest-environment jsdom
import { I18nProvider } from "@jeswr/suite-i18n/react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { CommentThread, DocumentOutline, VersionHistoryPanel } from "../src/index.js";

it("moves between headings without moving the controlled location, including in RTL", async () => {
  const user = userEvent.setup();
  const onSelect = vi.fn();
  render(
    <I18nProvider locale="ar">
      <div dir="rtl">
        <DocumentOutline
          headings={[
            { id: "a", level: 1, title: "Title" },
            { id: "b", level: 3, title: "" },
            { id: "c", level: 2, title: "Last" },
          ]}
          currentId="a"
          onSelect={onSelect}
          readOnly
        />
      </div>
    </I18nProvider>,
  );
  const current = screen.getByRole("button", { name: "Title" });
  expect(current.getAttribute("aria-current")).toBe("location");
  await user.tab();
  expect(document.activeElement).toBe(current);
  await user.keyboard("{ArrowDown}{Enter}");
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "عنوان بلا اسم" }));
  expect(onSelect).toHaveBeenCalledExactlyOnceWith("b");
  expect(current.getAttribute("aria-current")).toBe("location");
  await user.keyboard("{End}{Enter}{Home}");
  expect(onSelect).toHaveBeenLastCalledWith("c");
  expect(document.activeElement).toBe(current);
});

it("distinguishes the comment and reply fields from their submit buttons", () => {
  const composer = { value: "", onChange: vi.fn(), onSubmit: vi.fn() };
  const view = render(<CommentThread messages={[]} composer={composer} />);
  const field = screen.getByRole("textbox", { name: "Comment text" });
  expect(screen.getByRole("button", { name: "Add a comment" })).toBeTruthy();
  view.rerender(
    <CommentThread messages={[{ id: "a", author: "Ada", body: "Hi" }]} composer={composer} />,
  );
  expect(screen.getByRole("textbox", { name: "Reply text" })).toBe(field);
  expect(screen.getByRole("button", { name: "Reply" })).toBeTruthy();
});

it("reports thread intents and leaves the draft and resolution with the caller", async () => {
  const user = userEvent.setup();
  const props = {
    messages: [
      { id: "a", author: "Ada", body: "First", time: "Tuesday" },
      { id: "b", author: "Ben", body: "Reply", onEdit: vi.fn(), onDelete: vi.fn() },
    ],
    quote: "Selected passage",
    onSelect: vi.fn(),
    onCopyLink: vi.fn(),
    onResolveChange: vi.fn(),
    composer: { value: "  ", onChange: vi.fn(), onSubmit: vi.fn() },
  };
  const view = render(<CommentThread {...props} />);
  expect(screen.getByRole("article").textContent).toContain("First");
  await user.click(screen.getByRole("button", { name: "Selected passage" }));
  expect(props.onSelect).toHaveBeenCalledOnce();
  await user.click(screen.getByRole("button", { name: "Edit comment by Ben" }));
  expect(props.messages[1]?.onEdit).toHaveBeenCalledOnce();
  await user.click(screen.getByRole("button", { name: "Delete comment by Ben" }));
  expect(props.messages[1]?.onDelete).toHaveBeenCalledOnce();
  await user.click(screen.getByRole("button", { name: "Reply" }));
  expect(props.composer.onSubmit).not.toHaveBeenCalled();
  const draft = screen.getByRole("textbox", { name: "Reply text" }) as HTMLTextAreaElement;
  await user.type(draft, "x");
  expect(props.composer.onChange).toHaveBeenCalledWith("  x");
  expect(draft.value).toBe("  ");
  view.rerender(<CommentThread {...props} composer={{ ...props.composer, value: " My reply " }} />);
  await user.click(screen.getByRole("button", { name: "Reply" }));
  expect(props.composer.onSubmit).toHaveBeenCalledExactlyOnceWith(" My reply ");
  expect(draft.value).toBe(" My reply ");
  await user.click(screen.getByRole("button", { name: "Resolve" }));
  expect(props.onResolveChange).toHaveBeenCalledWith(true);
  view.rerender(<CommentThread {...props} resolved />);
  expect(screen.queryByRole("textbox")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Reopen" }));
  expect(props.onResolveChange).toHaveBeenLastCalledWith(false);
  view.rerender(<CommentThread {...props} readOnly="No edits" />);
  expect(screen.getByRole("status").textContent).toBe("No edits");
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByRole("button", { name: /Edit|Delete|Resolve/ })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Copy link" }));
  expect(props.onCopyLink).toHaveBeenCalledOnce();
});

it("selects by version ID, ties actions to a real selection and retains read-only comparisons", async () => {
  const user = userEvent.setup();
  const props = {
    versions: [
      { id: "v2", time: "2 PM", author: "Ada", current: true },
      { id: "v1", name: "Draft", time: "1 PM", author: "Ben", group: "Earlier" },
    ],
    selectedId: "v2",
    onSelect: vi.fn(),
    onCompare: vi.fn(),
    onRestore: vi.fn(),
    onCopy: vi.fn(),
    onNameCurrent: vi.fn(),
  };
  const view = render(<VersionHistoryPanel {...props} />);
  expect(screen.queryByRole("button", { name: /Restore/ })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Name current version" }));
  expect(props.onNameCurrent).toHaveBeenCalledOnce();
  const current = screen.getByRole("button", { name: /Current version/, pressed: true });
  await user.click(current);
  await user.keyboard("{ArrowDown}{Enter}");
  expect(props.onSelect).toHaveBeenLastCalledWith("v1");
  expect(screen.getByRole("button", { name: /Draft/, pressed: false })).toBe(
    document.activeElement,
  );
  expect(screen.queryByRole("button", { name: /Restore/ })).toBeNull();
  view.rerender(<VersionHistoryPanel {...props} selectedId="v1" />);
  expect(
    screen.getByRole("button", { name: /Draft/, pressed: true }).hasAttribute("aria-current"),
  ).toBe(false);
  expect(screen.getByRole("button", { name: /Current version/, pressed: false })).toBe(current);
  await user.click(screen.getByRole("button", { name: /Restore/ }));
  await user.click(screen.getByRole("button", { name: /Make a copy/ }));
  expect(props.onRestore).toHaveBeenCalledExactlyOnceWith("v1");
  expect(props.onCopy).toHaveBeenCalledExactlyOnceWith("v1");
  view.rerender(<VersionHistoryPanel {...props} selectedId="v1" readOnly />);
  expect(screen.queryByRole("button", { name: /Restore|Name current|Make a copy/ })).toBeNull();
  await user.click(screen.getByRole("button", { name: /Compare/ }));
  expect(props.onCompare).toHaveBeenCalledExactlyOnceWith("v1");
  view.rerender(<VersionHistoryPanel {...props} selectedId="missing" />);
  expect(screen.queryByRole("button", { pressed: true })).toBeNull();
  expect(screen.queryByRole("button", { name: /Restore|Compare|Make a copy/ })).toBeNull();
});
