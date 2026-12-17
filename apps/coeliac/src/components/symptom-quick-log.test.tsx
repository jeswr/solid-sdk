// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate.
// AUTHORED-BY Claude Opus 5.5
/**
 * The symptom-log acceptance: two-tap logging with a stubbed fetch, and the
 * EMERGENCY RAIL — a breathing/anaphylaxis chip goes straight to emergency
 * guidance, never "we'll correlate it", and never a normal log flow.
 */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { SessionContext } from "@/lib/session/context";
import { makeSession, renderWithSession } from "../../test/session-harness";
import { SymptomQuickLog } from "./symptom-quick-log";

describe("SymptomQuickLog", () => {
  it("logs a non-emergency symptom in two taps (stubbed fetch)", async () => {
    const user = userEvent.setup();
    const { store } = renderWithSession(<SymptomQuickLog />);
    await user.click(screen.getByRole("button", { name: "Bloating", pressed: false }));
    // The severity slider appears; log it.
    expect(screen.getByRole("slider")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Log Bloating/i }));
    await waitFor(() => expect(screen.getByText(/Saved to your pod/i)).toBeInTheDocument());
    const symptoms = await store.allSymptoms();
    expect(symptoms).toHaveLength(1);
    expect(symptoms[0].symptomType).toBe("bloating");
    fireEvent.change(screen.getByRole("slider"), { target: { value: "6" } });
    expect(screen.getByRole("slider")).toHaveValue("6");
    expect(screen.queryByText("Saved to your pod")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Log Bloating" })).toBeEnabled();
  });

  it("triggers the emergency rail for a breathing symptom — never 'correlate'", async () => {
    const user = userEvent.setup();
    const { store } = renderWithSession(<SymptomQuickLog />);
    await user.click(screen.getByRole("button", { name: /Wheeze Breathing/i }));

    // Emergency guidance is shown…
    expect(screen.getByRole("alert")).toHaveTextContent(/medical emergency/i);
    expect(screen.getByText(/999/)).toBeInTheDocument();
    // The shared health-insights copy, with each emergency number callable.
    for (const number of ["999", "112", "911"])
      expect(screen.getByRole("link", { name: number })).toHaveAttribute("href", `tel:${number}`);
    // The reaction and the first action keep their emphasis (review L7).
    for (const term of ["anaphylaxis", "adrenaline auto-injector"])
      expect(screen.getByText(term).tagName).toBe("STRONG");
    // …and it explicitly refuses to "correlate" it.
    expect(screen.getByText(/will not analyse or .*correlate/i)).toBeInTheDocument();
    // No normal log flow (no severity slider / log button, nothing written).
    expect(screen.queryByRole("slider")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Log / })).not.toBeInTheDocument();
    expect(await store.allSymptoms()).toHaveLength(0);
  });
});

it("does not report a late failure on a newly selected symptom", async () => {
  const { value, store } = makeSession();
  const gate = Promise.withResolvers<never>();
  value.storage = () => gate.promise;
  render(<SessionContext.Provider value={value}><SymptomQuickLog /></SessionContext.Provider>);
  await userEvent.click(screen.getByRole("button", { name: "Bloating" }));
  await userEvent.click(screen.getByRole("button", { name: "Log Bloating" }));
  expect(screen.queryByText(/Saved to your pod/i)).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Nausea" }));
  await act(async () => gate.reject(new Error("Offline")));
  expect((await store.pending()).symptoms[0].sync).toBe("error");
  expect(screen.queryByText(/will retry/i)).not.toBeInTheDocument();
});

it("names an unsaved local entry even after switching symptoms", async () => {
  const { value, store } = makeSession();
  const local = Promise.withResolvers<void>();
  const put = store.putSymptom.bind(store);
  store.putSymptom = () => local.promise;
  render(<SessionContext.Provider value={value}><SymptomQuickLog /></SessionContext.Provider>);
  await userEvent.click(screen.getByRole("button", { name: "Bloating" }));
  await userEvent.click(screen.getByRole("button", { name: "Log Bloating" }));
  await userEvent.click(screen.getByRole("button", { name: "Nausea" }));
  await act(async () => local.reject(new Error("Disk full")));
  expect(screen.getByRole("alert")).toHaveTextContent(/couldn't save bloating on this device/i);
  expect(screen.getByRole("button", { name: "Log Nausea" })).toBeEnabled();
  expect(await store.allSymptoms()).toHaveLength(0);
  store.putSymptom = put;
  await userEvent.click(screen.getByRole("button", { name: "Bloating" }));
  await userEvent.click(screen.getByRole("button", { name: "Log Bloating" }));
  await screen.findByText("Saved to your pod");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});
