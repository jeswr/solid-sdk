// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
"use client";
import { Button, Input } from "@jeswr/suite-ui";
import { useId, useState } from "react";
import { SolidOsEditor, SolidOsFiles } from "@/components/solid-os-files";
import type { PodSession } from "@/lib/session/types";
import type { SolidOsWorkspace } from "@/lib/solid-os/workspace";
import { buildPad, changePad, NOTEPAD, type Pad, readPad } from "../lib/solid-os-pad";

const kind = { type: NOTEPAD, path: "notes/notepads/", file: "index.ttl", fragment: "#this" };
function newLine(author: string) {
  return { id: crypto.randomUUID(), author, text: "", indent: 0 };
}

function Notepad({
  workspace,
  pad,
  author,
  close,
}: {
  workspace: SolidOsWorkspace;
  pad: Pad | undefined;
  author: string;
  close: () => void;
}) {
  const inputId = useId();
  const [title, setTitle] = useState(pad?.title ?? "");
  const [lines, setLines] = useState(() => pad?.lines ?? [newLine(author)]);
  const dirty =
    title !== (pad?.title ?? "") ||
    lines.some(
      (line, index) => line.text !== (pad?.lines[index]?.text ?? "") || (pad && !pad.lines[index]),
    );
  async function save() {
    const text = lines.map((line) => line.text);
    if (!pad) return workspace.create(kind, (id) => buildPad(id, title, text, author));
    await workspace.save(pad.file, changePad(pad, { title, lines: text }, author));
    return { file: pad.file, registered: true };
  }
  return (
    <SolidOsEditor title="SolidOS notepad" file={pad?.file} dirty={dirty} save={save} close={close}>
      <label htmlFor={inputId} className="grid gap-1">
        Title
        <Input
          id={inputId}
          aria-label="Title"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
        />
      </label>
      {lines.map((line, index) => (
        <label
          className="grid min-w-0 gap-1"
          key={line.id}
          htmlFor={`${inputId}-${index}`}
          style={{ paddingInlineStart: `${Math.min(6, Math.max(0, line.indent))}ch` }}
        >
          <small className="truncate text-muted-foreground" title={line.author}>
            Line {index + 1} · {line.author === author ? "You" : (line.author ?? "Unknown author")}
          </small>
          <Input
            id={`${inputId}-${index}`}
            aria-label={`Line ${index + 1}`}
            value={line.text}
            onChange={(event) => {
              const text = event.target.value;
              setLines(lines.map((row) => (row === line ? { ...row, text } : row)));
            }}
          />
        </label>
      ))}
      <Button variant="outline" onClick={() => setLines([...lines, newLine(author)])}>
        Add line
      </Button>
    </SolidOsEditor>
  );
}

export function SolidOsNotepads({ session, close }: { session: PodSession; close: () => void }) {
  return (
    <SolidOsFiles
      session={session}
      kind={kind}
      title="SolidOS notepads"
      newLabel="New notepad"
      read={readPad}
      close={close}
      editor={(workspace, pad) => (
        <Notepad workspace={workspace} author={session.webId} pad={pad} close={close} />
      )}
    />
  );
}
