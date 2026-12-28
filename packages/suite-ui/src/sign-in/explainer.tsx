// AUTHORED-BY Claude Opus 5.6
"use client";
import { useT } from "@jeswr/suite-i18n/react";
import { useState } from "react";
import { Button } from "../components/ui/button.js";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "../components/ui/sheet.js";

/** A question that opens a short answer in a small sheet at the bottom of the window. */
export function Explainer({
  question,
  answer,
  disabled = false,
}: {
  question: string;
  answer: string;
  disabled?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <Sheet open={open && !disabled} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="link" disabled={disabled}>
          {question}
        </Button>
      </SheetTrigger>
      <SheetContent side="bottom" showCloseButton={false}>
        <SheetHeader>
          <SheetTitle>{question}</SheetTitle>
          <SheetDescription>{answer}</SheetDescription>
        </SheetHeader>
        <SheetFooter className="su-sign-in-help">
          <SheetClose asChild>
            <Button variant="outline">{t("common.close")}</Button>
          </SheetClose>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
