// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";

import { usePageText } from "@/lib/page-text";
import { useHeadingTitle } from "../heading-title";
import { privacyText } from "./privacy-text";

export function Privacy() {
  useHeadingTitle("Solid Suite", "/privacy");
  const t = usePageText(privacyText);
  return (
    <article>
      <h1>{t("title")}</h1>
      <p>{t("intro")}</p>
      <h2>{t("where")}</h2>
      <p>{t("storage")}</p>
      <h2>{t("who")}</h2>
      <p>{t("access")}</p>
      <h2>{t("device")}</h2>
      <p>{t("offline")}</p>
      <h2>{t("outside")}</h2>
      <p>{t("tracking")}</p>
      <ul>
        <li>{t("people")}</li>
        <li>{t("feedback")}</li>
        <li>{t("notifications")}</li>
        <li>{t("services")}</li>
      </ul>
      <h2>{t("terms")}</h2>
      <p>{t("provider")}</p>
      <p>
        <a href="/signup">{t("back")}</a>
      </p>
    </article>
  );
}
