// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import type { ListContact } from "../lib/list";

/** Every listed contact on paper: the list on screen holds only the rows that are in view. */
export function ContactsPrint({ contacts }: { contacts: readonly ListContact[] }) {
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    // The browser takes the page as it is once these handlers return.
    const before = () => flushSync(() => setPrinting(true));
    const after = () => setPrinting(false);
    addEventListener("beforeprint", before);
    addEventListener("afterprint", after);
    return () => {
      removeEventListener("beforeprint", before);
      removeEventListener("afterprint", after);
    };
  }, []);
  if (!printing || !contacts.length) return null;
  return (
    <table className="con-print">
      <thead>
        <tr>
          <th scope="col">Name</th>
          <th scope="col">Email</th>
          <th scope="col">Phone</th>
        </tr>
      </thead>
      <tbody>
        {contacts.map((contact) => (
          <tr key={contact.id}>
            <td dir="auto">{contact.displayName ?? "Unnamed contact"}</td>
            <td>{contact.emails?.join("\n")}</td>
            <td>{contact.phones?.join("\n")}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
