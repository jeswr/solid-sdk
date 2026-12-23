// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
/** The plain-language page the signup consent checkbox links to (02-suite-shell §8.2). */
import type { Metadata } from "next";

export const metadata: Metadata = { title: "How your data is stored · Solid Suite" };
export default function Page() {
  return (
    <article>
      <h1>How your data is stored</h1>
      <p>Solid Suite keeps your things in a pod: your own space with the provider you choose.</p>
      <h2>Where your data lives</h2>
      <p>
        Your documents, files, tasks and settings are saved in your pod, with your provider. Solid
        Suite doesn't keep its own copy on a server.
      </p>
      <h2>Who can see it</h2>
      <p>
        Only you, until you share something. Apps and people ask before they read your data, and you
        can take access away at any time.
      </p>
      <h2>On this device</h2>
      <p>
        To work offline and open quickly, Solid Suite keeps copies of recent items in this browser.
        You can clear them in Settings, under Offline.
      </p>
      <h2>What leaves your pod and device</h2>
      <p>
        Solid Suite has no advertising and no usage tracking. Besides your provider, it talks to
        others when you use one of these:
      </p>
      <ul>
        <li>
          Other people: when you share, chat, invite someone or open what they shared, your device
          talks to their provider, and they see your account's address.
        </li>
        <li>
          Feedback: your answers and any voice recording, the app version, your browser type, and a
          name and email address if you give them, go to the Solid Suite team when you press Submit.
          If you choose the guided interview, each answer also goes to Anthropic, whose AI writes
          the next question. The page says so before you start.
        </li>
        <li>
          Notifications: if you turn them on, a relay learns your account's address, which parts of
          your pod to watch, and how to reach this device through Google or Apple. Turning them off
          ends that.
        </li>
        <li>
          Connected services: when you connect a service such as GitHub or Spotify, your device
          talks to that service, and its own privacy notice applies.
        </li>
      </ul>
      <h2>Your provider's terms</h2>
      <p>
        Your provider runs the computers your pod is stored on. Their terms and privacy notice say
        how they look after it and how to move or delete your account.
      </p>
      <p>
        <a href="/signup">Back to creating your account</a>
      </p>
    </article>
  );
}
