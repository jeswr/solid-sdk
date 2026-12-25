// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useState } from "react";
import { START_PAGE, START_PAGE_NAME } from "@/shell/lib/next";

const action = {
  boxSizing: "border-box",
  display: "inline-block",
  minHeight: 44,
  padding: "10px 24px",
  border: "1px solid GrayText",
  borderRadius: 8,
  background: "ButtonFace",
  color: "ButtonText",
  font: "inherit",
  textDecoration: "none",
  cursor: "pointer",
} as const;

/** Replaces the whole page, so none of the suite's styles, theme or components are there. */
export default function GlobalError() {
  // The browser's own colours follow the device until the theme chosen in Settings is read.
  const [scheme, setScheme] = useState("light dark");
  useEffect(() => {
    try {
      const theme = localStorage.getItem("theme");
      if (theme === "light" || theme === "dark") setScheme(theme);
    } catch {
      /* Follow the device. */
    }
  }, []);
  return (
    <html lang="en" style={{ colorScheme: scheme }}>
      <body
        style={{
          margin: 0,
          padding: 24,
          fontFamily: "system-ui, sans-serif",
          lineHeight: 1.5,
          background: "Canvas",
          color: "CanvasText",
        }}
      >
        <main style={{ maxWidth: 480, margin: "15vh auto 0" }}>
          <h1 style={{ fontSize: 24 }}>Something went wrong</h1>
          <p>
            Solid Suite couldn't show this page. What you had already saved is still there. Reload
            to carry on.
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
            <button type="button" style={action} onClick={() => location.reload()}>
              Reload
            </button>
            <a href={START_PAGE} style={action}>
              {START_PAGE_NAME}
            </a>
          </div>
        </main>
      </body>
    </html>
  );
}
