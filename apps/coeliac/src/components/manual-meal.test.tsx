// AUTHORED-BY Codex GPT-6.1-Sol
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { makeSession } from "../../test/session-harness";
import { SessionContext } from "@/lib/session/context";
import { ManualMeal } from "./manual-meal";

it("shows a short discovery failure while retaining the meal for retry", async () => {
  const { value, store } = makeSession();
  value.storage = async () => {
    throw Object.assign(new Error("GET https://private.example/storage failed"), {
      name: "CapabilitiesError", code: "network", url: "https://private.example/storage",
    });
  };
  render(<SessionContext.Provider value={value}><ManualMeal initialName="Rice" /></SessionContext.Provider>);
  await userEvent.click(screen.getByRole("button", { name: "Ate it now" }));
  expect(await screen.findByText("Couldn't sync: Failed to fetch (will retry)")).toBeInTheDocument();
  expect((await store.pending()).meals[0]).toMatchObject({ sync: "error", error: "Failed to fetch" });
});

it("labels each food input independently when a scan fallback is also shown", () => {
  const { value } = makeSession();
  render(<SessionContext.Provider value={value}><ManualMeal /><ManualMeal /></SessionContext.Provider>);
  const fields = screen.getAllByRole("textbox", { name: "Food / drink" });
  expect(fields).toHaveLength(2);
  expect(fields[0].id).not.toBe(fields[1].id);
});

it("keeps local failures distinct from writes queued for retry", async () => {
  const { value, store } = makeSession();
  store.putMeal = async () => { throw new Error("Disk full"); };
  render(<SessionContext.Provider value={value}><ManualMeal initialName="Rice" /></SessionContext.Provider>);
  await userEvent.click(screen.getByRole("button", { name: "Ate it now" }));
  expect(screen.getByRole("alert")).toHaveTextContent("Couldn't save on this device");
  expect(screen.queryByText(/will retry/i)).not.toBeInTheDocument();
  expect(screen.getByText("Rice")).toBeInTheDocument();
  expect((await store.pending()).meals).toHaveLength(0);
});

it("locks only the local write and does not report a previous save on a new draft", async () => {
  const { value, store, fetchMock } = makeSession();
  const local = Promise.withResolvers<void>();
  const remote = Promise.withResolvers<void>();
  const putMeal = store.putMeal.bind(store);
  store.putMeal = async (meal) => {
    await local.promise;
    await putMeal(meal);
  };
  value.storage = async () => {
    await remote.promise;
    return fetchMock.storage;
  };
  render(<SessionContext.Provider value={value}><ManualMeal initialName="Rice" /></SessionContext.Provider>);
  const field = screen.getByRole("textbox", { name: "Food / drink" });
  await userEvent.click(screen.getByRole("button", { name: "Ate it now" }));
  expect.soft(field).toBeDisabled();
  expect.soft(screen.getByRole("button", { name: "Remove Rice" })).toBeDisabled();
  await act(async () => local.resolve());
  expect(field).toBeEnabled();
  await userEvent.type(field, "Bread");
  await act(async () => remote.resolve());
  expect(field).toHaveValue("Bread");
  expect((await store.allMeals())[0].items[0].name).toBe("Rice");
  expect(screen.queryByText("Saved to your pod")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Ate it now" })).toBeEnabled();
});
