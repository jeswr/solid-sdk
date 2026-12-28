// AUTHORED-BY Claude Opus 5.6
"use client";
import { toast } from "@jeswr/suite-ui";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { formHref } from "../lib/form-url";
import type { FormModel } from "../lib/questions";
import { markSeen } from "../lib/seen";
import { templates } from "../lib/templates";
import { reportKept, useForms } from "./forms-context";

const blank = templates[0]?.build as (shape: string) => FormModel;

/** Make a form and open it. `making` is the id it was asked for with, until it is made. */
export function useMakeForm() {
  const { library, put, session } = useForms();
  const router = useRouter();
  const [making, setMaking] = useState<string>();
  /** `of`: the form this is a copy of, whose pictures it needs copies of. */
  const make = async (id = "blank", build = blank, open = true, of?: FormModel) => {
    if (!library || making) return;
    setMaking(id);
    try {
      const { formsFolder } = library.store;
      const pictures = of && (await library.store.pictures(of));
      const draft = build(`${formsFolder}new.ttl#form`);
      const stored = await library.store.create(draft, undefined, pictures, reportKept);
      // Every answer to a form made here is new, from the first one on.
      markSeen(session.webId, stored.url, []);
      put({ ...stored, access: { status: "closed", unopened: true }, answers: 0 });
      if (open) router.push(formHref(stored.url, formsFolder));
      else toast.success(`Made “${stored.model.label}”`);
    } catch {
      toast.error("Couldn't make the form. Check your connection and try again.");
    } finally {
      setMaking(undefined);
    }
  };
  return { make, making };
}
