// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { inputDate, type WalletItemData, type WalletRecord } from "@jeswr/solid-wallet";
import { Button } from "@jeswr/suite-ui";
import { TicketCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { CodedItem } from "../lib/card-code";
import { CARD_TYPES, type CardType } from "../lib/card-types";
import { longDate } from "../lib/dates";
import { PASS_FILES, type PassCard } from "../lib/pass-file";
import { writeAccessProblem } from "./access-denied";
import { CardIcon, cardColour } from "./card-face";

export const passType = (pass: PassCard) =>
  CARD_TYPES.find((type) => type.id === pass.type) as CardType;
/** The card in the wallet that has the same code, so a pass isn't added twice unawares. */
export const sameCard = (pass: PassCard, items: readonly CodedItem[]) =>
  pass.code ? items.find((item) => item.code === pass.code) : undefined;

/** What someone should know about a pass before they rely on it. */
export function passWarnings(pass: PassCard, items: readonly CodedItem[]): string[] {
  const same = sameCard(pass, items);
  return [
    pass.voided && "Whoever issued this pass has cancelled it.",
    pass.codeLeftOut &&
      "Wallet couldn't copy the code on this pass, so keep the pass itself to be scanned.",
    same && `“${same.name}” in your wallet already has this code.`,
  ].filter((line) => typeof line === "string");
}

function passData(pass: PassCard): WalletItemData {
  const now = new Date();
  const data: CodedItem = {
    created: now,
    modified: now,
    name: pass.name,
    kind: passType(pass).kind,
    identifier: pass.identifier,
    code: pass.code,
    issuerName: pass.issuer,
    holderName: pass.holder,
    expires: inputDate(pass.date ?? ""),
    notes: pass.notes,
    tags: [],
    favourite: false,
  };
  return data;
}

export function PassButton({
  choose,
  disabled,
  describedBy,
}: {
  choose: (file: File) => void;
  disabled?: boolean;
  describedBy?: string | undefined;
}) {
  return (
    <label
      className="wallet-file wallet-file-large wallet-pass-file"
      data-busy={disabled || undefined}
    >
      <TicketCheck size={22} aria-hidden="true" />
      <span>
        <b>Add from a pass file</b>
        <small>The .pkpass an airline, railway or theatre sends</small>
      </span>
      <input
        type="file"
        accept={PASS_FILES}
        disabled={disabled}
        aria-describedby={describedBy}
        onChange={(event) => {
          const [file] = event.target.files ?? [];
          // So the same file can be chosen again.
          event.target.value = "";
          if (file) choose(file);
        }}
      />
    </label>
  );
}

/** Several passes from one file, each of which can be left out. */
export function PassList({
  passes,
  items,
  save,
  busy,
  setBusy,
  finish,
  cancel,
}: {
  passes: readonly PassCard[];
  items: readonly CodedItem[];
  save: (data: WalletItemData) => Promise<WalletRecord>;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  /** Told what was added once everything chosen is, or once a failure ends it out of sight. */
  finish: (added: WalletRecord[]) => void;
  cancel: () => void;
}) {
  // What was there when the list opened: the ones being added now are not duplicates.
  const [before] = useState(items);
  const [chosen, setChosen] = useState(
    () => new Set(passes.filter((pass) => !pass.voided && !sameCard(pass, before))),
  );
  const [added, setAdded] = useState<ReadonlyMap<PassCard, WalletRecord>>(new Map());
  const [error, setError] = useState("");
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const left = passes.filter((pass) => chosen.has(pass) && !added.has(pass));
  async function add() {
    if (busy || !left.length) return;
    setBusy(true);
    setError("");
    const done = new Map(added);
    try {
      // One after the other: some pods refuse several new files in a folder at once.
      for (const pass of left) {
        done.set(pass, await save(passData(pass)));
        if (live.current) setAdded(new Map(done));
      }
    } catch (reason) {
      if (!live.current) return done.size ? finish([...done.values()]) : undefined;
      setBusy(false);
      const problem =
        writeAccessProblem(reason) ??
        "Couldn't save the rest. Check your connection and try again.";
      return setError(`${done.size ? `Added ${done.size} so far. ` : ""}${problem}`);
    }
    finish([...done.values()]);
  }
  return (
    <form
      className="wallet-form"
      onSubmit={(event) => {
        event.preventDefault();
        void add();
      }}
    >
      <ul className="wallet-passes">
        {passes.map((pass, index) => {
          const type = passType(pass);
          const date = inputDate(pass.date ?? "");
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: the list never changes, and two passes can be alike
            <li key={index}>
              <label style={cardColour(type)}>
                <input
                  type="checkbox"
                  checked={chosen.has(pass)}
                  disabled={busy || added.has(pass)}
                  onChange={(event) => {
                    const next = new Set(chosen);
                    if (event.target.checked) next.add(pass);
                    else next.delete(pass);
                    setChosen(next);
                  }}
                />
                <span className="wallet-picker-icon">
                  <CardIcon type={type} size={22} />
                </span>
                <span>
                  <b>{pass.name}</b>
                  <small>
                    {[pass.holder, date && longDate(date), added.has(pass) && "Added"]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                  {passWarnings(pass, before).map((line) => (
                    <small key={line}>{line}</small>
                  ))}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      {error && <p role="alert">{error}</p>}
      <div className="wallet-row wallet-form-foot">
        <Button variant="outline" onClick={cancel} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy || !left.length}>
          {busy ? "Saving…" : left.length === 1 ? "Add 1 card" : `Add ${left.length} cards`}
        </Button>
      </div>
    </form>
  );
}
