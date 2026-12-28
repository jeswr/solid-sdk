// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { NotFoundPage } from "@/shell/errors/not-found-page";

// Every page carries this one's code. Imported here, on the server side, `@jeswr/suite-ui` would
// bring all of its components along; a client module takes only the ones it uses.
export default function NotFound() {
  return <NotFoundPage />;
}
