// AUTHORED-BY Codex GPT-6
// @vitest-environment jsdom
import type { AgentRef } from "@jeswr/pod-access/roles";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { folderAudience, useSharedAddition } from "../src/components/shared-addition";

const readGrants = vi.hoisted(() => vi.fn());
vi.mock("@jeswr/pod-access/roles", () => ({ readGrants }));
afterEach(cleanup);
const add = vi.fn();
function Picker({ read }: { read: () => Promise<string | undefined> }) {
  const review = useSharedAddition();
  return (
    <>
      <button
        type="button"
        disabled={review.checking}
        onClick={() =>
          void review.choose({
            kind: "list",
            name: "Over the hills",
            prepare: async () => {
              const approval = await read();
              return { approval, warning: approval ? "Shared with 1 person" : undefined, add };
            },
          })
        }
      >
        Add title
      </button>
      {review.notice}
    </>
  );
}
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
async function open(read: () => Promise<string | undefined>) {
  add.mockClear();
  render(<Picker read={read} />);
  press("Add title");
  expect(await screen.findByRole("alertdialog")).toBeTruthy();
  expect(add).not.toHaveBeenCalled();
}

it.each([
  "different person",
  "different folder",
  "not shared",
  "refused",
])("does not add after the check changes to %s during the question", async (reason) => {
  const read = vi.fn(async () => "folder 1 / Carol" as string | undefined);
  await open(read);
  if (reason === "refused") read.mockRejectedValueOnce(new Error("403"));
  else
    read.mockResolvedValueOnce(
      reason === "not shared"
        ? undefined
        : reason === "different person"
          ? "folder 1 / Bob"
          : "folder 2 / Carol",
    );
  press("Add and share");
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  expect(add).not.toHaveBeenCalled();
  expect((await screen.findByRole("alert")).textContent).toContain("Nothing was added");
  press("Add title");
  await screen.findByRole("alertdialog");
  press("Add and share");
  await waitFor(() => expect(add).toHaveBeenCalledOnce());
  expect(read).toHaveBeenCalledTimes(4);
});
it("keeps the original selection blocked until the question is settled", async () => {
  const read = vi.fn(async () => "folder 1 / Carol");
  await open(read);
  expect((screen.getByText("Add title") as HTMLButtonElement).disabled).toBe(true);
  press("Cancel");
  expect(add).not.toHaveBeenCalled();
  expect(read).toHaveBeenCalledOnce();
  expect((screen.getByText("Add title") as HTMLButtonElement).disabled).toBe(false);
});

it("a late answer cannot add after the picker closes, even if it is opened again", async () => {
  const read = Promise.withResolvers<string | undefined>();
  add.mockClear();
  const view = render(<Picker read={() => read.promise} />);
  press("Add title");
  expect(screen.getByRole("status").textContent).toContain("Checking");
  view.unmount();
  render(<Picker read={async () => undefined} />);
  await act(async () => read.resolve(undefined));
  expect(add).not.toHaveBeenCalled();
  press("Add title");
  await waitFor(() => expect(add).toHaveBeenCalledOnce());
});

const owner = { type: "webid", id: "https://owner.example/card#me" } as const;
const guest = { type: "webid", id: "https://carol.example/card#me" } as const;
const group = { type: "group", id: "https://owner.example/groups/1#it" } as const;
function audience(...agents: AgentRef[]) {
  readGrants.mockResolvedValueOnce({ grants: agents.map((agent) => ({ agent })) });
  return folderAudience(
    { webId: owner.id, storageUrl: "https://owner.example/", fetch: vi.fn() },
    "https://owner.example/shared/1/",
  );
}
it("names an individual, counts groups and compares access even when the numbers are unchanged", async () => {
  expect((await audience(owner)).audience).toContain("Nobody else");
  const first = await audience(guest, owner, group, guest);
  expect(first.audience).toBe(`Shared with ${guest.id} and 1 group`);
  expect(await audience(group, guest)).toEqual(first);
  const replacement = await audience(guest, { ...group, id: "https://owner.example/groups/2#it" });
  expect(replacement.audience).toBe(first.audience);
  expect(replacement.approval).not.toBe(first.approval);
  expect(
    (
      await audience(guest, { ...guest, id: "https://bob.example/card#me" }, group, {
        ...group,
        id: "https://owner.example/groups/2#it",
      })
    ).audience,
  ).toBe("Shared with 2 people and 2 groups");
});
it("general access is always stated, even when a specific person has access", async () => {
  expect((await audience(guest, { type: "authenticated" })).audience).toBe("Anyone signed in");
  expect((await audience({ type: "public" }, guest, { type: "authenticated" })).audience).toBe(
    "Anyone with the link",
  );
  await expect(audience(guest, { type: "app", id: "https://app.example/" })).rejects.toThrow(
    "access",
  );
  readGrants.mockRejectedValueOnce(new Error("Access refused"));
  await expect(audience()).rejects.toThrow("Access refused");
});

it("accepts one choice at a time and ignores a failed check after closing", async () => {
  add.mockClear();
  const pending = Promise.withResolvers<{ warning: undefined; add: () => void }>();
  const prepare = vi.fn(() => pending.promise);
  const choice = { name: "Holiday", kind: "album", prepare } as const;
  const hook = renderHook(({ open }) => useSharedAddition(open), { initialProps: { open: true } });
  act(() => {
    void hook.result.current.choose(choice);
    void hook.result.current.choose(choice);
  });
  expect(prepare).toHaveBeenCalledOnce();
  hook.rerender({ open: false });
  await act(async () => pending.reject(new Error("403")));
  hook.rerender({ open: true });
  expect(hook.result.current.checking).toBe(false);
  render(hook.result.current.notice);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(add).not.toHaveBeenCalled();
});

it("keeps the album that asked first and lets Photos check it in its write queue", async () => {
  add.mockClear();
  const prepare = vi.fn(async () => ({ warning: "Shared with Carol", add }));
  const choice = { name: "Holiday", kind: "album", prepare } as const;
  const hook = renderHook(() => useSharedAddition());
  // The keyboard can start on an SVG control. It isn't a dialog's HTML return target.
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("tabindex", "0");
  document.body.append(icon);
  icon.focus();
  await act(async () => hook.result.current.choose(choice));
  icon.remove();
  await act(async () => hook.result.current.choose({ ...choice, name: "Private" }));
  expect(prepare).toHaveBeenCalledOnce();
  render(hook.result.current.notice);
  expect(screen.getByRole("alertdialog").textContent).toContain("Holiday");
  press("Add and share");
  expect(add).toHaveBeenCalledOnce();
  expect(prepare).toHaveBeenCalledOnce();
});
