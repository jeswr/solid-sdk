// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import { createConnections } from "./auth/connections.js";
import { prepareBrowser } from "./browser.js";
import "./styles.css";

const element = document.getElementById("root");
if (!element) throw new Error("Missing root element");
createRoot(element).render(
  prepareBrowser() ? (
    <App connections={createConnections(location.origin, import.meta.env.BASE_URL)} />
  ) : (
    <main>
      <h1>Pod Migrator</h1>
      <p role="alert">
        This browser can’t safely save and continue your move. Update your browser and allow site
        data before signing in.
      </p>
    </main>
  ),
);
